// Controllo prima della consegna: quello che resta da sistemare nel documento.
// Legge soltanto. Niente DOM né API di Node. Nel dubbio non segnala: un falso allarme costa più
// di una dimenticanza. Quello che non si può sapere dai .tex (macro in un .sty o .cls del progetto,
// etichette costruite al volo) abbassa il gruppo dei riferimenti a «da verificare».
import { resolveDocumentFiles, stripComments } from './texanalysis.js';

// ------------------------------------------------------------ comandi noti

const KIND = new Map();
const kind = (k, names) => { for (const n of names.split(/\s+/)) KIND.set(n, k); };
kind('label', 'label linelabel');
kind('softlabel', 'zlabel slabel customlabel manuallabel ltx@label');
kind('thlabel', 'thlabel');
kind('ref', 'ref Ref eqref autoref Autoref autopageref pageref nameref Nameref titleref fullref vpageref subref subeqref '
  + 'lineref footref fref Fref prettyref zref zpageref thref threfs againframe labelcpageref namecref nameCref '
  + 'lcnamecref namecrefs nameCrefs lcnamecrefs');
kind('reflist', 'cref Cref cpageref Cpageref labelcref vref Vref zcref zcpageref');
kind('refrange', 'crefrange Crefrange cpagerefrange Cpagerefrange vrefrange vpagerefrange');
kind('hyperref', 'hyperref');
kind('cite', 'cite Cite citep citet Citep Citet citealp citealt Citealp Citealt citeauthor Citeauthor citefullauthor '
  + 'Citefullauthor citeyear citeyearpar citenum citetalias citepalias defcitealias citetitle citedate citeurl parencite Parencite '
  + 'textcite Textcite autocite Autocite footcite footcitetext smartcite Smartcite supercite fullcite footfullcite '
  + 'citefield citename citelist notecite Notecite pnotecite Pnotecite fnotecite bibentry shortcite shortciteA '
  + 'shortciteN citeA citeN citeNP citeANP citeyearNP onlinecite citeonline citeasnoun');
kind('cites', 'cites Cites parencites Parencites textcites Textcites autocites Autocites footcites footcitetexts '
  + 'smartcites Smartcites supercites');
kind('volcite', 'volcite Volcite pvolcite Pvolcite fvolcite ftvolcite svolcite Svolcite tvolcite Tvolcite avolcite Avolcite');
kind('nocite', 'nocite');
kind('graphic', 'includegraphics adjincludegraphics includesvg includepdf pgfimage');
kind('graphic2', 'adjustimage');
kind('graphicspath', 'graphicspath svgpath');
kind('input', 'input include subfile subfileinclude');
kind('import', 'import subimport includefrom subincludefrom inputfrom subinputfrom');
kind('maybeinput', 'InputIfFileExists');
kind('iffile', 'IfFileExists');
kind('codefile', 'lstinputlisting verbatiminput VerbatimInput');
kind('codefile2', 'inputminted');
kind('bib', 'bibliography nobibliography addbibresource addglobalbib addsectionbib');
kind('bibitem', 'bibitem');
kind('amsbib', 'bib');
kind('unknownbib', 'bibselect newrefsection');
kind('external', 'externaldocument externalcitedocument zexternaldocument zexternaldocument* myexternaldocument');
kind('package', 'usepackage RequirePackage documentclass LoadClass');
kind('todo', 'todo TODO Todo fixme FIXME fxnote fxwarning fxerror fxfatal');
kind('missingfigure', 'missingfigure');
kind('begin', 'begin');
kind('end', 'end');

/** Comandi che, dentro una macro personale, la rendono interessante da espandere. */
const NOT_RELEVANT = new Set(['begin', 'end', 'package', 'graphicspath']);

const DEFINERS = new Map();
for (const n of ['newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand', 'newcommandx', 'renewcommandx']) DEFINERS.set(n, 'cmd');
for (const n of ['def', 'gdef', 'edef', 'xdef']) DEFINERS.set(n, 'def');
for (const n of ['let', 'LetLtxMacro', 'GlobalLetLtxMacro']) DEFINERS.set(n, 'let');
for (const v of ['New', 'Renew', 'Provide', 'Declare']) {
  DEFINERS.set(v + 'DocumentCommand', 'xcmd');
  DEFINERS.set(v + 'ExpandableDocumentCommand', 'xcmd');
  DEFINERS.set(v + 'DocumentEnvironment', 'xenv');
}
for (const n of ['newenvironment', 'renewenvironment']) DEFINERS.set(n, 'env');
for (const n of ['newtcolorbox', 'renewtcolorbox']) DEFINERS.set(n, 'tcb');
for (const n of ['newtcbtheorem', 'renewtcbtheorem']) DEFINERS.set(n, 'tcbthm');
DEFINERS.set('newif', 'newif');
DEFINERS.set('newcites', 'newcites');

const IFS = new Set(('if ifx ifnum ifdim ifodd ifvmode ifhmode ifmmode ifinner ifcat ifcase iftrue iffalse ifvoid ifhbox '
  + 'ifvbox ifeof ifdefined ifcsname ifpdf ifxetex ifluatex ifPDFTeX ifXeTeX ifLuaTeX iftutex ifTUTeX').split(' '));

const FLOATS = new Set(['figure', 'table', 'wrapfigure', 'wraptable', 'SCfigure', 'SCtable', 'sidewaysfigure',
  'sidewaystable', 'longtable', 'marginfigure', 'margintable', 'floatingfigure', 'floatingtable', 'measuredfigure']);
const SUBFLOATS = new Set(['subfigure', 'subtable', 'subcaptionblock', 'subcaptiongroup', 'subfloatrow']);
const LABEL_OPTION_ENVS = new Set(['lstlisting', 'frame', 'tcolorbox', 'tcblisting']);

/** Comandi il cui argomento è testo: non possono essere loro a definire un'etichetta. */
const TEXT_COMMANDS = new Set(('part chapter section subsection subsubsection paragraph subparagraph caption captionof '
  + 'textbf textit emph texttt textsc textrm textsf underline text mathrm mathbf title author date footnote index '
  + 'item gls Gls glspl acrshort acrlong ac hspace vspace color textcolor bibliographystyle pagestyle url href').split(' '));

const IMAGE_EXT = ['', '.pdf', '.png', '.jpg', '.jpeg', '.eps', '.mps', '.jp2', '.svg'];
const PACKAGE_IMAGE = /^(?:example-image|example-grid|example-table)/i;
// File che arrivano con TeX, non con il progetto.
const TEX_FILES = /^(?:glyphtounicode(?:-cmr)?|epsf|xy|binhex|insbox|random|multido|pst-[\w-]+|pstricks|tikz|pgf[\w.-]*|amssym|amstex|eplain|supp-pdf(?:\.mkii)?|ushyphex|lipsum[\w.-]*|null|dummy)(?:\.tex)?$/i;
const TEX_EXT = /\.(?:def|cfg|ldf|fd|sty|cls|clo|bbl|aux|toc|lof|lot|ind|gls|acr|glo|out)$/i;
const BIB_FILES = /^(?:IEEE(?:abrv|full|example)|mrabbrev|acmabb|acmfull|xampl|biblatex-examples)(?:\.bib)?$/i;

const VERBATIM = ['verbatim', 'Verbatim', 'BVerbatim', 'LVerbatim', 'SaveVerbatim', 'VerbatimOut', 'spverbatim', 'lstlisting', 'minted',
  'comment', 'tcblisting', 'tcboutputlisting', 'luacode', 'pycode', 'pyverbatim', 'sageblock', 'asy', 'gnuplot', 'dot2tex', 'listingcont'];

// ------------------------------------------------------------ lettura del testo

const LIMIT = 20000; // un gruppo più lungo è quasi certo una graffa mai chiusa

const skipWs = (t, i) => {
  while (i < t.length && (t[i] === ' ' || t[i] === '\n' || t[i] === '\t')) i++;
  return i;
};

/** t[i] apre un gruppo: indice subito dopo la chiusura, o -1. */
function closeOf(t, i) {
  const square = t[i] === '[';
  const stop = Math.min(t.length, i + LIMIT);
  let depth = square ? 0 : 1;
  for (let j = i + 1; j < stop; j++) {
    const c = t.charCodeAt(j);
    if (c === 92) j++;
    else if (c === 123) depth++;
    else if (c === 125) {
      depth--;
      if (!square && depth === 0) return j + 1;
      if (depth < 0) return -1;
    } else if (square && c === 93 && depth === 0) return j + 1;
  }
  return -1;
}

/** Gruppo {…} o […] che comincia in i (dopo eventuali spazi): { s, end } oppure null. */
function group(t, i, open = '{') {
  const j = skipWs(t, i);
  if (t[j] !== open) return null;
  const end = closeOf(t, j);
  return end < 0 ? null : { s: t.slice(j + 1, end - 1), end };
}

/** Salta gli argomenti facoltativi: <…>, […] e, per i comandi \cites, (…). */
function skipOptions(t, i, round = false) {
  for (;;) {
    const j = skipWs(t, i);
    if (t[j] === '[') {
      const e = closeOf(t, j);
      if (e < 0) return i;
      i = e;
    } else if (t[j] === '<' || (round && t[j] === '(')) {
      const e = t.indexOf(t[j] === '<' ? '>' : ')', j);
      if (e < 0 || e - j > 300) return i;
      i = e + 1;
    } else return i;
  }
}

const blank = (s) => s.replace(/[^\n]+/g, (m) => ' '.repeat(m.length));

/** Testo di un promemoria lasciato in un commento, o null. */
function commentTodo(comment) {
  const m = /^[%\s]*(?:(?:todo|fixme)\s*:|(?:TODO|FIXME|XXX)\b)/i.exec(comment);
  const strict = m && (/:$/.test(m[0]) || /(?:TODO|FIXME|XXX)$/.test(m[0]));
  const at = strict ? 0 : comment.search(/(?<![\\\w])(?:TODO|FIXME)\b/);
  return at < 0 ? null : comment.slice(at).replace(/^[%\s]+|[%\s]+$/g, '');
}

/** Ambienti verbatim, \newif e delimitatori definiti dal documento. */
function collectSyntax(texts) {
  const syn = { verbatim: new Set(VERBATIM), listing: new Set(), ifs: new Set(IFS), short: '', escapes: false };
  const interesting = /\\(?:lstnewenvironment|newminted|DefineVerbatimEnvironment|CustomVerbatimEnvironment|newtcblisting|excludecomment|newverbatim|newif|(?:re)?newenvironment|DefineShortVerb|MakeShortVerb|NewTCBListing|DeclareTCBListing)/;
  for (const raw of texts) {
    if (/escapeinside|escapechar|escapebegin|texcl|commandchars|mathescape/.test(raw)) syn.escapes = true;
    if (!interesting.test(raw)) continue;
    const t = stripComments(raw);
    for (const m of t.matchAll(/\\(lstnewenvironment|newtcblisting|NewTCBListing|DeclareTCBListing|DefineVerbatimEnvironment|CustomVerbatimEnvironment|excludecomment|newverbatim)\*?\s*(?:\[[^\]]*\]\s*)?\{\s*([^{}\s]+)\s*\}/g)) {
      syn.verbatim.add(m[2]);
      if (/lstnew|listing/i.test(m[1])) syn.listing.add(m[2]);
    }
    for (const m of t.matchAll(/\\newminted\s*(?:\[([^\]]*)\]\s*)?\{([^{}]*)\}/g)) syn.verbatim.add(m[1] || m[2].trim() + 'code');
    for (const m of t.matchAll(/\\(?:re)?newenvironment\*?\s*\{([^{}]+)\}[^\n]{0,200}?\\(?:verbatim|VerbatimEnvironment|lstlisting|comment|begin\s*\{(?:verbatim|comment|minted|Verbatim)\*?\})/g)) syn.verbatim.add(m[1].trim());
    for (const m of t.matchAll(/\\newif\s*\\(if[a-zA-Z@]+)/g)) syn.ifs.add(m[1]);
    for (const m of t.matchAll(/\\(?:Define|Make)ShortVerb\*?\s*\{?\\([^a-zA-Z\s])/g)) if (!syn.short.includes(m[1])) syn.short += m[1];
  }
  return syn;
}

/**
 * Testo con commenti, codice, \iffalse … \fi e tutto quello che segue \end{document} sostituiti da
 * spazi: le posizioni e le righe restano quelle dell'originale.
 */
function maskText(raw, syn) {
  const out = [];
  const res = { text: '', todos: [], soft: [], created: [] };
  let last = 0;
  const hide = (from, to) => {
    if (to <= from) return;
    out.push(raw.slice(last, from), blank(raw.slice(from, to)));
    last = to;
  };
  const lineEnd = (i) => {
    const e = raw.indexOf('\n', i);
    return e < 0 ? raw.length : e;
  };
  const env = /\s*\{([^{}\n]*)\}/y;
  const envAt = (i) => {
    env.lastIndex = i;
    const m = env.exec(raw);
    return m ? { name: m[1].trim(), end: env.lastIndex } : null;
  };
  const short = syn.short.replace(/[\\\]^-]/g, '\\$&');
  const re = new RegExp('\\\\([a-zA-Z@]+)|\\\\[^]|%' + (short ? `|[${short}]` : ''), 'g');
  let m;
  while ((m = re.exec(raw))) {
    const at = m.index;
    const i = re.lastIndex;
    if (m[0] === '%') {
      const e = lineEnd(at);
      const todo = commentTodo(raw.slice(at, e));
      if (todo !== null) res.todos.push({ pos: at, text: todo });
      hide(at, e);
      re.lastIndex = e;
      continue;
    }
    if (m[0][0] !== '\\') { // |codice| con \DefineShortVerb
      const e = raw.indexOf(m[0], i);
      if (e > 0 && e < lineEnd(i)) {
        hide(at, e + 1);
        re.lastIndex = e + 1;
      }
      continue;
    }
    const name = m[1];
    if (!name) continue;
    if (name === 'begin') {
      const b = envAt(i);
      if (!b) continue;
      const base = b.name.replace(/\*$/, '');
      const files = base === 'filecontents';
      if (!files && !syn.verbatim.has(base) && !syn.verbatim.has(b.name)) continue;
      const e = raw.indexOf(`\\end{${b.name}}`, b.end);
      const end = e < 0 ? raw.length : e;
      let from = b.end;
      if (files) {
        const g = group(raw, skipOptions(raw, from));
        if (g) res.created.push({ name: g.s.trim(), body: raw.slice(g.end, end) });
      } else if (base === 'lstlisting' || base === 'tcblisting' || syn.listing.has(base)) {
        // Restano visibili le opzioni, che possono contenere label=…
        const j = skipWs(raw, from);
        const close = raw[j] === '[' ? closeOf(raw, j) : -1;
        if (close > 0 && close <= end) {
          for (const c of raw.slice(from, close).matchAll(/(?<!\\)%.*/g)) hide(from + c.index, from + c.index + c[0].length);
          from = close;
        }
        // \begin{codice}{Titolo}{lst:uno}
        if (syn.listing.has(base) || base === 'tcblisting') {
          for (const g of raw.slice(b.end, Math.min(end, lineEnd(from))).matchAll(/\{([^{}]*)\}/g)) {
            res.soft.push(g[1], ...[...g[1].matchAll(/label\s*=\s*([^,\s]+)/g)].map((x) => x[1]));
          }
        }
      }
      if (syn.escapes && !files && base !== 'comment' && base !== 'verbatim') {
        for (const g of raw.slice(from, end).matchAll(/\\label\s*\{([^{}]*)\}/g)) res.soft.push(g[1]);
      }
      hide(from, end);
      re.lastIndex = end;
    } else if (name === 'end') {
      const b = envAt(i);
      if (b?.name !== 'document') continue;
      hide(b.end, raw.length);
      break;
    } else if (name === 'endinput') {
      if (raw.slice(raw.lastIndexOf('\n', at) + 1, at).trim()) continue;
      hide(at, raw.length);
      break;
    } else if (name === 'iffalse') {
      if (/\\(?:let|newif)\s*(?:\\[a-zA-Z@]+\s*=?\s*)?$/.test(raw.slice(Math.max(0, at - 80), at))) continue;
      const inner = /\\([a-zA-Z@]+)|\\[^]|%.*/g;
      inner.lastIndex = i;
      let depth = 1;
      let c;
      while (depth && (c = inner.exec(raw))) {
        if (c[1] === 'fi') depth--;
        else if (c[1] === 'else' && depth === 1) break;
        else if (syn.ifs.has(c[1])) depth++;
      }
      if (!c) continue;
      hide(at, inner.lastIndex);
      re.lastIndex = inner.lastIndex;
    } else if (name === 'verb' || name === 'Verb' || name === 'lstinline' || name === 'mintinline') {
      let j = raw[i] === '*' ? i + 1 : i;
      if (name !== 'verb') while (raw[j] === '[' && closeOf(raw, j) > 0) j = closeOf(raw, j);
      if (name === 'mintinline') j = group(raw, j)?.end ?? j;
      const d = raw[j];
      if (!d || /[\s}*a-zA-Z]/.test(d)) continue;
      const e = d === '{' ? closeOf(raw, j) : raw.indexOf(d, j + 1) + 1;
      if (e <= 0 || e > lineEnd(j) + 1) continue;
      hide(j, e);
      re.lastIndex = e;
    } else if (name === 'url' || name === 'path' || name === 'nolinkurl' || name === 'href') {
      const g = group(raw, skipOptions(raw, i)); // un % in un indirizzo non è un commento
      if (!g || g.s.includes('\n\n')) continue;
      hide(g.end - 1 - g.s.length, g.end - 1);
      re.lastIndex = g.end;
    }
  }
  out.push(raw.slice(last));
  res.text = out.join('');
  return res;
}

// ------------------------------------------------------------ macro personali

/** Argomenti di una specifica di \NewDocumentCommand, o null se ce ne sono di insoliti. */
function xparseSpec(s) {
  const spec = [];
  for (let i = 0; i < s.length; i++) {
    const c = s[i];
    if (/[\s+!]/.test(c)) continue;
    if (c === 'm' || c === 'v') spec.push({ type: 'm' });
    else if (c === 'o') spec.push({ type: 'o', def: '' });
    else if (c === 's') spec.push({ type: 's' });
    else if (c === 'O' || c === '>') {
      const g = group(s, i + 1);
      if (!g) return null;
      if (c === 'O') spec.push({ type: 'o', def: g.s });
      i = g.end - 1;
    } else return null;
  }
  return spec;
}

/** Definizione che comincia dopo il comando \newcommand & C.: { end, name, … } (end: dove riprendere). */
function parseDefinition(t, i, how) {
  const macroName = () => {
    let j = skipWs(t, i);
    const braced = t[j] === '{';
    if (braced) j = skipWs(t, j + 1);
    const m = /^\\([a-zA-Z@]+|[^])\s*/.exec(t.slice(j, j + 80));
    if (!m) return null;
    i = j + m[0].length;
    if (braced && t[i] === '}') i++;
    return m[1];
  };
  const counted = () => { // [n][predefinito]
    const spec = [];
    const n = group(t, i, '[');
    if (!n) return spec;
    i = n.end;
    const def = group(t, i, '[');
    if (def) i = def.end;
    for (let k = 0; k < Number(n.s); k++) spec.push(k === 0 && def ? { type: 'o', def: def.s } : { type: 'm' });
    return spec;
  };
  const take = () => {
    const g = group(t, i);
    if (g) i = g.end;
    return g ? g.s : null;
  };
  if (how === 'let') {
    const name = macroName();
    if (t[i] === '=') i = skipWs(t, i + 1);
    return { end: i, how, name, target: macroName(), stop: i };
  }
  if (how === 'newif') return { how, name: macroName(), end: i };
  if (how === 'newcites') {
    const names = take();
    return { how, end: i, names: (names || '').split(',').map((s) => s.trim()).filter(Boolean) };
  }
  if (how === 'cmd' || how === 'def' || how === 'xcmd') {
    const name = macroName();
    if (!name) return { end: i };
    let spec;
    if (how === 'cmd') spec = counted();
    else if (how === 'xcmd') spec = xparseSpec(take() || '');
    else {
      const m = /^[^{}\n]*/.exec(t.slice(i, i + 200));
      i += m[0].length;
      spec = /^(?:#\d)*\s*$/.test(m[0]) ? (m[0].match(/#/g) || []).map(() => ({ type: 'm' })) : null;
    }
    const body = take();
    return { end: i, how, name, spec, body: body ?? '' };
  }
  // ambienti
  while (group(t, i, '[')) i = group(t, i, '[').end;
  const name = (take() || '').trim();
  if (how === 'tcbthm') {
    take(); // titolo
    take(); // opzioni
    return { how, name, prefix: (take() || '').trim(), end: i };
  }
  const spec = how === 'xenv' ? xparseSpec(take() || '') : counted();
  const body = take() ?? '';
  const after = how === 'tcb' ? '' : take() ?? '';
  return { end: i, how, name, spec, body, after };
}

const OPAQUE = /\\(?:@ifnextchar|kernel@ifnextchar|@ifstar|@testopt|csname|expandafter|futurelet|forcsvlist|foreach|@for)(?![a-zA-Z@])/;

/** Argomenti di una chiamata, o null se non si riescono a leggere. */
function readArguments(t, i, spec) {
  const args = [];
  for (const a of spec) {
    if (a.type === 's') {
      args.push('');
      if (t[i] === '*') i++;
      continue;
    }
    const g = group(t, i, a.type === 'o' ? '[' : '{');
    if (g) {
      args.push(g.s);
      i = g.end;
    } else if (a.type === 'o') args.push(a.def);
    else return null;
  }
  return args;
}

// ------------------------------------------------------------ percorsi

const dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));
const baseOf = (p) => p.slice(p.lastIndexOf('/') + 1);
const cleanPath = (p) => String(p).replace(/\\/g, '/').replace(/^(?:\.\/)+/, '');

/** Percorso normalizzato dentro il progetto, o null se ne esce. */
function join(...parts) {
  const out = [];
  for (const s of parts.join('/').split('/')) {
    if (s === '' || s === '.') continue;
    if (s !== '..') out.push(s);
    else if (!out.length) return null;
    else out.pop();
  }
  return out.join('/');
}

// ------------------------------------------------------------ controlli

const RANK = { error: 0, warning: 1, info: 2 };
const DYNAMIC = /[\\#{}\uE000]/;
const quoted = (s) => `«${s}»`;
const decimal = (n) => n.toFixed(1).replace(/\.0$/, '').replace('.', ',');

function shorten(s) {
  const t = s.replace(/\s+/g, ' ').trim();
  return t.length > 160 ? t.slice(0, 157).trimEnd() + '…' : t;
}

/** Legge i file del documento e raccoglie etichette, riferimenti, citazioni e file usati. */
function readDocument(sources, mainFile, known) {
  const raw = new Map();
  for (const [p, text] of sources) if (!/\.bib$/i.test(p)) raw.set(p, String(text ?? '').replace(/\r\n?/g, '\n'));
  const syn = collectSyntax(raw.values());
  const masked = new Map();
  const texts = new Map();
  for (const [p, text] of raw) {
    const r = maskText(text, syn);
    masked.set(p, r);
    texts.set(p, r.text);
  }

  const doc = {
    texts, order: [],
    labels: new Map(), soft: new Set(), dynLabels: [], labelMentions: new Set(),
    refs: [], used: new Set(), dynRefs: [],
    cites: [], cited: new Set(), citeAll: false, dynCites: false,
    images: [], includes: [], codeFiles: [], imageDirs: [], optional: new Set(), created: new Map(),
    bibFiles: [], bibItems: new Set(), hasBibItems: false, bibUnknown: false, multiBib: false, biblatex: false,
    mentions: new Set(), suffixes: new Set(), floats: [], todos: [],
    external: false, importLike: false, localCode: false, demo: false, unreadable: false, dynDirs: false,
  };

  const macros = new Map(); // nome -> definizioni
  const envs = new Map();
  const theorems = new Map();
  const aliases = new Map();
  const consts = new Map([['jobname', baseOf(mainFile).replace(/\.[^.]*$/, '')], ['space', ' ']]);
  const definitions = new Map(); // file -> (posizione -> fine)
  const stash = []; // argomenti con comandi dentro, sostituiti da un segnaposto

  const add = (map, d) => {
    const list = map.get(d.name);
    if (!list) map.set(d.name, [d]);
    else if (!list.some((x) => x.body === d.body && x.after === d.after)) list.push(d);
  };

  function collectDefinitions(file) {
    const t = texts.get(file);
    const ends = new Map();
    definitions.set(file, ends);
    const re = /\\(?:([a-zA-Z@]+)\*?|[^])/g;
    let m;
    while ((m = re.exec(t))) {
      const how = DEFINERS.get(m[1]);
      if (!how) continue;
      const d = parseDefinition(t, re.lastIndex, how);
      ends.set(m.index, d.end);
      re.lastIndex = d.end;
      if (how === 'let') { if (d.name && d.target && !aliases.has(d.name)) aliases.set(d.name, d.target); }
      else if (how === 'newcites') {
        doc.multiBib = true;
        for (const s of d.names) for (const b of ['cite', 'citep', 'citet', 'nocite', 'bibliography']) aliases.set(b + s, b);
      } else if (how === 'tcbthm') theorems.set(d.name, d.prefix);
      else if (d.name && d.body !== undefined) {
        if (how === 'cmd' || how === 'def' || how === 'xcmd') {
          add(macros, d);
          if (d.spec && !d.spec.length && !/[{}#]/.test(d.body)) {
            // Con due valori diversi non si sa quale vale.
            consts.set(d.name, consts.has(d.name) && consts.get(d.name) !== d.body.trim() ? null : d.body.trim());
          }
        } else add(envs, d);
      }
    }
  }

  const kindOf = (name) => {
    let n = name;
    for (let k = 0; k < 4 && aliases.has(n); k++) n = aliases.get(n);
    return KIND.get(n) ?? KIND.get(name);
  };
  const macroOf = (name) => macros.get(name) || (!KIND.has(aliases.get(name)) && macros.get(aliases.get(name))) || null;

  const memo = new Map();
  /** La definizione usa, anche tramite altre macro, etichette, riferimenti, citazioni o file. */
  function relevant(list) {
    if (memo.has(list)) return memo.get(list);
    memo.set(list, false);
    const r = list.some((d) => {
      const body = d.body + (d.after || '');
      if (/label\s*=/.test(body)) return true;
      for (const m of body.matchAll(/\\([a-zA-Z@]+)(?:\s*\{([^{}]*)\})?/g)) {
        const k = kindOf(m[1]);
        if (k && !NOT_RELEVANT.has(k)) return true;
        if (k === 'begin' && envs.has(m[2]) && relevant(envs.get(m[2]))) return true;
        const inner = macroOf(m[1]);
        if (inner && relevant(inner)) return true;
      }
      return false;
    });
    memo.set(list, r);
    return r;
  }

  /** Chiave o percorso con le macro senza argomenti già sostituite. */
  function plain(s) {
    let t = s.replace(/\s+/g, ' ').trim();
    for (let n = 0; n < 4 && t.includes('\\'); n++) {
      t = t.replace(/\\subfix\s*\{([^{}]*)\}/g, '$1')
        .replace(/\\([a-zA-Z@]+)(?:\{\}|\s+)?/g, (m, name) => consts.get(name) ?? m);
    }
    return t.trim();
  }
  const prefixOf = (key) => key.slice(0, key.search(DYNAMIC));
  const keysOf = (s) => plain(s).split(',').map((k) => k.trim().replace(/^\{(.*)\}$/, '$1').trim());

  function addLabel(ctx, pos, text, hard = true) {
    const key = plain(text);
    if (!key) return;
    if (DYNAMIC.test(key)) { doc.dynLabels.push(prefixOf(key)); return; }
    if (!hard || ctx.quiet) { doc.soft.add(key); return; }
    const list = doc.labels.get(key) || [];
    if (!list.some((l) => l.file === ctx.file && l.pos === pos)) list.push({ file: ctx.file, pos, cond: ctx.state.cond > 0 });
    doc.labels.set(key, list);
    const f = ctx.state.float;
    if (f) f.labels.push({ key, pos, sub: ctx.state.sub > 0 });
  }
  function addRefs(ctx, pos, command, keys) {
    for (const key of keys) {
      if (DYNAMIC.test(key)) { doc.dynRefs.push(prefixOf(key)); continue; }
      if (key) doc.used.add(key);
      if (!ctx.quiet && (key || !ctx.fixed)) doc.refs.push({ key, command, file: ctx.file, pos });
    }
  }
  function addCites(ctx, pos, command, keys) {
    for (const key of keys) {
      if (DYNAMIC.test(key)) { doc.dynCites = true; continue; }
      if (key === '*') { doc.citeAll = true; continue; }
      if (key) doc.cited.add(key);
      if (!ctx.quiet && (key || !ctx.fixed) && !(keys.length > 1 && !key)) doc.cites.push({ key, command, file: ctx.file, pos });
    }
  }
  function addFile(list, ctx, pos, name, more) {
    const n = plain(name).replace(/["{}]/g, '').trim();
    if (!n && !ctx.fixed && list === doc.images) return;
    if (/[\\#\uE000]/.test(n)) {
      if (list === doc.includes) doc.unreadable = true;
      return;
    }
    if (!n || ctx.quiet) return;
    list.push({ name: n, file: ctx.file, pos, cond: ctx.state.cond > 0, ...more });
  }
  const todoText = (s) => shorten(s.replace(/\uE000(\d+)\uE001/g, (_, n) => stash[n]).replace(/\\(?:cite|ref)\w*\s*/g, '')
    .replace(/\\[a-zA-Z@]+\*?\s*/g, '').replace(/[{}]/g, '').replace(/~/g, ' '));

  /** Nomi passati a comandi che non conosciamo: forse sono etichette o citazioni. */
  function mention(t, i, name, mayDefine) {
    const isRef = /ref|fig|tab|eq|sec|see|vedi/i.test(name);
    for (let n = 0; n < 6; n++) {
      const c = t[i];
      if (c !== '{' && c !== '[' && c !== '<' && c !== ' ' && c !== '\n') return;
      const g = group(t, skipOptions(t, i));
      if (!g) return;
      i = g.end;
      if (g.s.length > 400 || /[\\{}#]/.test(g.s)) continue;
      for (const part of g.s.split(',')) {
        const k = part.trim();
        if (!k) continue;
        doc.mentions.add(k);
        if (isRef) doc.suffixes.add(k);
        if (mayDefine) doc.labelMentions.add(k);
      }
    }
  }

  /** Etichette date come opzione (label=…): listati, riquadri, diapositive. Da sole non bastano per dire «doppia». */
  function optionLabels(ctx, t) {
    for (const m of t.matchAll(/(?<![^[{,\s])label\s*=\s*(\{[^{}]*\}|[^,\]\s}]+)/g)) {
      const key = m[1].replace(/[{}]/g, '');
      if (/^[^\\#(\uE000]/.test(key)) addLabel(ctx, 0, key, false); // non label=\alph* degli elenchi
    }
  }
  function optionLabel(ctx, pos, t, i) {
    let j = skipWs(t, i);
    if (t[j] === '<') j = skipWs(t, t.indexOf('>', j) + 1);
    const o = group(t, j, '[');
    const m = o && /(?:^|,)\s*label\s*=\s*(\{[^{}]*\}|[^,]+)/.exec(o.s);
    if (m) addLabel(ctx, pos, m[1].replace(/^\{|\}\s*$/g, ''));
  }

  function expand(d, part, args, ctx, pos, name) {
    const text = part.replace(/##|#(\d)/g, (m, k) => {
      if (!k) return m;
      const a = args[k - 1] ?? '';
      if (!a.includes('\\')) return a;
      const p = plain(a);
      if (!p.includes('\\')) return p;
      return `\uE000${stash.push(a) - 1}\uE001`;
    });
    scan(text, { ...ctx, fixed: true, pos, active: [...ctx.active, name] });
  }
  const quietDone = new Set();
  function expandQuietly(d, ctx, name) {
    if (quietDone.has(d)) return;
    quietDone.add(d);
    scan(d.body + ' ' + (d.after || ''), { ...ctx, fixed: true, quiet: true, state: newState(), active: [...ctx.active, name] });
  }
  function call(list, t, i, ctx, pos, name) {
    const quiet = ctx.quiet || list.length > 1; // più definizioni: non si sa quale vale
    let args = null;
    for (const d of list) {
      const a = d.spec && !OPAQUE.test(d.body) ? readArguments(t, i, d.spec) : null;
      if (a) expand(d, d.body, a, { ...ctx, quiet }, pos, name);
      else {
        expandQuietly(d, ctx, name);
        mention(t, i, name, true);
      }
      args ||= a;
    }
    return args;
  }

  const newState = () => ({ cond: 0, float: null, sub: 0, open: [] });

  function begin(t, i, ctx, pos) {
    const st = ctx.state;
    const g = group(t, i);
    if (!g) return;
    const name = g.s.trim();
    const base = name.replace(/\*$/, '');
    if (name === 'document') { st.cond = 0; return; }
    const own = envs.get(name);
    if (own && relevant(own) && !ctx.active.includes('begin ' + name)) {
      const args = call(own, t, g.end, ctx, pos, 'begin ' + name);
      st.open.push({ name, own, args });
      if (args) return;
    }
    if (theorems.has(name)) {
      const title = group(t, skipOptions(t, g.end));
      const key = title && group(t, title.end);
      if (key?.s.trim()) {
        const prefix = theorems.get(name);
        addLabel(ctx, pos, prefix ? `${prefix}:${key.s.trim()}` : key.s);
      }
      return;
    }
    if (FLOATS.has(base) && !st.float) {
      st.float = { name, kind: /tab/i.test(base) ? 'Tabella' : 'Figura', file: ctx.file, pos, labels: [] };
      st.sub = 0;
    } else if (st.float && SUBFLOATS.has(base)) st.sub++;
    if (LABEL_OPTION_ENVS.has(base) || syn.listing.has(base)) optionLabel(ctx, pos, t, g.end);
    else if (base === 'overpic' || base === 'Overpic') {
      const f = group(t, skipOptions(t, g.end));
      if (f && base === 'overpic') addFile(doc.images, ctx, pos, f.s);
    } else if (base === 'refsection' || base === 'refsegment') {
      if (group(t, g.end, '[')) doc.bibUnknown = true;
      doc.multiBib = true;
    } else if (base === 'thebibliography') doc.hasBibItems = true;
    else if (!FLOATS.has(base) && !SUBFLOATS.has(base) && t[g.end] === '{') mention(t, g.end, 'begin', !own);
    else if (t[g.end] === '[') mention(t, g.end, 'begin', !own);
  }

  function end(t, i, ctx, pos) {
    const st = ctx.state;
    const g = group(t, i);
    if (!g) return;
    const name = g.s.trim();
    if (st.open.length) {
      const k = st.open.findLastIndex((o) => o.name === name);
      if (k >= 0) {
        const { own, args } = st.open.splice(k)[0];
        if (args) for (const d of own) if (d.after) expand(d, d.after, args, { ...ctx, quiet: ctx.quiet || own.length > 1 }, pos, 'begin ' + name);
      }
    }
    if (!st.float) return;
    if (name === st.float.name) {
      if (st.float.labels.length && !ctx.quiet) doc.floats.push(st.float);
      st.float = null;
    } else if (SUBFLOATS.has(name.replace(/\*$/, '')) && st.sub) st.sub--;
  }

  /** ctx: { file, state, active, fixed, pos, quiet }; con fixed le posizioni sono quella della chiamata. */
  function scan(t, ctx) {
    if (ctx.active.length > 6) return;
    if (t.includes('label')) optionLabels(ctx, t);
    const ends = ctx.fixed ? null : definitions.get(ctx.file);
    const re = /\\(?:([a-zA-Z@]+)(\*?)|[^])/g;
    let m;
    while ((m = re.exec(t))) {
      const name = m[1];
      if (!name) continue;
      const pos = ctx.fixed ? ctx.pos : m.index;
      const i = re.lastIndex;
      if (DEFINERS.has(name)) {
        re.lastIndex = Math.max(i, ends ? ends.get(m.index) ?? i : parseDefinition(t, i, DEFINERS.get(name)).end);
        continue;
      }
      if (name === 'fi') { if (ctx.state.cond) ctx.state.cond--; continue; }
      if (syn.ifs.has(name)) { ctx.state.cond++; continue; }

      const own = macroOf(name);
      if (own && !ctx.active.includes(name) && relevant(own)) {
        call(own, t, m[2] && own[0].spec?.[0]?.type === 's' ? i - 1 : i, ctx, pos, name);
        continue; // gli argomenti si leggono comunque, con le loro posizioni
      }
      const k = kindOf(name);
      if (!k) { mention(t, i, name, !own && !TEXT_COMMANDS.has(name)); continue; }
      if (k === 'begin') { begin(t, i, ctx, pos); continue; }
      if (k === 'end') { end(t, i, ctx, pos); continue; }
      handle(k, name, t, i, ctx, pos);
    }
  }

  function handle(k, name, t, i, ctx, pos) {
    const arg = (from = i) => group(t, skipOptions(t, from));
    let g;
    switch (k) {
      case 'label': if ((g = arg())) addLabel(ctx, pos, g.s); return;
      case 'softlabel': if ((g = arg())) addLabel(ctx, pos, g.s, false); return;
      case 'thlabel':
        if ((g = arg())) for (const p of ['', 'thm:', 'thm']) addLabel(ctx, pos, p + g.s, false);
        return;
      case 'ref': if ((g = arg())) addRefs(ctx, pos, name, [plain(g.s)]); return;
      case 'reflist': if ((g = arg())) addRefs(ctx, pos, name, keysOf(g.s).filter((x, _n, all) => x || all.length === 1)); return;
      case 'refrange': {
        const a = arg();
        const b = a && group(t, a.end);
        if (b) addRefs(ctx, pos, name, [plain(a.s), plain(b.s)]);
        return;
      }
      case 'hyperref': if ((g = group(t, i, '['))) addRefs(ctx, pos, name, [plain(g.s)]); return;
      case 'cite': if ((g = arg())) addCites(ctx, pos, name, keysOf(g.s)); return;
      case 'cites':
        for (let from = i, n = 0; n < 50; n++) {
          g = group(t, skipOptions(t, from, true));
          if (!g) return;
          addCites(ctx, pos, name, keysOf(g.s));
          from = g.end;
        }
        return;
      case 'volcite': {
        const vol = arg();
        if (vol && (g = arg(vol.end))) addCites(ctx, pos, name, keysOf(g.s));
        return;
      }
      case 'nocite': if ((g = arg())) addCites(ctx, pos, name, keysOf(g.s)); return;
      case 'graphic': if ((g = arg())) addFile(doc.images, ctx, pos, g.s); return;
      case 'graphic2': {
        const opts = arg();
        if (opts && (g = group(t, opts.end))) addFile(doc.images, ctx, pos, g.s);
        return;
      }
      case 'graphicspath':
        if (!(g = arg())) return;
        for (const d of g.s.includes('{') ? [...g.s.matchAll(/\{((?:[^{}]|\{[^{}]*\})*)\}/g)].map((x) => x[1]) : [g.s]) {
          const dir = plain(d).replace(/"/g, '');
          if (DYNAMIC.test(dir) || /^(?:[a-z]:|\/|~)/i.test(dir)) doc.dynDirs = true;
          else doc.imageDirs.push(dir);
        }
        return;
      case 'input': {
        g = arg();
        const bare = !g && name === 'input' && /^\s+"?([^\s{}\\"]+)/.exec(t.slice(i, i + 300));
        if (g || bare) addFile(doc.includes, ctx, pos, g ? g.s : bare[1]);
        return;
      }
      case 'import': {
        doc.importLike = true;
        const dir = arg();
        if (dir && (g = group(t, dir.end))) addFile(doc.includes, ctx, pos, `${dir.s.trim().replace(/\/$/, '')}/${g.s.trim()}`);
        return;
      }
      case 'maybeinput':
      case 'iffile':
        if (!(g = arg())) return;
        doc.optional.add(plain(g.s).toLowerCase().replace(/^\.\//, '').replace(/\.tex$/, ''));
        if (k === 'maybeinput') addFile(doc.includes, ctx, pos, g.s);
        return;
      case 'codefile':
        if (name === 'lstinputlisting') optionLabel(ctx, pos, t, i);
        if ((g = arg())) addFile(doc.codeFiles, ctx, pos, g.s);
        return;
      case 'codefile2': {
        const lang = arg();
        if (lang && (g = group(t, lang.end))) addFile(doc.codeFiles, ctx, pos, g.s);
        return;
      }
      case 'bib':
        if (!(g = arg())) return;
        if (name.startsWith('add')) doc.biblatex = true;
        if (/location\s*=\s*remote/.test(t.slice(i, g.end))) { doc.bibUnknown = true; return; }
        for (const f of name.startsWith('add') ? [plain(g.s)] : keysOf(g.s)) {
          const n = f.replace(/["{}]/g, '');
          if (!n) continue;
          if (DYNAMIC.test(n) || ctx.quiet || ctx.state.cond) doc.bibUnknown = true;
          else doc.bibFiles.push({ name: n, file: ctx.file, pos });
        }
        return;
      case 'bibitem':
        doc.hasBibItems = true;
        if ((g = arg())) doc.bibItems.add(plain(g.s));
        return;
      case 'amsbib':
        if ((g = arg()) && group(t, g.end)) { doc.hasBibItems = true; doc.bibItems.add(plain(g.s)); }
        return;
      case 'unknownbib': doc.bibUnknown = true; return;
      case 'external': doc.external = true; return;
      case 'package': {
        if (!(g = arg())) return;
        const opts = t.slice(i, g.end - g.s.length - 2);
        for (const p of g.s.split(',').map((s) => s.trim())) {
          if (/^(?:import|subfiles|standalone|currfile|chapterfolder)$/.test(p)) doc.importLike = true;
          if (/^(?:multibib|chapterbib|bibunits)$/.test(p)) doc.multiBib = true;
          if (p === 'biblatex') doc.biblatex = true;
          if (p === 'graphicx' && /\bdemo\b/.test(opts)) doc.demo = true;
          if (/class/i.test(name) && /\bdemo\b/.test(opts)) doc.demo = true;
          if (known(`${p}.sty`) || known(`${p}.cls`)) doc.localCode = true;
        }
        return;
      }
      case 'todo':
        if (ctx.quiet) return;
        g = arg();
        doc.todos.push({ file: ctx.file, pos, text: g ? `TODO: ${todoText(g.s)}`.replace(/: $/, '') : 'TODO' });
        return;
      case 'missingfigure':
        if (!ctx.quiet) doc.todos.push({ file: ctx.file, pos, text: `Figura da fare: ${todoText(arg()?.s || '')}`.replace(/: $/, '') });
        return;
      default:
    }
  }

  // Il documento in ordine di lettura, più i file che si trovano solo leggendo i comandi
  // (percorsi relativi al file principale in una sottocartella, macro personali).
  const main = [...texts.keys()].find((p) => p === mainFile);
  if (!main) return null;
  const queue = resolveDocumentFiles(texts, main);
  for (const f of queue) collectDefinitions(f);
  const seen = new Set(queue);
  for (let n = 0; n < queue.length; n++) {
    const file = queue[n];
    if (!definitions.has(file)) collectDefinitions(file);
    const { todos, soft, created } = masked.get(file);
    doc.order.push(file);
    for (const x of todos) doc.todos.push({ file, pos: x.pos, text: shorten(x.text) });
    for (const x of soft) if (x.trim()) doc.soft.add(x.trim());
    for (const x of created) doc.created.set(join(dirOf(main), x.name)?.toLowerCase(), x.body);
    const from = doc.includes.length;
    scan(texts.get(file), { file, state: newState(), active: [], fixed: false, quiet: false });
    for (const inc of doc.includes.slice(from)) {
      const r = findFile(doc, known, main, inc, ['.tex', '']);
      if (!r.path) continue;
      if (!texts.has(r.path)) {
        if (/\.bbl$/i.test(r.path)) doc.bibUnknown = true;
        else if (!/\.(?:pdf_tex|pdf_t|pstex_t|eps_tex|pgf|tikz|sty|cls|def|cfg)$/i.test(r.path)) doc.unreadable = true;
        continue;
      }
      if (seen.has(r.path)) continue;
      for (const f of resolveDocumentFiles(texts, r.path)) if (!seen.has(f)) { seen.add(f); queue.push(f); }
    }
  }
  return doc;
}

/** Cerca un file nominato nel documento: { path } trovato, { skip } non si può sapere, { hint } c'è ma altrove. */
function findFile(doc, known, main, item, exts, dirs = []) {
  const name = item.name.replace(/\\/g, '/');
  if (/^(?:[a-z]:|\/|~|\||[a-z]+:\/\/)/i.test(name)) return { skip: true };
  const bases = [dirOf(main)];
  if (doc.importLike) for (let d = dirOf(item.file); ; d = dirOf(d)) { bases.push(d); if (!d) break; }
  let outside = false;
  for (const base of bases) {
    for (const dir of ['', ...dirs]) {
      const p = join(base, dir, name);
      if (p === null) { outside = true; continue; }
      for (const e of exts) {
        const path = known(p + e) || (doc.created.has((p + e).toLowerCase()) && p + e);
        if (path) return { path };
      }
    }
  }
  if (outside) return { skip: true };
  for (const e of exts) {
    const hint = known.base(baseOf(name) + e);
    if (hint) return { hint };
  }
  return {};
}

const OVERFULL = /^Overfull \\hbox \(([\d.]+)pt too wide\)\s*(.*)/;
const MIN_OVERFULL = 5; // pt: sotto, a occhio non si vede

function overfullItem(d, known) {
  const m = OVERFULL.exec(d.message || '');
  if (!m || Number(m[1]) < MIN_OVERFULL) return null;
  const pt = Number(m[1]);
  let what = 'Riga fuori dal margine';
  if (/alignment/.test(m[2])) what = 'Tabella o formula allineata fuori dal margine';
  else if (/detected/.test(m[2])) what = 'Formula o riquadro fuori dal margine';
  let where = '';
  const own = d.file && known(d.file) && !/\.(?:bbl|toc|lof|lot|ind)$/i.test(d.file);
  if (!own && /\.bbl$/i.test(d.file || '')) where = ' nella bibliografia';
  else if (!own && /\.(?:toc|lof|lot)$/i.test(d.file || '')) where = ' nell\'indice';
  return {
    message: `${what}${where} di ${decimal(pt)} pt (${decimal(pt * 0.3515)} mm)`,
    file: own ? d.file : null,
    line: own ? d.line ?? null : null,
  };
}

/**
 * @param {object} o
 * @param {Map<string,string>} o.sources testo dei .tex e .bib
 * @param {string[]} o.paths tutti i file del progetto (con /)
 * @param {string} o.mainFile
 * @param {{key,type,file,line}[]|null} [o.bib] voci dei .bib; null se non si conoscono
 * @param {{severity,file,line,message}[]} [o.diagnostics] ultima compilazione
 * @param {boolean} [o.compiled] c'è una compilazione di cui fidarsi
 * @returns {{id,title,severity,items:{message,file,line}[]}[]} solo gruppi non vuoti, dal più grave
 */
export function runChecks({ sources, paths, mainFile, bib = null, diagnostics = [], compiled = false } = {}) {
  const src = sources instanceof Map ? sources : new Map(Object.entries(sources || {}));
  const diags = diagnostics || [];
  const groups = [];
  const add = (id, title, severity, items) => { if (items.length) groups.push({ id, title, severity, items }); };

  // Windows non distingue maiuscole e minuscole nei nomi dei file.
  const byPath = new Map();
  const byBase = new Map();
  for (const p of [...(paths || []), ...src.keys()]) {
    byPath.set(p.toLowerCase(), p);
    if (!byBase.has(baseOf(p).toLowerCase())) byBase.set(baseOf(p).toLowerCase(), p);
  }
  const known = (p) => byPath.get(p.toLowerCase()) || null;
  known.base = (n) => byBase.get(n.toLowerCase()) || null;

  const errors = diags.filter((d) => d.severity === 'error');
  if (errors.length) {
    const first = errors.find((d) => d.file && d.line && known(d.file));
    add('compile-errors', 'Errori di compilazione', 'error', [{
      message: errors.length === 1 ? 'Resta 1 errore di compilazione: vedi la scheda «Problemi»'
        : `Restano ${errors.length} errori di compilazione: vedi la scheda «Problemi»`,
      file: first ? first.file : null,
      line: first ? first.line : null,
    }]);
  }
  if (compiled) {
    const seen = new Set();
    add('overfull', 'Righe che escono dal margine', 'warning', diags.map((d) => overfullItem(d, known)).filter((it) => {
      const k = it && `${it.message}|${it.file}|${it.line}`;
      if (!it || seen.has(k)) return false;
      seen.add(k);
      return true;
    }));
  }

  const main = mainFile ? known(cleanPath(mainFile)) : null;
  const doc = main ? readDocument(src, main, known) : null;
  if (doc) checkDocument({ doc, src, main, known, bib, diags, compiled, add });
  return groups.map((g, i) => ({ g, i })).sort((a, b) => RANK[a.g.severity] - RANK[b.g.severity] || a.i - b.i).map((x) => x.g);
}

function checkDocument({ doc, src, main, known, bib, diags, compiled, add }) {
  const starts = new Map();
  const lineOf = (file, pos) => {
    let ls = starts.get(file);
    if (!ls) {
      ls = [0];
      const t = doc.texts.get(file);
      for (let k = t.indexOf('\n'); k >= 0; k = t.indexOf('\n', k + 1)) ls.push(k + 1);
      starts.set(file, ls);
    }
    let lo = 0;
    let hi = ls.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ls[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };
  const rank = new Map(doc.order.map((f, i) => [f, i]));
  /** Righe dell'elenco nell'ordine del documento, senza doppioni sulla stessa riga. */
  const items = (list, message) => {
    const seen = new Set();
    return list.slice().sort((a, b) => rank.get(a.file) - rank.get(b.file) || a.pos - b.pos)
      .map((x) => ({ message: message(x), file: x.file, line: lineOf(x.file, x.pos) }))
      .filter((it) => {
        const k = `${it.file}|${it.line}|${it.message}`;
        return !seen.has(k) && seen.add(k);
      });
  };
  // Quello che LaTeX stesso dice di non aver trovato.
  const undefinedIn = (what) => {
    const out = new Set();
    if (compiled) {
      for (const d of diags) {
        const m = new RegExp(`${what} [\`'"]([^'"]+)['"].*undefined`, 'i').exec(d.message || '');
        if (m) out.add(m[1].trim());
      }
    }
    return out;
  };
  const startsWithAny = (prefixes, key) => prefixes.some((p) => p && key.startsWith(p));

  // ---- riferimenti
  if (!doc.external) {
    const exists = (k) => doc.labels.has(k) || doc.soft.has(k) || doc.labelMentions.has(k) || startsWithAny(doc.dynLabels, k);
    const lower = new Map([...doc.labels.keys()].map((k) => [k.toLowerCase(), k]));
    const missing = doc.refs.filter((r) => !exists(r.key) && !(r.key.includes(',') && r.key.split(',').every((k) => exists(k.trim()))));
    const confirmed = undefinedIn('Reference');
    const unsure = (doc.localCode || doc.unreadable || doc.dynLabels.includes('')) && !missing.every((r) => !r.key || confirmed.has(r.key));
    add('missing-refs', unsure ? 'Riferimenti da verificare: l\'etichetta non si trova' : 'Riferimenti a etichette che non esistono',
      unsure ? 'info' : 'error', items(missing, (r) => {
        if (!r.key) return `Riferimento vuoto: \\${r.command}{}`;
        const near = lower.get(r.key.toLowerCase());
        return `Nessuna etichetta ${quoted(r.key)}${near ? ` (c'è ${quoted(near)})` : ''}`;
      }));
  }

  // ---- bibliografia
  const loaded = []; // file .bib usati dal documento
  const missingBib = [];
  let bibUnknown = doc.bibUnknown;
  const createdKeys = new Set();
  for (const b of doc.bibFiles) {
    const r = findFile(doc, known, main, b, ['.bib', '']);
    const body = r.path && doc.created.get(r.path.toLowerCase());
    if (body != null) for (const m of body.matchAll(/@\s*\w+\s*[{(]\s*([^,\s{}]+)\s*,/g)) createdKeys.add(m[1]);
    if (r.path) {
      loaded.push(r.path);
      if (body == null && !src.has(r.path)) bibUnknown = true;
    } else {
      if (!/^IEEE(?:abrv|full)|^mrabbrev|^acm/i.test(b.name)) bibUnknown = true;
      if (!r.skip && !BIB_FILES.test(baseOf(b.name))) missingBib.push({ ...b, hint: r.hint });
    }
  }
  const entries = (bib || []).filter((e) => e && e.key && !/^(?:comment|string|preamble)$/i.test(e.type || ''));
  const inDoc = entries.filter((e) => loaded.includes(e.file) || (bibUnknown && known(e.file || '')));
  const bibText = loaded.map((f) => src.get(f) || '').join('\n');
  const related = new Set(); // chiavi nominate da altre voci
  const aliasKeys = new Set();
  for (const m of bibText.matchAll(/(?<![\w-])(ids|crossref|xref|xdata|entryset|related)\s*=\s*(?:\{([^{}]*)\}|"([^"]*)")/gi)) {
    for (const k of (m[2] ?? m[3]).split(',')) (m[1].toLowerCase() === 'ids' ? aliasKeys : related).add(k.trim());
  }

  if (bib && !bibUnknown && (loaded.length || doc.hasBibItems)) {
    const keys = new Set([...inDoc.map((e) => e.key), ...doc.bibItems, ...aliasKeys, ...createdKeys]);
    const lower = new Map([...keys].map((k) => [k.toLowerCase(), k]));
    const elsewhere = new Map(entries.map((e) => [e.key, e.file]));
    const dynItems = [...doc.bibItems].some((k) => DYNAMIC.test(k));
    // BibTeX non distingue maiuscole e minuscole, biber sì.
    const missing = dynItems ? [] : doc.cites.filter((c) => !keys.has(c.key) && !(!doc.biblatex && lower.has(c.key.toLowerCase())));
    const confirmed = undefinedIn('Citation');
    const unsure = (doc.localCode || doc.unreadable) && !missing.every((c) => !c.key || confirmed.has(c.key));
    add('missing-cites', unsure ? 'Citazioni da verificare: la voce non si trova' : 'Citazioni senza voce nella bibliografia',
      unsure ? 'info' : 'error', items(missing, (c) => {
        if (!c.key) return `Citazione vuota: \\${c.command}{}`;
        const near = lower.get(c.key.toLowerCase());
        const other = elsewhere.get(c.key);
        const hint = near ? ` (c'è ${quoted(near)})` : other ? ` (è in ${other}, che il documento non carica)` : '';
        return `Nessuna voce ${quoted(c.key)}${hint}`;
      }));
  }

  // ---- file
  const optional = (f) => f.cond || doc.optional.has(f.name.toLowerCase().replace(/^\.\//, '').replace(/\.tex$/, ''));
  const hint = (f) => (f.hint ? ` (c'è ${f.hint}: il percorso parte dalla cartella del file principale)` : '');
  if (!doc.demo) {
    const guess = doc.dynDirs || doc.localCode; // cartelle delle immagini che non conosciamo
    const missing = [];
    for (const f of doc.images) {
      if (optional(f) || PACKAGE_IMAGE.test(baseOf(f.name))) continue;
      const r = findFile(doc, known, main, f, IMAGE_EXT, doc.imageDirs);
      if (!r.path && !r.skip && !(guess && r.hint)) missing.push({ ...f, hint: r.hint });
    }
    add('missing-images', 'Immagini mancanti', 'error', items(missing, (f) => `Immagine non trovata: ${quoted(f.name)}${hint(f)}`));
  }
  const missingFiles = missingBib.slice();
  for (const f of doc.includes) {
    if (optional(f) || (!f.name.includes('/') && (TEX_FILES.test(f.name) || TEX_EXT.test(f.name)))) continue;
    if (/\.(?:bbl|aux|toc|ind|gls)$/i.test(f.name)) continue;
    const r = findFile(doc, known, main, f, ['.tex', '']);
    if (!r.path && !r.skip && !(doc.localCode && r.hint)) missingFiles.push({ ...f, hint: r.hint });
  }
  for (const f of doc.codeFiles) {
    if (optional(f)) continue;
    const r = findFile(doc, known, main, f, ['']);
    if (!r.path && !r.skip && !r.hint) missingFiles.push(f); // può esserci un inputpath: basta che il file esista
  }
  add('missing-files', 'File inclusi mancanti', 'error', items(missingFiles, (f) => `File non trovato: ${quoted(f.name)}${hint(f)}`));

  // ---- doppioni
  const places = (list, me) => {
    const others = list.filter((x) => x !== me).map((x) => `${x.file}:${x.line}`);
    return `anche in ${others.slice(0, 3).join(', ')}${others.length > 3 ? '…' : ''}`;
  };
  const doubles = [];
  for (const [key, all] of doc.labels) {
    const sure = all.filter((l) => !l.cond); // in \if … \else … \fi se ne usa una sola
    if (sure.length < 2) continue;
    const at = sure.map((l) => ({ ...l, line: lineOf(l.file, l.pos) }));
    for (const l of at) doubles.push({ ...l, message: `Etichetta ${quoted(key)} definita ${at.length} volte (${places(at, l)})` });
  }
  add('duplicate-labels', 'Etichette doppie', 'warning', items(doubles, (l) => l.message));

  const byKey = new Map();
  for (const e of inDoc) {
    const k = doc.multiBib || bibUnknown ? `${e.file}|${e.key}` : e.key;
    if (!byKey.has(k)) byKey.set(k, []);
    byKey.get(k).push(e);
  }
  add('duplicate-bib', 'Chiavi doppie nella bibliografia', 'warning', [...byKey.values()].filter((l) => l.length > 1)
    .flatMap((l) => l.map((e) => ({ message: `Chiave ${quoted(e.key)} usata da ${l.length} voci (${places(l, e)})`, file: e.file, line: e.line ?? null }))));

  // ---- promemoria
  add('todos', 'Cose da fare rimaste', 'warning', items(doc.todos, (t) => t.text));

  // ---- mai usati
  const suffix = (k) => doc.suffixes.has(k.slice(k.search(/[:_-]/) + 1)); // \figref{uno} per fig:uno
  const used = (k) => doc.used.has(k) || doc.mentions.has(k) || suffix(k) || startsWithAny(doc.dynRefs, k)
    || [...doc.used].some((u) => u.includes(',') && u.split(',').some((x) => x.trim() === k));
  if (!doc.dynRefs.includes('')) {
    const lonely = doc.floats.filter((f) => !f.labels.some((l) => used(l.key)))
      .map((f) => ({ ...(f.labels.findLast((l) => !l.sub) || f.labels.at(-1)), file: f.file, kind: f.kind }));
    add('unused-floats', 'Figure e tabelle mai richiamate nel testo', 'info', items(lonely, (l) => `${l.kind} ${quoted(l.key)} mai richiamata nel testo`));
  }
  if (!doc.citeAll && !doc.dynCites && !bibUnknown) {
    const named = new Set([...doc.cited, ...doc.mentions, ...related].map((k) => k.toLowerCase()));
    for (const m of bibText.matchAll(/\\\w*cite\w*\s*(?:\[[^\]]*\]\s*)*\{([^{}]*)\}/g)) for (const k of m[1].split(',')) named.add(k.trim().toLowerCase());
    // Una voce citata con il suo secondo nome (ids) non si sa di chi sia: non si accusa nessuno.
    const viaAlias = [...aliasKeys].some((k) => named.has(k.toLowerCase()));
    if (!viaAlias) {
      add('unused-bib', 'Voci della bibliografia mai citate', 'info', inDoc
        .filter((e) => !/^(?:xdata|set)$/i.test(e.type || '') && !named.has(e.key.toLowerCase()))
        .map((e) => ({ message: `Voce ${quoted(e.key)} mai citata`, file: e.file, line: e.line ?? null })));
    }
  }
}
