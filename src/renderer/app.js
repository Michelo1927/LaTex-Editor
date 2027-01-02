// Orchestratore dell'interfaccia: progetto, editor, albero, PDF, compilazione, SyncTeX.
import { createEditor } from './editor.js';
import { FileTree } from './filetree.js';
import { PdfViewer } from './pdfviewer.js';
import { buildProjectIndex } from './completion.js';
import { createFormatBar, figureSnippet, slugify } from './formatbar.js';
import { snippet } from '@codemirror/autocomplete';
import { FileTabs } from './tabs.js';
import { imageFolder, defaultImageName, imageExt, pathFromMain, insideFigure, loadsGraphicx } from './pasteimage.js';
import { clipboardTable, tableLatex, tableRows, describeTable, insideTabular, insideArray } from './pastetable.js';
import { parseBib, extractDoi } from './bibtex.js';
import { SearchPanel } from './searchpanel.js';
import { HistoryPanel } from './historypanel.js';
import { OutlinePanel } from './outlinepanel.js';
import { buildOutline, wordCount } from './texanalysis.js';
import { runChecks } from './checks.js';
import { ChecksPanel } from './checkspanel.js';
import { explainDiagnostic } from './errorhelp.js';
import { symbolAt, findDefinition, renameSymbolEdits, renameFileEdits, validName } from './refactor.js';
import { playLetterDust } from './letterdust.js';
import { openTour, showExample, tourSteps } from './tour.js';
import { parsePages, formatPages } from './pagerange.js';
import { PagesPreview } from './pagespreview.js';

const api = window.api;
const $ = (id) => document.getElementById(id);

const TEXT_RE = /\.(tex|bib|sty|cls|bst|txt|md|tikz|ltx|dtx|ins|cfg|def|bbx|cbx|lbx|csv|dat|json|ya?ml|toml|lua|py)$/i;
const IMAGE_RE = /\.(png|jpe?g|gif|svg|webp|bmp)$/i;

const state = {
  settings: null,
  project: null, // { dir, name, mainFile }
  tree: [],
  sources: new Map(), // path -> contenuto (.tex/.bib) per l'indice di completamento
  index: { labels: [], citeKeys: [], files: [], macros: {} },
  dirty: new Set(), // modificati e non ancora salvati
  writing: new Map(), // path -> numero di salvataggi in corso
  revs: new Map(), // path -> contatore delle modifiche fatte nell'editor
  compiling: false,
  pendingCompile: null, // opzioni della compilazione da fare appena finisce quella in corso
  diagnostics: [],
  rawOutput: '',
  rawLog: '',
  hasPdf: false,
  needsBiber: null, // { reason, version }: l'ultima compilazione si è fermata perché manca biber
  edits: 0, // cresce a ogni cambiamento dei sorgenti
  editsAtRun: 0, // edits all'inizio dell'ultima compilazione
  compiledEdits: 0, // edits della compilazione da cui viene diagnostics
  compiled: false, // diagnostics viene da una compilazione arrivata in fondo
  dustDue: false, // il PDF di questo progetto non si è ancora visto: la prima volta è animato
};

let editor;
let tree;
let pdf;
let onPdfStatus = null; // avvisa la finestra «Scarica PDF» quando cambia il PDF
let stopDust = () => {}; // conclude subito l'animazione del primo PDF
let dustTurn = 0;
let saveTimer = null;
let autoTimer = null;
let indexTimer = null;

// ================================================================= UI helpers
function toast(msg, kind = 'info', ms = 4000) {
  const t = document.createElement('div');
  t.className = 'toast ' + kind;
  t.textContent = msg;
  $('toasts').appendChild(t);
  setTimeout(() => t.remove(), ms);
}

/** Avviso di un file salvato fuori dal progetto: un clic apre la cartella con il file selezionato, la ✕ lo chiude. */
function savedToast(msg, file) {
  const t = document.createElement('div');
  t.className = 'toast ok action';
  const open = document.createElement('button');
  open.className = 'toast-open';
  const hint = document.createElement('span');
  hint.className = 'toast-hint';
  hint.textContent = 'Apri la cartella';
  open.append(msg, hint);
  const close = document.createElement('button');
  close.className = 'toast-close';
  close.textContent = '✕';
  close.title = 'Chiudi';
  close.setAttribute('aria-label', 'Chiudi l\'avviso');
  t.append(open, close);
  let timer;
  const stop = () => clearTimeout(timer);
  const wait = () => { stop(); timer = setTimeout(() => t.remove(), 10000); };
  t.onmouseenter = stop; // non deve sparire mentre lo si sta per usare
  t.onmouseleave = () => { if (!t.contains(document.activeElement)) wait(); };
  t.addEventListener('focusin', stop);
  t.addEventListener('focusout', (e) => { if (!t.contains(e.relatedTarget) && !t.matches(':hover')) wait(); });
  t.onmousedown = (e) => e.preventDefault(); // il cursore resta dov'era nell'editor
  close.onclick = () => t.remove();
  open.onclick = () => {
    t.remove();
    api.showInFolder(file).catch((e) => toast(errMsg(e), 'error', 9000));
  };
  $('toasts').appendChild(t);
  wait();
}

function setStatus(msg, cls = '') {
  const el = $('status-msg');
  el.textContent = msg;
  el.className = cls;
}

let focusBefore = null; // cosa aveva il fuoco prima della finestra di dialogo

/** Mostra la finestra di dialogo e le dà il fuoco: quello che si scrive non deve finire nel documento dietro. */
function showDialog() {
  const bd = $('modal-backdrop');
  const body = $('modal-body');
  tree?.cancelRename(); // perdendo il fuoco confermerebbe un nome scritto a metà
  if (bd.hidden) focusBefore = document.activeElement;
  document.querySelectorAll('.toast.action').forEach((t) => t.remove()); // coprirebbero i pulsanti della finestra
  bd.hidden = false;
  body.scrollTop = 0; // resterebbe lo scorrimento della finestra di prima
  // Al testo e non a un pulsante: uno spazio battuto mentre la finestra compare la confermerebbe.
  body.tabIndex = -1;
  body.focus({ preventScroll: true });
}

function hideDialog() {
  const bd = $('modal-backdrop');
  const active = document.activeElement;
  const back = bd.contains(active) || active === document.body; // body: si è cliccato sul velo
  bd.hidden = true;
  if (back) focusBefore?.focus({ preventScroll: true }); // si riprende a scrivere da dov'eri
  focusBefore = null;
}

// «Annulla», «Taglia» e «Incolla» dei menu arrivano all'editor anche quando il fuoco è altrove, e il fuoco può
// tornargli se finisce un'operazione partita prima. I tasti si fermano senza annullarli: Invio ed Esc servono alla finestra.
for (const type of ['beforeinput', 'cut', 'paste', 'keydown']) {
  document.addEventListener(type, (e) => {
    const bd = $('modal-backdrop');
    if (bd.hidden || bd.contains(e.target)) return;
    if (type !== 'keydown') e.preventDefault();
    e.stopPropagation();
  }, true);
}

/** Con una finestra di dialogo aperta Tab gira tra i suoi comandi, senza arrivare all'app che sta dietro. */
function keepTabInDialog(e) {
  const bd = $('modal-backdrop');
  if (e.key !== 'Tab' || e.ctrlKey || e.altKey || e.metaKey || bd.hidden) return;
  const controls = 'a[href], button, input, select, textarea, .pp-scroll';
  const body = $('modal-body');
  const stops = [...bd.querySelectorAll(controls)]
    .filter((el) => !el.disabled && el.tabIndex >= 0 && el.checkVisibility() && !(el.type === 'radio' && !el.checked)); // delle scelte conta quella attiva
  // Un testo lungo senza comandi (le scorciatoie) si scorre con le frecce: anche lui riceve Tab.
  const scrolls = body.scrollHeight > body.clientHeight && !body.querySelector(controls);
  if (scrolls) stops.unshift(body);
  body.tabIndex = scrolls ? 0 : -1;
  const at = stops.indexOf(document.activeElement);
  const edge = e.shiftKey ? at <= 0 : at === stops.length - 1;
  if (bd.contains(document.activeElement) && !edge) return; // in mezzo ci pensa il browser
  e.preventDefault();
  e.stopPropagation();
  stops.at(e.shiftKey ? -1 : 0)?.focus();
}
document.addEventListener('keydown', keepTabInDialog, true);

/**
 * Finestra modale generica. Restituisce il valore del pulsante premuto (o del campo di testo).
 * preview: finestra grande con un'anteprima a sinistra (.pages-preview nel contenuto).
 * check: chiamata quando si conferma; se dà false la finestra resta aperta.
 */
function modal({ title, body = '', html = false, wide = false, preview = false, input = null, check = null, buttons = [{ label: 'OK', value: true, primary: true }] }) {
  return new Promise((resolve) => {
    const bd = $('modal-backdrop');
    $('modal-title').textContent = title;
    bd.querySelector('.modal').classList.toggle('wide', wide);
    bd.querySelector('.modal').classList.toggle('with-preview', preview);
    if (html) $('modal-body').innerHTML = body;
    else $('modal-body').textContent = body;
    const inp = $('modal-input');
    inp.hidden = input == null;
    $('modal-progress').hidden = true;
    const btns = $('modal-buttons');
    btns.replaceChildren();
    const close = (val) => {
      hideDialog();
      document.removeEventListener('keydown', onKey, true);
      resolve(val);
    };
    const primary = buttons.find((b) => b.primary);
    const onKey = (e) => {
      if (e.key === 'Escape') { e.preventDefault(); close(null); }
      // Su un pulsante della finestra Invio preme quel pulsante (es. Annulla), non quello principale.
      if (e.key === 'Enter' && primary && !(e.target.closest?.('button') && bd.contains(e.target))) {
        e.preventDefault();
        if (check && !check()) return;
        close(input != null ? (primary.value === true ? inp.value.trim() : primary.value) : primary.value);
      }
    };
    for (const b of buttons) {
      const el = document.createElement('button');
      el.textContent = b.label;
      if (b.primary) el.className = 'primary';
      if (b.danger) el.className = 'danger';
      el.onclick = () => {
        if (b.primary && check && !check()) return;
        close(input != null && b.value === true ? inp.value.trim() : b.value);
      };
      btns.appendChild(el);
    }
    showDialog();
    document.addEventListener('keydown', onKey, true);
    if (input != null) {
      inp.value = input.value || '';
      setTimeout(() => {
        inp.focus();
        const sel = input.select ?? [0, inp.value.length];
        inp.setSelectionRange(sel[0], sel[1]);
      }, 0);
    }
  });
}

function progressModal(title, body) {
  document.querySelector('#modal-backdrop .modal').classList.remove('with-preview');
  $('modal-title').textContent = title;
  $('modal-body').textContent = body;
  $('modal-input').hidden = true;
  $('modal-buttons').replaceChildren();
  const prog = $('modal-progress');
  prog.hidden = false;
  prog.classList.add('indeterminate');
  showDialog();
  return {
    update(frac, text) {
      if (text) $('modal-body').textContent = text;
      if (frac == null) prog.classList.add('indeterminate');
      else {
        prog.classList.remove('indeterminate');
        prog.querySelector('.bar').style.width = Math.round(frac * 100) + '%';
      }
    },
    close() {
      hideDialog();
      prog.hidden = true;
      prog.querySelector('.bar').style.width = '0';
    },
  };
}

function showContextMenu(items, x, y) {
  const menu = $('context-menu');
  menu.replaceChildren();
  for (const it of items) {
    if (it === '-') {
      const s = document.createElement('div');
      s.className = 'dropdown-sep';
      menu.appendChild(s);
      continue;
    }
    const b = document.createElement('button');
    b.textContent = it.label;
    if (it.danger) b.className = 'danger';
    b.onclick = () => { menu.hidden = true; it.run(); };
    menu.appendChild(b);
  }
  menu.hidden = false;
  const r = menu.getBoundingClientRect();
  menu.style.left = Math.min(x, innerWidth - r.width - 6) + 'px';
  menu.style.top = Math.min(y, innerHeight - r.height - 6) + 'px';
}

function errMsg(e) {
  return String(e?.message || e).replace(/^Error invoking remote method '[^']+': (Error: )?/, '');
}

// ================================================================= tema e layout
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  $('btn-theme').textContent = theme === 'dark' ? '☀' : '☾';
  editor?.setTheme(theme === 'dark');
  applyPdfDark();
}

/** Il PDF è scuro solo con il tema scuro e la spunta «PDF scuro» attiva. */
function applyPdfDark() {
  const { theme, pdfDark } = state.settings;
  $('pdf-dark').checked = !!pdfDark;
  pdf?.setDarkMode(theme === 'dark' && !!pdfDark);
}

function toggleTheme() {
  const theme = state.settings.theme === 'dark' ? 'light' : 'dark';
  state.settings.theme = theme;
  applyTheme(theme);
  api.settings.set({ theme });
}

// Nella finestra piccola le misure comode in quella grande non lasciano posto al testo: ognuna ha le sue.
const LAYOUTS = {
  layout: { sidebar: 240, pdf: 0.45, log: 220 },
  layoutSmall: { sidebar: 180, pdf: 0.36, log: 150 },
};
const layoutKey = () => (innerWidth < 1100 ? 'layoutSmall' : 'layout');
let layoutShown = null;

/** Misure dei pannelli per la finestra di adesso. Fino alla 0.3.7 di un pannello nascosto si salvava 0: non vale. */
function layoutSizes() {
  const saved = Object.entries(state.settings[layoutShown] || {}).filter(([, size]) => size > 0);
  return { ...LAYOUTS[layoutShown], ...Object.fromEntries(saved) };
}

function applyLayout() {
  layoutShown = layoutKey();
  const l = layoutSizes();
  $('sidebar').style.width = l.sidebar + 'px';
  $('pdf-pane').style.width = Math.round(l.pdf * 100) + '%';
  $('log-panel').style.height = l.log + 'px';
}

/** Allinea l'inizio della barra di stato alla colonna del sorgente (dopo la barra laterale). */
function applyStatusInset() {
  const side = $('sidebar').getBoundingClientRect().width; // 0 se nascosta
  $('statusbar').style.paddingLeft = (side ? side + $('resizer-left').offsetWidth : 0) + 8 + 'px';
}

function saveLayout() {
  const ws = $('workspace').getBoundingClientRect().width;
  const old = layoutSizes();
  // Un pannello nascosto misura 0: resta la misura di prima.
  const layout = {
    sidebar: $('sidebar').getBoundingClientRect().width || old.sidebar,
    pdf: $('workspace').classList.contains('layout-split') ? $('pdf-pane').getBoundingClientRect().width / ws : old.pdf,
    log: $('log-panel').getBoundingClientRect().height || old.log,
  };
  state.settings[layoutShown] = layout;
  api.settings.set({ [layoutShown]: layout });
}

/** Riadatta il PDF alla larghezza del riquadro; da solo a tutta finestra tiene l'ingrandimento che ha. */
function refitPdf() {
  if (state.hasPdf && $('workspace').classList.contains('layout-split')) pdf.fitWidthIfAuto();
}

function setupResizers() {
  const drag = (el, cls, onMove) => {
    el.addEventListener('mousedown', (e) => {
      e.preventDefault();
      el.classList.add('dragging');
      document.body.classList.add(cls);
      const move = (ev) => onMove(ev);
      const up = () => {
        el.classList.remove('dragging');
        document.body.classList.remove(cls);
        removeEventListener('mousemove', move);
        removeEventListener('mouseup', up);
        saveLayout();
        refitPdf();
      };
      addEventListener('mousemove', move);
      addEventListener('mouseup', up);
    });
  };
  drag($('resizer-left'), 'resizing', (ev) => {
    const w = Math.min(Math.max(ev.clientX, 150), 500);
    $('sidebar').style.width = w + 'px';
  });
  drag($('resizer-right'), 'resizing', (ev) => {
    const ws = $('workspace').getBoundingClientRect();
    const w = Math.min(Math.max(ws.right - ev.clientX, 260), ws.width - 420);
    $('pdf-pane').style.width = w + 'px';
  });
  drag($('resizer-log'), 'resizing-h', (ev) => {
    const pane = $('editor-pane').getBoundingClientRect();
    const h = Math.min(Math.max(pane.bottom - ev.clientY, 80), pane.height - 120);
    $('log-panel').style.height = h + 'px';
  });
}

// ================================================================= PDF
function createPdfViewer() {
  stopDust();
  if (pdf) pdf.destroy();
  $('pdf-container').replaceChildren();
  pdf = new PdfViewer($('pdf-container'), { workerSrc: 'app://bundle/dist/pdf.worker.mjs' });
  applyPdfDark();
  pdf.onStatus(({ page, pageCount, scale }) => {
    $('pdf-scale').textContent = pageCount ? Math.round(scale * 100) + '%' : '';
    $('pdf-page').textContent = pageCount ? `${page} / ${pageCount}` : '';
    onPdfStatus?.();
  });
  pdf.onDoubleClick(syncInverse);
  pdf.onExternalLink?.((url) => api.openExternal(url));
  pdf.onFind(updatePdfFindCount);
  closePdfFind();
  setHasPdf(false);
  state.dustDue = true;
}

const PDF_EMPTY = "Compila il documento per vedere l'anteprima del PDF.";

/** Con o senza PDF da mostrare; message: cosa scrivere nel riquadro vuoto. */
function setHasPdf(on, message = PDF_EMPTY) {
  state.hasPdf = on;
  $('pdf-empty').hidden = on;
  $('pdf-empty-text').textContent = message;
  $('pdf-empty-hint').hidden = message !== PDF_EMPTY;
  for (const id of ['pdf-download', 'pdf-zoom-out', 'pdf-zoom-in', 'pdf-fit-width', 'pdf-fit-page']) $(id).disabled = !on;
  document.querySelector('#project-menu [data-action="export-pdf"]').disabled = !on;
  if (!on) $('pdf-scale').textContent = $('pdf-page').textContent = '';
}

/** Senza un progetto questi comandi non fanno niente: si vedono spenti. */
function setProjectControls(on) {
  const menu = ['export-zip', 'delivery-check', 'word-count', 'history', 'close-project'].map((a) => document.querySelector(`#project-menu [data-action="${a}"]`));
  for (const b of [$('btn-sidebar'), $('btn-compile'), $('btn-compile-menu'), $('btn-history'), ...document.querySelectorAll('#layout-seg button'), ...menu]) b.disabled = !on;
}

// ----------------------------------------------------------------- ricerca nel PDF
// Ctrl+F cerca nel PDF quando il PDF è "attivo": l'ultimo clic è stato sul riquadro del PDF
// oppure il mouse ci sta sopra. Altrimenti resta il Trova e sostituisci dell'editor.
const pdfFind = { hover: false, clickedPdf: false, caseSensitive: false, lastKey: '', timer: 0 };

function pdfIsActive() {
  const pane = $('pdf-pane');
  if (!state.hasPdf || !pane.getClientRects().length) return false;
  if (!$('pdf-find').hidden && $('pdf-find').contains(document.activeElement)) return true;
  return pdfFind.hover || pdfFind.clickedPdf;
}

function openPdfFind() {
  const bar = $('pdf-find');
  const input = $('pdf-find-input');
  // Testo selezionato nel PDF (una riga) come punto di partenza.
  const sel = window.getSelection();
  const selText = sel && sel.rangeCount && $('pdf-container').contains(sel.anchorNode) ? sel.toString().trim() : '';
  if (selText && !selText.includes('\n') && selText.length < 200) input.value = selText;
  bar.hidden = false;
  input.focus();
  input.select();
  if (input.value.trim()) runPdfFind();
}

function closePdfFind() {
  clearTimeout(pdfFind.timer);
  pdfFind.lastKey = '';
  $('pdf-find').hidden = true;
  $('pdf-find').classList.remove('no-match');
  $('pdf-find-count').textContent = '';
  pdf?.clearFind();
}

/** Avvia la ricerca se il testo o le opzioni sono cambiati; altrimenti passa all'occorrenza successiva/precedente. */
async function runPdfFind(dir = 0) {
  clearTimeout(pdfFind.timer);
  const q = $('pdf-find-input').value.trim();
  const key = (pdfFind.caseSensitive ? '1' : '0') + q;
  if (!q) {
    pdfFind.lastKey = '';
    pdf.clearFind();
    return;
  }
  if (key !== pdfFind.lastKey) {
    pdfFind.lastKey = key;
    await pdf.find(q, { caseSensitive: pdfFind.caseSensitive });
  } else if (dir < 0) pdf.findPrev();
  else if (dir > 0) pdf.findNext();
}

function updatePdfFindCount({ query, index, total, searching }) {
  const count = $('pdf-find-count');
  $('pdf-find').classList.toggle('no-match', !!query && !searching && !total);
  if (!query) count.textContent = '';
  else if (searching) count.textContent = 'Ricerca…';
  else count.textContent = total ? `${index + 1} di ${total}` : 'Nessun risultato';
}

function setupPdfFind() {
  const pane = $('pdf-pane');
  const input = $('pdf-find-input');
  pane.addEventListener('mouseenter', () => { pdfFind.hover = true; });
  pane.addEventListener('mouseleave', () => { pdfFind.hover = false; });
  document.addEventListener('pointerdown', (e) => { pdfFind.clickedPdf = pane.contains(e.target); }, true);
  document.addEventListener('keydown', (e) => {
    const mod = e.ctrlKey || e.metaKey;
    if (mod && !e.shiftKey && !e.altKey && e.key.toLowerCase() === 'f' && pdfIsActive()) {
      e.preventDefault();
      e.stopPropagation();
      openPdfFind();
    } else if (e.key === 'F3' && !$('pdf-find').hidden && pdfIsActive()) {
      e.preventDefault();
      e.stopPropagation();
      runPdfFind(e.shiftKey ? -1 : 1);
    } else if (e.key === 'Escape' && !$('pdf-find').hidden && pdfFind.clickedPdf && $('modal-backdrop').hidden) {
      closePdfFind();
    }
  }, true);
  input.addEventListener('input', () => {
    clearTimeout(pdfFind.timer);
    pdfFind.timer = setTimeout(() => runPdfFind(), 200);
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); runPdfFind(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); closePdfFind(); }
  });
  $('pdf-find-next').onclick = () => runPdfFind(1);
  $('pdf-find-prev').onclick = () => runPdfFind(-1);
  $('pdf-find-close').onclick = closePdfFind;
  $('pdf-find-case').onclick = () => {
    pdfFind.caseSensitive = !pdfFind.caseSensitive;
    $('pdf-find-case').classList.toggle('active', pdfFind.caseSensitive);
    runPdfFind();
    input.focus();
  };
}

// ----------------------------------------------------------------- menu del PDF (tasto destro)
// Con del testo selezionato: copia, sorgente LaTeX della selezione, ricerca nel progetto.
// Senza selezione: sorgente LaTeX del punto cliccato (come il doppio clic).
function setupPdfContextMenu() {
  $('pdf-container').addEventListener('contextmenu', async (e) => {
    if (!state.hasPdf || !pdf) return;
    e.preventDefault();
    e.stopPropagation();
    const { clientX, clientY } = e;
    const text = pdf.selectedText();
    const items = [];
    if (text.trim()) {
      const target = await pdf.selectionTarget();
      const oneLine = text.replace(/\s+/g, ' ').trim();
      items.push({ label: 'Copia', run: () => navigator.clipboard.writeText(text).catch((err) => toast(errMsg(err), 'error')) });
      if (target) items.push({ label: 'Mostra nel sorgente', run: () => syncInverse(target) });
      if (state.project && oneLine.length <= 200) {
        items.push({ label: 'Cerca nel progetto', run: () => {
          setSidebarHidden(false);
          selectSide('search');
          searchPanel.setQuery(oneLine);
        } });
      }
    } else {
      const target = await pdf.targetAt(clientX, clientY);
      if (!target) return;
      items.push({ label: 'Mostra nel sorgente', run: () => syncInverse(target) });
    }
    showContextMenu(items, clientX, clientY);
  });
}

// ================================================================= indice di completamento
function rebuildIndex() {
  const all = [];
  const walk = (nodes) => {
    for (const n of nodes) {
      if (n.type === 'dir') walk(n.children);
      else all.push({ path: n.path, content: state.sources.get(n.path) ?? '' });
    }
  };
  walk(state.tree);
  try {
    state.index = buildProjectIndex(all);
  } catch (e) {
    console.error(e);
  }
}

function scheduleIndex() {
  clearTimeout(indexTimer);
  indexTimer = setTimeout(rebuildIndex, 700);
  scheduleAnalysis();
}

// ================================================================= progetto
/** Salva prima di lasciare il progetto; se non ci riesce chiede se continuare. */
async function leaveProject() {
  await saveAll();
  if (!state.project || !state.dirty.size) return true;
  return !!(await modal({
    title: 'Modifiche non salvate',
    body: `Non è stato possibile salvare: ${[...state.dirty].join(', ')}. Se continui, queste modifiche andranno perse.`,
    buttons: [{ label: 'Annulla', value: false, primary: true }, { label: 'Continua senza salvare', value: true, danger: true }],
  }));
}

async function openProjectData(p) {
  if (!p) return;
  while (rewriting) await rewriting; // altrimenti saveAll rimanderebbe, e qui sotto l'editor si svuota
  // Ultime lettere scritte nel progetto di prima. Niente await: saveAll fissa subito testo e
  // cartella, e fino a editor.reset() non ne possono arrivare altre.
  saveAll();
  tree.cancelRename();
  state.project = { dir: p.dir, name: p.name, mainFile: p.mainFile };
  setProjectControls(true);
  state.tree = p.tree;
  state.sources = new Map((p.sources || []).map((s) => [s.path, s.content]));
  state.dirty.clear();
  state.writing.clear();
  state.revs.clear();
  state.diagnostics = [];
  state.compiled = false;
  state.needsBiber = null;
  state.rawOutput = state.rawLog = '';
  renderLog();
  checksPanel.clear();
  $('status-compile').textContent = '';
  editor.reset();
  tree.expanded.clear();
  tree.setMainFile(p.mainFile);
  tree.setTree(p.tree);
  rebuildIndex();
  closeHistory();
  createPdfViewer();
  outlinePanel.setMainFile?.(p.mainFile);
  refreshOutline();
  refreshWordCount();
  $('project-name').textContent = p.name;
  $('project-name').title = p.dir;
  updateMainInfo();
  refreshChecks();
  $('welcome').hidden = true;
  tabs.reset((p.openTabs || []).filter(fileExists));
  const first = p.lastFile && fileExists(p.lastFile) ? p.lastFile : p.mainFile;
  if (first) await openFile(first);
  else $('current-file').textContent = 'Nessun file .tex nel progetto';
  setStatus('Progetto aperto: ' + p.name);
  compile();
}

function updateMainInfo() {
  $('main-file-info').textContent = state.project?.mainFile
    ? 'Principale: ' + state.project.mainFile
    : 'Nessun file principale';
  $('main-file-info').title = state.project?.mainFile ? 'File principale: ' + state.project.mainFile : '';
}

async function showWelcome() {
  $('welcome').hidden = false;
  const list = $('template-list');
  list.replaceChildren();
  for (const t of await api.project.templates()) {
    const b = document.createElement('button');
    b.className = 'template';
    b.innerHTML = '<strong></strong><span></span>';
    b.querySelector('strong').textContent = t.name;
    b.querySelector('span').textContent = t.description;
    b.title = t.description; // nella finestra bassa la descrizione è nascosta
    b.onclick = () => newProject(t.id);
    list.appendChild(b);
  }
  const recent = await api.project.recent();
  const rl = $('recent-list');
  rl.replaceChildren();
  if (!recent.length) {
    rl.innerHTML = '<div class="recent-empty">Nessun progetto recente.</div>';
  }
  for (const dir of recent) {
    const b = document.createElement('button');
    b.className = 'recent-item';
    b.innerHTML = '<strong></strong><span></span>';
    b.querySelector('strong').textContent = dir.split(/[\\/]/).pop();
    b.querySelector('span').textContent = dir;
    b.onclick = () => openProjectDir(dir);
    const more = document.createElement('span');
    more.className = 'recent-more';
    more.textContent = '⋯';
    more.title = 'Altre azioni';
    more.onclick = (e) => recentMenu(dir, e);
    b.appendChild(more);
    b.oncontextmenu = (e) => { e.preventDefault(); recentMenu(dir, e); };
    rl.appendChild(b);
  }
}

async function newProject(templateId) {
  if (!templateId) {
    await showWelcome();
    return;
  }
  try {
    if (!(await leaveProject())) return;
    const p = await api.project.createFromTemplate(templateId);
    if (p) await openProjectData(p);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function openProjectDialog() {
  try {
    if (!(await leaveProject())) return;
    const p = await api.project.openDialog();
    if (p) await openProjectData(p);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function openProjectDir(dir) {
  try {
    if (!(await leaveProject())) return;
    await openProjectData(await api.project.open(dir));
  } catch (e) {
    toast(errMsg(e), 'error');
    if (!state.project) showWelcome();
  }
}

async function closeProject() {
  if (!state.project || !(await leaveProject())) return;
  await api.project.close();
  while (rewriting) await rewriting;
  saveAll(); // lettere scritte durante la chiusura (testo e cartella si fissano subito)
  clearTimeout(autoTimer);
  tree.cancelRename();
  state.project = null;
  setProjectControls(false);
  state.pendingCompile = null;
  state.dirty.clear();
  state.tree = [];
  editor.reset();
  tree.setTree([]);
  createPdfViewer();
  state.diagnostics = [];
  state.rawOutput = state.rawLog = '';
  renderLog();
  showLog(false);
  setStatus('Pronto');
  $('status-compile').textContent = '';
  $('status-cursor').textContent = '';
  $('project-name').textContent = '';
  tabs.reset([]);
  $('current-file').textContent = 'Nessun file aperto';
  showWelcome();
}

function fileExists(path) {
  const find = (nodes) => nodes.some((n) => n.path === path || (n.type === 'dir' && find(n.children)));
  return find(state.tree);
}

async function refreshTree() {
  const project = state.project;
  if (!project) return;
  try {
    const nodes = await api.fs.tree();
    if (state.project !== project) return;
    state.tree = nodes;
    tree.setTree(state.tree);
    tabs.retain(fileExists);
    scheduleIndex();
  } catch (e) {
    console.error(e);
  }
}

// ----------------------------------------------------------------- incolla immagine
// Ctrl+V di un'immagine nell'editor: la salva nella cartella delle immagini del progetto e
// inserisce una figura (o solo \includegraphics se il cursore è già dentro una figura).
async function pasteImage(file) {
  if (!state.project) return;
  const current = editor.currentPath;
  if (!/\.tex$/i.test(current || '')) {
    toast('Le immagini si possono incollare solo in un file .tex', 'info');
    return;
  }
  const folder = imageFolder(state.tree);
  const name = await modal({
    title: 'Incolla immagine',
    body: `L'immagine verrà salvata nella cartella "${folder}" del progetto. Nome del file:`,
    input: { value: defaultImageName() },
    buttons: [{ label: 'Annulla', value: null }, { label: 'Inserisci', value: true, primary: true }],
  });
  if (!name) return;
  let rel;
  try {
    let ext = imageExt(file.type);
    let blob = file;
    if (!ext) { blob = await toPng(file); ext = 'png'; }
    rel = await api.fs.saveImage(folder, name, ext, new Uint8Array(await blob.arrayBuffer()));
  } catch (e) {
    toast('Immagine non salvata: ' + errMsg(e), 'error');
    return;
  }
  await refreshTree();
  if (editor.currentPath !== current) await openFile(current);
  const v = editor.view;
  const path = pathFromMain(state.project.mainFile, rel);
  const { from, to } = v.state.selection.main;
  if (insideFigure(v.state.sliceDoc(0, from))) {
    editor.insertText(`\\includegraphics[width=0.8\\textwidth]{${path}}`);
  } else {
    const lineStart = v.state.doc.lineAt(from).from === from;
    snippet((lineStart ? '' : '\n') + figureSnippet({ path }) + '\n')(v, null, from, to);
    v.focus();
  }
  const main = state.project.mainFile && (state.sources.get(state.project.mainFile) ?? editor.getText(state.project.mainFile));
  if (main != null && !loadsGraphicx(main)) {
    toast('Per vedere l\'immagine nel PDF aggiungi \\usepackage{graphicx} al preambolo.', 'info', 7000);
  } else {
    setStatus('Immagine salvata in ' + rel);
  }
}

/** Ctrl+V di celle copiate da Excel o simili: true se se ne occupa lei, altrimenti si incolla il testo come sempre. */
function pasteTable(data) {
  if (!state.project || !/\.tex$/i.test(editor.currentPath || '')) return false;
  const table = clipboardTable(data);
  if (!table) return false;
  insertTable(table, data.text).catch((e) => toast(errMsg(e), 'error')).finally(() => editor.focus());
  return true;
}

async function insertTable({ rows, align }, plain) {
  const project = state.project;
  const path = editor.currentPath;
  const before = editor.view.state.sliceDoc(0, editor.view.state.selection.main.from);
  const inside = insideTabular(before);
  const asText = Symbol('testo');
  const choice = await modal({
    title: 'Incolla come tabella?',
    body: inside
      ? `Hai copiato ${describeTable(rows)}. Il cursore è già in una tabella: verranno inserite solo le righe.`
      : `Hai copiato ${describeTable(rows)}. Didascalia della tabella (facoltativa):`,
    input: inside ? null : { value: '' },
    buttons: [
      { label: 'Annulla', value: null },
      { label: 'Solo il testo', value: asText },
      { label: 'Tabella', value: true, primary: true },
    ],
  });
  if (choice == null || state.project !== project) return;
  if (editor.currentPath !== path) await openFile(path);
  if (editor.currentPath !== path) return;
  if (choice === asText) { editor.pasteText(plain); return; }
  if (inside) { editor.insertText(tableRows(rows, { math: insideArray(before) })); return; }
  const { state: st } = editor.view;
  const { from } = st.selection.main;
  const lineStart = st.doc.lineAt(from).from === from;
  const caption = choice.replace(/\\.|[%&#]/gs, (x) => (x.length > 1 ? x : '\\' + x)); // un % nudo mangerebbe la graffa
  const label = freeLabel('tab:' + (slugify(choice) || 'tabella'));
  editor.insertText((lineStart ? '' : '\n') + tableLatex(rows, { caption, label, align }) + '\n');
}

/** Etichetta non ancora usata nel progetto: tab:dati, tab:dati-2… */
function freeLabel(base) {
  const used = new Set(state.index.labels);
  let label = base;
  for (let n = 2; used.has(label); n++) label = `${base}-${n}`;
  return label;
}

// Immagini in formati che LaTeX non legge (es. webp, bmp) → png.
async function toPng(blob) {
  const bmp = await createImageBitmap(blob);
  const c = document.createElement('canvas');
  c.width = bmp.width;
  c.height = bmp.height;
  c.getContext('2d').drawImage(bmp, 0, 0);
  bmp.close();
  return new Promise((resolve, reject) => c.toBlob((b) => (b ? resolve(b) : reject(new Error('conversione in PNG non riuscita'))), 'image/png'));
}

// ----------------------------------------------------------------- schede dei file aperti
let tabs;

async function closeFileTab(path) {
  await saveAll();
  const next = tabs.close(path);
  if (next === undefined) return; // non era la scheda attiva
  if (next) await openFile(next);
  else showNoFile();
}

function showNoFile() {
  formatBar?.setEnabled(false);
  editor.closeView();
  $('image-preview').hidden = true;
  $('editor').hidden = false;
  $('current-file').textContent = 'Nessun file aperto';
  tree.setSelected(null);
}

function setupFileTabs() {
  tabs = new FileTabs($('file-tabs'), {
    onSelect: (p) => openFile(p),
    onClose: closeFileTab,
    onChange: (list) => { if (state.project) api.project.setOpenTabs(list); },
    emptyEl: $('current-file'),
  });
  // Ctrl+Tab / Ctrl+Maiusc+Tab: scheda successiva/precedente; Ctrl+W: chiude la scheda.
  document.addEventListener('keydown', (e) => {
    if (!state.project || !e.ctrlKey || e.altKey || e.metaKey || !$('modal-backdrop').hidden) return;
    if (e.key === 'Tab') {
      e.preventDefault();
      e.stopPropagation();
      const p = tabs.neighbor(e.shiftKey ? -1 : 1);
      if (p && p !== tabs.active) openFile(p);
    } else if (!e.shiftKey && e.key.toLowerCase() === 'w') {
      e.preventDefault();
      e.stopPropagation();
      if (tabs.active) closeFileTab(tabs.active);
    }
  }, true);
}

// ================================================================= file
let openCount = 0;

async function openFile(path) {
  const project = state.project;
  if (!project) return;
  const n = ++openCount;
  const stale = () => state.project !== project || n !== openCount; // intanto si è aperto altro
  tabs.open(path);
  tree.setSelected(path);
  $('current-file').textContent = path;
  api.project.setLastFile(path);
  if (TEXT_RE.test(path)) {
    $('image-preview').hidden = true;
    $('editor').hidden = false;
    formatBar?.setEnabled(true);
    if (!editor.hasDoc(path)) {
      try {
        if (editor.currentPath) editor.closeView(); // intanto si scriverebbe nel file di prima, sotto il nome di questo
        while (rewriting) await rewriting; // il file potrebbe essere riscritto proprio adesso
        if (stale()) return;
        const { text, encoding } = await api.fs.open(path, project.dir);
        if (stale()) return;
        editor.openDoc(path, text);
        if (/\.(tex|bib)$/i.test(path)) state.sources.set(path, text);
        if (encoding !== 'utf8') warnEncoding(path, encoding);
      } catch (e) {
        if (stale()) return;
        showUnreadable(path, e);
        return;
      }
    } else {
      editor.openDoc(path);
    }
    applyDiagnosticsToEditor();
    editor.focus();
    return;
  }
  // File non di testo: anteprima immagine o informazioni.
  editor.closeView(); // prima di aspettare: si scriverebbe nel file di prima, sotto il nome di questo
  await saveAll();
  if (stale()) return;
  if (IMAGE_RE.test(path)) {
    const box = showInsteadOfEditor();
    let bytes;
    try {
      bytes = await api.fs.readBinary(path);
    } catch (e) {
      if (!stale()) showUnreadable(path, e);
      return;
    }
    if (stale()) return;
    const type = path.toLowerCase().endsWith('.svg') ? 'image/svg+xml' : 'image/' + path.split('.').pop().toLowerCase().replace('jpg', 'jpeg');
    const img = document.createElement('img');
    img.src = URL.createObjectURL(new Blob([bytes], { type }));
    box.appendChild(img);
  } else {
    showFileInfo(path, 'Questo file non si può modificare come testo.<br>Usalo nel documento, ad esempio con <code>\\includegraphics</code>.');
  }
}

/** Riquadro vuoto al posto dell'editor. */
function showInsteadOfEditor() {
  $('editor').hidden = true;
  formatBar?.setEnabled(false);
  const box = $('image-preview');
  box.hidden = false;
  box.replaceChildren();
  return box;
}

function showFileInfo(path, html) {
  const info = document.createElement('div');
  info.className = 'info';
  info.innerHTML = `<p><strong></strong></p><p>${html}</p>`;
  info.querySelector('strong').textContent = path;
  showInsteadOfEditor().appendChild(info);
  return info;
}

/** Un editor vuoto sembrerebbe un file vuoto: meglio dire che non si è aperto. */
function showUnreadable(path, e) {
  const info = showFileInfo(path, 'Questo file non si riesce ad aprire. Non è stato modificato.<br><span></span>');
  const msg = errMsg(e);
  info.querySelector('span').textContent = /\b(EBUSY|EPERM|EACCES)\b/.test(msg) ? 'Lo sta usando un altro programma, oppure non hai il permesso di leggerlo.'
    : /\bENOENT\b/.test(msg) ? 'Non è più nella cartella del progetto.' : msg;
  const retry = document.createElement('button');
  retry.className = 'tb-btn';
  retry.textContent = 'Riprova';
  retry.onclick = () => openFile(tabs.active || path); // intanto può aver cambiato nome
  info.appendChild(retry);
}

/** Il file resta nella sua codifica, ma Tectonic legge solo UTF-8: meglio saperlo prima di cercare l'errore. */
function warnEncoding(path, encoding) {
  toast(`${path} non è in UTF-8 (${encoding}). Verrà salvato nella stessa codifica, ma Tectonic legge solo UTF-8: ` +
    'nel PDF le lettere accentate possono mancare o dare errore.', 'info', 9000);
}

function onDocChange(path, edState, { external = false } = {}) {
  state.edits++;
  if (!external) {
    state.dirty.add(path);
    state.revs.set(path, (state.revs.get(path) || 0) + 1);
  }
  if (/\.(tex|bib)$/i.test(path)) {
    state.sources.set(path, edState.doc.toString());
    scheduleIndex();
  }
  if (!external) {
    setStatus('Modifiche non salvate…');
    clearTimeout(saveTimer);
    saveTimer = setTimeout(saveAll, 700);
  }
  if (state.settings.autoCompile) {
    clearTimeout(autoTimer);
    autoTimer = setTimeout(() => compile(), Math.max(500, state.settings.autoCompileDelay || 1500));
  }
}

let saving = Promise.resolve();
let saveErrors = 0;
let rewriting = null; // promessa dell'operazione in corso che riscrive o sposta i file (vedi exclusive)

/**
 * Salva i file modificati, uno alla volta e nell'ordine in cui sono stati chiesti. Testo e cartella
 * del progetto si fissano subito: mentre si scrive l'editor può passare a un altro progetto.
 */
function saveAll() {
  clearTimeout(saveTimer);
  // Scrivere adesso annullerebbe l'operazione, o ricreerebbe il file con il nome vecchio: si salva appena finisce.
  if (rewriting) return rewriting.then(saveAll);
  const project = state.project;
  if (!project || !state.dirty.size) return saving;
  const jobs = [...state.dirty].map((path) => ({ path, text: editor.getText(path) })).filter((j) => j.text != null);
  state.dirty.clear();
  for (const { path } of jobs) state.writing.set(path, (state.writing.get(path) || 0) + 1);
  saving = saving.then(() => Promise.all(jobs.map(async ({ path, text }) => {
    try {
      await api.fs.write(path, text, project.dir);
    } catch (e) {
      saveErrors++;
      if (state.project === project) state.dirty.add(path);
      toast(`Salvataggio di ${path} non riuscito: ${errMsg(e)}`, 'error');
    }
    if (state.project !== project) return;
    const left = state.writing.get(path) - 1;
    if (left > 0) state.writing.set(path, left);
    else state.writing.delete(path);
  }))).then(() => {
    if (state.project === project && !state.dirty.size) setStatus('Tutte le modifiche sono salvate');
  });
  return saving;
}

/**
 * Esegue run, che riscrive o sposta file del progetto, con tutto salvato e nessun altro che li scrive o li
 * rilegge. Intanto si può continuare a scrivere nell'editor: quelle modifiche si salvano dopo.
 * concerned: i file che run sposta o elimina; se non si riescono a salvare si va avanti lo stesso.
 */
async function exclusive(run, concerned = () => false) {
  const project = state.project;
  const errors = saveErrors;
  const unsaved = () => [...state.dirty].some((p) => !concerned(p));
  do {
    await saveAll();
    if (!project || state.project !== project) throw new Error('Il progetto è stato chiuso');
    if (saveErrors !== errors && unsaved()) throw new Error('Operazione annullata: ci sono modifiche che non si riescono a salvare');
  } while (rewriting || unsaved()); // altre lettere arrivate mentre si salvava
  let release;
  rewriting = new Promise((resolve) => { release = resolve; });
  try {
    return await run(project);
  } finally {
    rewriting = null;
    release();
    if (state.dirty.size) saveAll();
  }
}

/** Come exclusive, per le operazioni che cambiano il contenuto dei file: aggiorna quelli aperti, anche se falliscono a metà. */
function rewriteFiles(run) {
  return exclusive(async (project) => {
    const before = new Map(editor.paths().map((p) => [p, editor.getText(p)]));
    editor.trackStart();
    try {
      return await run(project);
    } finally {
      for (const [p, base] of before) {
        let text;
        try { text = await api.fs.read(p, project.dir); } catch { continue; /* file rimosso */ }
        if (state.project !== project) break;
        if (text !== base) editor.replaceDoc(p, text, base);
      }
      editor.trackEnd();
    }
  });
}

/**
 * Rilegge dal disco i file cambiati fuori dall'app: quelli aperti (anche in schede non attive) e
 * i .tex/.bib dell'indice. names: percorsi cambiati, anche cartelle; null = tutti quelli aperti.
 * Un file con modifiche non ancora scritte non si tocca: vince quello che si sta scrivendo.
 */
async function syncFromDisk(names) {
  while (rewriting) await rewriting;
  const project = state.project;
  if (!project) return;
  let paths = editor.paths();
  if (names) {
    const indexed = allFiles().filter((p) => /\.(tex|bib)$/i.test(p));
    paths = [...new Set([...paths, ...indexed])].filter((p) => names.some((n) => p === n || p.startsWith(n + '/')));
  }
  const busy = (p) => state.dirty.has(p) || state.writing.has(p);
  let indexChanged = false;
  for (const p of paths) {
    if (busy(p)) continue;
    const rev = state.revs.get(p);
    let text;
    try { text = await api.fs.read(p, project.dir); } catch { continue; /* file rimosso */ }
    if (state.project !== project) return;
    if (rewriting) { // il testo letto può essere già vecchio: si ricomincia dopo
      if (indexChanged) scheduleIndex();
      return syncFromDisk(names);
    }
    // Modificato nell'editor durante la lettura: il testo letto è già vecchio.
    if (busy(p) || state.revs.get(p) !== rev) continue;
    if (editor.hasDoc(p) && editor.getText(p) !== text) {
      editor.replaceDoc(p, text);
      if (p === editor.currentPath) setStatus(`${p} ricaricato (modificato all'esterno)`);
    }
    if (/\.(tex|bib)$/i.test(p) && state.sources.get(p) !== text) {
      state.sources.set(p, text);
      state.edits++;
      indexChanged = true;
    }
  }
  if (indexChanged) scheduleIndex();
}

function parentDir(path) {
  return path.includes('/') ? path.split('/').slice(0, -1).join('/') : '';
}

async function newFile(dir = tree.currentDir()) {
  const name = await modal({
    title: 'Nuovo file',
    body: dir ? `Nella cartella ${dir}/` : 'Nella cartella principale del progetto',
    input: { value: 'capitolo.tex', select: [0, 8] },
    buttons: [{ label: 'Annulla', value: null }, { label: 'Crea', value: true, primary: true }],
  });
  if (!name) return;
  const file = /\.[a-z0-9]+$/i.test(name) ? name : name + '.tex';
  const rel = dir ? `${dir}/${file}` : file;
  try {
    await api.fs.createFile(rel, '');
    await refreshTree();
    await openFile(rel);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function newFolder(dir = tree.currentDir()) {
  const name = await modal({
    title: 'Nuova cartella',
    body: dir ? `Dentro ${dir}/` : 'Nella cartella principale del progetto',
    input: { value: 'immagini' },
    buttons: [{ label: 'Annulla', value: null }, { label: 'Crea', value: true, primary: true }],
  });
  if (!name) return;
  const rel = dir ? `${dir}/${name}` : name;
  try {
    await api.fs.createFolder(rel);
    tree.expanded.add(rel);
    await refreshTree();
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function importInto(dir = tree.currentDir()) {
  try {
    const imported = await api.fs.importDialog(dir);
    if (imported.length) {
      if (dir) tree.expanded.add(dir);
      await refreshTree();
      toast(`Importati ${imported.length} file`, 'ok');
    }
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function importDropped(files, dir) {
  if (!state.project) return;
  const paths = files.map((f) => api.fs.pathForFile(f)).filter(Boolean);
  if (!paths.length) return;
  try {
    const imported = await api.fs.importPaths(paths, dir);
    if (dir) tree.expanded.add(dir);
    await refreshTree();
    toast(`Importati ${imported.length} file`, 'ok');
    // Aggiorna le sorgenti dell'indice per eventuali .bib/.tex importati.
    for (const rel of imported) {
      if (/\.(tex|bib)$/i.test(rel)) state.sources.set(rel, await api.fs.read(rel));
    }
    scheduleIndex();
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

/** Righe della finestra di conferma: prima quelle che cambiano, poi quelle da guardare a mano. */
function linkList(edits, unsure, unread = []) {
  const row = (r, html) => `<li><small>${escapeHtml(r.file)}:${r.line}</small>${html}</li>`;
  const list = (rows) => `<ul class="link-list">${rows.slice(0, 200).join('')}${rows.length > 200 ? `<li>… e altri ${rows.length - 200}</li>` : ''}</ul>`;
  return (edits.length ? list(edits.map((e) => row(e, `<code>${escapeHtml(e.oldText)}</code> → <code>${escapeHtml(e.newText)}</code>`))) : '')
    + (unsure.length ? `<p>Da controllare a mano, qui non cambio niente:</p>${list(unsure.map((u) => row(u, `<code>${escapeHtml(u.text.trim())}</code>`)))}` : '')
    + (unread.length ? `<p>Non letti perché troppo grandi, da controllare a mano: ${escapeHtml(someNames(unread))}.</p>` : '');
}

/** Quello che serve per cercare i collegamenti: i sorgenti dell'editor più .sty, .cls e simili dal disco. */
async function linkSources(project) {
  const now = new Map(state.sources); // prima dell'attesa: durante una riscrittura è uguale al disco
  const { sources, unread } = await api.fs.linkSources(project.dir);
  for (const s of sources) now.set(s.path, s.content);
  return { sources: now, unread };
}

const places = (n) => (n === 1 ? '1 punto' : `${n} punti`);

/** Corregge su disco i punti dati da find(), dopo aver salvato una versione, e ricompila. */
async function applyLinks(find) {
  const r = await rewriteFiles(async (project) => {
    const edits = await find(); // solo adesso: a testo salvato, righe e colonne sono quelle del disco
    return edits.length ? api.fs.applyEdits(edits, project.dir) : { files: [], count: 0, skipped: [] };
  });
  await syncFromDisk(r.files);
  if (r.skipped.length) {
    await modal({
      title: 'Alcuni file non sono stati aggiornati',
      body: `Intanto erano cambiati, o non si riescono a scrivere: ${someNames(r.skipped)}. Sono rimasti com'erano: controlla lì i collegamenti a mano.`,
    });
  }
  if (r.count) {
    setStatus(`Aggiornati ${places(r.count)}. Per tornare indietro c'è la Cronologia`, 'ok');
    compile();
  }
}

async function renamePath(oldRel, newRel) {
  if (oldRel === newRel) return;
  const owner = state.project;
  const moved = (p) => (p === oldRel || p.startsWith(oldRel + '/') ? newRel + p.slice(oldRel.length) : p);
  const back = (p) => (p === newRel || p.startsWith(newRel + '/') ? oldRel + p.slice(newRel.length) : p);
  let paths = allFiles();
  const { mainFile } = owner;
  /** Sempre con i nomi di prima, anche quando il file è già spostato (done). */
  const links = async (done) => {
    const { sources, unread } = await linkSources(owner);
    const old = done ? new Map([...sources].map(([p, t]) => [back(p), t])) : sources;
    return { ...renameFileEdits(oldRel, newRel, { sources: old, paths, mainFile }), unread };
  };
  let edits = [];
  let unsure = [];
  let unread = [];
  try {
    ({ edits, unsure, unread } = await links());
  } catch (e) {
    toast(`Collegamenti non controllati: ${errMsg(e)}`, 'error', 7000);
  }
  if (state.project !== owner) return;
  let fix = false;
  if (edits.length || unsure.length) {
    const n = edits.length;
    const choice = await modal({
      title: n ? 'Aggiornare anche i collegamenti?' : 'Alcuni collegamenti vanno controllati',
      html: true,
      wide: true,
      body: `<p>«${escapeHtml(oldRel)}» diventa «${escapeHtml(newRel)}»${n ? ` ed è usato in ${places(n)}` : ''}.</p>${linkList(edits, unsure, unread)}`,
      buttons: n ? [{ label: 'Annulla', value: null }, { label: 'Rinomina soltanto', value: 'solo' }, { label: 'Rinomina e aggiorna', value: 'tutto', primary: true }]
        : [{ label: 'Annulla', value: null }, { label: 'Rinomina', value: 'solo', primary: true }],
    });
    if (state.project !== owner) return;
    if (!choice) { tree.render(); return; }
    fix = choice === 'tutto';
  }
  try {
    await exclusive(async () => {
      if (fix) await api.history.protect([]);
      paths = allFiles();
      await api.fs.rename(oldRel, newRel);
      editor.renameDoc(oldRel, newRel);
      tabs.rename(oldRel, newRel);
      for (const c of citing) c.path = moved(c.path);
      // Anche le lettere scritte durante la rinomina vanno salvate con il nome nuovo.
      state.dirty = new Set([...state.dirty].map(moved));
      for (const m of [state.sources, state.revs]) {
        for (const [k, v] of [...m]) if (moved(k) !== k) { m.delete(k); m.set(moved(k), v); }
      }
    }, (p) => moved(p) !== p);
  } catch (e) {
    toast(errMsg(e), 'error');
    tree.render();
    return;
  }
  const proj = await api.project.current();
  if (proj) {
    state.project.mainFile = proj.mainFile;
    tree.setMainFile(proj.mainFile);
    updateMainInfo();
  }
  await refreshTree();
  if (editor.currentPath) {
    tree.setSelected(editor.currentPath);
    $('current-file').textContent = editor.currentPath;
  }
  if (!fix || state.project !== owner) return;
  try {
    await applyLinks(async () => (await links(true)).edits);
  } catch (e) {
    await modal({ title: 'Collegamenti non aggiornati', body: `Il nome è cambiato, ma i punti che lo usano no: ${errMsg(e)}` });
  }
}

// ----------------------------------------------------------------- etichette, chiavi e definizioni
const RENAMABLE = new Set(['label', 'ref', 'cite', 'bibkey']);
const isDefinition = (s) => s.kind === 'label' || s.kind === 'bibkey';

/** Etichetta, chiave o file scritto in quel punto del file aperto, o null. */
function symbolHere(pos) {
  const file = editor.currentPath;
  if (!state.project || !/\.(tex|bib)$/i.test(file || '')) return null;
  return symbolAt(editor.getText(file), pos, file, state.sources);
}

/** Va dove è definito quello che c'è in pos; false se lì non c'è niente da seguire. quiet: è un Ctrl+clic, che altrimenti aggiunge un cursore. */
function goToDefinition(pos = editor.view.state.selection.main.head, { quiet = false } = {}) {
  const symbol = symbolHere(pos);
  if (!symbol || (quiet && isDefinition(symbol))) {
    if (!quiet) toast('Metti il cursore su un riferimento, una citazione o un file', 'info');
    return !quiet;
  }
  const def = findDefinition(symbol, { sources: state.sources, paths: allFiles(), mainFile: state.project.mainFile, file: editor.currentPath });
  if (!def) {
    toast(`«${symbol.name}» non c'è nel progetto`, 'info');
    return true;
  }
  (async () => {
    if (editor.currentPath !== def.file) await openFile(def.file);
    if (def.line && editor.currentPath === def.file) editor.goToLine(def.line, { column: def.column, length: def.length });
  })();
  return true;
}

function startRenameSymbol(pos = editor.view.state.selection.main.head) {
  const symbol = symbolHere(pos);
  if (symbol && RENAMABLE.has(symbol.kind)) renameSymbol(symbol).catch((e) => toast(errMsg(e), 'error', 7000)).finally(() => editor.focus());
  else if (symbol) toast('Per rinominare un file usa l\'elenco dei file a sinistra: i collegamenti si aggiornano da soli', 'info', 6000);
  else toast('Metti il cursore su un\'etichetta o su una citazione', 'info');
  return true;
}

async function renameSymbol(symbol) {
  const project = state.project;
  const isLabel = symbol.kind === 'label' || symbol.kind === 'ref';
  const what = isLabel ? 'etichetta' : 'chiave';
  let name = symbol.name;
  let problem = '';
  const find = async () => {
    const { sources, unread } = await linkSources(project);
    return { ...renameSymbolEdits(symbol, name, { sources }), unread };
  };
  let r;
  do { // un nome che non va bene si corregge nella stessa finestra
    name = await modal({
      title: isLabel ? 'Rinomina etichetta' : 'Rinomina chiave',
      body: `${problem ? problem + ' ' : ''}Nuovo nome per «${symbol.name}», in tutto il progetto:`,
      input: { value: name },
      buttons: [{ label: 'Annulla', value: null }, { label: 'Continua', value: true, primary: true }],
    });
    if (!name || name === symbol.name || state.project !== project) return;
    problem = validName(symbol.kind, name);
    if (problem) { problem = problem.replace(/[^.]$/, '$&.'); continue; }
    r = await find();
    if (state.project !== project) return;
    if (r.conflict) problem = `C'è già un'${isLabel ? 'etichetta' : 'altra voce'} «${name}»: scegli un altro nome.`;
  } while (problem);
  if (r.error || r.missing || !r.edits.length) {
    toast(r.error || (`Non trovo dove è definita l${isLabel ? "'" : 'a '}${what} «${symbol.name}»: non ho cambiato niente${r.unread.length ? `. File non letti perché troppo grandi: ${someNames(r.unread)}` : ''}`), 'error', 7000);
    return;
  }
  const ok = await modal({
    title: `Rinominare in ${places(r.edits.length)}?`,
    html: true,
    wide: true,
    body: linkList(r.edits, r.unsure || [], r.unread),
    buttons: [{ label: 'Annulla', value: false }, { label: 'Rinomina', value: true, primary: true }],
  });
  if (!ok || state.project !== project) return;
  await applyLinks(async () => (await find()).edits);
}

/** Per il menu del tasto destro (main.js): cosa c'è sotto il mouse, e dove (pos torna indietro con la voce scelta). */
window.__symbolAt = (x, y) => {
  if (!$('modal-backdrop').hidden || !document.elementFromPoint(x, y)?.closest('#editor .cm-content')) return null;
  const pos = editor.view.posAtCoords({ x, y });
  const symbol = pos == null ? null : symbolHere(pos);
  if (!symbol) return null;
  if (editor.view.state.selection.main.empty) editor.view.dispatch({ selection: { anchor: pos } });
  return { pos, name: symbol.name, canGo: !isDefinition(symbol), canRename: RENAMABLE.has(symbol.kind) };
};

async function removePath(node) {
  const ok = await modal({
    title: node.type === 'dir' ? 'Eliminare la cartella?' : 'Eliminare il file?',
    body: `"${node.path}" verrà spostato nel Cestino.`,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Elimina', value: true, danger: true, primary: true }],
  });
  if (!ok) return;
  const under = (p) => p === node.path || p.startsWith(node.path + '/');
  let next;
  try {
    await exclusive(async () => {
      await api.fs.remove(node.path);
      next = tabs.remove(node.path);
      for (const k of [...state.sources.keys()]) if (under(k)) state.sources.delete(k);
      for (const p of [...state.dirty]) if (under(p)) state.dirty.delete(p); // salvarlo lo ricreerebbe
      editor.dropDoc(node.path);
    }, under);
  } catch (e) {
    toast(errMsg(e), 'error');
    return;
  }
  await refreshTree();
  if (next !== undefined) {
    if (next) await openFile(next);
    else if (state.project.mainFile && fileExists(state.project.mainFile)) await openFile(state.project.mainFile);
    else showNoFile();
  }
}

async function setMainFile(rel) {
  await api.project.setMainFile(rel);
  state.project.mainFile = rel;
  tree.setMainFile(rel);
  updateMainInfo();
  toast(`${rel} è ora il file principale`, 'ok');
  compile();
}

function treeContextMenu(node, e) {
  if (!state.project) return;
  let items;
  if (!node) {
    items = [
      { label: 'Nuovo file…', run: () => newFile('') },
      { label: 'Nuova cartella…', run: () => newFolder('') },
      { label: 'Importa file…', run: () => importInto('') },
    ];
  } else if (node.type === 'dir') {
    items = [
      { label: 'Nuovo file qui…', run: () => newFile(node.path) },
      { label: 'Nuova cartella qui…', run: () => newFolder(node.path) },
      { label: 'Importa file qui…', run: () => importInto(node.path) },
      '-',
      { label: 'Rinomina', run: () => tree.startRename(node.path) },
      { label: 'Elimina', danger: true, run: () => removePath(node) },
    ];
  } else {
    items = [{ label: 'Apri', run: () => openFile(node.path) }];
    if (/\.tex$/i.test(node.path) && node.path !== state.project.mainFile) {
      items.push({ label: 'Imposta come file principale', run: () => setMainFile(node.path) });
    }
    items.push('-', { label: 'Rinomina', run: () => tree.startRename(node.path) }, { label: 'Elimina', danger: true, run: () => removePath(node) });
  }
  showContextMenu(items, e.clientX, e.clientY);
}

// ================================================================= compilazione
function setCompiling(on) {
  state.compiling = on;
  const btn = $('btn-compile');
  btn.classList.toggle('running', on);
  btn.querySelector('.compile-label').textContent = on ? 'Compilazione…' : 'Compila';
  btn.querySelector('.compile-icon').textContent = on ? '⟳' : '▶';
  $('pdf-overlay').hidden = !on;
}

/** «Compila mentre scrivi»: spunta nel menu ed etichetta sul tasto Compila. */
function setAutoCompile(on, { save = true } = {}) {
  state.settings.autoCompile = on;
  $('menu-auto').setAttribute('aria-checked', String(on));
  $('compile-auto').hidden = !on;
  if (!on) clearTimeout(autoTimer);
  if (save) api.settings.set({ autoCompile: on });
}

async function compile(opts = {}) {
  const project = state.project;
  if (!project) return;
  clearTimeout(autoTimer);
  if (state.compiling || state.refining) {
    state.pendingCompile = { clean: !!(opts.clean || state.pendingCompile?.clean) };
    // Il PDF è già aggiornato: inutile finire indice e riferimenti di un testo ormai cambiato.
    if (state.refining) api.compile.cancel();
    return;
  }
  const run = { project, partial: null, shown: null };
  state.run = run;
  setCompiling(true);
  await saveAll();
  if (state.project !== project) {
    state.run = null;
    setCompiling(false);
    runPendingCompile();
    return;
  }
  state.rawOutput = '';
  state.editsAtRun = state.edits;
  setStatus('Compilazione in corso…');
  let res;
  try {
    res = await api.compile.run(opts.clean ? { clean: true } : {});
    await run.shown;
  } catch (e) {
    endRun();
    if (state.project === project) {
      setStatus('Errore di compilazione', 'err');
      toast(errMsg(e), 'error');
    }
    runPendingCompile();
    return;
  }
  endRun();
  if (state.project !== project) {
    // Intanto si è aperto un altro progetto: questo risultato non lo riguarda.
    if (!state.project) setStatus('Pronto');
    runPendingCompile();
    return;
  }

  if (res.error === 'tectonic-missing') {
    setStatus('Per compilare serve Tectonic');
    const ok = await offerTectonic();
    if (ok) return compile();
    setStatus('Tectonic non disponibile', 'err');
    return;
  }
  if (res.cancelled) {
    if (run.partial) setStatus(`Compilato in ${seconds(run.partial)} s · indice e riferimenti da aggiornare`, 'ok');
    else setStatus('Compilazione interrotta');
  } else if (res.error) {
    setStatus(res.error, 'err');
    toast(res.error, 'error');
  } else {
    if (!(await showResult(res))) return;
    const nErr = state.diagnostics.filter((d) => d.severity === 'error').length;
    const secs = seconds(res);
    const passes = res.runs > 1 ? ` · ${res.runs} esecuzioni` : '';
    $('status-compile').textContent = `Ultima compilazione: ${new Date().toLocaleTimeString('it-IT')} · ${secs} s${passes}`;
    if (res.ok && !nErr) {
      setStatus(`Compilato in ${secs} s`, 'ok');
    } else {
      setStatus(nErr ? `Compilazione con ${nErr} ${nErr === 1 ? 'errore' : 'errori'}` : 'Compilazione non riuscita', 'err');
      if (!res.pdf || nErr) showLog(true, 'problems');
      if (!state.hasPdf) setHasPdf(false, nErr ? 'Il PDF non è stato creato: correggi gli errori elencati nel log.' : 'Il PDF non è stato creato: guarda il log.');
    }
  }
  runPendingCompile();
}

const seconds = (res) => ((res.durationMs || 0) / 1000).toFixed(1);

function endRun() {
  state.run = null;
  state.refining = false;
  setCompiling(false);
}

/** Per la polvere di lettere servono editor e PDF affiancati, con del testo nell'editor. */
function canPlayDust() {
  const seen = (el) => el.getClientRects().length > 0;
  return !!editor.currentPath && seen(editor.view.scrollDOM) && seen($('pdf-container')) && $('history-view').hidden;
}

async function startDust(viewer) {
  // Durante una compilazione lunga si guarda spesso un'altra finestra: si aspetta il ritorno.
  // Se nel frattempo arriva un altro PDF ci pensa la chiamata per quello.
  const turn = ++dustTurn;
  while (document.hidden) await new Promise((r) => document.addEventListener('visibilitychange', r, { once: true }));
  if (turn !== dustTurn || viewer !== pdf) return;
  const canvases = await viewer.drawnToCompose();
  if (turn !== dustTurn || viewer !== pdf || document.hidden) return; // coperta di nuovo: al prossimo PDF
  state.dustDue = false;
  if (!canvases.length || !canPlayDust()) return;
  stopDust = playLetterDust({ view: editor.view, container: $('pdf-container'), canvases });
}

/** Mostra avvisi e PDF di una compilazione; false se intanto si è aperto un altro progetto. */
async function showResult(res) {
  state.diagnostics = res.diagnostics || [];
  state.rawOutput = res.output || state.rawOutput;
  state.rawLog = res.log || '';
  state.compiled = !!res.pdf;
  state.compiledEdits = state.editsAtRun;
  state.needsBiber = res.needsBiber || null;
  renderLog();
  refreshChecks();
  applyDiagnosticsToEditor();
  if (!res.pdf) return true;
  const viewer = pdf; // cambia se si apre un altro progetto durante il caricamento
  try {
    // La prima volta le lettere volano dall'editor alla pagina; poi solo una dissolvenza.
    const motion = !matchMedia('(prefers-reduced-motion: reduce)').matches;
    const dust = motion && state.dustDue && canPlayDust();
    if (!dust) state.dustDue = false;
    stopDust();
    await viewer.load(res.pdf, { keepPosition: true, effect: dust ? 'compose' : motion ? 'fade' : null });
    if (viewer !== pdf) return false;
    setHasPdf(true);
    if (dust) startDust(viewer); // senza aspettarla: la compilazione è già finita
  } catch (e) {
    if (viewer !== pdf) return false;
    toast('PDF non leggibile: ' + errMsg(e), 'error');
  }
  return true;
}

// Dopo la prima passata un riferimento nuovo risulta sempre indefinito: lo dirà semmai l'ultima.
const TRANSIENT_RE = /undefined|may have changed|rerun/i;

/** Prima passata finita: si vede già il PDF, le altre continuano in secondo piano. */
function onPartialResult(res) {
  const run = state.run;
  if (!run || state.project !== run.project || res.dir !== run.project.dir) return;
  run.partial = res;
  state.refining = true;
  setCompiling(false);
  setStatus(`Compilato in ${seconds(res)} s · aggiorno indice e riferimenti…`, 'ok');
  const diagnostics = (res.diagnostics || []).filter((d) => d.severity === 'error' || !TRANSIENT_RE.test(d.message));
  run.shown = showResult({ ...res, diagnostics });
  if (state.pendingCompile) api.compile.cancel(); // nel frattempo il testo è cambiato
}

function runPendingCompile() {
  const opts = state.pendingCompile;
  state.pendingCompile = null;
  if (opts) compile(opts);
}

async function offerTectonic() {
  const choice = await modal({
    title: 'Tectonic non è installato',
    html: true,
    body:
      'Per compilare serve <strong>Tectonic</strong>, un motore LaTeX completo in un solo eseguibile (~25 MB). ' +
      'Scarica in automatico i pacchetti LaTeX quando servono.<br><br>' +
      'Vuoi scaricarlo ora dalle release ufficiali su GitHub?',
    buttons: [
      { label: 'Annulla', value: null },
      { label: 'Scegli eseguibile…', value: 'choose' },
      { label: 'Scarica Tectonic', value: 'download', primary: true },
    ],
  });
  if (choice === 'choose') {
    const p = await api.tectonic.chooseExe();
    return !!p;
  }
  if (choice !== 'download') return false;
  const pm = progressModal('Download di Tectonic', 'Ricerca dell\'ultima versione…');
  const off = api.tectonic.onProgress((p) => {
    if (p.phase === 'download') {
      const mb = (n) => (n / 1048576).toFixed(1);
      pm.update(p.total ? p.received / p.total : null, `Download: ${mb(p.received)}${p.total ? ' / ' + mb(p.total) : ''} MB`);
    } else if (p.phase === 'extract') {
      pm.update(null, 'Estrazione…');
    }
  });
  try {
    await api.tectonic.download();
    pm.close();
    toast('Tectonic installato. La prima compilazione scaricherà i pacchetti necessari.', 'ok', 6000);
    return true;
  } catch (e) {
    pm.close();
    await modal({ title: 'Download non riuscito', body: errMsg(e) });
    return false;
  } finally {
    off();
  }
}

// ================================================================= log e diagnostiche
function showLog(show, tab) {
  const panel = $('log-panel');
  const visible = show ?? panel.hidden;
  panel.hidden = !visible;
  $('resizer-log').hidden = !visible;
  $('btn-log').setAttribute('aria-expanded', String(visible));
  if (tab) selectLogTab(tab);
  else refreshChecks();
}

/** Apre o chiude il log su richiesta. Nella vista «PDF» il pannello non si vedrebbe: passa a «Entrambi». */
function toggleLog() {
  if (state.settings.layoutMode === 'pdf') {
    setLayout('split');
    showLog(true);
  } else showLog();
}

function selectLogTab(tab) {
  for (const b of document.querySelectorAll('.log-tabs button[data-tab]')) b.classList.toggle('active', b.dataset.tab === tab);
  $('log-problems').hidden = tab !== 'problems';
  $('log-raw').hidden = tab !== 'raw';
  $('log-checks').hidden = tab !== 'checks';
  refreshChecks();
}

let checksPanel;

/** Scheda «Consegna»: quello che resta da sistemare. Si ricalcola solo mentre si vede. */
function refreshChecks() {
  if (!state.project || $('log-panel').hidden || $('log-checks').hidden) return;
  try {
    const bib = [];
    for (const [file, text] of state.sources) if (/\.bib$/i.test(file)) for (const e of parseBib(text)) bib.push({ key: e.key, type: e.type, file, line: e.line });
    const { compiled, diagnostics } = state;
    const groups = runChecks({ sources: state.sources, paths: allFiles(), mainFile: state.project.mainFile, bib, diagnostics, compiled });
    checksPanel.render(groups, { compiled, stale: state.compiledEdits !== state.edits, noMain: !state.project.mainFile });
  } catch (e) {
    console.error('Controllo prima della consegna:', e);
  }
}

function deliveryCheck() {
  if (!state.project) return;
  if (state.settings.layoutMode === 'pdf') setLayout('split'); // nella vista «PDF» il pannello non si vedrebbe
  showLog(true, 'checks');
}

const SEV_LABEL = { error: 'Errore', warning: 'Avviso', info: 'Info' };

function renderLog() {
  const box = $('log-problems');
  box.replaceChildren();
  const diags = state.diagnostics;
  const nErr = diags.filter((d) => d.severity === 'error').length;
  const nWarn = diags.filter((d) => d.severity === 'warning').length;
  $('badge-errors').hidden = !nErr;
  $('badge-errors').textContent = nErr;
  $('badge-warnings').hidden = !nWarn;
  $('badge-warnings').textContent = nWarn;
  if (!diags.length) {
    box.innerHTML = '<div class="log-empty">Nessun problema. 🎉</div>';
  }
  if (state.needsBiber) {
    const row = document.createElement('div');
    row.className = 'diag error';
    const sev = document.createElement('span');
    sev.className = 'sev';
    sev.textContent = SEV_LABEL.error;
    const { reason, version } = state.needsBiber;
    const name = version ? `biber ${version}` : 'biber';
    const msg = document.createElement('span');
    msg.className = 'msg';
    msg.textContent = `La bibliografia usa biblatex e ha bisogno del programma ${name}: `
      + (reason === 'missing' ? 'su questo computer non c\'è.' : 'quello installato è di un\'altra versione.');
    const help = document.createElement('span');
    help.className = 'help';
    const fix = document.createElement('b');
    fix.textContent = `Installa ${name}, oppure carica il pacchetto con \\usepackage[backend=bibtex]{biblatex}, che non ne ha bisogno.`;
    help.append(fix);
    msg.append(help);
    row.append(sev, msg);
    box.appendChild(row);
  }
  const mainFile = state.project?.mainFile;
  const preamble = (mainFile && state.sources.get(mainFile)) || '';
  const stopped = diags.some((d) => d.severity === 'error');
  for (const d of diags) {
    if (state.needsBiber && /^(?:program not found|No such file|the external tool exited)/i.test(d.message)) continue; // lo dice già la riga sopra
    const row = document.createElement('div');
    row.className = 'diag ' + d.severity;
    const sev = document.createElement('span');
    sev.className = 'sev';
    sev.textContent = SEV_LABEL[d.severity] || d.severity;
    const msg = document.createElement('span');
    msg.className = 'msg';
    msg.textContent = d.message;
    msg.title = d.raw || d.message;
    const help = explainDiagnostic(d, { preamble, stopped });
    if (help) {
      const text = document.createElement('span');
      text.className = 'help';
      text.textContent = help.text + ' ';
      const fix = document.createElement('b');
      fix.textContent = help.fix || '';
      text.append(fix);
      msg.append(text);
    }
    const loc = document.createElement('span');
    loc.className = 'loc';
    loc.textContent = d.file ? `${d.file}${d.line ? ':' + d.line : ''}` : '';
    row.append(sev, msg, loc);
    row.onclick = () => goToDiagnostic(d);
    box.appendChild(row);
  }
  $('log-raw').textContent = (state.rawOutput || '') + (state.rawLog ? '\n\n──── ' + 'File .log ────\n\n' + state.rawLog : '');
}

async function goToDiagnostic(d) {
  // Per gli avvisi dei pacchetti d.source è la riga del progetto che carica il pacchetto.
  const { file, line } = d.source || { file: d.file || state.project?.mainFile, line: d.line };
  if (!file || (!d.file && !line)) return;
  if (!fileExists(file)) {
    toast(`L'avviso riguarda ${file}, che non è un file del progetto`, 'info');
    return;
  }
  if (editor.currentPath !== file) await openFile(file);
  if (line) editor.goToLine(line);
}

function applyDiagnosticsToEditor() {
  const byFile = {};
  for (const d of state.diagnostics) {
    if (!d.file || !d.line) continue;
    (byFile[d.file] ||= []).push(d);
  }
  editor.setDiagnostics(byFile);
}

// ================================================================= SyncTeX
async function syncForward(line = null, { quiet = false } = {}) {
  const path = editor.currentPath;
  if (!path || !/\.tex$/i.test(path)) return;
  if (!state.hasPdf) {
    if (!quiet) toast('Compila prima il documento', 'info');
    return;
  }
  try {
    const r = await api.synctex.forward({ file: path, line: line || editor.cursorLine() });
    if (r) pdf.highlight(r);
    else if (!quiet) toast('Nessuna posizione corrispondente nel PDF. Prova a ricompilare.', 'info');
  } catch (e) {
    toast('SyncTeX: ' + errMsg(e), 'error');
  }
}

async function syncInverse(pt) {
  try {
    const r = await api.synctex.inverse(pt);
    if (!r) {
      toast('Nessuna riga corrispondente nel sorgente', 'info');
      return;
    }
    if (!fileExists(r.file)) return;
    if (editor.currentPath !== r.file) await openFile(r.file);
    editor.goToLine(r.line, { column: r.column });
  } catch (e) {
    toast('SyncTeX: ' + errMsg(e), 'error');
  }
}

// ================================================================= fase 2: pannelli laterali
const IMAGE_FILE_RE = /\.(png|jpe?g|pdf|eps|svg|gif)$/i;

function allFiles() {
  const out = [];
  const walk = (nodes) => { for (const n of nodes) n.type === 'dir' ? walk(n.children) : out.push(n.path); };
  walk(state.tree);
  return out;
}

/** save: false per un cambio passeggero, che non si ricorda e non sposta il cursore. */
function selectSide(tab, { save = true } = {}) {
  for (const b of document.querySelectorAll('.side-tabs button')) b.classList.toggle('active', b.dataset.side === tab);
  for (const id of ['files', 'outline', 'search']) $('side-' + id).hidden = id !== tab;
  state.settings.sidebarTab = tab;
  if (save) api.settings.set({ sidebarTab: tab });
  if (tab === 'outline') refreshOutline();
  if (tab === 'search' && save) setTimeout(() => searchPanel.focus(), 0);
}

let outlinePanel;
let searchPanel;
let formatBar;
let analysisTimer = null;
let lastOutline = [];

function refreshOutline() {
  if (!state.project) { outlinePanel?.render([]); return; }
  try {
    lastOutline = buildOutline(state.sources, state.project.mainFile);
    outlinePanel.render(lastOutline);
    if (editor.currentPath) outlinePanel.setActive(editor.currentPath, editor.cursorLine());
  } catch (e) {
    console.error('Struttura:', e);
  }
}

function refreshWordCount() {
  if (!state.project) { $('btn-wordcount').textContent = ''; return; }
  try {
    const wc = wordCount(state.sources, state.project.mainFile);
    $('btn-wordcount').textContent = `${wc.words.toLocaleString('it-IT')} parole`;
  } catch (e) {
    console.error('Conteggio parole:', e);
  }
}

function scheduleAnalysis() {
  clearTimeout(analysisTimer);
  analysisTimer = setTimeout(() => {
    if (!$('side-outline').hidden) refreshOutline();
    refreshWordCount();
    refreshChecks();
  }, 800);
}

function showWordCount() {
  if (!state.project) return;
  const wc = wordCount(state.sources, state.project.mainFile);
  const n = (v) => (v || 0).toLocaleString('it-IT');
  const per = Object.entries(wc.perFile || {}).filter(([, v]) => v > 0)
    .map(([f, v]) => `<tr><td><code>${escapeHtml(f)}</code></td><td>${n(v)}</td></tr>`).join('');
  modal({
    title: 'Conteggio parole',
    html: true,
    body:
      '<table class="wc-table">' +
      `<tr class="total"><td>Parole nel testo</td><td>${n(wc.words)}</td></tr>` +
      `<tr><td>Parole nei titoli</td><td>${n(wc.headers)}</td></tr>` +
      `<tr><td>Parole nelle didascalie</td><td>${n(wc.captions)}</td></tr>` +
      `<tr><td>Formule in linea</td><td>${n(wc.inlineMath)}</td></tr>` +
      `<tr><td>Formule in evidenza</td><td>${n(wc.displayMath)}</td></tr>` +
      `<tr><td>Figure</td><td>${n(wc.figures)}</td></tr>` +
      `<tr><td>Tabelle</td><td>${n(wc.tables)}</td></tr>` +
      '</table>' +
      (per ? `<h4 style="margin:16px 0 6px">Per file</h4><table class="wc-table">${per}</table>` : ''),
  });
}

/** I primi nomi di un elenco, che può essere lungo. */
function someNames(list) {
  return list.slice(0, 5).join(', ') + (list.length > 5 ? ` e altri ${list.length - 5}` : '');
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

// ================================================================= fase 2: layout
function setLayout(mode, { save = true } = {}) {
  stopDust();
  const ws = $('workspace');
  ws.classList.remove('layout-editor', 'layout-pdf', 'layout-split');
  ws.classList.add('layout-' + mode);
  for (const b of document.querySelectorAll('#layout-seg button')) b.classList.toggle('active', b.dataset.layout === mode);
  state.settings.layoutMode = mode;
  if (save) api.settings.set({ layoutMode: mode });
  refitPdf(); // la finestra può aver cambiato misura mentre il PDF era nascosto
}

/** Nasconde/mostra la barra laterale (file, struttura, cerca): resta solo editor + PDF. */
function setSidebarHidden(hidden, { save = true } = {}) {
  $('workspace').classList.toggle('sidebar-hidden', hidden);
  $('btn-sidebar').title = (hidden ? 'Mostra' : 'Nascondi') + ' la barra laterale (Ctrl+Alt+0)';
  state.settings.sidebarHidden = hidden;
  if (save) api.settings.set({ sidebarHidden: hidden });
  // Il riquadro del PDF cambia larghezza: riadatta lo zoom se è in "adatta alla larghezza".
  requestAnimationFrame(refitPdf);
}

function updateFullScreenButton(full) {
  const key = navigator.platform.startsWith('Mac') ? 'Ctrl+Cmd+F' : 'F11';
  $('btn-fullscreen').classList.toggle('active', !!full);
  $('btn-fullscreen').title = (full ? 'Esci dallo schermo intero' : 'Schermo intero') + ` (${key})`;
}

// ================================================================= fase 2: cronologia
let historyPanel = null;

async function openHistory() {
  if (!state.project) return;
  await saveAll();
  await api.history.snapshot(null);
  const view = $('history-view');
  view.hidden = false;
  view.replaceChildren();
  const host = document.createElement('div');
  view.appendChild(host);
  historyPanel?.destroy?.();
  historyPanel = new HistoryPanel(host, {
    list: () => api.history.list(),
    readFile: (id, rel) => api.history.read(id, rel),
    readCurrent: async (rel) => (editor.hasDoc(rel) ? editor.getText(rel) : api.fs.read(rel).catch(() => '')),
    onRestoreFile: (id, rel) => restore(() => api.history.restoreFile(id, rel).then(() => [rel]), () => [`${rel} ripristinato`, 'ok']),
    onRestoreAll: (id) => restore(() => api.history.restoreAll(id), restoredAll),
    onLabel: (id, label) => api.history.label(id, label),
    onClose: closeHistory,
  });
  try {
    await historyPanel.refresh();
  } catch (e) {
    closeHistory(); // resterebbe un riquadro vuoto
    toast('Impossibile leggere la cronologia: ' + errMsg(e), 'error', 9000);
  }
}

/** Avviso dopo «Ripristina tutto»: i file nati o rinominati dopo quella versione restano, ed è bene saperlo. */
function restoredAll(files) {
  const text = `Ripristinati ${files.length} file.`;
  const present = allFiles();
  // Un nome che non compare nell'albero è finito in un file che differisce solo per le maiuscole (Windows e macOS).
  const written = new Set(files.filter((p) => !present.includes(p)).map((p) => p.toLowerCase()));
  const left = present.filter((p) => !files.includes(p) && !written.has(p.toLowerCase()));
  if (!left.length) return [text, 'ok'];
  const main = state.project.mainFile;
  return [`${text} Non sono in quella versione e sono rimasti com'erano: ${someNames(left)}.`
    + (left.includes(main) ? ` Fra questi c'è il file principale, ${main}: per cambiarlo, clic destro su un altro file .tex → «Imposta come file principale».` : ''),
  'info', 12000];
}

/** run: fa il ripristino e dà i file cambiati; message: da quei file, l'avviso (gli argomenti di toast). */
async function restore(run, message) {
  try {
    const files = await rewriteFiles(run);
    await refreshTree();
    await syncFromDisk(files);
    toast(...message(files));
    compile();
  } catch (e) {
    toast(errMsg(e), 'error', 9000);
  }
}

function closeHistory() {
  $('history-view').hidden = true;
  historyPanel?.destroy?.();
  historyPanel = null;
  $('history-view').replaceChildren();
}

async function labelVersion() {
  if (!state.project) return;
  const label = await modal({
    title: 'Salva una versione',
    body: 'Dai un nome a questa versione del progetto (es. "Inviato al relatore").',
    input: { value: '' },
    buttons: [{ label: 'Annulla', value: null }, { label: 'Salva versione', value: true, primary: true }],
  });
  if (!label) return;
  const errors = saveErrors;
  await saveAll();
  if (saveErrors !== errors && state.dirty.size) { // sul disco c'è ancora il testo di prima
    toast(`Versione "${label}" non salvata: ci sono modifiche che non si riescono a salvare (${someNames([...state.dirty])}).`, 'error', 9000);
    return;
  }
  try {
    const { skipped } = await api.history.snapshot(label);
    const missing = [
      skipped.unreadable.length && `Non si possono leggere: ${someNames(skipped.unreadable)}`,
      skipped.tooBig.length && `Oltre 5 MB: ${someNames(skipped.tooBig)}`,
    ].filter(Boolean);
    if (missing.length) toast(`Versione "${label}" salvata, ma senza alcuni file. ${missing.join('. ')}.`, 'error', 12000);
    else toast(`Versione "${label}" salvata`, 'ok');
  } catch (e) {
    toast(`Versione "${label}" non salvata: ${errMsg(e)}`, 'error', 9000);
  }
}

// ================================================================= fase 2: Zotero
const citing = new Set(); // citazioni in attesa di Zotero: { path }, che segue il file se cambia nome

async function zoteroCite() {
  await insertCitation(async () => {
    const st = await api.zotero.status();
    if (!st.running) throw new Error('Zotero non è aperto. Avvialo e riprova.');
    if (!st.betterBibtex) throw new Error('Per inserire citazioni serve il plugin Better BibTeX in Zotero.');
    setStatus('Scegli i riferimenti nella finestra di Zotero…');
    return api.zotero.pick();
  });
}

/** Cita un articolo dal suo DOI: se la voce manca la scarica da doi.org e la aggiunge al .bib. */
async function doiCite(doi) {
  await insertCitation(async (taken) => {
    const known = [];
    for (const [p, text] of state.sources) if (/\.bib$/i.test(p)) known.push(...parseBib(text));
    const same = known.find((e) => extractDoi(e.fields.doi || '')?.toLowerCase() === doi.toLowerCase());
    if (same) return { keys: [same.key], bib: '' };
    setStatus('Cerco il DOI…');
    const { key, bib } = await api.doi.fetch(doi, [...new Set([...state.index.citeKeys, ...known.map((e) => e.key), ...taken])]);
    return { keys: [key], bib, chosenHere: true };
  });
}

async function askDoi() {
  if (!state.project) return;
  const project = state.project;
  let text = '';
  let body = 'DOI dell\'articolo o del libro, anche come indirizzo https://doi.org/…';
  for (;;) {
    text = await modal({
      title: 'Cita da DOI',
      body,
      input: { value: text },
      buttons: [{ label: 'Annulla', value: null }, { label: 'Aggiungi', value: true, primary: true }],
    });
    if (!text || state.project !== project) return;
    const doi = extractDoi(text);
    if (doi) { await doiCite(doi); return; }
    body = 'Questo non sembra un DOI: di solito comincia con «10.», ad esempio 10.1038/171737a0';
  }
}

/**
 * Inserisce \cite nel file aperto, nel punto in cui si era, dopo aver aggiunto al .bib le voci date da
 * find(chiavi già prese) -> { keys, bib }. chosenHere: la chiave l'abbiamo scelta noi, quindi se nel .bib
 * ce n'è già una uguale è un'altra opera, e se ne sceglie un'altra.
 */
async function insertCitation(find) {
  const project = state.project;
  if (!project) return;
  const path = editor.currentPath;
  if (!path || !/\.tex$/i.test(path)) {
    toast('Apri un file .tex per inserire una citazione', 'info');
    return;
  }
  const target = { path };
  citing.add(target);
  const point = editor.mark();
  try {
    let { keys, bib, chosenHere } = await find([]);
    const stay = () => { // da ricontrollare dopo ogni attesa: anche l'altro progetto può avere un file con lo stesso nome
      if (state.project !== project) throw new Error('Citazione non inserita: intanto è stato aperto un altro progetto.');
    };
    stay();
    if (!keys.length) { setStatus('Nessuna citazione scelta'); return; }
    const cite = () => `\\cite{${keys.join(',')}}`;
    const lost = () => new Error(`${cite()} non inserita: ${target.path} non c'è più o non si può aprire.`);
    await refreshTree();
    stay();
    if (!fileExists(target.path)) throw lost();
    let r = { added: [] };
    for (const taken = []; bib; ) {
      r = await mergeBib(bib);
      stay();
      if (!chosenHere || r.added.includes(keys[0])) break;
      taken.push(keys[0]);
      if (taken.length > 5) throw new Error(`Citazione non inserita: in ${r.bibFile} c'è già un'altra voce «${keys[0]}».`);
      ({ keys, bib, chosenHere } = await find(taken));
      stay();
    }
    if (editor.currentPath !== target.path && fileExists(target.path)) await openFile(target.path);
    stay();
    if (editor.currentPath !== target.path) throw lost(); // mai in un altro file
    editor.insertAtMark(point, cite());
    setStatus(r.added.length === 1 ? `Aggiunta 1 voce a ${r.bibFile}` : r.added.length ? `Aggiunte ${r.added.length} voci a ${r.bibFile}` : 'Citazione inserita', 'ok');
  } catch (e) {
    setStatus('Citazione non inserita', 'err');
    toast(errMsg(e), 'error', 7000);
  } finally {
    citing.delete(target);
  }
}

/** Aggiunge al .bib su disco le voci arrivate da Zotero. */
async function mergeBib(bib) {
  const r = await rewriteFiles((project) => api.zotero.merge(bib, project.dir));
  await refreshTree();
  await syncFromDisk([r.bibFile]);
  return r;
}

async function zoteroLibrary() {
  const project = state.project;
  if (!project) return;
  const ok = await modal({
    title: 'Importa la libreria di Zotero',
    body: 'Le voci della tua libreria Zotero che mancano verranno aggiunte al file .bib del progetto (references.bib se esiste). Le voci già presenti non vengono modificate.',
    buttons: [{ label: 'Annulla', value: false }, { label: 'Importa', value: true, primary: true }],
  });
  if (!ok) return;
  try {
    setStatus('Importazione da Zotero…');
    const bib = await api.zotero.library();
    if (state.project !== project) throw new Error('Libreria non importata: intanto è stato aperto un altro progetto.');
    const r = await mergeBib(bib);
    setStatus(`${r.added.length} nuove voci in ${r.bibFile}`, 'ok');
    toast(`Importate ${r.added.length} nuove voci in ${r.bibFile}`, 'ok');
  } catch (e) {
    setStatus('Zotero non disponibile', 'err');
    toast(errMsg(e), 'error', 7000);
  }
}

// ================================================================= fase 2: ZIP e progetti
async function exportZip() {
  if (!state.project) return;
  await saveAll();
  try {
    const p = await api.archive.exportZip();
    if (p) savedToast('Progetto esportato in ' + p, p);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

async function importZip() {
  try {
    if (!(await leaveProject())) return;
    const p = await api.archive.importZip();
    if (p) await openProjectData(p);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

function recentMenu(dir, e) {
  e.stopPropagation();
  const name = dir.split(/[\\/]/).pop();
  const isOpen = state.project && state.project.dir === dir;
  showContextMenu([
    { label: 'Apri', run: () => openProjectDir(dir) },
    { label: 'Apri cartella in Esplora file', run: () => api.projects.reveal(dir) },
    '-',
    { label: 'Rinomina…', run: async () => {
      if (isOpen) return toast('Chiudi prima il progetto', 'info');
      const nn = await modal({
        title: 'Rinomina progetto', body: 'Nuovo nome della cartella:',
        input: { value: name }, buttons: [{ label: 'Annulla', value: null }, { label: 'Rinomina', value: true, primary: true }],
      });
      if (!nn || nn === name) return;
      try { await api.projects.rename(dir, nn); showWelcome(); } catch (err) { toast(errMsg(err), 'error'); }
    } },
    { label: 'Duplica', run: async () => {
      try { const d = await api.projects.duplicate(dir); toast('Creata la copia ' + d.split(/[\\/]/).pop(), 'ok'); showWelcome(); } catch (err) { toast(errMsg(err), 'error'); }
    } },
    '-',
    { label: 'Rimuovi dall\'elenco', run: async () => { await api.projects.forget(dir); showWelcome(); } },
    { label: 'Elimina (sposta nel Cestino)…', danger: true, run: async () => {
      if (isOpen) return toast('Chiudi prima il progetto', 'info');
      const ok = await modal({
        title: 'Eliminare il progetto?', body: `La cartella "${name}" e tutto il suo contenuto verranno spostati nel Cestino di Windows.`,
        buttons: [{ label: 'Annulla', value: false }, { label: 'Sposta nel Cestino', value: true, danger: true, primary: true }],
      });
      if (!ok) return;
      try { await api.projects.trash(dir); showWelcome(); } catch (err) { toast(errMsg(err), 'error'); }
    } },
  ], e.clientX, e.clientY);
}

// ================================================================= fase 2: impostazioni
async function openSettings() {
  const s = state.settings;
  const sel = (v, opts) => opts.map(([k, l]) => `<option value="${k}" ${k === v ? 'selected' : ''}>${l}</option>`).join('');
  const html = `
  <div class="settings-form">
    <h4>Editor</h4>
    <label for="set-theme">Tema</label>
    <select id="set-theme">${sel(s.theme, [['light', 'Chiaro'], ['dark', 'Scuro']])}</select>
    <label for="set-pdfdark">PDF scuro</label>
    <label class="toggle"><input id="set-pdfdark" type="checkbox" ${s.pdfDark ? 'checked' : ''}/> <span>Con il tema scuro, scurisci anche il PDF (le immagini restano come sono)</span></label>
    <label for="set-size">Dimensione del testo</label>
    <input id="set-size" type="number" min="10" max="28" value="${s.fontSize || 14}" />
    <label for="set-font">Carattere</label>
    <input id="set-font" type="text" placeholder="Predefinito (Cascadia Code, Consolas)" value="${escapeHtml(s.editorFont || '')}" />
    <label for="set-lh">Interlinea</label>
    <input id="set-lh" type="number" min="1" max="2.5" step="0.05" value="${s.lineHeight || 1.55}" />
    <label for="set-keys">Scorciatoie da tastiera</label>
    <select id="set-keys">${sel(s.keymap || 'default', [['default', 'Standard'], ['vim', 'Vim'], ['emacs', 'Emacs']])}</select>
    <label for="set-spell">Controllo ortografico</label>
    <label class="toggle"><input id="set-spell" type="checkbox" ${s.spellcheck !== false ? 'checked' : ''}/> <span>Sottolinea le parole sbagliate (italiano/inglese)</span></label>
    <h4>Compilazione</h4>
    <label for="set-auto">Compilazione automatica</label>
    <label class="toggle"><input id="set-auto" type="checkbox" ${s.autoCompile ? 'checked' : ''}/> <span>Compila mentre scrivi</span></label>
    <label for="set-delay">Ritardo (ms)</label>
    <input id="set-delay" type="number" min="500" max="10000" step="100" value="${s.autoCompileDelay || 1500}" />
    <label for="set-tectonic">Percorso di Tectonic</label>
    <div class="row-inline"><input id="set-tectonic" type="text" placeholder="Automatico" value="${escapeHtml(s.tectonicPath || '')}" /><button id="set-tectonic-browse" class="tb-btn">Sfoglia…</button></div>
    <h4>Aggiornamenti</h4>
    <label for="set-update">Aggiornamenti automatici</label>
    <label class="toggle"><input id="set-update" type="checkbox" ${s.autoUpdate !== false ? 'checked' : ''}/> <span>Controlla se c'è una nuova versione (all'avvio e ogni 6 ore)</span></label>
    <label>Versione installata</label>
    <div class="row-inline"><span id="set-version" class="set-version">…</span><button id="set-check-updates" class="tb-btn">Controlla ora</button></div>
    <div class="hint">Anche da <em>Progetto ▾ → Controlla aggiornamenti…</em> o dal menu <em>Aiuto</em> (premi <kbd>Alt</kbd> per vederlo).</div>
    <h4>Zotero</h4>
    <label for="set-zotero">Indirizzo di Zotero</label>
    <input id="set-zotero" type="text" value="${escapeHtml(s.zoteroUrl || 'http://127.0.0.1:23119')}" />
    <div class="hint">Serve Zotero aperto con il plugin Better BibTeX per scegliere le citazioni.</div>
  </div>`;
  const p = modal({
    title: 'Impostazioni', html: true, body: html, wide: true,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Salva', value: true, primary: true }],
  });
  api.app.version().then((v) => { $('set-version').textContent = 'LaTeX Editor ' + v; });
  $('set-check-updates').onclick = () => api.app.checkUpdates();
  $('set-tectonic-browse').onclick = async () => {
    const exe = await api.tectonic.chooseExe();
    if (exe) $('set-tectonic').value = exe;
  };
  if (!(await p)) return;
  const num = (id, def) => { const v = parseFloat($(id).value); return Number.isFinite(v) ? v : def; };
  const next = {
    theme: $('set-theme').value,
    pdfDark: $('set-pdfdark').checked,
    fontSize: Math.round(num('set-size', 14)),
    editorFont: $('set-font').value.trim(),
    lineHeight: num('set-lh', 1.55),
    keymap: $('set-keys').value,
    spellcheck: $('set-spell').checked,
    autoCompile: $('set-auto').checked,
    autoCompileDelay: Math.round(num('set-delay', 1500)),
    tectonicPath: $('set-tectonic').value.trim(),
    zoteroUrl: $('set-zotero').value.trim() || 'http://127.0.0.1:23119',
    autoUpdate: $('set-update').checked,
  };
  Object.assign(state.settings, next);
  await api.settings.set(next);
  applyTheme(next.theme);
  applyEditorSettings();
  setAutoCompile(next.autoCompile, { save: false });
  toast('Impostazioni salvate', 'ok');
}

function applyEditorSettings() {
  const s = state.settings;
  editor.setFontSize(s.fontSize || 14);
  editor.setOptions({ fontFamily: s.editorFont || '', lineHeight: s.lineHeight || 1.55, keymap: s.keymap || 'default', spellcheck: s.spellcheck !== false });
}

// ================================================================= giro guidato
let tour = null;

/** ask: prima chiede se farlo (all'avvio). Durante il giro si vedono tutti i pannelli; alla fine tornano com'erano. */
function startTour({ ask = false } = {}) {
  if (tour || !$('modal-backdrop').hidden) return;
  if (!$('history-view').hidden) closeHistory();
  const hasProject = !!state.project;
  const welcomeHidden = $('welcome').hidden; // con un progetto aperto si può essere lì a sceglierne un altro
  const { layoutMode, sidebarHidden, sidebarTab } = state.settings;
  const arrange = (layout, hidden, tab) => {
    setLayout(layout, { save: false });
    setSidebarHidden(hidden, { save: false });
    selectSide(tab, { save: false });
  };
  let removeExample = null;
  let arranged = false;
  tour = openTour({
    ask,
    steps: tourSteps(hasProject),
    never: state.settings.showTour === false,
    behind: ['toolbar', 'workspace', 'statusbar', 'welcome'].map($),
    paused: () => !$('modal-backdrop').hidden,
    onNever: (never) => {
      state.settings.showTour = !never;
      api.settings.set({ showTour: !never });
    },
    onStep: (step) => {
      if (!arranged) {
        arranged = true;
        arrange('split', false, 'files');
        if (!hasProject) removeExample = showExample();
      }
      $('welcome').hidden = !step.welcome;
    },
    onEnd: () => {
      tour = null;
      removeExample?.();
      if (arranged) arrange(layoutMode || 'split', !!sidebarHidden, sidebarTab || 'files');
      $('welcome').hidden = welcomeHidden;
    },
  });
}

// ================================================================= comandi
/** Chiede quali pagine scaricare: elenco di numeri, 'all' per tutto il PDF, null se si annulla. */
async function askPages() {
  const current = $('pdf-container').clientHeight ? pdf.currentPage : 0; // con il PDF nascosto non se ne guarda nessuna
  const p = modal({
    title: 'Scarica PDF', html: true, preview: true,
    body: `
  <div id="pages-preview" class="pages-preview"></div>
  <div class="pages-form" role="radiogroup" aria-labelledby="modal-title">
    <div id="pages-count" class="pages-count" aria-live="polite"></div>
    <label><input type="radio" name="pages" value="all" checked /> <span>Tutte le pagine</span></label>
    ${current ? `<label><input type="radio" name="pages" value="current" /> <span>Solo la pagina ${current}, quella che stai guardando</span></label>` : ''}
    <label><input type="radio" name="pages" value="some" /> <span>Solo alcune pagine</span></label>
    <input id="pages-list" type="text" placeholder="Per esempio ${pdf.pageCount > 4 ? '1-3, 5' : pdf.pageCount}" aria-label="Pagine da scaricare" aria-describedby="pages-hint" spellcheck="false" autocomplete="off" />
    <div id="pages-hint" class="pages-hint" aria-live="polite"></div>
  </div>`,
    buttons: [{ label: 'Annulla', value: false }, { label: 'Scarica…', value: true, primary: true }],
    check: () => {
      const { error } = choice();
      if (error) { update(true); list.focus(); }
      return !error;
    },
  });
  const list = $('pages-list');
  const radio = (value) => document.querySelector(`.pages-form input[value="${value}"]`);
  const everyPage = () => Array.from({ length: pdf.pageCount }, (_, i) => i + 1);
  // Il numero di pagine si rilegge ogni volta: con la finestra aperta può finire una compilazione.
  const choice = () => (radio('all').checked ? { pages: everyPage() }
    : parsePages(radio('current')?.checked ? current : list.value, pdf.pageCount));
  const preview = new PagesPreview($('pages-preview'), {
    getPdf: () => pdf,
    onRemove: (n) => {
      list.value = formatPages(shown.filter((x) => x !== n));
      radio('some').checked = true;
      update();
    },
  });
  let shown = [];
  const update = (strict = false) => {
    const { pages, error } = choice();
    const blank = radio('some').checked && !list.value.trim();
    const wrong = !!error && (strict || !blank);
    // Con un errore restano le pagine di prima, sbiadite: mentre si scrive l'anteprima non va e viene.
    if (pages || blank) {
      shown = pages || [];
      preview.show(shown, 'Scrivi quali pagine vuoi: compaiono qui.');
    }
    preview.setStale(wrong);
    $('pages-count').textContent = error ? (blank ? 'Nessuna pagina' : 'Pagine da correggere')
      : `${pages.length === 1 ? '1 pagina' : pages.length + ' pagine'}${pages.length < pdf.pageCount ? ' su ' + pdf.pageCount : ''}`;
    $('pages-hint').textContent = wrong ? error
      : 'Conta dalla prima pagina del PDF: i numeri stampati sui fogli possono essere diversi. «2-» vuol dire dalla 2 alla fine.';
    $('pages-hint').classList.toggle('err', wrong);
    list.setAttribute('aria-invalid', String(wrong));
  };
  for (const r of document.querySelectorAll('.pages-form input[type="radio"]')) r.onchange = () => update();
  radio('some').onclick = (e) => { if (e.detail) list.focus(); }; // con le frecce si resta sulle scelte
  list.onclick = list.oninput = () => { radio('some').checked = true; update(); };
  let version = pdf.version;
  onPdfStatus = () => {
    if (pdf.version === version || !pdf.pageCount) return;
    version = pdf.version;
    preview.reset();
    shown = [];
    update();
  };
  update();
  radio('all').focus();
  const ok = await p;
  onPdfStatus = null;
  preview.destroy();
  const { pages } = choice();
  if (!ok || !pages) return null;
  return pages.length === pdf.pageCount ? 'all' : pages;
}

async function exportPdf() {
  if (!$('modal-backdrop').hidden) return;
  const project = state.project;
  try {
    const pages = state.hasPdf && pdf.pageCount > 1 ? await askPages() : 'all';
    if (!pages || state.project !== project) return;
    if (pages === 'all') {
      const p = await api.pdf.export();
      if (p) savedToast('PDF salvato in ' + p, p);
      return;
    }
    const data = await pdf.extractPages(pages);
    if (state.project !== project) return;
    const label = formatPages(pages);
    const p = await api.pdf.export({ data, pages: label });
    if (p) savedToast(`${pages.length === 1 ? 'Pagina ' + label + ' salvata' : 'Pagine ' + label + ' salvate'} in ${p}`, p);
  } catch (e) {
    toast(errMsg(e), 'error');
  }
}

function showShortcuts() {
  const rows = [
    ['Ctrl+S', 'Salva e compila'], ['Ctrl+Invio', 'Compila'], ['Ctrl+Alt+J', 'Mostra la riga corrente nel PDF'],
    ['Doppio clic sul PDF', 'Vai alla parola nel sorgente'], ['Doppio clic nell\'editor', 'Mostra il punto nel PDF'],
    ['Ctrl+Maiusc+F', 'Cerca in tutto il progetto'], ['Ctrl+H', 'Cronologia delle versioni'], ['Ctrl+E', 'Scarica il PDF'],
    ['Ctrl+Alt+1 / 2 / 3', 'Solo editor / affiancati / solo PDF'], ['Ctrl+Alt+0', 'Mostra/nascondi barra laterale'],
    [navigator.platform.startsWith('Mac') ? 'Ctrl+Cmd+F' : 'F11', 'Schermo intero'], ['Ctrl+,', 'Impostazioni'], ['Ctrl+Spazio', 'Suggerimenti di completamento'],
    ['Ctrl+B / Ctrl+I', 'Grassetto / corsivo'], ['Ctrl+/', 'Commenta/decommenta'], ['Ctrl+F', 'Trova e sostituisci (cerca nel PDF se il PDF è attivo)'],
    ['Ctrl+L', 'Mostra/nascondi log'], ['Ctrl+Maiusc+T', 'Tema chiaro/scuro'], ['Ctrl+rotellina sul PDF', 'Zoom'],
    ['Tasto destro sul PDF', 'Copia, mostra nel sorgente, cerca nel progetto'], ['F2 sull\'albero', 'Rinomina file'],
    ...(navigator.platform.startsWith('Mac') ? [] : [['Alt', 'Mostra la barra dei menu in alto (File, Modifica, … Aiuto)']]),
    ['Ctrl+clic o F12', 'Vai all\'etichetta, alla voce del .bib o al file'], ['F2 nell\'editor', 'Rinomina l\'etichetta o la chiave in tutto il progetto'],
    ['Ctrl+Tab / Ctrl+Maiusc+Tab', 'Scheda successiva / precedente'], ['Ctrl+W', 'Chiudi la scheda'],
  ];
  modal({
    title: 'Scorciatoie da tastiera',
    html: true,
    body: '<table style="width:100%;border-collapse:collapse">' +
      rows.map(([k, v]) => `<tr><td style="padding:3px 12px 3px 0;white-space:nowrap"><code>${k}</code></td><td>${v}</td></tr>`).join('') +
      '</table>',
  });
}

const actions = {
  'new-project': () => newProject(),
  'open-project': openProjectDialog,
  'close-project': closeProject,
  'new-file': () => state.project && newFile(),
  save: async () => { await saveAll(); compile(); },
  compile: () => compile(),
  'cancel-compile': () => api.compile.cancel(),
  'compile-clean': () => compile({ clean: true }),
  'sync-forward': () => syncForward(),
  'toggle-log': toggleLog,
  'toggle-auto': () => setAutoCompile(!state.settings.autoCompile),
  'toggle-theme': toggleTheme,
  'pdf-zoom-in': () => pdf.zoomIn(),
  'pdf-zoom-out': () => pdf.zoomOut(),
  'pdf-fit-width': () => pdf.fitWidth(),
  'export-pdf': exportPdf,
  find: () => (pdfIsActive() ? openPdfFind() : editor.openSearch()),
  shortcuts: showShortcuts,
  tour: () => startTour(),
  'check-updates': () => api.app.checkUpdates(),
  'export-zip': exportZip,
  'import-zip': importZip,
  settings: openSettings,
  'project-search': () => {
    if (!state.project) return;
    setSidebarHidden(false);
    selectSide('search');
    const st = editor.view.state;
    const sel = st.sliceDoc(st.selection.main.from, st.selection.main.to);
    if (sel && !sel.includes('\n')) searchPanel.setQuery(sel);
  },
  'word-count': showWordCount,
  'delivery-check': deliveryCheck,
  'go-to-definition': () => goToDefinition(),
  'rename-symbol': () => startRenameSymbol(),
  'show-outline': () => { setSidebarHidden(false); selectSide('outline'); },
  'toggle-sidebar': () => state.project && setSidebarHidden(!state.settings.sidebarHidden),
  'toggle-fullscreen': () => api.window.toggleFullScreen(),
  history: () => ($('history-view').hidden ? openHistory() : closeHistory()),
  'history-label': labelVersion,
  'zotero-cite': zoteroCite,
  'doi-cite': askDoi,
  'zotero-library': zoteroLibrary,
  'layout-split': () => state.project && setLayout('split'),
  'layout-editor': () => state.project && setLayout('editor'),
  'layout-pdf': () => state.project && setLayout('pdf'),
};

function runAction(a) {
  tour?.end(); // un comando dei menu o una scorciatoia: chi lo usa vuole lavorare
  if (a && typeof a === 'object') {
    if (a.action === 'open-recent') openProjectDir(a.dir);
    if (a.action === 'go-to-definition') goToDefinition(a.pos);
    if (a.action === 'rename-symbol') startRenameSymbol(a.pos);
    return;
  }
  actions[a]?.();
}

// ================================================================= avvio
async function init() {
  state.settings = await api.settings.get();
  applyTheme(state.settings.theme);
  applyLayout();
  let refitTimer = 0;
  addEventListener('resize', () => {
    if (layoutKey() !== layoutShown) applyLayout();
    clearTimeout(refitTimer);
    refitTimer = setTimeout(refitPdf, 120); // a finestra ferma
  });

  editor = createEditor($('editor'), {
    onChange: onDocChange,
    onDblClick: (line) => syncForward(line, { quiet: true }),
    onPasteImage: pasteImage,
    onPasteTable: pasteTable,
    onGoTo: goToDefinition,
    onRename: startRenameSymbol,
    onCursor: ({ line, col }) => {
      $('status-cursor').textContent = `Riga ${line}, col ${col}`;
      if (outlinePanel && !$('side-outline').hidden && editor.currentPath) outlinePanel.setActive(editor.currentPath, line);
    },
    getIndex: () => state.index,
    dark: state.settings.theme === 'dark',
    fontSize: state.settings.fontSize || 14,
    fontFamily: state.settings.editorFont,
    lineHeight: state.settings.lineHeight,
    keymap: state.settings.keymap,
    spellcheck: state.settings.spellcheck,
  });

  tree = new FileTree($('filetree'), {
    onOpen: (p) => openFile(p),
    onContextMenu: treeContextMenu,
    onDropExternal: importDropped,
    onMove: renamePath,
    onRename: renamePath,
  });

  setupPdfFind();
  setupPdfContextMenu();
  setupFileTabs();
  createPdfViewer();
  setupResizers();

  // fase 2: pannelli, barra di formattazione, layout
  outlinePanel = new OutlinePanel($('side-outline'), {
    onSelect: async (file, line) => {
      if (editor.currentPath !== file) await openFile(file);
      editor.goToLine(line);
    },
  });
  checksPanel = new ChecksPanel($('log-checks'), {
    onOpen: async (file, line) => {
      if (editor.currentPath !== file) await openFile(file);
      if (line) editor.goToLine(line);
    },
  });
  searchPanel = new SearchPanel($('side-search'), {
    search: async (opts) => { await saveAll(); return api.search.run(opts); },
    replaceAll: async (opts) => {
      const r = await rewriteFiles(() => api.search.replace(opts));
      await syncFromDisk(r.files);
      if (r.count) compile();
      return r;
    },
    onOpen: async (file, line, column, length) => {
      if (editor.currentPath !== file) await openFile(file);
      editor.goToLine(line, { column, length });
    },
  });
  formatBar = createFormatBar($('formatbar'), {
    getView: () => (editor.currentPath && !$('editor').hidden ? editor.view : null),
    getImages: () => allFiles().filter((f) => IMAGE_FILE_RE.test(f)),
    getIndex: () => state.index,
    onZoteroCite: zoteroCite,
    onAddDoi: doiCite,
  });
  for (const b of document.querySelectorAll('.side-tabs button')) b.onclick = () => selectSide(b.dataset.side);
  for (const b of document.querySelectorAll('#layout-seg button')) b.onclick = () => setLayout(b.dataset.layout);
  setLayout(state.settings.layoutMode || 'split');
  selectSide(state.settings.sidebarTab || 'files');
  setSidebarHidden(!!state.settings.sidebarHidden, { save: false });
  $('btn-sidebar').onclick = () => actions['toggle-sidebar']();
  $('btn-fullscreen').onclick = () => actions['toggle-fullscreen']();
  updateFullScreenButton(false);
  api.window.onFullScreen(updateFullScreenButton);
  $('btn-settings').onclick = openSettings;
  $('btn-history').onclick = () => actions.history();
  $('btn-wordcount').onclick = showWordCount;
  $('pdf-download').onclick = exportPdf;
  $('welcome-zip').onclick = importZip;

  // toolbar
  setProjectControls(false);
  $('btn-compile').onclick = () => (state.compiling ? api.compile.cancel() : compile());
  setAutoCompile(!!state.settings.autoCompile, { save: false });
  $('btn-log').onclick = toggleLog;
  new ResizeObserver(applyStatusInset).observe($('sidebar'));
  $('btn-log-close').onclick = () => showLog(false);
  for (const b of document.querySelectorAll('.log-tabs button[data-tab]')) b.onclick = () => selectLogTab(b.dataset.tab);
  $('btn-theme').onclick = toggleTheme;
  $('btn-sync-fwd').onclick = () => syncForward();
  $('btn-new-file').onclick = () => state.project && newFile();
  $('btn-new-folder').onclick = () => state.project && newFolder();
  $('btn-import').onclick = () => state.project && importInto();
  $('btn-refresh').onclick = refreshTree;
  $('welcome-open').onclick = openProjectDialog;

  $('pdf-zoom-in').onclick = () => pdf.zoomIn();
  $('pdf-zoom-out').onclick = () => pdf.zoomOut();
  $('pdf-fit-width').onclick = () => pdf.fitWidth();
  $('pdf-fit-page').onclick = () => pdf.fitPage();
  $('pdf-dark').onchange = () => {
    state.settings.pdfDark = $('pdf-dark').checked;
    applyPdfDark();
    api.settings.set({ pdfDark: state.settings.pdfDark });
  };

  // menu a tendina della barra: progetto e compilazione
  const menus = [['btn-project-menu', 'project-menu'], ['btn-compile-menu', 'compile-menu']].map(([b, m]) => [$(b), $(m)]);
  const openMenu = (which) => {
    for (const [btn, menu] of menus) {
      menu.hidden = menu !== which;
      btn.setAttribute('aria-expanded', String(!menu.hidden));
    }
  };
  for (const [btn, menu] of menus) {
    btn.onclick = (e) => {
      e.stopPropagation();
      $('context-menu').hidden = true;
      openMenu(menu.hidden ? menu : null);
    };
    menu.onclick = (e) => {
      const a = e.target.closest('button')?.dataset.action;
      openMenu(null);
      if (a) runAction(a);
    };
  }
  // Su macOS il menu è nella barra in alto dello schermo: il suggerimento su Alt non serve.
  if (navigator.platform.startsWith('Mac')) $('menu-alt-hint').hidden = true;
  document.addEventListener('click', () => { openMenu(null); $('context-menu').hidden = true; });
  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') { openMenu(null); $('context-menu').hidden = true; }
  });

  // drag & drop di file esterni sulla finestra → importa nella radice
  let dragDepth = 0;
  const isFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
  addEventListener('dragenter', (e) => { if (isFiles(e) && state.project) { dragDepth++; $('drop-hint').hidden = false; } });
  addEventListener('dragleave', (e) => { if (isFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('drop-hint').hidden = true; } });
  addEventListener('dragover', (e) => e.preventDefault());
  addEventListener('drop', (e) => {
    e.preventDefault();
    dragDepth = 0;
    $('drop-hint').hidden = true;
    if (e.target.closest?.('#filetree')) return; // gestito dall'albero
    if (isFiles(e)) importDropped([...e.dataTransfer.files], '');
  });

  api.onMenu(runAction);
  api.fs.onChanged(async (names) => {
    await refreshTree();
    await syncFromDisk(names || allFiles());
  });
  api.compile.onPartial(onPartialResult);
  api.compile.onOutput((chunk) => {
    state.rawOutput += chunk;
    if (!$('log-raw').hidden) $('log-raw').textContent = state.rawOutput;
    const last = chunk.trim().split('\n').pop();
    if (last) {
      if (/download/i.test(last)) setStatus('Tectonic sta scaricando i pacchetti necessari… (solo la prima volta)');
      $('pdf-overlay').querySelector('span').textContent = last.length > 60 ? 'Compilazione in corso…' : last;
    }
  });
  addEventListener('focus', () => syncFromDisk(null));
  addEventListener('beforeunload', () => { saveAll(); });
  // Usato dal processo principale prima di chiudere o riavviare: restituisce i file non salvati.
  window.__saveAll = async () => {
    await saveAll();
    return [...state.dirty];
  };

  if (state.settings.lastProject) await openProjectDir(state.settings.lastProject);
  else await showWelcome();
  if (state.settings.showTour !== false) startTour({ ask: true });

  const t = await api.tectonic.status();
  if (!t.path) setStatus('Tectonic non trovato: verrà proposto il download alla prima compilazione');
}

init().catch((e) => {
  console.error(e);
  toast('Errore di avvio: ' + errMsg(e), 'error', 10000);
});
