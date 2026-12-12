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
