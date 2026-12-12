// Collapsible document outline ("Struttura") panel.

const STYLE_ID = 'outlinepanel-style';
const CSS = `
.op-root { height: 100%; overflow: auto; background: var(--panel); color: var(--text); font-size: 13px; user-select: none; }
.op-empty { padding: 12px; color: var(--text-dim); font-style: italic; }
.op-row { display: flex; align-items: center; gap: 4px; height: 26px; box-sizing: border-box; padding-right: 8px;
  border-left: 2px solid transparent; cursor: pointer; white-space: nowrap; }
.op-row:hover { background: var(--hover); }
.op-row.op-active { background: var(--selected); border-left-color: var(--accent); }
.op-toggle { flex: 0 0 14px; width: 14px; text-align: center; font-size: 9px; color: var(--text-dim); }
.op-title { flex: 0 1 auto; overflow: hidden; text-overflow: ellipsis; }
.op-row.op-part > .op-title, .op-row.op-chapter > .op-title { font-weight: 600; }
.op-row.op-paragraph > .op-title { color: var(--text-dim); }
.op-file { flex: 0 0 auto; margin-left: auto; padding-left: 8px; font-size: 11px; color: var(--text-dim);
  overflow: hidden; text-overflow: ellipsis; max-width: 40%; }
`;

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
    const add = (nodes, depth) => {
      for (const n of nodes) {
        const hasKids = (n.children || []).length > 0;
        const closed = this.collapsed.has(this._key(n));
        const row = document.createElement('div');
        row.className = `op-row op-${n.kind}`;
        row.style.paddingLeft = `${6 + depth * 14}px`;
        row.title = `${n.title} (${n.file}:${n.line})`;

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

        const t = document.createElement('span');
        t.className = 'op-title';
        t.textContent = n.title || '(senza titolo)';
        row.appendChild(t);

        if (this.mainFile && n.file !== this.mainFile) {
          const f = document.createElement('span');
          f.className = 'op-file';
          f.textContent = n.file.split('/').pop();
          row.appendChild(f);
        }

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
