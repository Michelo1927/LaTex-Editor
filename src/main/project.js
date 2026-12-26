// Operazioni sul filesystem del progetto aperto. Tutti i percorsi "rel" sono
// relativi alla cartella del progetto e usano '/' come separatore.
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const textfile = require('./textfile');

const IGNORED = new Set(['node_modules', '.git', '.svn', '.vscode', '.idea', '__pycache__']);
const TEXT_EXT = new Set([
  '.tex', '.bib', '.sty', '.cls', '.bst', '.txt', '.md', '.tikz', '.ltx', '.dtx', '.ins',
  '.cfg', '.def', '.bbx', '.cbx', '.lbx', '.csv', '.dat', '.json', '.yaml', '.yml', '.toml', '.lua', '.py',
]);

function toRel(projectDir, abs) {
  return path.relative(projectDir, abs).split(path.sep).join('/');
}

/** Risolve un percorso relativo impedendo di uscire dalla cartella del progetto. */
function resolveSafe(projectDir, rel) {
  if (typeof rel !== 'string') throw new Error('Percorso non valido');
  const abs = path.resolve(projectDir, rel.replace(/\\/g, '/'));
  const root = path.resolve(projectDir);
  const relCheck = path.relative(root, abs);
  if (relCheck.startsWith('..') || path.isAbsolute(relCheck)) {
    throw new Error('Percorso fuori dal progetto: ' + rel);
  }
  return abs;
}

function isTextFile(rel) {
  return TEXT_EXT.has(path.extname(rel).toLowerCase());
}

async function listTree(projectDir, relDir = '') {
  const abs = resolveSafe(projectDir, relDir || '.');
  let entries = await fsp.readdir(abs, { withFileTypes: true });
  entries = entries.filter((e) => !e.name.startsWith('.') && !IGNORED.has(e.name));
  const dirs = entries.filter((e) => e.isDirectory()).sort((a, b) => a.name.localeCompare(b.name, 'it'));
  const files = entries.filter((e) => e.isFile()).sort((a, b) => a.name.localeCompare(b.name, 'it'));
  const out = [];
  for (const d of dirs) {
    const rel = relDir ? `${relDir}/${d.name}` : d.name;
    out.push({ name: d.name, path: rel, type: 'dir', children: await listTree(projectDir, rel) });
  }
  for (const f of files) {
    const rel = relDir ? `${relDir}/${f.name}` : f.name;
    out.push({ name: f.name, path: rel, type: 'file', text: isTextFile(f.name) });
  }
  return out;
}

function flattenFiles(tree, acc = []) {
  for (const n of tree) {
    if (n.type === 'dir') flattenFiles(n.children, acc);
    else acc.push(n.path);
  }
  return acc;
}

/** Legge un file di testo: { text, encoding } (fine riga sempre \n; vedi textfile.js). */
function openText(projectDir, rel) {
  return textfile.readTextFile(resolveSafe(projectDir, rel));
}

async function readText(projectDir, rel) {
  return (await openText(projectDir, rel)).text;
}

async function readBinary(projectDir, rel) {
  return new Uint8Array(await fsp.readFile(resolveSafe(projectDir, rel)));
}

async function writeText(projectDir, rel, text) {
  const abs = resolveSafe(projectDir, rel);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await textfile.writeTextFile(abs, text);
}

async function createFile(projectDir, rel, text = '') {
  const abs = resolveSafe(projectDir, rel);
  if (fs.existsSync(abs)) throw new Error(`Esiste già un file chiamato "${path.basename(rel)}"`);
  await fsp.mkdir(path.dirname(abs), { recursive: true });
  await fsp.writeFile(abs, text, 'utf8');
}

// Nome di file adatto a LaTeX: niente spazi, accenti, punti (\includegraphics li confonde
// con l'estensione) o altri caratteri speciali.
function safeFileBase(name) {
  return String(name || '')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/\.(?:png|jpe?g|gif|webp|bmp|pdf)$/i, '')
    .replace(/\s+/g, '-')
    .replace(/[^A-Za-z0-9_-]/g, '')
    .replace(/^-+/, '')
    .slice(0, 80);
}

/**
 * Salva un'immagine (png o jpg) in relDir con il nome dato, aggiungendo -2, -3… se il nome
 * è già preso. Crea la cartella se serve. Restituisce il percorso relativo del file.
 */
async function saveImage(projectDir, relDir, name, ext, data) {
  if (!['png', 'jpg'].includes(ext)) throw new Error('Formato immagine non supportato: ' + ext);
  const dir = String(relDir || '').replace(/\\/g, '/').replace(/^\/+|\/+$/g, '');
  const base = safeFileBase(name) || 'immagine';
  for (let i = 1; i < 1000; i++) {
    const rel = (dir ? dir + '/' : '') + base + (i > 1 ? '-' + i : '') + '.' + ext;
    const abs = resolveSafe(projectDir, rel);
    if (fs.existsSync(abs)) continue;
    await fsp.mkdir(path.dirname(abs), { recursive: true });
    await fsp.writeFile(abs, Buffer.from(data), { flag: 'wx' });
    return rel;
  }
  throw new Error('Troppi file con lo stesso nome');
}

async function createFolder(projectDir, rel) {
  const abs = resolveSafe(projectDir, rel);
  if (fs.existsSync(abs)) throw new Error(`Esiste già "${path.basename(rel)}"`);
  await fsp.mkdir(abs, { recursive: true });
}

async function rename(projectDir, rel, newRel) {
  const from = resolveSafe(projectDir, rel);
  const to = resolveSafe(projectDir, newRel);
  if (from === to) return;
  // Su Windows un cambio di sole maiuscole/minuscole "esiste già": lo permettiamo.
  if (fs.existsSync(to) && from.toLowerCase() !== to.toLowerCase()) {
    throw new Error(`Esiste già "${path.basename(newRel)}"`);
  }
  await fsp.mkdir(path.dirname(to), { recursive: true });
  await fsp.rename(from, to);
}

async function remove(projectDir, rel, trashItem) {
  const abs = resolveSafe(projectDir, rel);
  if (abs === path.resolve(projectDir)) throw new Error('Impossibile eliminare la cartella del progetto');
  await trashItem(abs);
}

/** Copia file esterni nel progetto, evitando di sovrascrivere (nome (1).ext …). */
async function importPaths(projectDir, absPaths, targetDirRel = '') {
  const targetAbs = resolveSafe(projectDir, targetDirRel || '.');
  await fsp.mkdir(targetAbs, { recursive: true });
  const imported = [];
  for (const src of absPaths) {
    const st = await fsp.stat(src);
    const ext = path.extname(src);
    const base = path.basename(src, ext);
    let dest = path.join(targetAbs, base + ext);
    for (let i = 1; fs.existsSync(dest); i++) dest = path.join(targetAbs, `${base} (${i})${ext}`);
    if (st.isDirectory()) await fsp.cp(src, dest, { recursive: true });
    else await fsp.copyFile(src, dest);
    imported.push(toRel(projectDir, dest));
  }
  return imported;
}

/** Trova il file principale: main.tex se esiste, altrimenti il primo .tex con \documentclass. */
async function detectMainFile(projectDir, tree) {
  const files = flattenFiles(tree || (await listTree(projectDir)));
  const texFiles = files.filter((f) => f.toLowerCase().endsWith('.tex'));
  const preferred = ['main.tex', 'tesi.tex', 'thesis.tex', 'document.tex'];
  for (const p of preferred) if (texFiles.includes(p)) return p;
  const rootFirst = texFiles.sort((a, b) => a.split('/').length - b.split('/').length);
  for (const f of rootFirst) {
    try {
      const head = (await readText(projectDir, f)).slice(0, 5000);
      if (/^[^%\n]*\\documentclass/m.test(head)) return f;
    } catch { /* ignore */ }
  }
  return texFiles[0] || null;
}

/** Legge i file .tex e .bib (fino a 2 MB l'uno) per l'indice di completamento. */
async function readIndexSources(projectDir, tree) {
  const files = flattenFiles(tree).filter((f) => /\.(tex|bib)$/i.test(f));
  const out = [];
  for (const f of files) {
    try {
      const abs = resolveSafe(projectDir, f);
      const st = await fsp.stat(abs);
      if (st.size > 2 * 1024 * 1024) continue;
      out.push({ path: f, content: (await textfile.readTextFile(abs)).text });
    } catch { /* ignore */ }
  }
  return out;
}

/**
 * Per le rinomine: gli altri file in cui LaTeX può nominare un file o un'etichetta, e quelli che non si
 * sono letti (troppo grandi o illeggibili, compresi i .tex e .bib che mancano da readIndexSources).
 */
async function readLinkSources(projectDir, tree) {
  const sources = [];
  const unread = [];
  for (const f of flattenFiles(tree).filter((p) => /\.(tex|bib|sty|cls|tikz|pgf|ltx)$/i.test(p))) {
    try {
      const abs = resolveSafe(projectDir, f);
      if ((await fsp.stat(abs)).size > 2 * 1024 * 1024) unread.push(f);
      else if (!/\.(tex|bib)$/i.test(f)) sources.push({ path: f, content: (await textfile.readTextFile(abs)).text });
    } catch { unread.push(f); }
  }
  return { sources, unread };
}

module.exports = {
  readLinkSources,
  toRel, resolveSafe, isTextFile, listTree, flattenFiles, openText, readText, readBinary, writeText,
  createFile, createFolder, rename, remove, importPaths, detectMainFile, readIndexSources,
  safeFileBase, saveImage,
};
