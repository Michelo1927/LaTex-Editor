// Line diff (Myers) -> [{ type: 'same'|'add'|'del', text, aLine, bLine }]
const MAX_D = 3000;

function toLines(text) {
  if (text == null || text === '') return [];
  const lines = String(text).split(/\r?\n/);
  if (lines[lines.length - 1] === '') lines.pop();
  return lines;
}

// Returns edit script as array of ['=', ai, bi] / ['-', ai] / ['+', bi] or null if too large.
function myers(a, b) {
  const n = a.length;
  const m = b.length;
  const max = Math.min(n + m, MAX_D);
  const size = 2 * max + 3;
  const off = max + 1;
  const v = new Int32Array(size);
  const trace = [];
  let found = -1;
  for (let d = 0; d <= max; d++) {
    // snapshot range [-d-1, d+1]
    trace.push(v.slice(off - d - 1, off + d + 2));
    for (let k = -d; k <= d; k += 2) {
      let x;
      if (k === -d || (k !== d && v[off + k - 1] < v[off + k + 1])) x = v[off + k + 1];
      else x = v[off + k - 1] + 1;
      let y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    if (found >= 0) break;
  }
  if (found < 0) return null;
  const ops = [];
  let x = n;
  let y = m;
  for (let d = found; d >= 0; d--) {
    const t = trace[d];
    const get = (k) => t[k + d + 1];
    const k = x - y;
    let prevK;
    if (k === -d || (k !== d && get(k - 1) < get(k + 1))) prevK = k + 1;
    else prevK = k - 1;
    const prevX = get(prevK);
    const prevY = prevX - prevK;
    while (x > prevX && y > prevY) {
      ops.push(['=', x - 1, y - 1]);
      x--; y--;
    }
    if (d > 0) {
      if (x === prevX) ops.push(['+', y - 1]);
      else ops.push(['-', x - 1]);
    }
    x = prevX; y = prevY;
  }
  return ops.reverse();
}

/** Modifica minima { from, to, insert } che trasforma a in b (prefisso e suffisso comuni esclusi); null se uguali. */
export function minimalChange(a, b) {
  if (a === b) return null;
  const max = Math.min(a.length, b.length);
  let from = 0;
  while (from < max && a.charCodeAt(from) === b.charCodeAt(from)) from++;
  let end = 0;
  while (end < max - from && a.charCodeAt(a.length - 1 - end) === b.charCodeAt(b.length - 1 - end)) end++;
  return { from, to: a.length - end, insert: b.slice(from, b.length - end) };
}

const LINES = /[^\n]*\n|[^\n]+$/g;
const WORDS = /[\p{L}\p{N}]+|[^]/gu;

/**
 * Modifiche { from, to, insert } che trasformano a in b, le più piccole possibili: prima per righe, poi per parole
 * dentro le righe diverse. Così chi le combina con altre (rebase.js) non tocca il testo rimasto uguale in mezzo.
 */
export function changesBetween(a, b, levels = [LINES, WORDS]) {
  if (a === b) return [];
  const [level, ...finer] = levels;
  const pa = level && (a.match(level) || []);
  const pb = level && (b.match(level) || []);
  const ops = level && myers(pa, pb);
  if (!ops) return [minimalChange(a, b)];
  const out = [];
  let at = 0; // posizione in a
  let del = '';
  let ins = '';
  const flush = () => {
    const start = at - del.length;
    for (const c of changesBetween(del, ins, finer)) out.push({ from: start + c.from, to: start + c.to, insert: c.insert });
    del = ins = '';
  };
  for (const [op, i] of ops) {
    if (op === '=') { flush(); at += pa[i].length; }
    else if (op === '-') { del += pa[i]; at += pa[i].length; }
    else ins += pb[i];
  }
  flush();
  return out;
}

export function diffLines(aText, bText) {
  const a = toLines(aText);
  const b = toLines(bText);
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) { endA--; endB--; }

  const out = [];
  for (let i = 0; i < start; i++) out.push({ type: 'same', text: a[i], aLine: i + 1, bLine: i + 1 });

  const ma = a.slice(start, endA);
  const mb = b.slice(start, endB);
  let ops = null;
  if (ma.length && mb.length) ops = myers(ma, mb);
  if (ops) {
    // Group so deletions precede additions within a change block.
    let dels = [];
    let adds = [];
    const flush = () => {
      for (const i of dels) out.push({ type: 'del', text: ma[i], aLine: start + i + 1, bLine: null });
      for (const j of adds) out.push({ type: 'add', text: mb[j], aLine: null, bLine: start + j + 1 });
      dels = []; adds = [];
    };
    for (const op of ops) {
      if (op[0] === '=') {
        flush();
        out.push({ type: 'same', text: ma[op[1]], aLine: start + op[1] + 1, bLine: start + op[2] + 1 });
      } else if (op[0] === '-') dels.push(op[1]);
      else adds.push(op[1]);
    }
    flush();
  } else {
    // one side empty, or diff too large: plain replace
    for (let i = 0; i < ma.length; i++) out.push({ type: 'del', text: ma[i], aLine: start + i + 1, bLine: null });
    for (let j = 0; j < mb.length; j++) out.push({ type: 'add', text: mb[j], aLine: null, bLine: start + j + 1 });
  }

  for (let i = endA; i < a.length; i++) {
    out.push({ type: 'same', text: a[i], aLine: i + 1, bLine: endB + (i - endA) + 1 });
  }
  return out;
}
