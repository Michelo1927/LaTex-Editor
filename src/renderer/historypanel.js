import { diffLines } from './diff.js';

const STYLE_ID = 'historypanel-style';
const CSS = `
.hp-root { display: flex; flex-direction: column; width: 100%; height: 100%; min-height: 0; background: var(--panel); color: var(--text); font-size: 13px; }
.hp-top { display: flex; align-items: center; gap: 10px; flex-wrap: wrap; padding: 8px 12px; background: var(--panel-2); border-bottom: 1px solid var(--border); }
@media (max-width: 1000px) { .hp-top { gap: 6px; } .hp-top > button { padding: 4px 8px; } }
.hp-title { font-weight: 700; font-size: 14px; margin-right: 8px; }
.hp-spacer { flex: 1; }
.hp-seg { display: inline-flex; border: 1px solid var(--border); border-radius: var(--radius); overflow: hidden; }
.hp-seg button { border: 0; border-radius: 0; background: transparent; padding: 4px 10px; }
.hp-seg button.active { background: var(--accent-soft); color: var(--accent-text); font-weight: 600; }
.hp-lbl { color: var(--text-dim); }
.hp-root button { font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); padding: 4px 10px; cursor: pointer; }
.hp-root button:hover:not(:disabled) { background: var(--hover); }
.hp-root button:disabled { opacity: 0.5; cursor: default; }
.hp-root button.hp-danger { color: var(--error-text); }
.hp-label-edit { display: inline-flex; gap: 6px; align-items: center; }
.hp-label-edit input { font: inherit; color: var(--text); background: var(--panel); border: 1px solid var(--border); border-radius: var(--radius); padding: 4px 8px; width: 200px; }
.hp-body { display: flex; flex: 1; min-height: 0; }
.hp-list { width: 300px; flex-shrink: 0; overflow: auto; border-right: 1px solid var(--border); }
.hp-item { padding: 8px 12px; border-bottom: 1px solid var(--border); cursor: pointer; }
.hp-item:hover { background: var(--hover); }
.hp-item.selected { background: var(--selected); }
.hp-item-time { font-weight: 600; display: flex; align-items: center; gap: 6px; flex-wrap: wrap; }
.hp-chip { display: inline-block; padding: 1px 8px; border-radius: 10px; font-size: 11px; font-weight: 600; background: var(--accent-soft); color: var(--accent-text); }
.hp-mark { font-size: 11px; font-weight: 400; color: var(--text-dim); }
.hp-item-sum { margin-top: 2px; font-size: 12px; color: var(--text-dim); }
.hp-main { flex: 1; min-width: 0; display: flex; flex-direction: column; }
.hp-files { display: flex; flex-wrap: wrap; gap: 6px; padding: 8px 12px; border-bottom: 1px solid var(--border); min-height: 20px; }
.hp-files button.hp-file { border-radius: 12px; padding: 2px 10px; font-size: 12px; }
.hp-files button.hp-file.active { background: var(--accent-soft); color: var(--accent-text); border-color: var(--accent); }
.hp-file .hp-k { font-family: var(--font-mono); font-weight: 700; margin-right: 4px; }
.hp-k-add { color: var(--accent-text); } .hp-k-mod { color: var(--warning-text); } .hp-k-del { color: var(--error-text); }
.hp-diff { flex: 1; overflow: auto; font-family: var(--font-mono); font-size: 12.5px; line-height: 1.5; }
.hp-row { display: flex; }
.hp-num { flex: 0 0 52px; text-align: right; padding: 0 8px; color: var(--text-dim); user-select: none; border-right: 1px solid var(--border); box-sizing: border-box; }
.hp-sign { flex: 0 0 18px; text-align: center; color: var(--text-dim); user-select: none; }
/* Le righe vanno a capo: in LaTeX un paragrafo è spesso una riga sola, e la modifica resterebbe fuori dallo schermo. */
.hp-text { flex: 1; min-width: 0; padding-right: 12px; white-space: pre-wrap; overflow-wrap: anywhere; }
.hp-row.add { background: rgba(46, 160, 67, 0.2); }
.hp-row.del { background: rgba(248, 81, 73, 0.2); }
.hp-row.add .hp-sign { color: var(--accent-text); } .hp-row.del .hp-sign { color: var(--error-text); }
.hp-fold { padding: 2px 12px; text-align: center; color: var(--text-dim); background: var(--panel-2); cursor: pointer; border-top: 1px solid var(--border); border-bottom: 1px solid var(--border); font-family: inherit; }
.hp-fold:hover { background: var(--hover); }
.hp-empty { padding: 24px; color: var(--text-dim); text-align: center; }
`;

const MONTHS = ['gen', 'feb', 'mar', 'apr', 'mag', 'giu', 'lug', 'ago', 'set', 'ott', 'nov', 'dic'];
const pad2 = (n) => String(n).padStart(2, '0');

export function formatRelativeTime(time, now = Date.now()) {
  const d = new Date(time);
  const diffMin = Math.floor((now - time) / 60000);
  const hm = pad2(d.getHours()) + ':' + pad2(d.getMinutes());
  if (diffMin < 1) return 'adesso';
  if (diffMin < 60) return diffMin === 1 ? '1 minuto fa' : diffMin + ' minuti fa';
  const today = new Date(now);
  const startToday = new Date(today.getFullYear(), today.getMonth(), today.getDate()).getTime();
  if (time >= startToday) return 'oggi alle ' + hm;
  if (time >= startToday - 86400000) return 'ieri alle ' + hm;
  const year = d.getFullYear() !== today.getFullYear() ? ' ' + d.getFullYear() : '';
  return d.getDate() + ' ' + MONTHS[d.getMonth()] + year + ' alle ' + hm;
}

export function summarizeChanges(changed) {
  const parts = [];
  const add = (n, one, many) => { if (n) parts.push(n + ' ' + (n === 1 ? one : many)); };
  add(changed.modified.length, 'modificato', 'modificati');
  add(changed.added.length, 'aggiunto', 'aggiunti');
  add(changed.removed.length, 'rimosso', 'rimossi');
  return parts.length ? parts.join(', ') : 'nessuna modifica';
}

function h(tag, props, ...children) {
  const el = document.createElement(tag);
  if (props) {
    for (const [k, v] of Object.entries(props)) {
      if (k === 'class') el.className = v;
      else if (k === 'onclick') el.addEventListener('click', v);
      else if (v !== undefined && v !== null && v !== false) el.setAttribute(k, v === true ? '' : v);
    }
  }
  for (const c of children) if (c !== null && c !== undefined) el.append(c);
  return el;
}

const CONTEXT = 3;
const COLLAPSE_OVER = 6;

// Split diff rows into visible rows and collapsed runs.
function buildBlocks(rows) {
  const blocks = [];
  let i = 0;
  while (i < rows.length) {
    if (rows[i].type !== 'same') { blocks.push({ rows: [rows[i]] }); i++; continue; }
    let j = i;
    while (j < rows.length && rows[j].type === 'same') j++;
    const run = rows.slice(i, j);
    if (run.length > COLLAPSE_OVER) {
      const head = i > 0 ? CONTEXT : 0;
      const tail = j < rows.length ? CONTEXT : 0;
      if (head) blocks.push({ rows: run.slice(0, head) });
      blocks.push({ hidden: run.slice(head, run.length - tail) });
      if (tail) blocks.push({ rows: run.slice(run.length - tail) });
    } else {
      blocks.push({ rows: run });
    }
    i = j;
  }
  return blocks;
}

export class HistoryPanel {
  constructor(container, api) {
    this.container = container;
    this.api = api;
    this.versions = [];
    this.selectedId = null;
    this.selectedFile = null;
    this.mode = 'prev'; // 'prev' | 'current'
    this.editingLabel = false;
    this._token = 0;
    if (!document.getElementById(STYLE_ID)) {
      const style = document.createElement('style');
      style.id = STYLE_ID;
      style.textContent = CSS;
      document.head.appendChild(style);
    }
    this.root = h('div', { class: 'hp-root' });
    container.appendChild(this.root);
  }

  async refresh() {
    this.versions = (await this.api.list()) || [];
    if (!this.versions.some((v) => v.id === this.selectedId)) {
      this.selectedId = this.versions.length ? this.versions[0].id : null;
      this.selectedFile = null;
    }
    this.editingLabel = false;
    this._render();
    await this._renderDiff();
  }

  destroy() {
    this.root.remove();
  }

  get _selected() {
    return this.versions.find((v) => v.id === this.selectedId) || null;
  }

  _filesOf(v) {
    const c = v.changed;
    const list = [
      ...c.modified.map((rel) => ({ rel, kind: 'mod' })),
      ...c.added.map((rel) => ({ rel, kind: 'add' })),
      ...c.removed.map((rel) => ({ rel, kind: 'del' })),
    ];
    if (list.length) return list;
    return Object.keys(v.files).sort().map((rel) => ({ rel, kind: null }));
  }

  _render() {
    const v = this._selected;
    const root = this.root;
    root.textContent = '';

    // Il file scelto serve già alla barra in alto, per accendere «Ripristina questo file».
    const entries = v ? this._filesOf(v) : [];
    if (!entries.some((e) => e.rel === this.selectedFile)) this.selectedFile = entries.length ? entries[0].rel : null;

    // top bar
    const seg = h('div', { class: 'hp-seg' },
      h('button', { class: this.mode === 'prev' ? 'active' : '', onclick: () => this._setMode('prev') }, 'versione precedente'),
      h('button', { class: this.mode === 'current' ? 'active' : '', onclick: () => this._setMode('current') }, 'file attuale'));
    const top = h('div', { class: 'hp-top' },
      h('span', { class: 'hp-title' }, 'Cronologia'),
      h('span', { class: 'hp-lbl' }, 'Confronta con:'), seg,
      h('span', { class: 'hp-spacer' }));
    if (this.editingLabel && v) {
      const input = h('input', { type: 'text', placeholder: 'Etichetta della versione', maxlength: '80' });
      input.value = v.label || '';
      const commit = async () => {
        const text = input.value.trim();
        this.editingLabel = false;
        await this.api.onLabel(v.id, text || null);
        await this.refresh();
      };
      input.addEventListener('keydown', (e) => {
        if (e.key === 'Enter') commit();
        else if (e.key === 'Escape') { this.editingLabel = false; this._render(); this._renderDiff(); }
      });
      top.append(h('span', { class: 'hp-label-edit' }, input,
        h('button', { onclick: commit }, 'Salva'),
        h('button', { onclick: () => { this.editingLabel = false; this._render(); this._renderDiff(); } }, 'Annulla')));
      setTimeout(() => input.focus(), 0);
    } else {
      top.append(h('button', { disabled: !v, onclick: () => { this.editingLabel = true; this._render(); this._renderDiff(); } }, 'Aggiungi etichetta'));
    }
    top.append(
      h('button', { disabled: !v || !this.selectedFile, onclick: () => this._restoreFile() }, 'Ripristina questo file'),
      h('button', { class: 'hp-danger', disabled: !v, onclick: () => this._restoreAll() }, 'Ripristina tutto'),
      h('button', { onclick: () => this.api.onClose && this.api.onClose() }, 'Chiudi'));
    root.append(top);

    if (!this.versions.length) {
      root.append(h('div', { class: 'hp-empty' }, 'Nessuna versione salvata. Le versioni vengono create automaticamente mentre lavori.'));
      return;
    }

    // versions list
    const list = h('div', { class: 'hp-list' });
    for (const ver of this.versions) {
      const time = h('div', { class: 'hp-item-time' }, formatRelativeTime(ver.time));
      if (ver.label) time.append(h('span', { class: 'hp-chip' }, ver.label));
      time.append(h('span', { class: 'hp-mark' }, ver.auto ? 'automatica' : 'manuale'));
      list.append(h('div', {
        class: 'hp-item' + (ver.id === this.selectedId ? ' selected' : ''),
        onclick: () => this._select(ver.id),
      }, time, h('div', { class: 'hp-item-sum' }, summarizeChanges(ver.changed))));
    }

    // main
    const files = h('div', { class: 'hp-files' });
    if (v) {
      const marks = { add: '+', mod: '~', del: '−' };
      for (const e of entries) {
        const chip = h('button', {
          class: 'hp-file' + (e.rel === this.selectedFile ? ' active' : ''),
          title: e.rel,
          onclick: () => { this.selectedFile = e.rel; this._render(); this._renderDiff(); },
        });
        if (e.kind) chip.append(h('span', { class: 'hp-k hp-k-' + e.kind }, marks[e.kind]));
        chip.append(e.rel);
        files.append(chip);
      }
      if (!entries.length) files.append(h('span', { class: 'hp-lbl' }, 'Nessun file in questa versione.'));
    }
    this.diffEl = h('div', { class: 'hp-diff' });
    root.append(h('div', { class: 'hp-body' }, list, h('div', { class: 'hp-main' }, files, this.diffEl)));
  }

  _select(id) {
    this.selectedId = id;
    this.selectedFile = null;
    this.editingLabel = false;
    this._render();
    this._renderDiff();
  }

  _setMode(mode) {
    this.mode = mode;
    this._render();
    this._renderDiff();
  }

  async _text(version, rel) {
    // '' if file absent in version; null if unreadable (binary)
    if (!version || !(rel in version.files)) return '';
    return this.api.readFile(version.id, rel);
  }

  async _renderDiff() {
    const v = this._selected;
    const el = this.diffEl;
    if (!el) return;
    if (!v || !this.selectedFile) { el.textContent = ''; return; }
    const token = ++this._token;
    const rel = this.selectedFile;
    let a;
    let b;
    try {
      if (this.mode === 'prev') {
        const idx = this.versions.indexOf(v);
        const prev = this.versions[idx + 1] || null; // list is newest first
        a = await this._text(prev, rel);
        b = await this._text(v, rel);
      } else {
        a = await this._text(v, rel);
        b = await this.api.readCurrent(rel);
        if (b === undefined) b = '';
      }
    } catch (err) {
      if (token === this._token) el.replaceChildren(h('div', { class: 'hp-empty' }, 'Impossibile leggere il file: ' + (err && err.message || err)));
      return;
    }
    if (token !== this._token) return;
    if (a === null || b === null) {
      el.replaceChildren(h('div', { class: 'hp-empty' }, 'File binario o non leggibile: nessun confronto disponibile.'));
      return;
    }
    const rows = diffLines(a, b);
    if (!rows.some((r) => r.type !== 'same')) {
      el.replaceChildren(h('div', { class: 'hp-empty' }, 'Nessuna differenza.'));
      return;
    }
    const frag = document.createDocumentFragment();
    for (const block of buildBlocks(rows)) {
      if (block.hidden) frag.append(this._foldEl(block.hidden));
      else for (const r of block.rows) frag.append(this._rowEl(r));
    }
    el.replaceChildren(frag);
  }

  _rowEl(r) {
    return h('div', { class: 'hp-row ' + r.type },
      h('span', { class: 'hp-num' }, r.aLine == null ? '' : String(r.aLine)),
      h('span', { class: 'hp-num' }, r.bLine == null ? '' : String(r.bLine)),
      h('span', { class: 'hp-sign' }, r.type === 'add' ? '+' : r.type === 'del' ? '−' : ''),
      h('span', { class: 'hp-text' }, r.text));
  }

  _foldEl(hidden) {
    const fold = h('div', { class: 'hp-fold', title: 'Mostra righe' }, '⋯ ' + hidden.length + ' righe invariate');
    fold.addEventListener('click', () => {
      const frag = document.createDocumentFragment();
      for (const r of hidden) frag.append(this._rowEl(r));
      fold.replaceWith(frag);
    });
    return fold;
  }

  async _restoreFile() {
    const v = this._selected;
    if (!v || !this.selectedFile) return;
    if (!(this.selectedFile in v.files)) {
      window.alert('Il file "' + this.selectedFile + '" non esiste in questa versione.');
      return;
    }
    if (!window.confirm('Ripristinare "' + this.selectedFile + '" a questa versione? Il contenuto attuale verrà sostituito.')) return;
    await this.api.onRestoreFile(v.id, this.selectedFile);
    await this.refresh();
  }

  async _restoreAll() {
    const v = this._selected;
    if (!v) return;
    if (!window.confirm('Ripristinare tutti i file del progetto a questa versione? I file attuali verranno sostituiti.')) return;
    await this.api.onRestoreAll(v.id);
    await this.refresh();
  }
}
