// Editor CodeMirror 6 per LaTeX: uno stato per file, tema, diagnostiche, completamento.
import { EditorState, EditorSelection, Compartment, StateEffect, StateField, Prec, RangeSetBuilder } from '@codemirror/state';
import {
  EditorView, keymap, lineNumbers, highlightActiveLine, highlightActiveLineGutter,
  drawSelection, dropCursor, rectangularSelection, crosshairCursor, highlightSpecialChars,
  Decoration, ViewPlugin, hoverTooltip,
} from '@codemirror/view';
import { vim } from '@replit/codemirror-vim';
import { emacs } from '@replit/codemirror-emacs';
import { defaultKeymap, history, historyKeymap, indentWithTab, toggleComment } from '@codemirror/commands';
import {
  StreamLanguage, syntaxHighlighting, defaultHighlightStyle, bracketMatching, foldGutter,
  foldKeymap, indentOnInput, indentUnit,
} from '@codemirror/language';
import { stex } from '@codemirror/legacy-modes/mode/stex';
import { autocompletion, completionKeymap, closeBrackets, closeBracketsKeymap } from '@codemirror/autocomplete';
import { searchKeymap, highlightSelectionMatches, openSearchPanel } from '@codemirror/search';
import { lintGutter, setDiagnostics, lintKeymap } from '@codemirror/lint';
import { oneDark } from '@codemirror/theme-one-dark';
import katex from 'katex';
import { latexCompletionSource } from './completion.js';
import { findMathAt } from './mathpreview.js';
import { minimalChange } from './diff.js';
import { rebase } from './rebase.js';

// Punti da ritrovare più tardi anche se intanto si scrive altrove: id -> { from, to } (vedi mark).
const setMark = StateEffect.define(); // { id, range }: range null lo toglie
const marksField = StateField.define({
  create: () => new Map(),
  update(marks, tr) {
    if (!marks.size && !tr.effects.some((e) => e.is(setMark))) return marks;
    const next = new Map();
    for (const [id, r] of marks) next.set(id, { from: tr.changes.mapPos(r.from, -1), to: tr.changes.mapPos(r.to, -1) });
    for (const e of tr.effects) {
      if (!e.is(setMark)) continue;
      if (e.value.range) next.set(e.value.id, e.value.range);
      else next.delete(e.value.id);
    }
    return next;
  },
});

const lightTheme = EditorView.theme({
  '&': { backgroundColor: '#ffffff', color: '#1f2328' },
  '.cm-gutters': { backgroundColor: '#f6f7f9', color: '#8a939d', borderRight: '1px solid #e3e6ea' },
  // La selezione è disegnata DIETRO il testo: la riga attiva deve essere trasparente,
  // altrimenti la copre. Selezione in blu chiaro, ben distinta dal verde della riga attiva.
  '.cm-activeLine': { backgroundColor: 'rgba(47, 143, 70, 0.06)' },
  '.cm-activeLineGutter': { backgroundColor: '#e6f0e8', color: '#2f8f46' },
  '.cm-selectionBackground': { backgroundColor: '#d7e4f5 !important' },
  '&.cm-focused .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: '#b3d1f7 !important' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(255, 200, 0, 0.25)' },
  '.cm-cursor': { borderLeftColor: '#1f2328' },
}, { dark: false });

const darkExtras = EditorView.theme({
  '&': { backgroundColor: '#1f2227' },
  '.cm-activeLine': { backgroundColor: 'rgba(255, 255, 255, 0.04)' },
  '.cm-selectionBackground': { backgroundColor: '#2c3e57 !important' },
  '&.cm-focused .cm-selectionBackground, &.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground': { backgroundColor: '#34557f !important' },
  '.cm-selectionMatch': { backgroundColor: 'rgba(255, 200, 0, 0.15)' },
  '.cm-gutters': { backgroundColor: '#1f2227', borderRight: '1px solid #33383f' },
}, { dark: true });

const baseTheme = EditorView.theme({
  '.cm-content': { padding: '8px 0' },
  '.cm-line': { padding: '0 12px 0 6px' },
  '.cm-tooltip-autocomplete ul li': { fontFamily: 'var(--font-mono)' },
  '.cm-tooltip.cm-tooltip-autocomplete > ul > li[aria-selected]': { backgroundColor: 'var(--selected)', color: 'var(--text)', boxShadow: 'inset 3px 0 0 var(--accent)' },
  '.cm-completionDetail': { fontStyle: 'normal', opacity: 0.6, marginLeft: '1em' },
  '.cm-tooltip-hover:has(.cm-math-preview)': { borderRadius: '6px', boxShadow: '0 4px 14px rgba(0,0,0,.18)' },
  '.cm-math-preview': { padding: '8px 12px', fontSize: '1.15em', maxWidth: '640px', maxHeight: '360px', overflow: 'auto' },
  '.cm-math-preview .katex-display': { margin: '0' },
  '.cm-math-preview.error': { fontSize: '12px', fontFamily: 'var(--font-ui)', opacity: 0.75, maxWidth: '420px' },
});

// Anteprima della formula sotto il mouse (KaTeX), con le macro definite nel progetto.
function mathPreview(isTex, getMacros) {
  return hoverTooltip((view, pos) => {
    if (!isTex()) return null;
    const seg = findMathAt(view.state.doc.toString(), pos);
    if (!seg || !seg.tex) return null;
    return {
      pos: seg.from,
      end: seg.to,
      above: true,
      create() {
        const dom = document.createElement('div');
        dom.className = 'cm-math-preview';
        try {
          katex.render(seg.tex, dom, {
            displayMode: seg.display, throwOnError: true, strict: 'ignore', trust: false,
            macros: { ...(getMacros() || {}) },
          });
        } catch (e) {
          dom.classList.add('error');
          dom.textContent = 'Anteprima non disponibile: ' + String(e && e.message ? e.message : e).replace(/^KaTeX parse error: /, '');
        }
        const wrap = document.createElement('div');
        wrap.appendChild(dom);
        return { dom: wrap, offset: { x: 0, y: 4 } };
      },
    };
  }, { hoverTime: 300 });
}

// Evidenziazione temporanea di una riga (dopo SyncTeX inverso o clic su un errore).
const flashEffect = StateEffect.define();
const flashField = StateField.define({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (e.is(flashEffect)) {
        deco = e.value == null ? Decoration.none
          : Decoration.set([Decoration.line({ class: 'cm-flash-line' }).range(e.value)]);
      }
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

// Controllo ortografico: Chromium controlla tutto il testo modificabile; marchiamo con
// spellcheck=false comandi LaTeX, argomenti "tecnici" (label, ref, cite, file…),
// formule in linea e commenti, così restano sottolineate solo le parole vere.
const NO_SPELL_RE = new RegExp([
  String.raw`\\(?:begin|end|label|ref|eqref|autoref|cref|Cref|pageref|cite\w*|nocite|usepackage|RequirePackage|documentclass|includegraphics|input|include|subfile|import|bibliography\w*|addbibresource|url|href|hypersetup|newcommand|renewcommand|newenvironment|setlength|usetheme|usecolortheme|definecolor|color|textcolor)\*?(?:\[[^\]\n]*\])*(?:\{[^}\n]*\})?`,
  String.raw`\\[a-zA-Z@]+\*?`,
  String.raw`\$\$[^$]*\$\$|\$[^$\n]*\$`,
  String.raw`\\\([^\n]*?\\\)|\\\[[^\n]*?\\\]`,
  String.raw`(?<!\\)%.*`,
].join('|'), 'g');
const noSpellMark = Decoration.mark({ attributes: { spellcheck: 'false' } });
const noSpellPlugin = ViewPlugin.fromClass(class {
  constructor(view) { this.decorations = this.build(view); }
  update(u) { if (u.docChanged || u.viewportChanged) this.decorations = this.build(u.view); }
  build(view) {
    const b = new RangeSetBuilder();
    for (const { from, to } of view.visibleRanges) {
      const text = view.state.doc.sliceString(from, to);
      NO_SPELL_RE.lastIndex = 0;
      let m;
      while ((m = NO_SPELL_RE.exec(text))) {
        if (!m[0].length) { NO_SPELL_RE.lastIndex++; continue; }
        b.add(from + m.index, from + m.index + m[0].length, noSpellMark);
      }
    }
    return b.finish();
  }
}, { decorations: (v) => v.decorations });

function wrapWith(cmd) {
  return (view) => {
    const changes = view.state.changeByRange((range) => {
      const text = view.state.sliceDoc(range.from, range.to);
      const insert = `\\${cmd}{${text}}`;
      const anchor = range.from + cmd.length + 2;
      return {
        changes: { from: range.from, to: range.to, insert },
        range: range.empty ? EditorSelection.cursor(anchor) : EditorSelection.range(anchor, anchor + text.length),
      };
    });
    view.dispatch(changes, { scrollIntoView: true, userEvent: 'input' });
    return true;
  };
}

export function createEditor(parent, opts) {
  const {
    onChange = () => {}, onCursor = () => {}, onDblClick = () => {}, onPasteImage = null, onPasteTable = null,
    onGoTo = () => false, onRename = () => false,
    getIndex = () => ({ labels: [], citeKeys: [], files: [] }),
    dark = false, fontSize = 14,
  } = opts;
  let options = {
    fontFamily: opts.fontFamily || '',
    lineHeight: opts.lineHeight || 1.55,
    keymap: opts.keymap || 'default',
    spellcheck: opts.spellcheck !== false,
  };
  const keymapComp = new Compartment();
  const spellComp = new Compartment();

  const themeComp = new Compartment();
  const fontComp = new Compartment();
  const editableComp = new Compartment();
  let isDark = dark;
  let size = fontSize;
  let currentPath = null;
  let written = null; // path -> ChangeSet di quello che si scrive (vedi trackStart)
  const states = new Map(); // path -> EditorState
  const diagnostics = new Map(); // path -> [{line, severity, message}]

  const themeExt = () => (isDark ? [oneDark, darkExtras] : [lightTheme, syntaxHighlighting(defaultHighlightStyle, { fallback: true })]);
  const fontExt = () => EditorView.theme({
    '&': { fontSize: size + 'px' },
    '.cm-scroller': {
      lineHeight: String(options.lineHeight),
      ...(options.fontFamily ? { fontFamily: `${options.fontFamily}, var(--font-mono)` } : {}),
    },
  });
  const keymapExt = () => (options.keymap === 'vim' ? Prec.highest(vim()) : options.keymap === 'emacs' ? Prec.highest(emacs()) : []);
  const spellExt = () => (options.spellcheck
    ? [EditorView.contentAttributes.of({ spellcheck: 'true', lang: 'it' }), noSpellPlugin]
    : EditorView.contentAttributes.of({ spellcheck: 'false' }));

  const extensions = () => [
    keymapComp.of(keymapExt()),
    spellComp.of(spellExt()),
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    marksField,
    foldGutter(),
    drawSelection(),
    dropCursor(),
    EditorState.allowMultipleSelections.of(true),
    indentOnInput(),
    indentUnit.of('  '),
    bracketMatching(),
    closeBrackets(),
    autocompletion({ override: [latexCompletionSource(getIndex)], activateOnTyping: true, maxRenderedOptions: 80 }),
    mathPreview(() => /\.tex$/i.test(currentPath || ''), () => getIndex().macros),
    rectangularSelection(),
    crosshairCursor(),
    highlightActiveLine(),
    highlightSelectionMatches(),
    lintGutter(),
    StreamLanguage.define(stex),
    EditorView.lineWrapping,
    flashField,
    baseTheme,
    themeComp.of(themeExt()),
    fontComp.of(fontExt()),
    editableComp.of(EditorView.editable.of(true)),
    keymap.of([
      { key: 'Mod-b', run: wrapWith('textbf') },
      { key: 'Mod-i', run: wrapWith('textit') },
      { key: 'Mod-/', run: toggleComment },
      { key: 'F12', run: (v) => onGoTo(v.state.selection.main.head) },
      { key: 'F2', run: (v) => onRename(v.state.selection.main.head) },
      ...closeBracketsKeymap,
      ...defaultKeymap,
      ...searchKeymap,
      ...historyKeymap,
      ...foldKeymap,
      ...completionKeymap,
      ...lintKeymap,
      indentWithTab,
    ]),
    // Doppio clic nel sorgente → mostra il punto nel PDF (la parola resta selezionata).
    EditorView.domEventHandlers({
      dblclick: (e, v) => {
        if (!currentPath) return false;
        const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos != null) setTimeout(() => onDblClick(v.state.doc.lineAt(pos).number), 0);
        return false;
      },
      // Ctrl+clic su un riferimento, una citazione o un file: va dove è definito.
      mousedown: (e, v) => {
        if (!currentPath || e.button !== 0 || e.altKey || e.shiftKey || !(navigator.platform.startsWith('Mac') ? e.metaKey : e.ctrlKey)) return false;
        const pos = v.posAtCoords({ x: e.clientX, y: e.clientY });
        if (pos == null || !onGoTo(pos, { quiet: true })) return false;
        e.preventDefault();
        return true;
      },
      // Incolla di celle (Excel, pagine web) o di un'immagine (es. uno screenshot): fra testo e immagine vince il testo.
      paste: (e) => {
        const dt = e.clipboardData;
        if (!currentPath || !dt) return false;
        if (dt.types.includes('text/plain')) {
          if (!onPasteTable || !onPasteTable({ text: dt.getData('text/plain'), html: dt.getData('text/html') })) return false;
          e.preventDefault();
          return true;
        }
        if (!onPasteImage) return false;
        const file = [...dt.files].find((f) => f.type.startsWith('image/'));
        if (!file) return false;
        e.preventDefault();
        onPasteImage(file);
        return true;
      },
    }),
    EditorView.updateListener.of((u) => {
      if (u.docChanged && currentPath) {
        if (written) written.set(currentPath, written.get(currentPath)?.compose(u.changes) ?? u.changes);
        // external: testo riletto dal disco, quindi non c'è niente da salvare.
        onChange(currentPath, u.state, { external: u.transactions.every((t) => !t.docChanged || t.isUserEvent('external')) });
      }
      if (u.selectionSet || u.docChanged) {
        const pos = u.state.selection.main.head;
        const line = u.state.doc.lineAt(pos);
        onCursor({ line: line.number, col: pos - line.from + 1 });
      }
    }),
  ];

  /** Nessun file aperto: non ci si scrive (la prima estensione vince, quindi il blocco va davanti). */
  const emptyState = () => EditorState.create({ doc: '', extensions: [EditorView.editable.of(false), ...extensions()] });

  const view = new EditorView({
    state: emptyState(),
    parent,
  });

  function syncConfig() {
    view.dispatch({
      effects: [
        themeComp.reconfigure(themeExt()),
        fontComp.reconfigure(fontExt()),
        keymapComp.reconfigure(keymapExt()),
        spellComp.reconfigure(spellExt()),
      ],
    });
  }

  function applyDiagnostics() {
    if (!currentPath) return;
    const list = diagnostics.get(currentPath) || [];
    const doc = view.state.doc;
    const diags = [];
    for (const d of list) {
      if (!d.line || d.line < 1 || d.line > doc.lines) continue;
      const ln = doc.line(d.line);
      diags.push({
        from: ln.from,
        to: Math.max(ln.from, ln.to),
        severity: d.severity === 'info' ? 'info' : d.severity,
        message: d.message,
      });
    }
    view.dispatch(setDiagnostics(view.state, diags));
  }

  function saveCurrentState() {
    if (currentPath) states.set(currentPath, view.state);
  }

  const api = {
    view,
    get currentPath() { return currentPath; },
    hasDoc: (path) => states.has(path) || path === currentPath,
    openDoc(path, text) {
      saveCurrentState();
      let state = states.get(path);
      if (!state) state = EditorState.create({ doc: text ?? '', extensions: extensions() });
      currentPath = path;
      view.setState(state);
      syncConfig();
      applyDiagnostics();
      const pos = view.state.selection.main.head;
      view.dispatch({ effects: EditorView.scrollIntoView(pos, { y: 'center' }) });
    },
    closeView() {
      saveCurrentState();
      currentPath = null;
      view.setState(emptyState());
      syncConfig();
    },
    getText(path = currentPath) {
      if (path === currentPath) return view.state.doc.toString();
      const s = states.get(path);
      return s ? s.doc.toString() : null;
    },
    /** File con uno stato in memoria (anche con la scheda chiusa). */
    paths: () => [...new Set([...states.keys(), ...(currentPath ? [currentPath] : [])])],
    /** Da qui a trackEnd() tiene conto di quello che si scrive, per replaceDoc(path, text, base). */
    trackStart() { written = new Map(); },
    trackEnd() { written = null; },
    /**
     * Allinea il contenuto a quello su disco cambiando solo la parte diversa: cursore e Annulla restano.
     * base: il testo che c'era a trackStart(); quello scritto dopo nell'editor resta.
     */
    replaceDoc(path, text, base = null) {
      const state = path === currentPath ? view.state : states.get(path);
      if (!state) return;
      const mine = base != null && written?.get(path);
      const changes = mine ? rebase(mine, base, text) : minimalChange(state.doc.toString(), text);
      if (!changes || changes.empty) return;
      const tr = { changes, userEvent: 'external' };
      if (path === currentPath) view.dispatch(tr);
      else states.set(path, state.update(tr).state);
    },
    reset() {
      // Prima currentPath: closeView metterebbe da parte il file aperto, che riapparirebbe
      // al posto di quello con lo stesso nome nel progetto successivo.
      currentPath = null;
      states.clear();
      diagnostics.clear();
      api.closeView();
    },
    /** Dimentica un file, o tutti quelli di una cartella. */
    dropDoc(path) {
      const under = (p) => p === path || p.startsWith(path + '/');
      for (const p of [...states.keys()]) if (under(p)) states.delete(p);
      for (const p of [...diagnostics.keys()]) if (under(p)) diagnostics.delete(p);
      if (currentPath && under(currentPath)) {
        currentPath = null;
        api.closeView();
      }
    },
    renameDoc(oldPath, newPath) {
      const move = (p) => {
        if (states.has(p)) {
          const np = newPath + p.slice(oldPath.length);
          states.set(np, states.get(p));
          states.delete(p);
        }
      };
      for (const p of [...states.keys()]) if (p === oldPath || p.startsWith(oldPath + '/')) move(p);
      if (currentPath === oldPath || currentPath?.startsWith(oldPath + '/')) {
        currentPath = newPath + currentPath.slice(oldPath.length);
      }
    },
    setTheme(darkMode) { isDark = darkMode; syncConfig(); },
    setFontSize(px) { size = px; syncConfig(); },
    setOptions(o) { options = { ...options, ...o }; syncConfig(); },
    setDiagnostics(byFile) {
      diagnostics.clear();
      for (const [p, list] of Object.entries(byFile)) diagnostics.set(p, list);
      applyDiagnostics();
    },
    goToLine(line, { flash = true, focus = true, column = null, length = 0 } = {}) {
      const doc = view.state.doc;
      const n = Math.min(Math.max(1, line || 1), doc.lines);
      const ln = doc.line(n);
      const anchor = column ? Math.min(ln.from + column - 1, ln.to) : ln.from;
      view.dispatch({
        selection: { anchor, head: Math.min(anchor + (length || 0), ln.to) },
        effects: [EditorView.scrollIntoView(ln.from, { y: 'center' }), ...(flash ? [flashEffect.of(ln.from)] : [])],
      });
      if (flash) setTimeout(() => view.dispatch({ effects: flashEffect.of(null) }), 1700);
      if (focus) view.focus();
    },
    cursorLine() {
      return view.state.doc.lineAt(view.state.selection.main.head).number;
    },
    focus: () => view.focus(),
    openSearch: () => openSearchPanel(view),
    /** Come Ctrl+V: con più cursori, o più selezioni, scrive in ognuno. */
    pasteText(text) {
      view.dispatch(view.state.replaceSelection(view.state.toText(text)), { userEvent: 'input.paste', scrollIntoView: true });
      view.focus();
    },
    /** Ricorda la selezione di adesso, per insertAtMark: resta giusta anche se si scrive o si apre un altro file. */
    mark() {
      const { from, to } = view.state.selection.main;
      const id = Symbol('punto');
      view.dispatch({ effects: setMark.of({ id, range: { from, to } }) });
      return id;
    },
    /** Inserisce dove si era chiamato mark(). Se intanto il cursore è altrove, lì non cambia niente. */
    insertAtMark(id, text) {
      const at = view.state.field(marksField).get(id);
      const { from, to } = view.state.selection.main;
      if (at) view.dispatch({ effects: setMark.of({ id, range: null }) });
      if (!at || (at.from === from && at.to === to)) { api.insertText(text); return; }
      view.dispatch({ changes: { from: at.to, insert: text }, userEvent: 'input' });
      view.focus();
    },
    insertText(text) {
      const { from, to } = view.state.selection.main;
      view.dispatch({ changes: { from, to, insert: text }, selection: { anchor: from + text.length }, userEvent: 'input' });
      view.focus();
    },
  };
  return api;
}
