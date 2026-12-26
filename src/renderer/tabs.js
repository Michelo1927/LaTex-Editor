// Schede dei file aperti sopra l'editor.
// Le funzioni esportate in cima sono pure (si testano con node); FileTabs le usa sul DOM.

const under = (p, rel) => p === rel || p.startsWith(rel + '/');

/** Aggiunge path in fondo, se non c'è già. */
export function addTab(list, path) {
  return list.includes(path) ? list : [...list, path];
}

/** Toglie path; next è la scheda da attivare se si chiude quella attiva (la vicina a destra, poi a sinistra). */
export function closeTab(list, path) {
  const i = list.indexOf(path);
  const rest = list.filter((p) => p !== path);
  return { list: rest, next: rest.length ? rest[Math.min(Math.max(i, 0), rest.length - 1)] : null };
}

/** Rinomina un file o una cartella (e quindi tutti i file che contiene). */
export function renameTabs(list, oldRel, newRel) {
  return list.map((p) => (under(p, oldRel) ? newRel + p.slice(oldRel.length) : p));
}

/** Toglie un file o una cartella; next come in closeTab se la scheda attiva sparisce. */
export function removeTabs(list, rel, active) {
  const rest = list.filter((p) => !under(p, rel));
  if (!active || !under(active, rel)) return { list: rest, next: active };
  const i = list.indexOf(active);
  const after = list.slice(i + 1).find((p) => !under(p, rel));
  const before = list.slice(0, i).reverse().find((p) => !under(p, rel));
  return { list: rest, next: after || before || null };
}

/** Sposta la scheda from prima della scheda before (in fondo se before è null). */
export function moveTab(list, from, before) {
  if (from === before || !list.includes(from)) return list;
  const rest = list.filter((p) => p !== from);
  const i = before == null ? -1 : rest.indexOf(before);
  rest.splice(i < 0 ? rest.length : i, 0, from);
  return rest;
}

/** Etichette: il nome del file, con la cartella quando due schede hanno lo stesso nome. */
export function tabLabels(list) {
  const name = (p) => p.split('/').pop();
  const count = new Map();
  for (const p of list) count.set(name(p), (count.get(name(p)) || 0) + 1);
  return new Map(list.map((p) => {
    const dir = p.split('/').slice(0, -1).join('/');
    return [p, { name: name(p), dir: count.get(name(p)) > 1 ? dir || '/' : '' }];
  }));
}

export class FileTabs {
  /**
   * @param {HTMLElement} container
   * @param {{ onSelect(path), onClose(path), onChange?(list), emptyEl?: HTMLElement }} opts
   */
  constructor(container, { onSelect, onClose, onChange = () => {}, emptyEl = null }) {
    this.el = container;
    this.el.classList.add('file-tabs');
    this.el.setAttribute('role', 'tablist');
    this.onSelect = onSelect;
    this.onClose = onClose;
    this.onChange = onChange;
    this.emptyEl = emptyEl;
    this.list = [];
    this.active = null;
    this._drag = null;
    this.el.addEventListener('wheel', (e) => {
      if (Math.abs(e.deltaY) > Math.abs(e.deltaX)) {
        this.el.scrollLeft += e.deltaY;
        e.preventDefault();
      }
    }, { passive: false });
    this.el.addEventListener('scroll', () => this._edges());
    new ResizeObserver(() => this._showActive()).observe(this.el);
    this.render();
  }

  reset(list = []) {
    this.list = [...new Set(list)];
    this.active = null;
    this.render();
  }

  /** Aggiunge (se serve) e attiva la scheda. */
  open(path) {
    const list = addTab(this.list, path);
    const changed = list !== this.list;
    this.list = list;
    this.active = path;
    this.render();
    if (changed) this.onChange(this.list);
  }

  /** Chiude la scheda; restituisce quella da attivare se era attiva (o null), altrimenti undefined. */
  close(path) {
    if (!this.list.includes(path)) return undefined;
    const { list, next } = closeTab(this.list, path);
    this.list = list;
    const wasActive = this.active === path;
    if (wasActive) this.active = null;
    this.render();
    this.onChange(this.list);
    return wasActive ? next : undefined;
  }

  rename(oldRel, newRel) {
    this.list = renameTabs(this.list, oldRel, newRel);
    if (this.active && under(this.active, oldRel)) this.active = newRel + this.active.slice(oldRel.length);
    this.render();
    this.onChange(this.list);
  }

  /** Toglie un file o una cartella eliminati; restituisce la scheda da attivare se la attiva è sparita. */
  remove(rel) {
    const { list, next } = removeTabs(this.list, rel, this.active);
    const gone = next !== this.active;
    this.list = list;
    if (gone) this.active = null;
    this.render();
    this.onChange(this.list);
    return gone ? next : undefined;
  }

  /** Tiene solo le schede per cui keep(path) è vero (es. file ancora esistenti). */
  retain(keep) {
    const list = this.list.filter((p) => p === this.active || keep(p));
    if (list.length === this.list.length) return;
    this.list = list;
    this.render();
    this.onChange(this.list);
  }

  /** Scheda successiva (dir = 1) o precedente (dir = -1), ciclicamente. */
  neighbor(dir) {
    if (!this.list.length) return null;
    const i = this.list.indexOf(this.active);
    return this.list[(i + dir + this.list.length) % this.list.length];
  }

  render() {
    const labels = tabLabels(this.list);
    this.el.replaceChildren();
    for (const path of this.list) {
      const { name, dir } = labels.get(path);
      const tab = document.createElement('div');
      tab.className = 'file-tab' + (path === this.active ? ' active' : '');
      tab.setAttribute('role', 'tab');
      tab.setAttribute('aria-selected', String(path === this.active));
      tab.title = path;
      tab.draggable = true;
      tab.dataset.path = path;
      const label = document.createElement('span');
      label.className = 'file-tab-name';
      label.textContent = name;
      tab.appendChild(label);
      if (dir) {
        const d = document.createElement('span');
        d.className = 'file-tab-dir';
        d.textContent = dir;
        tab.appendChild(d);
      }
      const x = document.createElement('button');
      x.className = 'file-tab-close';
      x.title = 'Chiudi (Ctrl+W)';
      x.textContent = '×';
      x.addEventListener('click', (e) => {
        e.stopPropagation();
        this.onClose(path);
      });
      tab.appendChild(x);
      tab.addEventListener('mousedown', (e) => {
        if (e.button === 1) e.preventDefault(); // niente scorrimento automatico col tasto centrale
      });
      tab.addEventListener('auxclick', (e) => {
        if (e.button === 1) this.onClose(path);
      });
      tab.addEventListener('click', () => {
        if (path !== this.active) this.onSelect(path);
      });
      tab.addEventListener('dragstart', (e) => {
        this._drag = path;
        e.dataTransfer.effectAllowed = 'move';
        e.dataTransfer.setData('application/x-latex-tab', path);
      });
      tab.addEventListener('dragend', () => {
        this._drag = null;
        for (const t of this.el.children) t.classList.remove('drop-before', 'drop-after');
      });
      tab.addEventListener('dragover', (e) => {
        if (!this._drag) return;
        e.preventDefault();
        const r = tab.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        tab.classList.toggle('drop-before', !after);
        tab.classList.toggle('drop-after', after);
      });
      tab.addEventListener('dragleave', () => tab.classList.remove('drop-before', 'drop-after'));
      tab.addEventListener('drop', (e) => {
        if (!this._drag) return;
        e.preventDefault();
        e.stopPropagation();
        const r = tab.getBoundingClientRect();
        const after = e.clientX > r.left + r.width / 2;
        const i = this.list.indexOf(path);
        const before = after ? (this.list[i + 1] === this._drag ? this.list[i + 2] : this.list[i + 1]) ?? null : path;
        const list = moveTab(this.list, this._drag, before);
        this._drag = null;
        if (list !== this.list) {
          this.list = list;
          this.onChange(this.list);
        }
        this.render();
      });
      this.el.appendChild(tab);
    }
    if (this.emptyEl) this.emptyEl.hidden = this.list.length > 0;
    this.el.hidden = !this.list.length;
    this._showActive();
  }

  _showActive() {
    this.el.querySelector('.file-tab.active')?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
    this._edges();
  }

  /** Sfuma il bordo da cui si può ancora scorrere: altrimenti le schede nascoste non si notano. */
  _edges() {
    const { scrollLeft, clientWidth, scrollWidth } = this.el;
    this.el.classList.toggle('more-left', scrollLeft > 1);
    this.el.classList.toggle('more-right', scrollLeft + clientWidth < scrollWidth - 1);
  }
}
