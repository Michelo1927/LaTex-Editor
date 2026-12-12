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
  ZOOM_STEP,
} from './pdfviewer-utils.js';

const PAD = 12; // outer padding and gap between pages (CSS px)
const MAX_CANVAS_PIXELS = 32 * 1024 * 1024;
const HIGHLIGHT_MS = 1500;

const STYLE = `
.pdf-container { overflow: auto; position: relative; background: #4a4d52; }
.pdf-pages { display: flex; flex-direction: column; align-items: flex-start; gap: ${PAD}px;
  padding: ${PAD}px; box-sizing: border-box; width: max-content; min-width: 100%; }
.pdf-page { position: relative; flex: none; margin: 0 auto; background: #fff;
  box-shadow: 0 1px 4px rgba(0,0,0,.45); overflow: hidden; --scale-round-x: 1px; --scale-round-y: 1px; }
.pdf-page canvas { position: absolute; left: 0; top: 0; width: 100%; height: 100%; display: block; z-index: 0; }
.pdf-page .textLayer { position: absolute; inset: 0; overflow: hidden; opacity: 1; line-height: 1;
  letter-spacing: normal; word-spacing: normal; text-align: initial; transform-origin: 0 0;
  forced-color-adjust: none; z-index: 1; color-scheme: only light;
  --min-font-size: 1; --text-scale-factor: calc(var(--total-scale-factor) * var(--min-font-size));
  --min-font-size-inv: calc(1 / var(--min-font-size)); }
.pdf-page .textLayer :is(span, br) { color: transparent; position: absolute; white-space: pre;
  cursor: text; transform-origin: 0 0; user-select: text; -webkit-user-select: text; }
.pdf-page .textLayer > :not(.markedContent), .pdf-page .textLayer .markedContent span:not(.markedContent) {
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
.pdf-link:hover { outline: 1px solid rgba(40,110,230,.75); background: rgba(40,110,230,.08); }
.pdf-highlight { z-index: 3; position: absolute; pointer-events: none; box-sizing: border-box;
  border: 2px solid rgba(255,140,0,.95); background: rgba(255,214,0,.35); border-radius: 2px;
  animation: pdf-highlight-fade ${HIGHLIGHT_MS}ms ease-out forwards; }
@keyframes pdf-highlight-fade { 0% { opacity: 1; } 70% { opacity: 1; } 100% { opacity: 0; } }
.pdf-dark .pdf-page canvas { filter: invert(0.9) hue-rotate(180deg); }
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
    this._gen = 0; // load generation
    this._visible = new Set();
    this._observer = null;
    this._hasLoaded = false;
    this._dark = false;
    this._dblCbs = [];
    this._linkCbs = [];
    this._statusCbs = [];
    this._statusRaf = 0;
    this._renderTimer = 0;
    this._destroyed = false;

    this._onScroll = () => {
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
      this._applyScale(this._scale * factor, e.clientX - r.left, e.clientY - r.top);
    };
    this._onDbl = async (e) => {
      const pageEl = e.target.closest ? e.target.closest('.pdf-page') : null;
      if (!pageEl) return;
      const idx = this._pages.findIndex((p) => p.div === pageEl);
      if (idx < 0) return;
      const rect = pageEl.getBoundingClientRect();
      const { x, y } = clientToPdfPoint(e.clientX - rect.left, e.clientY - rect.top, this._scale);
      let word = null;
      try {
        word = await this.wordAt(idx + 1, x, y);
      } catch { /* testo non disponibile */ }
      for (const cb of this._dblCbs.slice()) {
        try {
          cb({ page: idx + 1, x, y, word });
        } catch (err) {
          console.error(err);
        }
      }
    };
    container.addEventListener('scroll', this._onScroll, { passive: true });
    container.addEventListener('wheel', this._onWheel, { passive: false });
    this._pagesEl.addEventListener('dblclick', this._onDbl);
  }

  // ---- public API ----

  /** Parola del PDF sotto il punto (coordinate PDF, origine in alto a sinistra). */
  async wordAt(pageNum, x, y) {
    const proxy = this._proxies && this._proxies[pageNum - 1];
    if (!proxy) return null;
    this._textCache ||= new Map();
    let entry = this._textCache.get(pageNum);
    if (!entry || entry.doc !== this._doc) {
      const tc = await proxy.getTextContent();
      entry = { doc: this._doc, items: tc.items, height: proxy.getViewport({ scale: 1 }).height };
      this._textCache.set(pageNum, entry);
    }
    return wordAtPoint(entry.items, entry.height, x, y);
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

  async load(data, { keepPosition = true } = {}) {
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
    this._teardownPages();
    const oldDoc = this._doc;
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
    this._emitStatus();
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

  fitWidth() {
    if (!this._doc) return;
    this._applyScale(this._computeFitWidth(), 0, 0);
  }

  fitPage() {
    if (!this._doc) return;
    const i = Math.max(0, this.currentPage - 1);
    const b = this._base[i];
    const w = (this._container.clientWidth - 2 * PAD) / b.w;
    const h = (this._container.clientHeight - 2 * PAD) / b.h;
    this._applyScale(Math.min(w, h), 0, 0);
    this.goToPage(i + 1);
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

  setDarkMode(on) {
    this._dark = !!on;
    this._container.classList.toggle('pdf-dark', this._dark);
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
  }

  // ---- internals ----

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
      tl.addEventListener('mousedown', () => {
        tl.classList.add('selecting');
        document.addEventListener('mouseup', () => tl.classList.remove('selecting'), { once: true });
      });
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
        div, canvas: null, task: null, token: 0, rendered: 0, pending: 0,
        layerToken: 0, layersPending: false, textDiv: null, textLayerObj: null, linkDiv: null,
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
    try {
      task = proxy.render({ canvas, viewport });
      p.task = task;
      await task.promise;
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
    p.rendered = scale;
  }

  _teardownPages() {
    clearTimeout(this._renderTimer);
    this._stopObserver();
    this._visible.clear();
    for (const p of this._pages) {
      this._cancelTask(p);
      this._releaseLayers(p);
      if (p.canvas) p.canvas.width = p.canvas.height = 0;
    }
    this._pages = [];
    this._pagesEl.replaceChildren();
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
