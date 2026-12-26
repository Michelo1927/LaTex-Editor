// Collapsible document outline ("Struttura") panel.

const STYLE_ID = 'outlinepanel-style';
const INDENT = 16; // px per livello
const CSS = `
.op-root { height: 100%; overflow: auto; background: var(--panel); color: var(--text); font-size: 13px; user-select: none;
  padding-bottom: 8px; box-sizing: border-box; }
.op-empty { padding: 12px; color: var(--text-dim); font-style: italic; }
.op-row { display: flex; align-items: center; gap: 4px; height: 26px; box-sizing: border-box; padding-right: 8px;
  border-left: 3px solid transparent; cursor: pointer; white-space: nowrap; background-repeat: no-repeat; }
.op-row:hover { background-color: var(--hover); }
.op-row.op-active { background-color: var(--selected); border-left-color: var(--accent); }
/* Primo livello: più evidente e separato dal blocco precedente da una linea. */
.op-row.op-d0 { height: 32px; font-weight: 600; font-size: 13.5px; }
.op-row.op-d0.op-sep { border-top: 1px solid var(--border); margin-top: 4px; }
.op-row.op-d1 { font-size: 13px; }
.op-row.op-d2, .op-row.op-deep { font-size: 12.5px; color: var(--text-dim); height: 24px; }
.op-row.op-part { text-transform: uppercase; letter-spacing: 0.04em; font-size: 12px; color: var(--accent-text); }
.op-toggle { flex: 0 0 14px; width: 14px; text-align: center; font-size: 9px; color: var(--text-dim); }
.op-num { flex: 0 0 auto; min-width: 1.6em; color: var(--text-dim); font-variant-numeric: tabular-nums; font-weight: 600; }
.op-row.op-d0 > .op-num { color: var(--accent-text); }
.op-row.op-starred > .op-title { font-style: italic; }
.op-title { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; }
/* Il nome del file usa solo lo spazio che il titolo lascia libero. */
.op-file { flex: 1 1 0; min-width: 0; text-align: right; padding-left: 8px; font-size: 11px; font-weight: 400; color: var(--text-dim);
  overflow: hidden; text-overflow: ellipsis; }
`;

const ROMAN = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
function roman(n) {
  let s = '';
  for (const [v, r] of ROMAN) while (n >= v) { s += r; n -= v; }
  return s;
}

/**
 * Numerazione delle sezioni come la fa LaTeX con le impostazioni predefinite:
 * le sezioni con asterisco non sono numerate; con i capitoli (book/report) si numera fino a
 * \subsection, senza (article) fino a \subsubsection; \paragraph non è numerato.
 * Non tiene conto di \appendix né di secnumdepth personalizzati.
 * Restituisce una Map nodo → numero (stringa); i nodi senza numero non compaiono.
 */
export function sectionNumbers(outline) {
  const flat = [];
  const walk = (nodes) => { for (const n of nodes || []) { flat.push(n); walk(n.children); } };
  walk(outline);
  const hasChapters = flat.some((n) => n.kind === 'chapter');
  const numbered = hasChapters
    ? ['part', 'chapter', 'section', 'subsection']
    : ['part', 'section', 'subsection', 'subsubsection'];
  const order = ['chapter', 'section', 'subsection', 'subsubsection'];
  const c = { part: 0, chapter: 0, section: 0, subsection: 0, subsubsection: 0 };
  const out = new Map();
  for (const n of flat) {
    if (n.starred || !numbered.includes(n.kind)) continue;
    c[n.kind]++;
    if (n.kind === 'part') { out.set(n, roman(c.part)); continue; }
    for (const k of order.slice(order.indexOf(n.kind) + 1)) c[k] = 0;
    const chain = order.slice(hasChapters ? 0 : 1, order.indexOf(n.kind) + 1);
    out.set(n, chain.map((k) => c[k]).join('.'));
  }
  return out;
}

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

export class OutlinePanel {
  constructor(container, { onSelect, mainFile } = {}) {
    injectStyle();
    this.onSelect = onSelect || (() => {});
    this.mainFile = mainFile || null;
    this.outline = [];
    this.collapsed = new Set(); // node keys
    this.active = null; // { file, line }
    this.rowOf = new Map(); // node -> element
    this.root = document.createElement('div');
    this.root.className = 'op-root';
    container.appendChild(this.root);
  }

  setMainFile(file) {
    this.mainFile = file;
  }

  render(outline, mainFile) {
    if (mainFile) this.mainFile = mainFile;
    this.outline = outline || [];
    this._index();
    this._draw();
  }

  _key(node) {
    return `${node.file}|${node.line}|${node.title}`;
  }

  _index() {
    this.flat = [];
    this.parent = new Map();
    const walk = (nodes, parent) => {
      for (const n of nodes) {
        this.flat.push(n);
        this.parent.set(n, parent);
        walk(n.children || [], n);
      }
    };
    walk(this.outline, null);
    this.numbers = sectionNumbers(this.outline);
    if (!this.mainFile && this.flat.length) this.mainFile = this.flat[0].file;
  }

  _draw() {
    this.root.textContent = '';
    this.rowOf.clear();
    if (!this.flat.length) {
      const e = document.createElement('div');
      e.className = 'op-empty';
      e.textContent = 'Nessuna sezione';
      this.root.appendChild(e);
      return;
    }
    let first = true;
    let lastFile = this.mainFile; // il nome del file si scrive solo quando cambia
    const add = (nodes, depth) => {
      for (const n of nodes) {
        const hasKids = (n.children || []).length > 0;
        const closed = this.collapsed.has(this._key(n));
        const num = this.numbers.get(n);
        const row = document.createElement('div');
        row.className = `op-row op-${n.kind} ${depth <= 2 ? 'op-d' + depth : 'op-deep'}`;
        if (depth === 0 && !first) row.classList.add('op-sep');
        if (n.starred) row.classList.add('op-starred');
        first = false;
        row.style.paddingLeft = `${4 + depth * INDENT}px`;
        // Linee guida verticali: una per ogni livello antenato, mostrano cosa sta dentro cosa.
        if (depth > 0) {
          const xs = Array.from({ length: depth }, (_, k) => 4 + k * INDENT + 6);
          row.style.backgroundImage = xs.map(() => 'linear-gradient(var(--border), var(--border))').join(', ');
          row.style.backgroundSize = xs.map(() => '1px 100%').join(', ');
          row.style.backgroundPosition = xs.map((x) => `${x}px 0`).join(', ');
        }
        row.title = `${num ? num + ' ' : ''}${n.title} (${n.file}:${n.line})`;

        const tg = document.createElement('span');
        tg.className = 'op-toggle';
        tg.textContent = hasKids ? (closed ? '▶' : '▼') : '';
        if (hasKids) {
          tg.addEventListener('click', (ev) => {
            ev.stopPropagation();
            const k = this._key(n);
            if (this.collapsed.has(k)) this.collapsed.delete(k);
            else this.collapsed.add(k);
            this._draw();
          });
        }
        row.appendChild(tg);

        if (num) {
          const nm = document.createElement('span');
          nm.className = 'op-num';
          nm.textContent = num;
          row.appendChild(nm);
        }

        const t = document.createElement('span');
        t.className = 'op-title';
        t.textContent = n.title || '(senza titolo)';
        row.appendChild(t);

        if (this.mainFile && n.file !== this.mainFile && n.file !== lastFile) {
          const f = document.createElement('span');
          f.className = 'op-file';
          f.textContent = n.file.split('/').pop();
          row.appendChild(f);
        }
        lastFile = n.file;

        row.addEventListener('click', () => this.onSelect(n.file, n.line));
        this.root.appendChild(row);
        this.rowOf.set(n, row);
        if (hasKids && !closed) add(n.children, depth + 1);
      }
    };
    add(this.outline, 0);
    this._markActive(false);
  }

  /** Highlight the section containing the cursor (file, 1-based line). */
  setActive(file, line) {
    this.active = file == null ? null : { file, line };
    this._markActive(true);
  }

  _markActive(scroll) {
    for (const el of this.rowOf.values()) el.classList.remove('op-active');
    if (!this.active || !this.flat) return;
    let best = null;
    for (const n of this.flat) {
      if (n.file === this.active.file && n.line <= this.active.line && (!best || n.line >= best.line)) best = n;
    }
    if (!best) return;
    // If hidden inside a collapsed branch, highlight the top-most collapsed ancestor.
    let target = best;
    for (let p = this.parent.get(best); p; p = this.parent.get(p)) {
      if (this.collapsed.has(this._key(p))) target = p;
    }
    const el = this.rowOf.get(target);
    if (!el) return;
    el.classList.add('op-active');
    if (scroll && el.scrollIntoView) el.scrollIntoView({ block: 'nearest' });
  }
}
