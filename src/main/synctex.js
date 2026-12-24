'use strict';
// SyncTeX parser + forward/inverse search. Coordinates: PDF bp, origin top-left, y down.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const IS_WIN = process.platform === 'win32';
const MIN_FWD_WIDTH = 20; // minimum width of the forward-search box (bp)
const T_VBOX = 0, T_HBOX = 1, T_OTHER = 2;

function normPath(p) {
  return p.replace(/\\/g, '/');
}
function cmpKey(p) {
  const n = normPath(p);
  return IS_WIN ? n.toLowerCase() : n;
}

function newPage() {
  // parallel arrays: type, tag, line, x, y(baseline), w, h(up), d(down)
  return { t: [], tag: [], line: [], x: [], y: [], w: [], h: [], d: [] };
}

function parseSynctex(text, baseDir) {
  const inputs = new Map(); // tag -> { path, key }
  const pages = new Map(); // page number -> page arrays
  let unit = 1, mag = 1000, xOff = 0, yOff = 0;
  let scale = null;
  let cur = null;
  let stack = []; // open boxes: {type, h, d}
  const last = { x: NaN, y: NaN, w: NaN, h: NaN, d: NaN };

  const lines = text.split(/\r?\n/);
  let inContent = false;
  const num = (s, key) => {
    if (s === undefined) return NaN;
    if (s === '=' || s === '') return last[key];
    const v = Number(s);
    return Number.isFinite(v) ? v : NaN;
  };

  const addInput = (ln) => {
    const m = /^Input:(\d+):(.*)$/.exec(ln);
    if (!m) return false;
    // Tectonic lascia vuoto il nome dei file interni al bundle (classi, pacchetti): ignorali.
    const name = m[2].trim();
    if (name) {
      const abs = normPath(path.resolve(baseDir || '.', name));
      inputs.set(Number(m[1]), { path: abs, key: cmpKey(abs) });
    }
    return true;
  };

  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (!ln) continue;
    if (!inContent) {
      if (ln.startsWith('Content:')) { inContent = true; continue; }
      let m;
      if (addInput(ln)) continue;
      if ((m = /^Magnification:\s*(-?[\d.]+)/.exec(ln))) mag = Number(m[1]) || 1000;
      else if ((m = /^Unit:\s*(-?[\d.]+)/.exec(ln))) unit = Number(m[1]) || 1;
      else if ((m = /^X Offset:\s*(-?[\d.]+)/.exec(ln))) xOff = Number(m[1]) || 0;
      else if ((m = /^Y Offset:\s*(-?[\d.]+)/.exec(ln))) yOff = Number(m[1]) || 0;
      continue;
    }
    if (scale === null) scale = (unit * (mag / 1000) / 65536) * (72 / 72.27);
    const c = ln[0];
    // I file aperti dopo la prima pagina (tipico di \include) sono dichiarati in mezzo al contenuto.
    if (c === 'I' && addInput(ln)) continue;
    if (c === '{') {
      const n = parseInt(ln.slice(1), 10);
      cur = Number.isFinite(n) ? (pages.get(n) || (pages.set(n, newPage()), pages.get(n))) : null;
      stack = [];
      continue;
    }
    if (c === '}') { cur = null; stack = []; continue; }
    if (c === ']' || c === ')') { stack.pop(); continue; }
    if (!cur) continue;
    if (!'[(vhxkg$'.includes(c)) continue; // '!', 'Postamble:', 'Count:' ...

    // body: tag,line[,col]:x,y[:W,H,D | :W]
    const parts = ln.slice(1).split(':');
    const head = parts[0].split(',');
    const tag = parseInt(head[0], 10);
    const line = parseInt(head[1], 10);
    const open = c === '[' || c === '(';
    if (!Number.isFinite(tag) || !Number.isFinite(line) || !inputs.has(tag)) {
      if (open) stack.push({ type: c === '[' ? T_VBOX : T_HBOX, h: 0, d: 0 });
      continue;
    }
    const xy = (parts[1] || '').split(',');
    const x = num(xy[0], 'x'), y = num(xy[1], 'y');
    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      if (open) stack.push({ type: c === '[' ? T_VBOX : T_HBOX, h: 0, d: 0 });
      continue;
    }
    last.x = x; last.y = y;
    let w = 0, h = 0, d = 0;
    const isBox = open || c === 'v' || c === 'h';
    const wh = (parts[2] || '').split(',');
    if (isBox) {
      w = num(wh[0], 'w'); h = num(wh[1], 'h'); d = num(wh[2], 'd');
      if (!Number.isFinite(w) || !Number.isFinite(h) || !Number.isFinite(d)) {
        if (open) stack.push({ type: c === '[' ? T_VBOX : T_HBOX, h: 0, d: 0 });
        continue;
      }
      last.w = w; last.h = h; last.d = d;
    } else {
      // inherit vertical extent from the enclosing hbox
      for (let k = stack.length - 1; k >= 0; k--) {
        if (stack[k].type === T_HBOX) { h = stack[k].h; d = stack[k].d; break; }
      }
      if (c === 'k') {
        const kw = num(wh[0], 'w');
        if (Number.isFinite(kw)) w = Math.abs(kw);
      }
    }
    const type = (c === '[' || c === 'v') ? T_VBOX : (c === '(' || c === 'h') ? T_HBOX : T_OTHER;
    if (open) stack.push({ type, h, d });

    cur.t.push(type);
    cur.tag.push(tag);
    cur.line.push(line);
    cur.x.push((x * scale) + (xOff * scale));
    cur.y.push((y * scale) + (yOff * scale));
    cur.w.push(w * scale);
    cur.h.push(h * scale);
    cur.d.push(d * scale);
  }
  return { inputs, pages, unit, mag, _fwd: new Map() };
}

async function loadSynctex(synctexPath, { baseDir } = {}) {
  let buf = await fs.promises.readFile(synctexPath);
  if ((buf.length > 2 && buf[0] === 0x1f && buf[1] === 0x8b) || /\.gz$/i.test(synctexPath)) {
    try { buf = zlib.gunzipSync(buf); } catch (e) { if (buf[0] === 0x1f) throw e; }
  }
  const base = baseDir || path.dirname(path.resolve(synctexPath));
  return parseSynctex(buf.toString('utf8'), base);
}

// Index of records of a given file: line -> [{page, i}] in page order.
function fileIndex(data, fileKey) {
  if (data._fwd.has(fileKey)) return data._fwd.get(fileKey);
  const tags = new Set();
  for (const [tag, inp] of data.inputs) if (inp.key === fileKey) tags.add(tag);
  const byLine = new Map();
  if (tags.size) {
    const nums = [...data.pages.keys()].sort((a, b) => a - b);
    for (const pn of nums) {
      const p = data.pages.get(pn);
      for (let i = 0; i < p.t.length; i++) {
        if (!tags.has(p.tag[i])) continue;
        let arr = byLine.get(p.line[i]);
        if (!arr) byLine.set(p.line[i], arr = []);
        arr.push({ page: pn, i });
      }
    }
  }
  data._fwd.set(fileKey, byLine);
  return byLine;
}

function forwardSearch(data, { file, line }) {
  if (!data || !file || !Number.isFinite(line)) return null;
  const byLine = fileIndex(data, cmpKey(path.resolve(file)));
  if (!byLine.size) return null;
  const order = [0];
  for (let k = 1; k <= 5; k++) order.push(k);
  for (let k = 1; k <= 5; k++) order.push(-k);
  for (const dl of order) {
    const recs = byLine.get(line + dl);
    if (!recs) continue;
    const page = recs[0].page; // first page (lowest) with records
    const p = data.pages.get(page);
    const onPage = recs.filter((r) => r.page === page);
    let use = onPage.filter((r) => p.t[r.i] === T_HBOX);
    if (!use.length) use = onPage;
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const { i } of use) {
      const top = p.y[i] - p.h[i], bot = p.y[i] + p.d[i];
      x0 = Math.min(x0, p.x[i]); x1 = Math.max(x1, p.x[i] + p.w[i]);
      y0 = Math.min(y0, top); y1 = Math.max(y1, bot);
    }
    return { page, x: x0, y: y0, width: Math.max(x1 - x0, MIN_FWD_WIDTH), height: y1 - y0 };
  }
  return null;
}

function inverseSearch(data, { page, x, y }) {
  if (!data) return null;
  const p = data.pages.get(page);
  if (!p || !p.t.length) return null;
  const known = (i) => data.inputs.has(p.tag[i]);
  const result = (i) => {
    const inp = data.inputs.get(p.tag[i]);
    return inp ? { file: inp.path, line: p.line[i] } : null;
  };

  // 1) Riga di testo cliccata: la hbox più piccola che contiene il punto (anche se il
  //    suo tag è un file interno: serve solo per la geometria della riga).
  let box = -1, bestArea = Infinity;
  for (let i = 0; i < p.t.length; i++) {
    if (p.t[i] !== T_HBOX) continue;
    const top = p.y[i] - p.h[i], bot = p.y[i] + p.d[i];
    if (x < p.x[i] || x > p.x[i] + p.w[i] || y < top || y > bot) continue;
    const area = p.w[i] * Math.max(p.h[i] + p.d[i], 0.01);
    if (area < bestArea) { bestArea = area; box = i; }
  }

  let baseline, x0, x1;
  if (box >= 0) {
    baseline = p.y[box]; x0 = p.x[box] - 1; x1 = p.x[box] + p.w[box] + 1;
  } else {
    // Clic fuori dal testo: record noto più vicino, poi la sua riga.
    let near = -1, bestDist = Infinity;
    for (let i = 0; i < p.t.length; i++) {
      if (!known(i) || p.t[i] === T_VBOX) continue;
      const top = p.y[i] - p.h[i], bot = p.y[i] + p.d[i];
      const dx = Math.max(p.x[i] - x, 0, x - (p.x[i] + p.w[i]));
      const dy = Math.max(top - y, 0, y - bot);
      const dist = dx * dx + 4 * dy * dy; // la distanza verticale pesa di più
      if (dist < bestDist) { bestDist = dist; near = i; }
    }
    if (near < 0) return null;
    baseline = p.y[near]; x0 = -Infinity; x1 = Infinity;
  }

  // 2) Le hbox delle righe di un paragrafo portano il numero di riga in cui il paragrafo
  //    FINISCE. I record interni (glue, kern, math, x) hanno invece la riga sorgente vera:
  //    prendiamo quello sulla stessa linea di base più vicino a sinistra del punto.
  let left = -1, right = -1;
  for (let i = 0; i < p.t.length; i++) {
    if (!known(i) || p.t[i] === T_VBOX) continue;
    if (Math.abs(p.y[i] - baseline) > 0.6 || p.x[i] < x0 || p.x[i] > x1) continue;
    const prefer = (a) => a < 0 || (p.t[i] !== T_HBOX && p.t[a] === T_HBOX);
    if (p.x[i] <= x) {
      if (left < 0 || p.x[i] > p.x[left] || (p.x[i] === p.x[left] && prefer(left))) left = i;
    } else if (right < 0 || p.x[i] < p.x[right] || (p.x[i] === p.x[right] && prefer(right))) {
      right = i;
    }
  }
  // Lo spazio (glue) DOPO una parola nasce dalla stessa riga sorgente della parola,
  // quello prima può venire dalla riga precedente: preferiamo il record a destra,
  // tranne quando ha il tag di fine paragrafo della hbox (rightskip/parfillskip).
  let pick;
  const boxLine = box >= 0 ? p.line[box] : null;
  if (right >= 0 && p.t[right] !== T_HBOX && (left < 0 || p.line[right] !== boxLine)) pick = right;
  else pick = left >= 0 ? left : right;
  if (pick < 0) pick = box >= 0 && known(box) ? box : -1;
  if (pick < 0) return null;
  // Alternative (file, riga) presenti sulla stessa riga di testo, ordinate per distanza
  // orizzontale dal clic: servono a refineWithWord quando la parola non è nel file scelto.
  const seen = new Set();
  const alts = [];
  const cands = [];
  for (let i = 0; i < p.t.length; i++) {
    if (!known(i) || p.t[i] === T_VBOX || Math.abs(p.y[i] - baseline) > 0.6) continue;
    cands.push(i);
  }
  cands.sort((a, b) => Math.abs(p.x[a] - x) - Math.abs(p.x[b] - x));
  for (const i of cands) {
    const k = p.tag[i] + ':' + p.line[i];
    if (seen.has(k)) continue;
    seen.add(k);
    alts.push(result(i));
  }
  return { ...result(pick), alternatives: alts };
}

/**
 * Affina il risultato di inverseSearch usando la parola cliccata nel PDF.
 * Con XeTeX/Tectonic i numeri di riga dei record "ritardano" di una parola ai confini
 * tra righe sorgente, e a inizio riga PDF portano la riga di fine paragrafo: cerchiamo la
 * parola nelle righe vicine e scegliamo l'occorrenza più vicina a quella suggerita.
 * @param {string[]} lines righe del file sorgente
 * @param {number} line riga suggerita da SyncTeX (1-based)
 * @param {string} word parola sotto il clic (anche spezzata dalla sillabazione)
 * @returns {{line:number, column:number|null}}
 */
function refineWithWord(lines, line, word, window = 8) {
  const clean = String(word || '').replace(/[-­]+$/, '').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
  if (clean.length < 2 || !Array.isArray(lines)) return { line, column: null };
  const esc = clean.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // Parola intera se possibile, altrimenti come prefisso (parola sillabata a fine riga).
  const reWhole = new RegExp(`(?<![\\p{L}\\p{N}])${esc}(?![\\p{L}\\p{N}])`, 'u');
  const rePrefix = new RegExp(`(?<![\\p{L}\\p{N}\\\\])${esc}`, 'u');
  for (const re of [reWhole, rePrefix]) {
    let best = null;
    for (let d = 0; d <= window; d++) {
      for (const cand of d === 0 ? [line] : [line - d, line + d]) {
        if (cand < 1 || cand > lines.length) continue;
        const text = lines[cand - 1].replace(/(^|[^\\])%.*$/, '$1'); // ignora i commenti
        const m = re.exec(text);
        if (m) { best = { line: cand, column: m.index + 1 }; break; }
      }
      if (best) return best;
    }
  }
  return { line, column: null };
}

module.exports = { loadSynctex, forwardSearch, inverseSearch, refineWithWord, parseSynctex };
