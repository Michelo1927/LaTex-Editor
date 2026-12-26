// Project search & replace sidebar panel.
const STYLE_ID = 'searchpanel-style';
const BEFORE = 8; // caratteri prima della parola trovata: con la barra laterale stretta ne stanno una ventina in tutto
const CSS = `
.sp-root { display:flex; flex-direction:column; height:100%; min-height:0; color:var(--text); font-size:12px; }
.sp-form { padding:8px; display:flex; flex-direction:column; gap:6px; border-bottom:1px solid var(--border); flex:none; }
.sp-row { display:flex; gap:3px; align-items:center; }
.sp-input { flex:1; min-width:0; background:var(--panel-2); color:var(--text); border:1px solid var(--border);
  border-radius:var(--radius); padding:4px 6px; font:inherit; outline:none; }
.sp-input:focus { border-color:var(--accent); }
.sp-toggle { flex:none; min-width:22px; height:22px; padding:0 4px; background:transparent; color:var(--text-dim);
  border:1px solid transparent; border-radius:var(--radius); cursor:pointer; font:11px var(--font-mono); }
.sp-toggle:hover { background:var(--hover); color:var(--text); }
.sp-toggle.on { background:var(--accent-soft); color:var(--text); border-color:var(--accent); }
.sp-btn { background:var(--panel-2); color:var(--text); border:1px solid var(--border); border-radius:var(--radius);
  padding:4px 8px; cursor:pointer; font:inherit; white-space:nowrap; }
.sp-btn:hover:not(:disabled) { background:var(--hover); border-color:var(--accent); }
.sp-btn:disabled { opacity:.5; cursor:default; }
.sp-status { padding:5px 8px; color:var(--text-dim); border-bottom:1px solid var(--border); flex:none; }
.sp-status.sp-error { color:var(--error-text); white-space:pre-wrap; word-break:break-word; }
.sp-results { flex:1; min-height:0; overflow:auto; }
.sp-file { display:flex; align-items:center; gap:4px; padding:3px 8px; cursor:pointer; user-select:none;
  background:var(--panel-2); border-bottom:1px solid var(--border); position:sticky; top:0; }
.sp-file:hover { background:var(--hover); }
.sp-arrow { flex:none; width:10px; color:var(--text-dim); font-size:9px; }
.sp-fname { flex:1; min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap; direction:rtl; text-align:left; }
.sp-count { flex:none; color:var(--text-dim); background:var(--hover); border-radius:8px; padding:0 6px; font-size:11px; }
.sp-item { display:flex; padding:2px 8px 2px 18px; cursor:pointer; white-space:nowrap; overflow:hidden; font-family:var(--font-mono); font-size:11.5px; }
.sp-item:hover { background:var(--hover); }
.sp-item.sel { background:var(--selected); }
.sp-ln { flex:none; color:var(--text-dim); margin-right:6px; }
.sp-text { overflow:hidden; text-overflow:ellipsis; }
.sp-text mark { background:var(--accent-soft); color:inherit; border-radius:2px; }
`;

function injectStyle() {
  if (document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

function el(tag, cls, text) {
  const e = document.createElement(tag);
  if (cls) e.className = cls;
  if (text !== undefined) e.textContent = text;
  return e;
}

export class SearchPanel {
  constructor(container, { search, replaceAll, onOpen } = {}) {
    this.container = container;
    this.api = { search, replaceAll, onOpen };
    this.opts = { caseSensitive: false, regex: false, wholeWord: false };
    this.timer = null;
    this.seq = 0;
    this.collapsed = new Set();
    this.lastData = null;
    this.selectedEl = null;
    injectStyle();
    this._build();
  }

  _build() {
    const root = el('div', 'sp-root');
    const form = el('div', 'sp-form');

    const qRow = el('div', 'sp-row');
    this.queryInput = el('input', 'sp-input');
    this.queryInput.type = 'text';
    this.queryInput.placeholder = 'Cerca nel progetto';
    this.queryInput.spellcheck = false;
    qRow.appendChild(this.queryInput);
    for (const [key, label, title] of [
      ['caseSensitive', 'Aa', 'Maiuscole/minuscole'],
      ['regex', '.*', 'Espressione regolare'],
      ['wholeWord', '\\b', 'Parola intera'],
    ]) {
      const b = el('button', 'sp-toggle', label);
      b.type = 'button';
      b.title = title;
      b.addEventListener('click', () => {
        this.opts[key] = !this.opts[key];
        b.classList.toggle('on', this.opts[key]);
        this._searchNow();
      });
      qRow.appendChild(b);
    }

    const rRow = el('div', 'sp-row');
    this.replaceInput = el('input', 'sp-input');
    this.replaceInput.type = 'text';
    this.replaceInput.placeholder = 'Sostituisci con';
    this.replaceInput.spellcheck = false;
    rRow.appendChild(this.replaceInput);

    this.replaceBtn = el('button', 'sp-btn', 'Sostituisci tutto');
    this.replaceBtn.type = 'button';
    this.replaceBtn.disabled = true;
    this.replaceBtn.addEventListener('click', () => this._replaceAll());

    form.append(qRow, rRow, this.replaceBtn);
    this.status = el('div', 'sp-status', '');
    this.results = el('div', 'sp-results');
    root.append(form, this.status, this.results);
    this.container.appendChild(root);
    this.root = root;

    this.queryInput.addEventListener('input', () => {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this._searchNow(), 300);
    });
    this.queryInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this._searchNow(); }
    });
    this.replaceInput.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') { e.preventDefault(); this._replaceAll(); }
    });
  }

  focus() {
    this.queryInput.focus();
    this.queryInput.select();
  }

  setQuery(text) {
    this.queryInput.value = text || '';
    this._searchNow();
  }

  _currentOpts() {
    return { query: this.queryInput.value, ...this.opts };
  }

  _setStatus(text, isError) {
    this.status.textContent = text;
    this.status.classList.toggle('sp-error', !!isError);
  }

  _clear() {
    this.results.textContent = '';
    this.selectedEl = null;
    this.lastData = null;
    this.replaceBtn.disabled = true;
  }

  async _searchNow() {
    clearTimeout(this.timer);
    const opts = this._currentOpts();
    const seq = ++this.seq;
    if (!opts.query) {
      this._clear();
      this._setStatus('', false);
      return;
    }
    let data;
    try {
      data = await this.api.search(opts);
    } catch (err) {
      if (seq !== this.seq) return;
      this._clear();
      this._setStatus(String((err && err.message) || err).replace(/^(Error invoking remote method '[^']*': )?Error: /, ''), true);
      return;
    }
    if (seq !== this.seq) return;
    this._render(data || { results: [], truncated: false });
  }

  _render(data) {
    this.lastData = data;
    this.results.textContent = '';
    this.selectedEl = null;
    const list = data.results || [];
    const groups = new Map();
    for (const r of list) {
      if (!groups.has(r.file)) groups.set(r.file, []);
      groups.get(r.file).push(r);
    }
    const n = list.length;
    const m = groups.size;
    this._setStatus(
      n === 0 ? 'Nessun risultato'
        : `${n}${data.truncated ? '+' : ''} ${n === 1 ? 'risultato' : 'risultati'} in ${m} ${m === 1 ? 'file' : 'file'}`
          + (data.truncated ? ' (elenco troncato)' : ''),
      false,
    );
    this.replaceBtn.disabled = n === 0;

    for (const [file, items] of groups) {
      const isCollapsed = this.collapsed.has(file);
      const head = el('div', 'sp-file');
      const arrow = el('span', 'sp-arrow', isCollapsed ? '▶' : '▼');
      const name = el('span', 'sp-fname');
      name.title = file;
      const inner = el('bdi', null, file);
      name.appendChild(inner);
      head.append(arrow, name, el('span', 'sp-count', String(items.length)));
      const body = el('div', 'sp-group');
      body.hidden = isCollapsed;
      head.addEventListener('click', () => {
        const hide = !body.hidden;
        body.hidden = hide;
        arrow.textContent = hide ? '▶' : '▼';
        if (hide) this.collapsed.add(file); else this.collapsed.delete(file);
      });
      for (const r of items) body.appendChild(this._item(r));
      this.results.append(head, body);
    }
  }

  _item(r) {
    const row = el('div', 'sp-item');
    row.title = `${r.file}:${r.line}`;
    row.appendChild(el('span', 'sp-ln', `${r.line}:`));
    const text = el('span', 'sp-text');
    const mark = el('mark', null, r.match);
    let before = String(r.before || '').replace(/^\s+/, '');
    if (before.length > BEFORE + 1) before = '…' + before.slice(-BEFORE);
    text.append(document.createTextNode(before), mark,
      document.createTextNode(r.after || ''));
    row.appendChild(text);
    row.addEventListener('click', () => {
      if (this.selectedEl) this.selectedEl.classList.remove('sel');
      this.selectedEl = row;
      row.classList.add('sel');
      if (this.api.onOpen) this.api.onOpen(r.file, r.line, r.column, r.length);
    });
    return row;
  }

  async _replaceAll() {
    const opts = this._currentOpts();
    if (!opts.query || !this.lastData || !this.lastData.results.length) return;
    const n = this.lastData.results.length;
    const m = new Set(this.lastData.results.map((r) => r.file)).size;
    const ok = window.confirm(
      `Sostituire ${n}${this.lastData.truncated ? '+' : ''} occorrenze in ${m} file con "${this.replaceInput.value}"?\nL'operazione modifica i file del progetto.`,
    );
    if (!ok) return;
    this.replaceBtn.disabled = true;
    let res;
    try {
      res = await this.api.replaceAll({ ...opts, replacement: this.replaceInput.value });
    } catch (err) {
      this._setStatus(String((err && err.message) || err).replace(/^(Error invoking remote method '[^']*': )?Error: /, ''), true);
      this.replaceBtn.disabled = false;
      return;
    }
    await this._searchNow();
    if (res && typeof res.count === 'number') {
      const fm = (res.files || []).length;
      const skipped = res.skipped || [];
      this._setStatus(`${res.count} ${res.count === 1 ? 'sostituzione' : 'sostituzioni'} in ${fm} ${fm === 1 ? 'file' : 'file'}.`
        + (this.lastData && this.lastData.results.length ? ' ' + this.status.textContent : '')
        + (skipped.length ? `\nNon modificati, perché non si possono leggere o scrivere: ${skipped.join(', ')}` : ''), skipped.length);
    }
  }
}
