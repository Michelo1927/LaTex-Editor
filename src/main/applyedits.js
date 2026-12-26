'use strict';
// Applica insieme le modifiche preparate da src/renderer/refactor.js a più file del progetto.
// Modifica = { file, line, column, oldText, newText }: riga e colonna da 1 (unità UTF-16), dentro una riga.
const fs = require('fs');
const path = require('path');
const { decode, encode, writeAtomic } = require('./textfile');

/** Percorso assoluto dentro il progetto, o null. */
function resolveSafe(projectDir, rel) {
  if (typeof rel !== 'string' || rel === '' || rel.includes('\0')) return null;
  const root = path.resolve(projectDir);
  const full = path.resolve(root, rel);
  const r = path.relative(root, full);
  return !r || r === '..' || r.startsWith('..' + path.sep) || path.isAbsolute(r) ? null : full;
}

const oneLine = (s) => typeof s === 'string' && !/[\r\n]/.test(s);
const fromOne = (n) => Number.isInteger(n) && n >= 1;

/** Testo con le modifiche, o null se anche una sola non corrisponde più. I fine riga restano com'erano. */
function editText(text, edits) {
  const parts = text.split(/(\r\n|\n|\r)/); // righe ai posti pari, fine riga ai dispari
  const byLine = new Map();
  for (const e of edits) {
    if (!fromOne(e.line) || !fromOne(e.column) || !oneLine(e.oldText) || !oneLine(e.newText)) return null;
    if (!byLine.has(e.line)) byLine.set(e.line, []);
    byLine.get(e.line).push(e);
  }
  for (const [line, list] of byLine) {
    let content = parts[(line - 1) * 2];
    if (content === undefined) return null;
    const original = content;
    let limit = Infinity; // inizio della modifica alla destra
    for (const e of list.sort((a, b) => b.column - a.column)) {
      const start = e.column - 1;
      const end = start + e.oldText.length;
      if (end > original.length || original.slice(start, end) !== e.oldText) return null;
      if (end > limit || start === limit) return null; // sovrapposte
      content = content.slice(0, start) + e.newText + content.slice(end);
      limit = start;
    }
    parts[(line - 1) * 2] = content;
  }
  return parts.join('');
}

/**
 * → { files: file cambiati, count: modifiche fatte, skipped: file lasciati com'erano }.
 * Prima si leggono e si controllano tutti i file, poi si scrive: un file in cui un punto non è più
 * quello previsto, che non si legge, non si scrive o è fuori dal progetto resta intero com'era.
 * In un file Latin-1 un nome che non ci sta (es. «→») fa passare il file a UTF-8, come al salvataggio.
 */
async function applyEdits(projectDir, edits) {
  const groups = new Map(); // percorso vero → { rel, full, edits }
  const skipped = new Set();
  for (const e of Array.isArray(edits) ? edits : []) {
    if (!e || typeof e !== 'object') continue;
    const full = resolveSafe(projectDir, e.file);
    if (!full) { skipped.add(String(e.file)); continue; }
    // Lo stesso file scritto in due modi (maiuscole, ./) va modificato una volta sola.
    const key = await fs.promises.realpath(full).catch(() => full);
    if (!groups.has(key)) groups.set(key, { rel: e.file, full, edits: [] });
    groups.get(key).edits.push(e);
  }

  const ready = [];
  for (const g of groups.values()) {
    try {
      const before = await fs.promises.readFile(g.full);
      const old = decode(before);
      const text = old.text.includes('\0') ? null : editText(old.text, g.edits);
      const data = text === null ? null : encode(text, old);
      // Riletto deve dare lo stesso testo, altrimenti la codifica lo rovinerebbe.
      if (data === null || decode(data).text !== text) skipped.add(g.rel);
      else ready.push({ ...g, before, data });
    } catch {
      skipped.add(g.rel);
    }
  }

  const files = [];
  let count = 0;
  for (const g of ready) {
    try {
      // Cambiato da un altro programma dopo il controllo: non lo si sovrascrive.
      if (!(await fs.promises.readFile(g.full)).equals(g.before)) throw new Error('file cambiato');
      if (!g.data.equals(g.before)) await writeAtomic(g.full, g.data);
      files.push(g.rel);
      count += g.edits.length;
    } catch {
      skipped.add(g.rel);
    }
  }
  return { files, count, skipped: [...skipped] };
}

module.exports = { applyEdits };
