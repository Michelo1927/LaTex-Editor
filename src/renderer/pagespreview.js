// Anteprima delle pagine da scaricare: i fogli scelti, uno accanto all'altro. Disegna solo quelli in vista.

const GAP = 16; // spazio tra i fogli e intorno (px)
const CAPTION = 24; // riga con il numero sotto il foglio
const MAX_COLUMNS = 6;

/** Quante colonne usare se non si è scelto l'ingrandimento: poche pagine grandi, molte più piccole. */
export function autoColumns(count, width) {
  if (count <= 1) return 1;
  return Math.min(count, width >= 640 && count > 4 ? 3 : 2);
}

/** Larghezza di un foglio (px); una pagina sola sta tutta in vista. ratio = larghezza / altezza. */
export function sheetWidth({ columns, width, height, ratio, fit }) {
  const w = (width - GAP * (columns + 1)) / columns;
  return Math.max(60, Math.floor(fit ? Math.min(w, (height - 2 * GAP - CAPTION) * ratio) : w));
}

export class PagesPreview {
  /** getPdf(): il PdfViewer di adesso. onRemove(n): si è premuta la ✕ della pagina n. */
  constructor(root, { getPdf, onRemove }) {
    this._getPdf = getPdf;
    this._onRemove = onRemove;
    this._items = new Map(); // numero di pagina -> { el, sheet, width, task, visible }
    this._pages = [];
    this._columns = 0; // 0: automatiche
    root.innerHTML = `
      <div class="pp-scroll" tabindex="0" role="region" aria-label="Anteprima delle pagine scelte"></div>
      <p class="pp-empty" hidden></p>
      <div class="pp-zoom">
        <button type="button" class="icon-btn" title="Pagine più piccole" aria-label="Pagine più piccole">−</button>
        <button type="button" class="icon-btn" title="Pagine più grandi" aria-label="Pagine più grandi">+</button>
      </div>`;
    this._root = root;
    this._scroll = root.querySelector('.pp-scroll');
    this._empty = root.querySelector('.pp-empty');
    [this._smaller, this._larger] = root.querySelectorAll('.pp-zoom button');
    this._smaller.onclick = () => this._zoom(1);
    this._larger.onclick = () => this._zoom(-1);
    this._observer = new IntersectionObserver((entries) => {
      for (const e of entries) {
        const item = this._items.get(Number(e.target.dataset.page));
        if (item?.el !== e.target) continue;
        item.visible = e.isIntersecting;
        if (item.visible) this._draw(item);
        else this._release(item); // un PDF lungo occuperebbe troppa memoria
      }
    }, { root: this._scroll, rootMargin: '400px 0px' });
    this._resize = new ResizeObserver(() => this._layout());
    this._resize.observe(this._scroll);
  }

  /** Mostra queste pagine (numeri da 1, in ordine); senza pagine, la scritta message. */
  show(pages, message = '') {
    const wanted = new Set(pages);
    for (const [n, item] of this._items) {
      if (wanted.has(n)) continue;
      this._observer.unobserve(item.el);
      this._release(item);
      this._items.delete(n);
    }
    const top = this._scroll.scrollTop;
    this._pages = pages;
    this._scroll.replaceChildren(...pages.map((n) => this._item(n).el));
    this._scroll.scrollTop = top;
    this._root.classList.toggle('single', pages.length === 1);
    this._empty.textContent = message;
    this._empty.hidden = pages.length > 0;
    this._root.querySelector('.pp-zoom').hidden = !pages.length;
    this._layout();
  }

  /** Quello che si vede non corrisponde a quello che c'è scritto (pagine sbagliate). */
  setStale(on) {
    this._root.classList.toggle('stale', on);
  }

  /** Il PDF è cambiato: i fogli già disegnati non valgono più. */
  reset() {
    this._observer.disconnect();
    for (const item of this._items.values()) this._release(item);
    this._items.clear();
    this._pages = [];
    this._scroll.replaceChildren();
  }

  destroy() {
    this.reset();
    this._resize.disconnect();
  }

  _item(n) {
    let item = this._items.get(n);
    if (item) return item;
    const { w, h } = this._getPdf().pageSize(n);
    const el = document.createElement('div');
    el.className = 'pp-page';
    el.dataset.page = n;
    const sheet = document.createElement('div');
    sheet.className = 'pp-sheet';
    sheet.style.aspectRatio = `${w} / ${h}`;
    const remove = document.createElement('button');
    remove.type = 'button';
    remove.className = 'pp-remove';
    remove.tabIndex = -1; // con la tastiera si cambiano le pagine nel campo: qui sarebbero decine di fermate
    remove.title = `Togli la pagina ${n}`;
    remove.setAttribute('aria-label', remove.title);
    remove.textContent = '✕';
    remove.onclick = () => this._onRemove(n);
    const caption = document.createElement('span');
    caption.className = 'pp-number';
    caption.textContent = n;
    el.append(sheet, remove, caption);
    item = { n, el, sheet, ratio: w / h, width: 0, task: null, visible: false };
    this._items.set(n, item);
    this._observer.observe(el);
    return item;
  }

  _currentColumns() {
    return this._columns || autoColumns(this._pages.length, this._scroll.clientWidth);
  }

  _zoom(step) {
    this._columns = Math.min(MAX_COLUMNS, Math.max(1, this._currentColumns() + step));
    // Resta in vista la prima pagina che si stava guardando.
    const top = this._scroll.scrollTop;
    const first = [...this._scroll.children].find((el) => el.offsetTop + el.offsetHeight > top + GAP);
    this._layout();
    if (first) this._scroll.scrollTop = first.offsetTop - GAP;
  }

  _layout() {
    if (!this._pages.length || !this._scroll.clientWidth) return;
    const columns = this._currentColumns();
    const width = sheetWidth({
      columns,
      width: this._scroll.clientWidth,
      height: this._scroll.clientHeight,
      ratio: this._items.get(this._pages[0]).ratio,
      fit: this._pages.length === 1 && !this._columns,
    });
    this._scroll.style.setProperty('--pp-width', width + 'px');
    this._smaller.disabled = columns >= MAX_COLUMNS;
    this._larger.disabled = this._columns === 1 || (columns === 1 && this._pages.length > 1);
    for (const item of this._items.values()) if (item.visible) this._draw(item);
  }

  async _draw(item) {
    const width = item.sheet.clientWidth;
    if (!width || item.width === width) return;
    item.task?.cancel();
    item.width = width;
    const canvas = document.createElement('canvas');
    const task = this._getPdf().renderPage(item.n, canvas, width);
    item.task = task;
    try {
      await task.promise;
      if (item.task === task) item.sheet.replaceChildren(canvas); // fino a qui resta il disegno di prima
    } catch (err) {
      if (item.task !== task) return; // annullato
      item.width = 0;
      if (err?.name !== 'RenderingCancelledException') console.warn('Anteprima della pagina non disegnata', err);
    }
  }

  _release(item) {
    const { task } = item;
    item.task = null;
    item.width = 0;
    task?.cancel();
    item.sheet.replaceChildren();
  }
}
