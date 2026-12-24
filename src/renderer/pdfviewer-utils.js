// Pure helpers for the PDF viewer (no DOM, no pdf.js: safe to import from node tests).

export const MIN_SCALE = 0.25;
export const MAX_SCALE = 5;
export const ZOOM_STEP = 1.15;

export function clampScale(s) {
  if (!Number.isFinite(s)) return 1;
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, s));
}

// Offset (CSS px) inside a rendered page -> PDF points, origin top-left (rotation 0).
export function clientToPdfPoint(offsetX, offsetY, scale) {
  const s = scale > 0 ? scale : 1;
  return { x: offsetX / s, y: offsetY / s };
}

// PDF points rect (origin top-left) -> CSS px rect inside the page element.
export function pdfRectToCss({ x, y, width, height }, scale) {
  return {
    left: x * scale,
    top: y * scale,
    width: Math.max(width * scale, 4),
    height: Math.max(height * scale, 4),
  };
}

// Cumulative top offsets of stacked pages. heights in CSS px.
export function computeTops(heights, padding, gap) {
  const tops = new Array(heights.length);
  let y = padding;
  for (let i = 0; i < heights.length; i++) {
    tops[i] = y;
    y += heights[i] + gap;
  }
  return { tops, total: y - gap + padding };
}

// Index of the page containing y (or the closest one). tops ascending, heights parallel.
export function pageIndexAt(tops, heights, y) {
  if (!tops.length) return -1;
  let lo = 0;
  let hi = tops.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (tops[mid] <= y) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

// Parola sotto il punto (x, y in punti PDF, origine in alto a sinistra) fra gli item
// restituiti da page.getTextContent(). Solo testo orizzontale; la posizione del carattere
// è stimata in proporzione alla larghezza dell'item. Restituisce null se non trova nulla.
export function wordAtPoint(items, pageHeight, x, y) {
  let best = null;
  let bestDist = Infinity;
  for (const it of items || []) {
    if (!it || !it.str || !it.transform || !(it.width > 0)) continue;
    const [, , c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || it.height || 10;
    const base = pageHeight - f;
    const top = base - size * 0.85;
    const bot = base + size * 0.3;
    const dx = Math.max(e - x, 0, x - (e + it.width));
    const dy = Math.max(top - y, 0, y - bot);
    const dist = dx * dx + 4 * dy * dy;
    if (dist < bestDist) { bestDist = dist; best = it; }
  }
  if (!best || bestDist > 400) return null; // oltre ~20pt dal testo
  const str = best.str;
  const rel = (x - best.transform[4]) / best.width;
  let idx = Math.min(str.length - 1, Math.max(0, Math.floor(rel * str.length)));
  const isW = (ch) => /[\p{L}\p{N}\-­]/u.test(ch);
  if (!isW(str[idx])) {
    // clic su uno spazio: la parola più vicina
    let l = idx, r = idx;
    while (l > 0 && !isW(str[l])) l--;
    while (r < str.length - 1 && !isW(str[r])) r++;
    idx = isW(str[r]) && (r - idx <= idx - l || !isW(str[l])) ? r : l;
    if (!isW(str[idx])) return null;
  }
  let s = idx, t = idx;
  while (s > 0 && isW(str[s - 1])) s--;
  while (t < str.length - 1 && isW(str[t + 1])) t++;
  return str.slice(s, t + 1);
}

// Rettangolo [x1,y1,x2,y2] già in coordinate viewport (scala 1, origine in alto a sinistra)
// -> percentuali della pagina, indipendenti dallo zoom. Restituisce null se degenere.
export function rectToPercent(rect, pageW, pageH) {
  if (!Array.isArray(rect) || rect.length < 4 || !(pageW > 0) || !(pageH > 0)) return null;
  const left = Math.min(rect[0], rect[2]);
  const top = Math.min(rect[1], rect[3]);
  const w = Math.abs(rect[2] - rect[0]);
  const h = Math.abs(rect[3] - rect[1]);
  if (!(w > 0) || !(h > 0)) return null;
  return {
    left: (100 * left) / pageW,
    top: (100 * top) / pageH,
    width: (100 * w) / pageW,
    height: (100 * h) / pageH,
  };
}

// Destinazione esplicita PDF ([ref, {name}, ...], coordinate con origine in basso a sinistra)
// -> punto di arrivo in punti PDF con origine in alto a sinistra: { x, y } (null se non indicato).
export function destTarget(dest, pageHeight) {
  const num = (v) => (typeof v === 'number' && Number.isFinite(v) ? v : null);
  const name = dest && dest[1] && dest[1].name;
  let left = null;
  let top = null;
  if (name === 'XYZ') {
    left = num(dest[2]);
    top = num(dest[3]);
  } else if (name === 'FitH' || name === 'FitBH') {
    top = num(dest[2]);
  } else if (name === 'FitR') {
    left = num(dest[2]);
    top = num(dest[5]);
  }
  return { x: left, y: top == null ? null : Math.max(0, pageHeight - top) };
}

// ---- ricerca nel testo del PDF ----

// Testo di una pagina dagli item di getTextContent(): concatena le stringhe e va a capo
// (spazio logico) dove pdf.js segnala fine riga. starts[k] = offset dell'item k (-1 se vuoto).
export function buildPageText(items) {
  let str = '';
  const starts = [];
  for (const it of items || []) {
    if (!it || typeof it.str !== 'string') { starts.push(-1); continue; }
    starts.push(str.length);
    str += it.str;
    if (it.hasEOL) str += '\n';
  }
  return { str, starts };
}

// Normalizza per la ricerca: niente accenti (NFKD + rimozione dei segni diacritici, che scompone
// anche le legature tipo "ﬁ"), spazi consecutivi ridotti a uno, minuscole se !caseSensitive.
// I trattini sillabici di fine riga ("esem-\npio") vengono saltati. start[i]/end[i] = intervallo
// del carattere originale da cui deriva il carattere i del testo normalizzato.
export function foldText(str, caseSensitive = false) {
  let text = '';
  const start = [];
  const end = [];
  const s = String(str ?? '');
  let i = 0;
  while (i < s.length) {
    const cp = s.codePointAt(i);
    const ch = String.fromCodePoint(cp);
    const j = i + ch.length;
    if (/\s/u.test(ch)) {
      if (text && text[text.length - 1] !== ' ') {
        text += ' ';
        start.push(i);
        end.push(j);
      }
    } else if (ch === '\u00AD') {
      // trattino morbido: invisibile
    } else if (ch === '-' && s[j] === '\n' && /\p{L}/u.test(s[i - 1] || '') && /\p{L}/u.test(s[j + 1] || '')) {
      i = j + 1; // a capo con sillabazione: unisce le due metà della parola
      continue;
    } else {
      let n = ch.normalize('NFKD').replace(/\p{M}/gu, '');
      if (!caseSensitive) n = n.toLowerCase();
      for (let k = 0; k < n.length; k++) {
        text += n[k];
        start.push(i);
        end.push(j);
      }
    }
    i = j;
  }
  return { text, start, end };
}

// Occorrenze (non sovrapposte) di query nel testo normalizzato: [[da, a), ...] in indici
// del testo originale. folded = foldText(testo), query già normalizzata con foldText.
export function findMatches(folded, query) {
  const out = [];
  if (!query) return out;
  const t = folded.text;
  let pos = t.indexOf(query);
  while (pos !== -1) {
    const last = pos + query.length - 1;
    out.push([folded.start[pos], folded.end[last]]);
    pos = t.indexOf(query, pos + query.length);
  }
  return out;
}

// Rettangoli (punti PDF, origine in alto a sinistra) che coprono l'intervallo [from, to) del
// testo di pagina costruito da buildPageText. measure(testo, item) stima la larghezza relativa
// di un pezzo di stringa (default: numero di caratteri). Solo testo orizzontale.
export function rangeRects(items, starts, pageHeight, from, to, measure = (s) => s.length) {
  const rects = [];
  for (let k = 0; k < (items || []).length; k++) {
    const it = items[k];
    const s0 = starts[k];
    if (s0 < 0 || !it || !it.str || !it.transform) continue;
    const s1 = s0 + it.str.length;
    if (s1 <= from || s0 >= to) continue;
    const a = Math.max(from, s0) - s0;
    const b = Math.min(to, s1) - s0;
    const [, , c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || it.height || 10;
    const total = measure(it.str, it) || it.str.length || 1;
    const w = it.width > 0 ? it.width : size * 0.5 * it.str.length;
    const x0 = e + (w * measure(it.str.slice(0, a), it)) / total;
    const x1 = e + (w * measure(it.str.slice(0, b), it)) / total;
    rects.push({ x: x0, y: pageHeight - f - size * 0.82, width: Math.max(x1 - x0, 1), height: size * 1.06 });
  }
  return rects;
}

/**
 * Indice del rettangolo ({left, top, right, bottom}) più vicino al punto, -1 se non ce ne sono.
 * La distanza verticale pesa di più: da un margine si sceglie la riga alla stessa altezza.
 */
export function nearestRect(rects, x, y) {
  let best = -1;
  let bestD = Infinity;
  for (let i = 0; i < rects.length; i++) {
    const r = rects[i];
    const dx = x < r.left ? r.left - x : x > r.right ? x - r.right : 0;
    const dy = y < r.top ? r.top - y : y > r.bottom ? y - r.bottom : 0;
    const d = dy * 4 + dx;
    if (d < bestD) {
      bestD = d;
      best = i;
    }
  }
  return best;
}

// ---- immagini della pagina ----

const mul = (m, n) => [
  m[0] * n[0] + m[2] * n[1], m[1] * n[0] + m[3] * n[1],
  m[0] * n[2] + m[2] * n[3], m[1] * n[2] + m[3] * n[3],
  m[0] * n[4] + m[2] * n[5] + m[4], m[1] * n[4] + m[3] * n[5] + m[5],
];
// Angoli del rettangolo [x0,y0,x1,y1] trasformati da m, e riquadro che contiene dei punti.
const corners = (m, [x0, y0, x1, y1]) => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]]
  .flatMap(([x, y]) => [m[0] * x + m[2] * y + m[4], m[1] * x + m[3] * y + m[5]]);
const bounds = (q) => [
  Math.min(q[0], q[2], q[4], q[6]), Math.min(q[1], q[3], q[5], q[7]),
  Math.max(q[0], q[2], q[4], q[6]), Math.max(q[1], q[3], q[5], q[7]),
];
const intersect = (a, b) => [Math.max(a[0], b[0]), Math.max(a[1], b[1]), Math.min(a[2], b[2]), Math.min(a[3], b[3])];

/**
 * Dove sono le immagini (foto, grafici PNG…) in una pagina, dalla lista dei comandi di pdf.js.
 * `recordImages` di pdf.js non basta: salta le immagini ripetute e sbaglia posizione dentro i
 * gruppi di trasparenza. Le maschere a un colore (paintImageMask*) contano come testo.
 * @param {{fnArray:number[], argsArray:any[]}} ops lista dei comandi
 * @param {object} OPS codici dei comandi (pdfjsLib.OPS)
 * @param {{transform:number[], width:number, height:number}} viewport
 * @returns {{quad:number[], box:number[]}[]} quadrilatero dell'immagine e parte visibile
 *   (riquadro già ritagliato), in frazioni della pagina con origine in alto a sinistra
 */
export function imageRegions({ fnArray, argsArray }, OPS, { transform, width, height }) {
  const base = mul([1 / width, 0, 0, 1 / height, 0, 0], transform);
  const out = [];
  const stack = [];
  let ctm = base;
  let clip = [0, 0, 1, 1];
  let pendingClip = false;
  let smask = 0; // dentro la definizione di una maschera di trasparenza: non si vede
  const save = () => stack.push({ ctm, clip });
  const restore = () => { if (stack.length) ({ ctm, clip } = stack.pop()); };
  const clipTo = (m, rect) => { clip = intersect(clip, bounds(corners(m, rect))); };
  const add = (m) => {
    if (smask) return;
    const quad = corners(m, [0, 0, 1, 1]);
    const box = intersect(clip, bounds(quad));
    if (box[2] > box[0] && box[3] > box[1]) out.push({ quad, box });
  };
  const groups = [];
  for (let i = 0; i < fnArray.length; i++) {
    const a = argsArray[i];
    switch (fnArray[i]) {
      case OPS.save: save(); break;
      case OPS.restore: restore(); break;
      case OPS.transform: ctm = mul(ctm, a); break;
      case OPS.clip:
      case OPS.eoClip: pendingClip = true; break;
      case OPS.constructPath:
        if (pendingClip && a[2]) clipTo(ctm, a[2]);
        pendingClip = false;
        break;
      case OPS.paintFormXObjectBegin:
        save();
        if (a[0]) ctm = mul(ctm, a[0]);
        if (a[1]) clipTo(ctm, a[1]);
        break;
      case OPS.paintFormXObjectEnd: restore(); break;
      case OPS.beginGroup: {
        const g = a[0];
        save();
        groups.push(!!g.smask);
        if (g.smask) smask++;
        // La matrice del gruppo la applica il paintFormXObjectBegin che segue.
        if (g.bbox) clipTo(g.matrix ? mul(ctm, g.matrix) : ctm, g.bbox);
        break;
      }
      case OPS.endGroup:
        if (groups.pop()) smask--;
        restore();
        break;
      case OPS.beginAnnotation: // [id, rect, transform, matrix, …]: riparte dalla pagina
        save();
        clip = [0, 0, 1, 1];
        ctm = mul(mul(base, a[2]), a[3]);
        break;
      case OPS.endAnnotation: restore(); break;
      case OPS.paintImageXObject:
      case OPS.paintInlineImageXObject: add(ctm); break;
      case OPS.paintImageXObjectRepeat: // [id, scaleX, scaleY, [x, y, x, y, …]]
        for (let k = 0; k < a[3].length; k += 2) add(mul(ctm, [a[1], 0, 0, a[2], a[3][k], a[3][k + 1]]));
        break;
      case OPS.paintInlineImageXObjectGroup:
        for (const e of a[1]) add(mul(ctm, e.transform));
        break;
      default:
    }
  }
  return out;
}
