import * as pdfjsLib from 'pdfjs-dist';
import {
  clampScale,
  clientToPdfPoint,
  pdfRectToCss,
  computeTops,
  pageIndexAt,
  wordAtPoint,
  rectToPercent,
  destTarget,
  buildPageText,
  foldText,
  findMatches,
  rangeRects,
  nearestRect,
  imageRegions,
  ZOOM_STEP,
} from './pdfviewer-utils.js';

const PAD = 12; // outer padding and gap between pages (CSS px)
const MAX_CANVAS_PIXELS = 32 * 1024 * 1024;
const HIGHLIGHT_MS = 1500;
const FADE_MS = 220;

const STYLE = `
.pdf-container { overflow: auto; position: relative; background: #4a4d52; }
.pdf-pages { display: flex; flex-direction: column; align-items: flex-start; gap: ${PAD}px;
  padding: ${PAD}px; box-sizing: border-box; width: max-content; min-width: 100%; }
.pdf-page { position: relative; flex: none; margin: 0 auto; background: #fff;
  box-shadow: 0 1px 4px rgba(0,0,0,.45); overflow: hidden; --scale-round-x: 1px; --scale-round-y: 1px; }
.pdf-page canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; z-index: 0; }
.pdf-pages { user-select: none; -webkit-user-select: none; }
.pdf-page .textLayer { position: absolute; inset: 0; overflow: hidden; opacity: 1; line-height: 1;
  user-select: text; -webkit-user-select: text;
  letter-spacing: normal; word-spacing: normal; text-align: initial; transform-origin: 0 0;
  forced-color-adjust: none; z-index: 1; color-scheme: only light;
  --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size)); }
.pdf-page .textLayer :is(span, br) { color: transparent; position: absolute; white-space: pre;
  cursor: text; transform-origin: 0 0; user-select: text; -webkit-user-select: text; }
.pdf-page .textLayer > :not(.markedContent), .pdf-page .textLayer .markedContent span:not(.markedContent) {
  z-index: 1; /* sopra a .endOfContent, che durante il trascinamento copre tutto lo strato */
  --font-height: 0; font-size: calc(var(--text-scale-factor) * var(--font-height));
  --scale-x: 1; --rotate: 0deg;
  transform: rotate(var(--rotate)) scaleX(var(--scale-x)) scale(var(--min-font-size-inv)); }
.pdf-page .textLayer .markedContent { display: contents; }
.pdf-page .textLayer ::selection { background: rgba(0,90,255,.3); color: transparent; }
.pdf-page .textLayer br::selection { background: transparent; }
.pdf-page .textLayer .endOfContent { display: block; position: absolute; inset: 100% 0 0; z-index: 0;
  cursor: default; user-select: none; -webkit-user-select: none; }
.pdf-page .textLayer.selecting .endOfContent { top: 0; }
.pdf-linklayer { position: absolute; inset: 0; z-index: 2; pointer-events: none; }
.pdf-link { position: absolute; display: block; pointer-events: auto; cursor: pointer; border-radius: 2px; }
.pdf-page .textLayer.selecting ~ .pdf-linklayer .pdf-link { pointer-events: none; }
.pdf-link:hover { outline: 1px solid rgba(40,110,230,.75); background: rgba(40,110,230,.08); }
.pdf-highlight { z-index: 3; position: absolute; pointer-events: none; box-sizing: border-box;
  border: 2px solid rgba(255,140,0,.95); background: rgba(255,214,0,.35); border-radius: 2px;
  animation: pdf-highlight-fade ${HIGHLIGHT_MS}ms ease-out forwards; }
@keyframes pdf-highlight-fade { 0% { opacity: 1; } 70% { opacity: 1; } 100% { opacity: 0; } }
.pdf-ghost { position: absolute; left: 0; top: 0; overflow: hidden; pointer-events: none; }
.pdf-ghost .pdf-page { position: absolute; }
.pdf-findlayer { position: absolute; inset: 0; z-index: 2; pointer-events: none; }
.pdf-find-hit { position: absolute; border-radius: 2px; background: rgba(255,214,0,.42);
  mix-blend-mode: multiply; }
.pdf-find-hit.current { background: rgba(255,120,0,.55); outline: 2px solid rgba(230,90,0,.95); outline-offset: 1px; }
.pdf-dark .pdf-find-hit { mix-blend-mode: normal; background: rgba(255,214,0,.35); }
.pdf-dark .pdf-find-hit.current { background: rgba(255,140,0,.5); }
.pdf-dark .pdf-page { background: #191919; } /* il bianco dopo il filtro qui sotto */
.pdf-dark .pdf-page canvas { filter: invert(0.9) hue-rotate(180deg); }
/* Le immagini tengono i colori originali: copia non filtrata sopra la pagina, appena attenuata. */
.pdf-dark .pdf-page canvas.pdf-images { filter: brightness(0.9); }
`;

function injectStyle() {
  if (document.getElementById('pdfviewer-style')) return;
  const el = document.createElement('style');
  el.id = 'pdfviewer-style';
  el.textContent = STYLE;
  document.head.appendChild(el);
}

export class PdfViewer {
  constructor(container, { workerSrc } = {}) {
    if (workerSrc) pdfjsLib.GlobalWorkerOptions.workerSrc = workerSrc;
    injectStyle();
    this._container = container;
    container.classList.add('pdf-container');
    this._pagesEl = document.createElement('div');
    this._pagesEl.className = 'pdf-pages';
    container.appendChild(this._pagesEl);

    this._doc = null;
    this._proxies = []; // PDFPageProxy[]
    this._base = []; // [{w, h}] at scale 1
    this._pages = []; // [{div, canvas, task, token, rendered, pending}]
    this._tops = [];
    this._heights = [];
    this._scale = 1;
    this._fit = true; // «adatta alla larghezza», finché non si sceglie un altro ingrandimento
    this._gen = 0; // load generation
    this._visible = new Set();
    this._observer = null;
    this._hasLoaded = false;
    this._dark = false;
    this._dblCbs = [];
    this._linkCbs = [];
    this._statusCbs = [];
    this._findCbs = [];
    this._find = null; // { query, caseSensitive, matches: [{page, rects}], index }
    this._findToken = 0;
    this._statusRaf = 0;
    this._renderTimer = 0;
    this._destroyed = false;
    this._drawWaiters = new Set(); // vedi whenDrawn
    this._ghost = null; // { el, scrollTop }: copia della vista di prima, sopra le pagine nuove
    this._swap = 0; // quante volte è cambiato il documento
    this._compose = false; // pagine appena disegnate da tenere nascoste (effect: 'compose')

    this._onScroll = () => {
      if (this._ghost && Math.abs(container.scrollTop - this._ghost.scrollTop) > 1) this._dropGhost();
      if (this._statusRaf) return;
      this._statusRaf = requestAnimationFrame(() => {
        this._statusRaf = 0;
        this._emitStatus();
      });
    };
    this._onWheel = (e) => {
      if (!e.ctrlKey) return;
      e.preventDefault();
      if (!this._doc) return;
      const factor = Math.exp(-e.deltaY * (e.deltaMode === 1 ? 0.05 : 0.0025));
      const r = container.getBoundingClientRect();
      this._fit = false;
      this._applyScale(this._scale * factor, e.clientX - r.left, e.clientY - r.top);
    };
    this._onDbl = async (e) => {
      const pt = await this.targetAt(e.clientX, e.clientY);
      if (!pt) return;
      for (const cb of this._dblCbs.slice()) {
        try {
          cb(pt);
        } catch (err) {
          console.error(err);
        }
      }
    };
    // Come il visualizzatore di pdf.js: testo copiato senza legature (ﬁ → fi) né caratteri nulli.
    this._onCopy = (e) => {
      const text = this.selectedText();
      if (!text || !e.clipboardData) return;
      e.clipboardData.setData('text/plain', text);
      e.preventDefault();
    };
    this._onMouseDown = (e) => this._startSelection(e);
    container.addEventListener('scroll', this._onScroll, { passive: true });
    container.addEventListener('wheel', this._onWheel, { passive: false });
    this._pagesEl.addEventListener('mousedown', this._onMouseDown);
    this._pagesEl.addEventListener('dblclick', this._onDbl);
    this._pagesEl.addEventListener('copy', this._onCopy);
  }

  // ---- public API ----

  /** Pagina (1-based) e punto in coordinate PDF sotto un punto dello schermo, o null fuori dalle pagine. */
  pointAt(clientX, clientY) {
    for (let i = 0; i < this._pages.length; i++) {
      const r = this._pages[i].div.getBoundingClientRect();
      if (clientX < r.left || clientX > r.right || clientY < r.top || clientY > r.bottom) continue;
      return { page: i + 1, ...clientToPdfPoint(clientX - r.left, clientY - r.top, this._scale) };
    }
    return null;
  }

  /** Come pointAt, con in più la parola del PDF lì sotto (serve a SyncTeX per affinare la riga). */
  async targetAt(clientX, clientY) {
    const pt = this.pointAt(clientX, clientY);
    if (!pt) return null;
    let word = null;
    try {
      word = await this.wordAt(pt.page, pt.x, pt.y);
    } catch { /* testo non disponibile */ }
    return { ...pt, word };
  }

  _selectionRange() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    return this._pagesEl.contains(range.commonAncestorContainer) ? range : null;
  }

  /** Testo selezionato nel PDF ('' se la selezione è vuota o fuori dal PDF). */
  selectedText() {
    if (!this._selectionRange()) return '';
    return pdfjsLib.normalizeUnicode(window.getSelection().toString()).replace(/\0/g, '');
  }

  /** Punto d'inizio della selezione nel PDF, nella forma di targetAt; null senza selezione. */
  async selectionTarget() {
    const range = this._selectionRange();
    if (!range) return null;
    for (const r of range.getClientRects()) {
      // Salta i riquadri vuoti e quelli di interi contenitori (strato di testo, pagina).
      if (r.width < 1 || r.height < 1 || r.height > 200) continue;
      const pt = await this.targetAt(r.left + Math.min(r.width / 2, 3), r.top + r.height / 2);
      if (pt) return pt;
    }
    return null;
  }

  /** Parola del PDF sotto il punto (coordinate PDF, origine in alto a sinistra). */
  async wordAt(pageNum, x, y) {
    const entry = await this._pageText(pageNum - 1);
    return entry ? wordAtPoint(entry.items, entry.height, x, y) : null;
  }

  // ---- ricerca ----

  /** cb({ query, index, total, searching }) a ogni cambio dei risultati o della corrispondenza corrente. */
  onFind(cb) {
    if (typeof cb === 'function') this._findCbs.push(cb);
  }

  /**
   * Cerca query in tutto il PDF (senza accenti; maiuscole ignorate salvo caseSensitive), evidenzia
   * le occorrenze e porta alla prima a partire dalla pagina visibile. Restituisce { index, total }.
   */
  async find(query, { caseSensitive = false } = {}) {
    const q = String(query ?? '').trim();
    if (!q) {
      this.clearFind();
      return { index: -1, total: 0 };
    }
    const same = this._find && this._find.query === q && this._find.caseSensitive === !!caseSensitive;
    if (same && this._find.matches) return { index: this._find.index, total: this._find.matches.length };
    this._find = { query: q, caseSensitive: !!caseSensitive, matches: null, index: -1 };
    return this._runFind({ fromView: true, scroll: true });
  }

  findNext() {
    return this._stepFind(1);
  }

  findPrev() {
    return this._stepFind(-1);
  }

  clearFind() {
    this._findToken++;
    this._find = null;
    for (const p of this._pages) this._clearFindLayer(p);
    this._emitFind();
  }

  get scale() {
    return this._scale;
  }

  get pageCount() {
    return this._doc ? this._doc.numPages : 0;
  }

  get currentPage() {
    const n = this._pages.length;
    if (!n) return 0;
    const top = this._container.scrollTop;
    const bottom = top + this._container.clientHeight;
    let best = pageIndexAt(this._tops, this._heights, top);
    let bestVis = -1;
    for (let i = best; i < n && this._tops[i] < bottom; i++) {
      const vis = Math.min(bottom, this._tops[i] + this._heights[i]) - Math.max(top, this._tops[i]);
      if (vis > bestVis + 0.5) {
        bestVis = vis;
        best = i;
      }
    }
    return best + 1;
  }

  async load(data, { keepPosition = true, effect = null } = {}) {
    if (this._destroyed) return;
    const gen = ++this._gen;
    const anchor = keepPosition && this._doc ? this._getAnchor() : null;
    const task = pdfjsLib.getDocument({ data: new Uint8Array(data) }); // copy: pdf.js detaches the buffer
    let doc;
    try {
      doc = await task.promise;
    } catch (err) {
      try { task.destroy(); } catch { /* ignore */ }
      throw err;
    }
    if (gen !== this._gen || this._destroyed) {
      doc.destroy();
      return;
    }
    let proxies;
    try {
      proxies = await Promise.all(Array.from({ length: doc.numPages }, (_, i) => doc.getPage(i + 1)));
    } catch (err) {
      doc.destroy();
      throw err;
    }
    if (gen !== this._gen || this._destroyed) {
      doc.destroy();
      return;
    }

    // Swap in the new document.
    const oldDoc = this._doc;
    const swap = ++this._swap;
    if (effect && oldDoc) this._takeGhost();
    else this._dropGhost();
    this._compose = effect === 'compose';
    this._teardownPages();
    this._doc = doc;
    this._proxies = proxies;
    this._base = proxies.map((p) => {
      const v = p.getViewport({ scale: 1 });
      return { w: v.width, h: v.height };
    });
    if (oldDoc) {
      try { oldDoc.destroy(); } catch { /* ignore */ }
    }

    if (!this._hasLoaded) {
      this._hasLoaded = true;
      this._scale = this._computeFitWidth();
    }
    this._buildPages();
    this._relayout();

    if (anchor) {
      const i = Math.min(anchor.page, this._pages.length - 1);
      this._container.scrollTop = this._tops[i] + anchor.frac * this._heights[i];
      this._container.scrollLeft = anchor.left;
    } else {
      this._container.scrollTop = 0;
      this._container.scrollLeft = 0;
    }
    this._startObserver();
    if (this._ghost) {
      this._ghost.scrollTop = this._container.scrollTop;
      this.whenDrawn(1500).then(() => { if (swap === this._swap) this._fadeGhost(); });
    } else if (effect) {
      this._pagesEl.animate([{ opacity: 0 }, { opacity: 1 }], { duration: FADE_MS, easing: 'ease-out' });
    }
    this._emitStatus();
    if (this._find) this._runFind({ keepIndex: Math.max(0, this._find.index) });
  }

  zoomIn() {
    this._zoomCentered(this._scale * ZOOM_STEP);
  }

  zoomOut() {
    this._zoomCentered(this._scale / ZOOM_STEP);
  }

  setScale(s) {
    this._zoomCentered(s);
  }

  /** Il riquadro ha cambiato larghezza: riadatta la pagina, ma solo se era già adattata. */
  fitWidthIfAuto() {
    if (this._fit && this._container.clientWidth) this.fitWidth();
  }

  fitWidth() {
    this._fit = true;
    if (!this._doc) return;
    this._applyScale(this._computeFitWidth(), 0, 0);
  }

  fitPage() {
    if (!this._doc) return;
    this._fit = false;
    const i = Math.max(0, this.currentPage - 1);
    const b = this._base[i];
    const w = (this._container.clientWidth - 2 * PAD) / b.w;
    const h = (this._container.clientHeight - 2 * PAD) / b.h;
    this._applyScale(Math.min(w, h), 0, 0);
    this.goToPage(i + 1);
  }

  /** Cambia ogni volta che si carica un altro documento. */
  get version() {
    return this._swap;
  }

  /** Misure della pagina n (da 1) in punti. */
  pageSize(n) {
    return this._base[n - 1];
  }

  /** Disegna la pagina n in un canvas largo width px dello schermo; restituisce { promise, cancel() }. */
  renderPage(n, canvas, width) {
    const { w, h } = this._base[n - 1];
    let ratio = Math.max(2, window.devicePixelRatio || 1); // da piccolo il testo si legge meglio così
    const px = width * ratio * (width * ratio * h / w);
    if (px > MAX_CANVAS_PIXELS) ratio *= Math.sqrt(MAX_CANVAS_PIXELS / px);
    const viewport = this._proxies[n - 1].getViewport({ scale: width * ratio / w });
    canvas.width = Math.max(1, Math.round(viewport.width));
    canvas.height = Math.max(1, Math.round(viewport.height));
    return this._proxies[n - 1].render({ canvas, viewport });
  }

  /** PDF nuovo con le sole pagine date (da 1); i link verso le pagine escluse spariscono. */
  async extractPages(pages) {
    const doc = this._doc;
    try {
      const data = await doc.extractPages([{ document: null, includePages: pages.map((n) => n - 1) }]);
      if (data?.length) return data;
    } catch (err) {
      console.error(err);
      if (doc !== this._doc) throw new Error('Intanto il PDF è cambiato: riprova a scaricare le pagine.');
    }
    throw new Error('Non riesco a estrarre queste pagine dal PDF.');
  }

  goToPage(n) {
    if (!this._pages.length) return;
    const i = Math.min(this._pages.length, Math.max(1, Math.round(n))) - 1;
    this._container.scrollTop = Math.max(0, this._tops[i] - PAD);
  }

  onDoubleClick(cb) {
    if (typeof cb === 'function') this._dblCbs.push(cb);
  }

  onStatus(cb) {
    if (typeof cb === 'function') this._statusCbs.push(cb);
  }

  /** cb(url) quando si clicca un link esterno del PDF (la navigazione spetta al chiamante). */
  onExternalLink(cb) {
    if (typeof cb === 'function') this._linkCbs.push(cb);
  }

  highlight({ page, x, y, width = 0, height = 0 }) {
    if (!this._pages.length) return;
    const i = Math.min(this._pages.length, Math.max(1, Math.round(page))) - 1;
    const p = this._pages[i];
    const box = pdfRectToCss({ x, y, width, height }, this._scale);
    const c = this._container;
    const targetTop = this._tops[i] + box.top - c.clientHeight / 3;
    c.scrollTop = Math.max(0, targetTop);
    const boxLeft = (p.div.offsetLeft || 0) + box.left;
    if (boxLeft < c.scrollLeft || boxLeft + box.width > c.scrollLeft + c.clientWidth) {
      c.scrollLeft = Math.max(0, boxLeft - c.clientWidth / 2);
    }
    const el = document.createElement('div');
    el.className = 'pdf-highlight';
    el.style.left = box.left + 'px';
    el.style.top = box.top + 'px';
    el.style.width = box.width + 'px';
    el.style.height = box.height + 'px';
    p.div.appendChild(el);
    const remove = () => el.remove();
    el.addEventListener('animationend', remove);
    setTimeout(remove, HIGHLIGHT_MS + 300);
  }

  /** Pagina scura e testo chiaro (stesse tinte); le immagini restano come sono. */
  setDarkMode(on) {
    if (this._dark === !!on) return;
    this._dark = !!on;
    this._container.classList.toggle('pdf-dark', this._dark);
    for (const p of this._pages) this._updateImages(p);
  }

  destroy() {
    if (this._destroyed) return;
    this._destroyed = true;
    this._gen++;
    clearTimeout(this._renderTimer);
    if (this._statusRaf) cancelAnimationFrame(this._statusRaf);
    this._container.removeEventListener('scroll', this._onScroll);
    this._container.removeEventListener('wheel', this._onWheel);
    this._pagesEl.removeEventListener('dblclick', this._onDbl);
    this._pagesEl.removeEventListener('copy', this._onCopy);
    this._pagesEl.removeEventListener('mousedown', this._onMouseDown);
    this._dropGhost();
    this._teardownPages();
    if (this._doc) {
      try { this._doc.destroy(); } catch { /* ignore */ }
      this._doc = null;
    }
    this._pagesEl.remove();
    this._container.classList.remove('pdf-container', 'pdf-dark');
    this._dblCbs = [];
    this._linkCbs = [];
    this._statusCbs = [];
    this._findCbs = [];
  }

  // ---- internals ----

  // Trascinamento che parte da uno spazio vuoto della pagina (margine, interlinea): Chrome
  // ancorerebbe la selezione in fondo allo strato di testo, quindi la guidiamo noi dalla
  // parola più vicina. Partendo da una parola resta la selezione nativa.
  _startSelection(e) {
    if (e.button !== 0) return;
    const tl = e.target.closest ? e.target.closest('.textLayer') : null;
    if (!tl) return;
    tl.classList.add('selecting');
    document.addEventListener('mouseup', () => tl.classList.remove('selecting'), { once: true });
    if (e.target.tagName === 'SPAN') return;
    const sel = window.getSelection();
    const start = e.shiftKey && sel.rangeCount && this._selectionRange()
      ? { node: sel.anchorNode, offset: sel.anchorOffset }
      : caretNear(tl, e.clientX, e.clientY);
    if (!start) return;
    e.preventDefault();
    if (document.activeElement && document.activeElement !== document.body) document.activeElement.blur();
    const extendTo = (x, y) => {
      const layer = document.elementFromPoint(x, y)?.closest?.('.pdf-page')?.querySelector('.textLayer') || tl;
      const end = caretNear(layer, x, y);
      if (end) sel.setBaseAndExtent(start.node, start.offset, end.node, end.offset);
    };
    if (e.shiftKey) extendTo(e.clientX, e.clientY);
    else sel.collapse(start.node, start.offset);
    let raf = 0;
    let last = null;
    const move = (ev) => {
      last = ev;
      if (!raf) raf = requestAnimationFrame(() => { raf = 0; extendTo(last.clientX, last.clientY); });
    };
    const up = (ev) => {
      document.removeEventListener('mousemove', move);
      if (raf) cancelAnimationFrame(raf);
      extendTo(ev.clientX, ev.clientY);
    };
    document.addEventListener('mousemove', move);
    document.addEventListener('mouseup', up, { once: true });
  }

  // Testo della pagina i (0-based), in cache per documento.
  async _pageText(i) {
    const proxy = this._proxies && this._proxies[i];
    if (!proxy) return null;
    const doc = this._doc;
    this._textCache ||= new Map();
    let entry = this._textCache.get(i);
    if (entry && entry.doc === doc) return entry.promise;
    const promise = proxy.getTextContent().then((tc) => {
      const { str, starts } = buildPageText(tc.items);
      return { items: tc.items, styles: tc.styles || {}, str, starts, folded: {}, height: proxy.getViewport({ scale: 1 }).height };
    });
    entry = { doc, promise };
    this._textCache.set(i, entry);
    promise.catch(() => { if (this._textCache.get(i) === entry) this._textCache.delete(i); });
    return promise;
  }

  // Larghezza relativa di un pezzo di testo nel font (generico) dell'item: più precisa del
  // semplice conteggio dei caratteri per posizionare l'evidenziazione dentro una riga.
  _measure(str, item, styles) {
    if (!str) return 0;
    this._measureCtx ||= document.createElement('canvas').getContext('2d');
    const ctx = this._measureCtx;
    const st = styles && item && styles[item.fontName];
    const family = (st && st.fontFamily) || 'serif';
    const font = `100px ${family}`;
    if (ctx.font !== font) ctx.font = font;
    return ctx.measureText(str).width;
  }

  async _runFind({ fromView = false, scroll = false, keepIndex = -1 } = {}) {
    const f = this._find;
    if (!f || !this._doc) return { index: -1, total: 0 };
    const token = ++this._findToken;
    const doc = this._doc;
    f.matches = null;
    this._emitFind(true);
    const q = foldText(f.query, f.caseSensitive).text;
    const matches = [];
    for (let i = 0; i < this._proxies.length; i++) {
      let entry;
      try {
        entry = await this._pageText(i);
      } catch {
        continue;
      }
      if (token !== this._findToken || doc !== this._doc) return { index: -1, total: 0 };
      if (!entry) continue;
      const key = f.caseSensitive ? 'cs' : 'ci';
      entry.folded[key] ||= foldText(entry.str, f.caseSensitive);
      const measure = (s, it) => this._measure(s, it, entry.styles);
      for (const [a, b] of findMatches(entry.folded[key], q)) {
        const rects = rangeRects(entry.items, entry.starts, entry.height, a, b, measure);
        if (rects.length) matches.push({ page: i, rects });
      }
    }
    f.matches = matches;
    if (!matches.length) f.index = -1;
    else if (keepIndex >= 0) f.index = Math.min(keepIndex, matches.length - 1);
    else if (fromView) {
      const cur = this.currentPage - 1;
      const k = matches.findIndex((m) => m.page >= cur);
      f.index = k < 0 ? 0 : k;
    } else f.index = 0;
    for (let i = 0; i < this._pages.length; i++) this._renderFindLayer(i);
    if (scroll && f.index >= 0) this._scrollToMatch(matches[f.index]);
    this._emitFind();
    return { index: f.index, total: matches.length };
  }

  _stepFind(dir) {
    const f = this._find;
    if (!f || !f.matches || !f.matches.length) return { index: -1, total: f && f.matches ? 0 : -1 };
    const n = f.matches.length;
    const prev = f.matches[f.index];
    f.index = (f.index + dir + n) % n;
    const cur = f.matches[f.index];
    if (prev && prev.page !== cur.page) this._renderFindLayer(prev.page);
    this._renderFindLayer(cur.page);
    this._scrollToMatch(cur);
    this._emitFind();
    return { index: f.index, total: n };
  }

  _clearFindLayer(p) {
    if (p && p.findDiv) {
      p.findDiv.remove();
      p.findDiv = null;
    }
  }

  // Evidenziazioni della pagina i, in % della pagina: seguono lo zoom senza ricostruirle.
  _renderFindLayer(i) {
    const p = this._pages[i];
    if (!p) return;
    this._clearFindLayer(p);
    const f = this._find;
    if (!f || !f.matches) return;
    const b = this._base[i];
    const current = f.matches[f.index];
    let layer = null;
    for (const m of f.matches) {
      if (m.page !== i) continue;
      layer ||= document.createElement('div');
      for (const r of m.rects) {
        const el = document.createElement('div');
        el.className = m === current ? 'pdf-find-hit current' : 'pdf-find-hit';
        el.style.left = (100 * r.x) / b.w + '%';
        el.style.top = (100 * r.y) / b.h + '%';
        el.style.width = (100 * r.width) / b.w + '%';
        el.style.height = (100 * r.height) / b.h + '%';
        layer.appendChild(el);
      }
    }
    if (!layer) return;
    layer.className = 'pdf-findlayer';
    p.div.appendChild(layer);
    p.findDiv = layer;
  }

  _scrollToMatch(m) {
    const i = m.page;
    const p = this._pages[i];
    if (!p) return;
    const r = m.rects[0];
    const box = pdfRectToCss(r, this._scale);
    const c = this._container;
    const top = this._tops[i] + box.top;
    if (top < c.scrollTop + 20 || top + box.height > c.scrollTop + c.clientHeight - 20) {
      c.scrollTop = Math.max(0, top - c.clientHeight / 3);
    }
    const left = (p.div.offsetLeft || 0) + box.left;
    if (left < c.scrollLeft || left + box.width > c.scrollLeft + c.clientWidth) {
      c.scrollLeft = Math.max(0, left - c.clientWidth / 2);
    }
  }

  _emitFind(searching = false) {
    const f = this._find;
    const st = f
      ? { query: f.query, index: f.index, total: f.matches ? f.matches.length : 0, searching: searching || !f.matches }
      : { query: '', index: -1, total: 0, searching: false };
    for (const cb of this._findCbs.slice()) {
      try {
        cb(st);
      } catch (err) {
        console.error(err);
      }
    }
  }

  async _followDest(dest) {
    const doc = this._doc;
    try {
      if (typeof dest === 'string') dest = await doc.getDestination(dest);
      if (!Array.isArray(dest)) return;
      const ref = dest[0];
      let idx;
      if (ref && typeof ref === 'object') idx = await doc.getPageIndex(ref);
      else if (Number.isInteger(ref)) idx = ref;
      else return;
      if (doc !== this._doc || !this._pages[idx]) return;
      const t = destTarget(dest, this._base[idx].h);
      const y = t.y == null ? 0 : t.y * this._scale;
      this._container.scrollTop = Math.max(0, this._tops[idx] + y - PAD);
    } catch (err) {
      console.warn('Destinazione PDF non risolta', err);
    }
  }

  _emitExternalLink(url) {
    for (const cb of this._linkCbs.slice()) {
      try {
        cb(url);
      } catch (err) {
        console.error(err);
      }
    }
  }

  _releaseLayers(p) {
    p.layerToken++;
    p.layersPending = false;
    if (p.textLayerObj) {
      try { p.textLayerObj.cancel(); } catch { /* ignore */ }
      p.textLayerObj = null;
    }
    if (p.textDiv) { p.textDiv.remove(); p.textDiv = null; }
    if (p.linkDiv) { p.linkDiv.remove(); p.linkDiv = null; }
  }

  // Text layer and link boxes are positioned in % of the page and sized through the
  // --total-scale-factor CSS variable, so they follow zoom without being rebuilt.
  async _ensureLayers(i) {
    const p = this._pages[i];
    const proxy = this._proxies[i];
    if (!p || !proxy || p.textDiv || p.layersPending) return;
    const token = ++p.layerToken;
    const gen = this._gen;
    p.layersPending = true;
    let tc;
    let annots = [];
    try {
      [tc, annots] = await Promise.all([
        proxy.getTextContent(),
        proxy.getAnnotations({ intent: 'display' }).catch(() => []),
      ]);
    } catch {
      if (p.layerToken === token) p.layersPending = false;
      return;
    }
    if (p.layerToken !== token || gen !== this._gen || this._destroyed) return;
    p.layersPending = false;

    const b = this._base[i];
    const div = p.div;
    try {
      const tl = document.createElement('div');
      tl.className = 'textLayer';
      const obj = new pdfjsLib.TextLayer({
        textContentSource: tc,
        container: tl,
        viewport: proxy.getViewport({ scale: this._scale }),
      });
      tl.style.width = '100%';
      tl.style.height = '100%';
      div.appendChild(tl);
      p.textDiv = tl;
      p.textLayerObj = obj;
      await obj.render();
      if (p.layerToken !== token) return;
      const eoc = document.createElement('div');
      eoc.className = 'endOfContent';
      tl.appendChild(eoc);
    } catch (err) {
      if (err && err.name !== 'AbortException') console.warn('Text layer non creato', err);
      if (p.layerToken !== token) return;
    }

    const vp1 = proxy.getViewport({ scale: 1 });
    const links = document.createElement('div');
    links.className = 'pdf-linklayer';
    for (const a of annots || []) {
      if (!a || a.subtype !== 'Link' || !a.rect) continue;
      const url = a.url || a.unsafeUrl || null;
      if (!url && !a.dest) continue;
      const r = rectToPercent(viewportRect(vp1, a.rect), b.w, b.h);
      if (!r) continue;
      const el = document.createElement('a');
      el.className = 'pdf-link';
      el.style.left = r.left + '%';
      el.style.top = r.top + '%';
      el.style.width = r.width + '%';
      el.style.height = r.height + '%';
      if (url) el.title = url;
      el.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (url) this._emitExternalLink(url);
        else this._followDest(a.dest);
      });
      links.appendChild(el);
    }
    if (links.childNodes.length) {
      div.appendChild(links);
      p.linkDiv = links;
    }
  }

  _computeFitWidth() {
    const maxW = Math.max(...this._base.map((b) => b.w), 1);
    // Se la barra verticale non c'è ancora (primo caricamento) ne riserviamo lo spazio,
    // altrimenti comparirebbe dopo e causerebbe uno scroll orizzontale.
    const c = this._container;
    const reserve = c.scrollHeight > c.clientHeight ? 0 : 18;
    return clampScale((c.clientWidth - 2 * PAD - reserve - 1) / maxW);
  }

  _zoomCentered(s) {
    if (!this._doc) {
      this._scale = clampScale(s);
      return;
    }
    this._fit = false;
    this._applyScale(s, this._container.clientWidth / 2, this._container.clientHeight / 2);
  }

  // cx, cy: anchor point in container viewport coordinates (px).
  _applyScale(s, cx, cy) {
    s = clampScale(s);
    const old = this._scale;
    if (!this._doc || Math.abs(s - old) < 1e-6) return;
    const c = this._container;
    const y = c.scrollTop + cy;
    const i = pageIndexAt(this._tops, this._heights, y);
    const frac = this._heights[i] > 0 ? (y - this._tops[i]) / this._heights[i] : 0;
    const absX = c.scrollLeft + cx;
    this._scale = s;
    this._relayout();
    c.scrollTop = this._tops[i] + frac * this._heights[i] - cy;
    c.scrollLeft = absX * (s / old) - cx;
    this._scheduleRender(40);
    this._emitStatus();
  }

  _getAnchor() {
    if (!this._pages.length) return null;
    const c = this._container;
    const i = pageIndexAt(this._tops, this._heights, c.scrollTop);
    const h = this._heights[i];
    return { page: i, frac: h > 0 ? (c.scrollTop - this._tops[i]) / h : 0, left: c.scrollLeft };
  }

  _buildPages() {
    const frag = document.createDocumentFragment();
    this._pages = this._base.map(() => {
      const div = document.createElement('div');
      div.className = 'pdf-page';
      frag.appendChild(div);
      return {
        div, canvas: null, images: [], imagesCanvas: null, task: null, token: 0, rendered: 0, pending: 0,
        layerToken: 0, layersPending: false, textDiv: null, textLayerObj: null, linkDiv: null, findDiv: null,
      };
    });
    this._pagesEl.replaceChildren(frag);
  }

  _relayout() {
    const s = this._scale;
    this._heights = this._base.map((b) => b.h * s);
    const { tops } = computeTops(this._heights, PAD, PAD);
    this._tops = tops;
    for (let i = 0; i < this._pages.length; i++) {
      const st = this._pages[i].div.style;
      st.width = this._base[i].w * s + 'px';
      st.height = this._heights[i] + 'px';
      st.setProperty('--total-scale-factor', String(s));
      st.setProperty('--scale-factor', String(s));
    }
  }

  _startObserver() {
    this._stopObserver();
    this._visible.clear();
    this._observer = new IntersectionObserver(
      (entries) => {
        for (const e of entries) {
          const i = this._pages.findIndex((p) => p.div === e.target);
          if (i < 0) continue;
          if (e.isIntersecting) this._visible.add(i);
          else {
            this._visible.delete(i);
            this._releasePage(i);
          }
        }
        this._scheduleRender(0);
      },
      { root: this._container, rootMargin: `${Math.max(400, this._container.clientHeight)}px 0px` }
    );
    for (const p of this._pages) this._observer.observe(p.div);
  }

  _stopObserver() {
    if (this._observer) this._observer.disconnect();
    this._observer = null;
  }

  _scheduleRender(delay) {
    clearTimeout(this._renderTimer);
    this._renderTimer = setTimeout(() => this._renderVisible(), delay);
  }

  _renderVisible() {
    if (this._destroyed) return;
    for (const i of this._visible) {
      this._renderPage(i);
      this._ensureLayers(i);
    }
  }

  _cancelTask(p) {
    p.token++;
    p.pending = 0;
    if (p.task) {
      try { p.task.cancel(); } catch { /* ignore */ }
      p.task = null;
    }
  }

  _releasePage(i) {
    const p = this._pages[i];
    if (!p) return;
    this._cancelTask(p);
    this._releaseLayers(p);
    if (p.canvas) {
      p.canvas.width = p.canvas.height = 0;
      p.canvas.remove();
      p.canvas = null;
    }
    p.images = [];
    this._updateImages(p);
    p.rendered = 0;
  }

  async _renderPage(i) {
    const p = this._pages[i];
    const proxy = this._proxies[i];
    if (!p || !proxy) return;
    const scale = this._scale;
    if (p.rendered === scale || p.pending === scale) return;
    this._cancelTask(p);
    const token = p.token;
    const gen = this._gen;
    p.pending = scale;

    let ratio = window.devicePixelRatio || 1;
    const b = this._base[i];
    const px = b.w * scale * ratio * b.h * scale * ratio;
    if (px > MAX_CANVAS_PIXELS) ratio *= Math.sqrt(MAX_CANVAS_PIXELS / px);
    const viewport = proxy.getViewport({ scale: scale * ratio });
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.floor(viewport.width));
    canvas.height = Math.max(1, Math.floor(viewport.height));

    let task;
    let ops = null; // comandi di disegno della pagina: dicono dove sono le immagini
    let images = [];
    try {
      task = proxy.render({ canvas, viewport, operationsFilter: (_i, list) => { ops = list; return true; } });
      p.task = task;
      await task.promise;
      if (ops) images = imageRegions(ops, pdfjsLib.OPS, viewport);
    } catch (err) {
      if (p.token === token) {
        p.task = null;
        p.pending = 0;
      }
      if (err && err.name === 'RenderingCancelledException') return;
      console.error('PDF render error (pagina ' + (i + 1) + ')', err);
      return;
    }
    if (p.token !== token || gen !== this._gen || this._destroyed) return;
    p.task = null;
    p.pending = 0;
    if (p.canvas) {
      p.canvas.width = p.canvas.height = 0;
      p.canvas.remove();
    }
    p.div.insertBefore(canvas, p.div.firstChild);
    p.canvas = canvas;
    p.images = images;
    this._updateImages(p);
    p.rendered = scale;
    if (this._compose) {
      // Nascosta finché non parte l'animazione; se non partisse, ricompare da sola.
      for (const c of p.div.querySelectorAll(':scope > canvas')) c.animate([{ opacity: 0 }, { opacity: 0 }], 3000);
    }
    this._checkDrawn();
  }

  // In modalità scura copia i pixel originali delle immagini in un canvas sopra la pagina
  // (grande solo quanto serve), così il filtro che scurisce non le tocca.
  _updateImages(p) {
    if (p.imagesCanvas) {
      p.imagesCanvas.width = p.imagesCanvas.height = 0;
      p.imagesCanvas.remove();
      p.imagesCanvas = null;
    }
    if (!this._dark || !p.canvas || !p.images.length) return;
    const { width: W, height: H } = p.canvas;
    const x0 = Math.floor(Math.min(...p.images.map((r) => r.box[0])) * W);
    const y0 = Math.floor(Math.min(...p.images.map((r) => r.box[1])) * H);
    const w = Math.ceil(Math.max(...p.images.map((r) => r.box[2])) * W) - x0;
    const h = Math.ceil(Math.max(...p.images.map((r) => r.box[3])) * H) - y0;
    if (!(w > 0) || !(h > 0)) return;
    const c = document.createElement('canvas');
    c.className = 'pdf-images';
    c.width = w;
    c.height = h;
    Object.assign(c.style, {
      left: (100 * x0) / W + '%', top: (100 * y0) / H + '%', width: (100 * w) / W + '%', height: (100 * h) / H + '%',
    });
    const ctx = c.getContext('2d');
    ctx.translate(-x0, -y0);
    for (const { quad, box } of p.images) {
      ctx.save();
      ctx.beginPath();
      ctx.rect(box[0] * W, box[1] * H, (box[2] - box[0]) * W, (box[3] - box[1]) * H);
      ctx.clip();
      ctx.beginPath();
      for (let k = 0; k < 8; k += 2) ctx.lineTo(quad[k] * W, quad[k + 1] * H);
      ctx.clip();
      ctx.drawImage(p.canvas, 0, 0);
      ctx.restore();
    }
    p.canvas.after(c);
    p.imagesCanvas = c;
  }

  _teardownPages() {
    clearTimeout(this._renderTimer);
    this._stopObserver();
    this._visible.clear();
    for (const p of this._pages) {
      this._cancelTask(p);
      this._releaseLayers(p);
      if (p.canvas) p.canvas.width = p.canvas.height = 0;
      if (p.imagesCanvas) p.imagesCanvas.width = p.imagesCanvas.height = 0;
    }
    this._pages = [];
    this._pagesEl.replaceChildren();
    this._checkDrawn();
  }

  /** Indici delle pagine che si vedono, anche in parte. */
  _inView() {
    const top = this._container.scrollTop;
    const bottom = top + this._container.clientHeight;
    return this._pages.map((_, i) => i).filter((i) => this._tops[i] < bottom && this._tops[i] + this._heights[i] > top);
  }

  /**
   * Aspetta che le pagine visibili siano disegnate e restituisce i loro canvas; [] se non ce ne sono
   * (riquadro nascosto, altro documento) o se dopo ms non sono ancora pronte.
   */
  whenDrawn(ms = 2500) {
    return new Promise((resolve) => {
      const finish = (canvases) => {
        clearTimeout(timer);
        this._drawWaiters.delete(finish);
        resolve(canvases);
      };
      const timer = setTimeout(() => finish([]), ms);
      this._drawWaiters.add(finish);
      this._checkDrawn();
    });
  }

  _checkDrawn() {
    if (!this._drawWaiters.size) return;
    const canvases = this._inView().map((i) => this._pages[i].canvas);
    if (canvases.every(Boolean)) for (const finish of [...this._drawWaiters]) finish(canvases);
  }

  /** Dopo load con effect 'compose': le pagine tornano visibili; chi chiama le anima subito. */
  async drawnToCompose() {
    const swap = this._swap;
    const canvases = await this.whenDrawn(10000); // con la seconda passata in corso può volerci di più
    if (swap !== this._swap || this._destroyed) return [];
    this._compose = false;
    for (const c of this._pagesEl.querySelectorAll('canvas')) for (const a of c.getAnimations()) a.cancel();
    return canvases;
  }

  // Dissolvenza: le pagine visibili passano in una copia ferma sopra il riquadro, che svanisce
  // quando quelle nuove sono disegnate (così non si vede la pagina bianca nel frattempo).
  _takeGhost() {
    const view = this._inView().map((i) => this._pages[i]).filter((p) => p.canvas);
    if (!view.length) return; // non ancora disegnate: vale la copia di prima, se c'è
    this._dropGhost();
    const c = this._container;
    const el = document.createElement('div');
    el.className = 'pdf-ghost' + (this._dark ? ' pdf-dark' : '');
    Object.assign(el.style, {
      width: c.clientWidth + 'px', height: c.clientHeight + 'px', background: getComputedStyle(c).backgroundColor,
    });
    for (const p of view) {
      const page = document.createElement('div');
      page.className = 'pdf-page';
      Object.assign(page.style, {
        left: p.div.offsetLeft - c.scrollLeft + 'px', top: p.div.offsetTop - c.scrollTop + 'px',
        width: p.div.style.width, height: p.div.style.height,
      });
      for (const canvas of [p.canvas, p.imagesCanvas]) {
        if (!canvas) continue;
        for (const a of canvas.getAnimations()) a.cancel();
        page.appendChild(canvas);
      }
      p.canvas = p.imagesCanvas = null;
      el.appendChild(page);
    }
    c.after(el);
    this._ghost = { el, scrollTop: c.scrollTop };
  }

  _fadeGhost() {
    const ghost = this._ghost;
    if (!ghost) return;
    ghost.el.animate([{ opacity: 1 }, { opacity: 0 }], { duration: FADE_MS, easing: 'ease-out', fill: 'forwards' });
    setTimeout(() => { if (this._ghost === ghost) this._dropGhost(); }, FADE_MS);
  }

  _dropGhost() {
    if (!this._ghost) return;
    for (const c of this._ghost.el.querySelectorAll('canvas')) c.width = c.height = 0;
    this._ghost.el.remove();
    this._ghost = null;
  }

  _emitStatus() {
    if (!this._statusCbs.length) return;
    const st = { page: this.currentPage, pageCount: this.pageCount, scale: this._scale };
    for (const cb of this._statusCbs.slice()) {
      try {
        cb(st);
      } catch (err) {
        console.error(err);
      }
    }
  }
}

// Posizione nel testo (nodo e offset) più vicina al punto, dentro uno strato di testo.
function caretNear(textLayer, x, y) {
  const nodes = [];
  const rects = [];
  for (const s of textLayer.querySelectorAll('span')) {
    const node = s.firstChild;
    if (!node || node.nodeType !== Node.TEXT_NODE || !node.length) continue;
    const r = s.getBoundingClientRect();
    if (r.width <= 0 || r.height <= 0) continue;
    nodes.push(node);
    rects.push(r);
  }
  const i = nearestRect(rects, x, y);
  if (i < 0) return null;
  const node = nodes[i];
  const r = rects[i];
  if (x <= r.left) return { node, offset: 0 };
  if (x >= r.right) return { node, offset: node.length };
  const cp = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, r.top + r.height / 2) : null;
  if (cp && cp.offsetNode === node) return { node, offset: cp.offset };
  return { node, offset: Math.round((node.length * (x - r.left)) / r.width) };
}

// pdf.js 6 non espone più viewport.convertToViewportRectangle: applichiamo a mano la
// matrice del viewport ai due vertici del rettangolo [x1, y1, x2, y2] (spazio PDF).
function viewportRect(viewport, rect) {
  if (typeof viewport.convertToViewportRectangle === 'function') return viewport.convertToViewportRectangle(rect);
  const [a, b, c, d, e, f] = viewport.transform;
  const pt = (x, y) => [a * x + c * y + e, b * x + d * y + f];
  const [x1, y1] = pt(rect[0], rect[1]);
  const [x2, y2] = pt(rect[2], rect[3]);
  return [x1, y1, x2, y2];
}
