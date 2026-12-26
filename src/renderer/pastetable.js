// Incolla celle copiate da un foglio di calcolo, da Word o da una pagina web come tabella LaTeX.
// Niente DOM: si può importare dai test di node. L'html degli appunti si legge solo come testo.

const MAX_TEXT = 200000;
const MAX_ROWS = 300;
const MAX_COLS = 30;

/* ------------------------------------------------------------------ */
/* Riconoscimento                                                      */
/* ------------------------------------------------------------------ */

/**
 * Righe e celle di un testo con tabulazioni. Una cella tra virgolette si apre solo se
 * contiene a capo, tabulazioni o virgolette doppie, come le scrive Excel: "ciao" resta com'è.
 */
function parseTsv(src) {
  const rows = [];
  let row = [];
  let i = 0;
  while (i <= src.length) {
    let end = -1;
    let cell = '';
    if (src[i] === '"') {
      let j = i + 1;
      while (j < src.length && (src[j] !== '"' || src[j + 1] === '"')) j += src[j] === '"' ? 2 : 1;
      const closed = src[j] === '"' && (j + 1 === src.length || src[j + 1] === '\t' || src[j + 1] === '\n');
      const inner = closed ? src.slice(i + 1, j) : '';
      if (closed && (!inner || /[\t\n]|""/.test(inner))) {
        end = j + 1;
        cell = inner.replace(/""/g, '"');
      }
    }
    if (end < 0) {
      end = i;
      while (end < src.length && src[end] !== '\t' && src[end] !== '\n') end++;
      cell = src.slice(i, end);
    }
    row.push(cell.replace(/\t/g, ' ').trim());
    if (src[end] !== '\t') {
      rows.push(row);
      row = [];
    }
    i = end + 1;
  }
  return rows;
}

/** LaTeX già scritto? Tra celle vere (html con una tabella) una macro isolata è ammessa. */
function looksLatex(src, hasTable) {
  if (/\\(?:begin|end)\s?\{/.test(src) || /&[^\n]*\\\\[ \t]*(?:\\[a-z]+[ \t]*)?(?:\n|$)/.test(src)) return true;
  return !hasTable && (/\\[A-Za-z]+\*?[{[]/.test(src) || /^[ \t]*\\[A-Za-z]/m.test(src));
}

/** Almeno un terzo delle righe finisce o comincia come codice sorgente? */
function looksCode(src) {
  const lines = src.split('\n').filter((l) => l.trim());
  const code = lines.filter((l) => /[;{}]$|^(?:\/\/|\/\*|#include\b|\})/.test(l.trim()));
  return code.length * 3 >= lines.length;
}

/**
 * Legge i tag dell'html in una sola passata, senza costruire niente.
 * Restituisce null se non c'è una tabella, altrimenti la larghezza della riga più lunga e,
 * se c'è una sola tabella regolare, l'allineamento scritto in ogni cella (null se manca).
 */
function scanHtmlTable(html) {
  let tables = 0;
  let depth = 0;
  let width = 0;
  let regular = true;
  let row = null;
  let rowWidth = 0;
  const cells = [];
  let i = 0;
  while ((i = html.indexOf('<', i)) >= 0) {
    if (html.startsWith('<!--', i)) {
      const end = html.indexOf('-->', i + 4);
      if (end < 0) break;
      i = end + 3;
      continue;
    }
    // Fine del tag: un > tra virgolette non conta.
    let j = i + 1;
    let quote = '';
    for (; j < html.length; j++) {
      const c = html[j];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '>') break;
      else if ((c === '"' || c === "'") && html[j - 1] === '=') quote = c;
    }
    if (j >= html.length) break;
    const closing = html[i + 1] === '/';
    const start = i + (closing ? 2 : 1);
    const name = (/^[a-z]+/i.exec(html.slice(start, Math.min(j, start + 12))) || [''])[0].toLowerCase();
    const attrs = name === 'td' || name === 'th' || name === 'tr' ? html.slice(start, Math.min(j, start + 4000)) : '';
    i = j + 1;
    if (!closing && (name === 'style' || name === 'script')) {
      const re = name === 'style' ? /<\/style/gi : /<\/script/gi;
      re.lastIndex = i;
      const m = re.exec(html);
      if (!m) break;
      i = m.index;
    } else if (name === 'table') {
      if (closing) depth = Math.max(0, depth - 1);
      else {
        tables++;
        if (++depth > 1) regular = false;
      }
      row = null;
    } else if (depth === 1 && name === 'tr') {
      row = null;
      // Excel aggiunge in fondo una riga nascosta con le sole larghezze.
      if (!closing && !/display\s?:\s?none/i.test(attrs)) {
        row = [];
        rowWidth = 0;
        cells.push(row);
      }
    } else if (depth === 1 && row && !closing && (name === 'td' || name === 'th')) {
      const span = /\bcolspan\s?=\s?["']?(\d{1,4})/i.exec(attrs);
      if (span || /\browspan\s?=/i.test(attrs)) regular = false;
      rowWidth += span ? Math.max(1, +span[1]) : 1;
      width = Math.max(width, rowWidth);
      const al = /\btext-align\s?:\s?(left|center|right)/i.exec(attrs) || /\balign\s?=\s?["']?(left|center|right)/i.exec(attrs);
      row.push(al ? al[1][0].toLowerCase() : null);
    }
  }
  if (!tables) return null;
  return { width, cells: regular && tables === 1 ? cells : null };
}

/** Allineamento delle colonne quando l'html lo dice per tutte le celle piene di almeno una. */
function htmlAlign(cells, raw, rows) {
  if (!cells || cells.length !== raw.length || cells.some((r, i) => r.length !== raw[i].length)) return undefined;
  const from = rows.length > 1 ? 1 : 0; // l'intestazione spesso è allineata a modo suo
  const found = rows[0].map((_, c) => {
    const set = new Set();
    for (let r = from; r < rows.length; r++) if (rows[r][c]) set.add(cells[r][c]);
    return set.size === 1 ? [...set][0] : null;
  });
  if (!found.some(Boolean)) return undefined;
  const auto = columnAlign(rows, true);
  return found.map((a, c) => a || auto[c]);
}

/**
 * Tabella negli appunti, oppure null se non è quasi certo che lo sia.
 * text e html sono i contenuti text/plain e text/html.
 */
export function clipboardTable({ text, html } = {}) {
  if (!text || text.length > MAX_TEXT || !text.includes('\t')) return null;
  const src = String(text).replace(/\r\n?/g, '\n').replace(/\0/g, '');
  const table = html ? scanHtmlTable(String(html)) : null;
  // Un html senza tabella arriva da un editor di codice o da testo comune.
  if (html && String(html).trim() && !table) return null;
  if (looksLatex(src, !!table) || looksCode(src)) return null;

  const raw = parseTsv(src.replace(/\n$/, ''));
  let last = raw.length;
  while (last && raw[last - 1].every((c) => !c)) last--;
  let rows = raw.slice(0, last);
  if (!rows.length || rows.length > MAX_ROWS) return null;

  // Numero di colonne: tutte le righe uguali; con una tabella nell'html poche possono essere più corte.
  const cols = Math.max(...rows.map((r) => r.length));
  const short = rows.filter((r) => r.length < cols).length;
  if (short > (table ? Math.floor(rows.length / 4) : 0)) return null;
  if (table && table.width < cols) return null;

  const full = (c) => rows.some((r) => r[c]);
  let width = cols;
  while (width && !full(width - 1)) width--;
  let filled = 0;
  for (let c = 0; c < width; c++) if (full(c)) filled++;
  if (filled < 2 || width > MAX_COLS) return null;
  // Solo testo: serve più di una riga, e una colonna tutta vuota è un rientro o un incolonnamento a mano.
  if (!table && (rows.length < 2 || filled < width)) return null;

  rows = rows.map((r) => Array.from({ length: width }, (_, c) => r[c] || ''));
  const align = table ? htmlAlign(table.cells, raw, rows) : undefined;
  return align ? { rows, align } : { rows };
}

/* ------------------------------------------------------------------ */
/* Scrittura in LaTeX                                                  */
/* ------------------------------------------------------------------ */

// Con [T1]{fontenc}, usato dai modelli dell'app, XeTeX salta o sbaglia questi simboli se
// restano in Unicode: i comandi vanno bene con ogni codifica e senza pacchetti.
const SYMBOLS = {
  '\\': '\\textbackslash{}', '{': '\\{', '}': '\\}', '&': '\\&', '%': '\\%', $: '\\$', '#': '\\#', _: '\\_',
  '~': '\\textasciitilde{}', '^': '\\textasciicircum{}',
  '"': '\\textquotedbl{}', // con babel italiano " da sola è un comando
  '\u00a0': '~', '\u2007': '~', '\u2009': '\\,', '\u202f': '\\,', '\u00ad': '',
  '–': '--', '—': '---', '‘': '`', '’': "'", '“': '``', '”': "''", '„': '\\quotedblbase{}',
  '«': '\\guillemotleft{}', '»': '\\guillemotright{}', '…': '\\dots{}',
  '€': '\\texteuro{}', '£': '\\textsterling{}', '¥': '\\textyen{}', '¢': '\\textcent{}',
  '°': '\\textdegree{}', '‰': '\\textperthousand{}', '§': '\\textsection{}', '¶': '\\textparagraph{}',
  '©': '\\textcopyright{}', '®': '\\textregistered{}', '™': '\\texttrademark{}',
  'ª': '\\textordfeminine{}', 'º': '\\textordmasculine{}', '•': '\\textbullet{}', '·': '\\textperiodcentered{}',
  '±': '\\textpm{}', '×': '\\texttimes{}', '÷': '\\textdiv{}', '−': '\\textminus{}', '¬': '\\textlnot{}',
  'µ': '\\textmu{}', '½': '\\textonehalf{}', '¼': '\\textonequarter{}', '¾': '\\textthreequarters{}',
  '¿': '\\textquestiondown{}', '¡': '\\textexclamdown{}',
  '←': '\\textleftarrow{}', '→': '\\textrightarrow{}', '↑': '\\textuparrow{}', '↓': '\\textdownarrow{}',
};
const MATH = {
  '⇒': 'Rightarrow', '⇐': 'Leftarrow', '⇔': 'Leftrightarrow', '↔': 'leftrightarrow',
  '≤': 'leq', '≥': 'geq', '≠': 'neq', '≈': 'approx', '≡': 'equiv', '∞': 'infty', '√': 'surd',
  '∑': 'sum', '∏': 'prod', '∫': 'int', '∂': 'partial', '∈': 'in', '∅': 'emptyset', '∆': 'Delta',
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'varepsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota',
  κ: 'kappa', λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'varsigma', τ: 'tau',
  υ: 'upsilon', φ: 'varphi', χ: 'chi', ψ: 'psi', ω: 'omega',
  Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega',
};
for (const [ch, name] of Object.entries(MATH)) SYMBOLS[ch] = `\\ensuremath{\\${name}}`;
[...'⁰¹²³⁴⁵⁶⁷⁸⁹'].forEach((ch, n) => { SYMBOLS[ch] = `\\textsuperscript{${n}}`; });
[...'₀₁₂₃₄₅₆₇₈₉'].forEach((ch, n) => { SYMBOLS[ch] = `\\textsubscript{${n}}`; });

// Questi tre esistono già pronti e non chiedono un carattere più piccolo.
Object.assign(SYMBOLS, { '¹': '\\textonesuperior{}', '²': '\\texttwosuperior{}', '³': '\\textthreesuperior{}' });

const DASH = /[-–—]/;

/** Una riga di testo con i caratteri speciali protetti. */
function escapeLine(text) {
  const chars = [...text.replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u2060\ufeff]/g, '')];
  return chars.map((ch, i) => {
    const out = Object.hasOwn(SYMBOLS, ch) ? SYMBOLS[ch] : ch;
    // Due trattini di seguito diventerebbero una lineetta.
    return DASH.test(ch) && DASH.test(chars[i + 1] || '') ? `${out}{}` : out;
  }).join('');
}

/** [ e * dopo \\ (o [ dopo \midrule) sarebbero letti come argomenti del comando. */
function guard(tex) {
  return /^[[*]/.test(tex) ? `{${tex[0]}}${tex.slice(1)}` : tex;
}

/** Cella in LaTeX; con più righe diventa una tabellina interna, che compila senza pacchetti. */
function cellLatex(cell, align = 'l') {
  const lines = String(cell ?? '').trim().split(/\s*[\n\r\u2028\u2029]\s*/).map(escapeLine);
  if (lines.length < 2) return lines[0];
  return `\\begin{tabular}[t]{@{}${align}@{}}${lines.map(guard).join(' \\\\ ')}\\end{tabular}`;
}

function rowLatex(row, cols, align = [], bold = false) {
  const cells = Array.from({ length: cols }, (_, c) => {
    const tex = cellLatex(row[c], align[c]);
    return bold && tex ? `\\textbf{${tex}}` : tex;
  });
  cells[0] = guard(cells[0]);
  return `${cells.join(' & ')} \\\\`;
}

const columns = (rows) => rows.reduce((n, r) => Math.max(n, r.length), 0);

/** Numero italiano o inglese, anche con segno, percentuale o valuta; "00184" è un codice. */
function isNumber(cell) {
  let s = cell.trim();
  if (/^\(.*\)$/.test(s)) s = s.slice(1, -1); // negativi della contabilità
  const sign = /^[+\-−]\s?/;
  const money = /^(?:[€$£¥]|EUR|USD|GBP|CHF)\s?|\s?(?:[€$£¥]|EUR|USD|GBP|CHF)$/;
  s = s.replace(sign, '').replace(money, '').replace(sign, '').replace(/\s?[%‰]$/, '');
  return /^(?:0|[1-9]\d*)(?:[.,]\d+)?(?:[eE][+\-−]?\d+)?$/.test(s)
    || /^[.,]\d+$/.test(s)
    || /^[1-9]\d{0,2}(?:([.,'’\s])\d{3})(?:\1\d{3})*(?:[.,]\d+)?$/.test(s);
}

/** r per le colonne di soli numeri (celle vuote e trattini non contano), l per le altre. */
function columnAlign(rows, header) {
  const body = header && rows.length > 1 ? rows.slice(1) : rows;
  return Array.from({ length: columns(rows) }, (_, c) => {
    const cells = body.map((r) => String(r[c] ?? '').trim()).filter((s) => s && !/^[-–—]$/.test(s));
    return cells.length && cells.every(isNumber) ? 'r' : 'l';
  });
}

/** Come in formatbar.js, che però trascina con sé l'editor. */
function slug(text) {
  return String(text).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 41).replace(/^-|-$/g, '').slice(0, 40);
}

/**
 * Tabella completa. caption e label sono LaTeX scritto dall'utente e passano così come sono.
 * align (facoltativo) è quello di clipboardTable; con header la prima riga è l'intestazione.
 */
export function tableLatex(rows, { caption = '', label = '', header = true, booktabs = false, float = true, align } = {}) {
  const cols = columns(rows || []);
  if (!cols) return '';
  const auto = columnAlign(rows, header);
  const al = auto.map((a, c) => (align && /^[lcr]$/.test(align[c]) ? align[c] : a));
  const out = [`\\begin{tabular}{${al.join('')}}`, booktabs ? '  \\toprule' : '  \\hline'];
  rows.forEach((r, i) => {
    out.push(`  ${rowLatex(r, cols, al, header && i === 0 && !booktabs)}`);
    if (!booktabs) out.push('  \\hline');
    else if (header && i === 0 && rows.length > 1) out.push('  \\midrule');
  });
  if (booktabs) out.push('  \\bottomrule');
  out.push('\\end{tabular}');
  if (!float) return out.join('\n');
  const cap = String(caption || '').replace(/\s+/g, ' ').trim();
  return [
    '\\begin{table}[htbp]',
    '  \\centering',
    ...out.map((l) => `  ${l}`),
    `  \\caption{${cap}}`,
    `  \\label{${String(label || '').trim() || `tab:${slug(cap)}`}}`,
    '\\end{table}',
  ].join('\n');
}

/**
 * Solo le righe "a & b \\", per chi sta già scrivendo dentro una tabella.
 * Con math (ambiente array, vedi insideArray) il testo va in \mbox, numeri e lettere singole no.
 */
export function tableRows(rows, { math = false } = {}) {
  const cols = columns(rows || []);
  if (!cols) return '';
  if (!math) return rows.map((r) => rowLatex(r, cols)).join('\n');
  const cell = (c) => {
    const tex = cellLatex(c);
    return !tex || /^[+-]?(?:\d+(?:\.\d+)?|[A-Za-z])$/.test(tex) ? tex : `\\mbox{${tex}}`;
  };
  return rows.map((r) => `${Array.from({ length: cols }, (_, c) => cell(r[c])).join(' & ')} \\\\`).join('\n');
}

/** Es. «4 righe × 3 colonne». */
export function describeTable(rows) {
  const r = (rows || []).length;
  const c = columns(rows || []);
  return `${r} ${r === 1 ? 'riga' : 'righe'} × ${c} ${c === 1 ? 'colonna' : 'colonne'}`;
}

/** Ambienti tabella ancora aperti alla fine di textBefore, dal più esterno. */
function openTables(textBefore) {
  // Via i commenti, ma non dopo \% ; in "\\% nota" il commento c'è.
  const src = String(textBefore || '').replace(/(\\[^\n])|%[^\n]*/g, '$1');
  const open = [];
  for (const m of src.matchAll(/\\(begin|end)\s*\{(tabular[xy]?|array|longtable|xltabular|supertabular)\*?\}/g)) {
    if (m[1] === 'begin') open.push(m[2]);
    else open.pop();
  }
  return open;
}

/** Il cursore (fine di textBefore) è dentro una tabella non ancora chiusa? */
export function insideTabular(textBefore) {
  return openTables(textBefore).length > 0;
}

/** La tabella in cui si trova il cursore è un array, cioè in modalità matematica? */
export function insideArray(textBefore) {
  return openTables(textBefore).pop() === 'array';
}
