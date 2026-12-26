// Rinomina di file, etichette e chiavi con i loro collegamenti, e «vai alla definizione».
// Puro: niente DOM né API di Node. Le modifiche si applicano con src/main/applyedits.js.
//
// Modifica = { file, line, column, oldText, newText }: riga e colonna da 1 in unità UTF-16, sempre
// dentro una riga. Regola generale: si cambia solo quello che si sa risolvere; il resto si segnala.

// ------------------------------------------------------------------ percorsi

const dirOf = (p) => p.slice(0, Math.max(0, p.lastIndexOf('/')));

/** dir + t senza «.» e «..»; null se esce dal progetto. */
function join(dir, t) {
  const out = dir ? dir.split('/') : [];
  for (const part of t.split('/')) {
    if (part === '' || part === '.') continue;
    if (part !== '..') out.push(part);
    else if (out.length) out.pop();
    else return null;
  }
  return out.join('/');
}

/** Percorso di p visto dalla cartella dir. */
function relPath(dir, p) {
  const a = dir ? dir.split('/') : [];
  const b = p ? p.split('/') : [];
  let i = 0;
  while (i < a.length && i < b.length && a[i] === b[i]) i++;
  return [...a.slice(i).map(() => '..'), ...b.slice(i)].join('/');
}

const cleanRel = (p) => String(p || '').replace(/\\/g, '/').replace(/^(?:\.?\/)+|\/+$/g, '');
const stemOf = (p) => p.replace(/\.[^./]+$/, '');
const isAbsolute = (t) => /^(?:[a-z]:|\/|~|[a-z]+:\/\/)/i.test(t);
const hasMacro = (t) => /[\\#{}]/.test(t);
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\/-]/g, '\\$&');

// ------------------------------------------------- testo senza commenti e verbatim

const VERBATIM_ENVS = [
  'verbatim', 'verbatim*', 'Verbatim', 'Verbatim*', 'BVerbatim', 'LVerbatim', 'lstlisting', 'minted', 'tcblisting',
];

/** text[i] === '{' → indice dopo la '}' che la chiude, o -1. */
function groupEnd(t, i, max = Infinity) {
  let depth = 0;
  const end = Math.min(t.length, i + max);
  for (let j = i; j < end; j++) {
    const c = t[j];
    if (c === '\\') j++;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return j + 1;
  }
  return -1;
}

/** text[i] === '[' → indice dopo la ']' che la chiude, o -1. */
function optEnd(t, i, max = Infinity) {
  let depth = 0;
  const end = Math.min(t.length, i + max);
  for (let j = i + 1; j < end; j++) {
    const c = t[j];
    if (c === '\\') j++;
    else if (c === '{') depth++;
    else if (c === '}') { if (--depth < 0) return -1; } else if (c === ']' && depth === 0) return j + 1;
  }
  return -1;
}

// \0 al posto di quello che non va letto: non è uno spazio, quindi un comando non lo scavalca.
const hide = (s) => s.replace(/\S+/g, (w) => '\0'.repeat(w.length));
const spaces = (s) => s.replace(/[^\n]/g, ' ');

/** Fine del codice in linea di \verb, \lstinline e \mintinline (j: dopo il nome del comando), o -1. */
function inlineCodeEnd(text, name, j) {
  if (name !== 'verb' && text[j] === '[') j = optEnd(text, j);
  if (j >= 0 && name === 'mintinline') j = text[j] === '{' ? groupEnd(text, j) : -1;
  if (j < 0 || !text[j] || /\s/.test(text[j])) return -1;
  if (text[j] === '{' && name !== 'verb') return groupEnd(text, j);
  const nl = text.indexOf('\n', j);
  const end = text.indexOf(text[j], j + 1);
  return end < 0 || (nl >= 0 && end > nl) ? -1 : end + 1;
}

/** Due copie lunghe quanto text: live senza commenti né verbatim, comments con i soli commenti. */
function split(text, envs, withComments = true) {
  let live = '';
  let comments = '';
  let pos = 0;
  const push = (to, l, c) => {
    const s = text.slice(pos, to);
    live += l(s);
    comments += c(s);
    pos = to;
  };
  const same = (s) => s;
  const re = /\\begin\s*\{([^{}\n]*)\}|\\([vV]erb|lstinline|mintinline)(?![a-zA-Z@])\*?|\\[^]|%+[^\n]*/g;
  let m;
  while ((m = re.exec(text))) {
    let end = -1;
    if (m[0][0] === '%') {
      if (!withComments) { re.lastIndex = m.index + 1; continue; }
      push(m.index, same, hide);
      push(re.lastIndex, spaces, (s) => s.replace(/^%+/, spaces));
      continue;
    }
    if (m[1] !== undefined && envs.has(m[1])) {
      let from = re.lastIndex;
      if (text[from] === '[') from = Math.max(from, optEnd(text, from)); // le opzioni si leggono (label=…)
      push(from, same, hide);
      end = text.indexOf(`\\end{${m[1]}}`, from);
      if (end < 0) end = text.length;
    } else if (m[2]) {
      end = inlineCodeEnd(text, m[2].toLowerCase(), re.lastIndex);
      if (end >= 0) push(re.lastIndex, same, hide);
    }
    if (end >= 0) {
      push(end, hide, hide);
      re.lastIndex = end;
    }
  }
  push(text.length, same, hide);
  return { live, comments };
}

// ------------------------------------------------------------- comandi conosciuti

const IMAGE_EXTS = ['.pdf', '.png', '.jpg', '.jpeg', '.eps', '.ps', '.svg', '.gif', '.bmp', '.tif', '.tiff', '.webp'];

// kind: tipo del simbolo; exts(t): estensioni da provare, a gruppi in ordine ('' = quella scritta);
// gp: vale \graphicspath; hidden: non è un simbolo per symbolAt.
const withExt = (ext) => (t) => (t.toLowerCase().endsWith(ext) ? [['']] : [[ext]]);
const SPECS = {
  tex: { kind: 'input', exts: (t) => (/\.tex$/i.test(t) ? [['']] : [['.tex'], ['']]) },
  include: { kind: 'input', exts: withExt('.tex') },
  standalone: { kind: 'input', exts: () => [['.tex', '.pdf']] },
  file: { kind: 'input', exts: () => [['']] },
  image: { kind: 'image', gp: true, exts: () => [[''], IMAGE_EXTS] },
  svg: { kind: 'image', exts: () => [[''], ['.svg']] },
  bib: { kind: 'bibfile', noSpace: true, exts: withExt('.bib') },
  bibres: { kind: 'bibfile', exts: () => [[''], ['.bib']] },
  sty: { kind: 'input', hidden: true, noSpace: true, exts: () => [['.sty']] },
  cls: { kind: 'input', hidden: true, noSpace: true, exts: () => [['.cls']] },
  bst: { kind: 'input', hidden: true, noSpace: true, exts: () => [['.bst']] },
};
for (const id of Object.keys(SPECS)) SPECS[id].id = id;
const KIND_SPEC = { input: SPECS.tex, image: SPECS.image, bibfile: SPECS.bibres };

const RULES = new Map();
const rule = (names, ...rules) => { for (const n of names.split(' ')) RULES.set(n, rules); };
const pathArg = (spec, extra) => ({ type: 'path', spec: SPECS[spec], arg: 0, ...extra });
rule('label zlabel linelabel thlabel', { type: 'label', arg: 0 });
rule('ref eqref autoref pageref nameref Nameref vref Vref vpageref autopageref Autoref subref titleref fullref thref '
  + 'fref Fref namecref nameCref lcnamecref namecrefs nameCrefs lcnamecrefs zref getrefnumber getpagerefnumber againframe',
{ type: 'ref', arg: 0 });
rule('cref Cref cpageref Cpageref labelcref labelcpageref zcref zcpageref includeonlyframes', { type: 'ref', arg: 0, list: true });
rule('crefrange Crefrange cpagerefrange Cpagerefrange vrefrange vpagerefrange', { type: 'ref', arg: 0 }, { type: 'ref', arg: 1 });
rule('hyperref', { type: 'ref', opt: true });
rule('bibitem', { type: 'bibkey', arg: 0 });
rule('bibentry textcquote blockcquote', { type: 'cite', arg: 0, list: true });
rule('addtocategory defbibentryset', { type: 'cite', arg: 1, list: true });
rule('input InputIfFileExists IfFileExists', pathArg('tex'));
rule('subfile subfileinclude', pathArg('tex', { imports: true }));
rule('include', pathArg('include'));
rule('includeonly', pathArg('include', { list: true, noSpace: true }));
rule('includestandalone', pathArg('standalone'));
rule('import', { type: 'import', imports: true });
rule('subimport', { type: 'import', imports: true, first: 'from' });
rule('includegraphics includepdf', pathArg('image'));
rule('includesvg', pathArg('svg'));
rule('lstinputlisting verbatiminput VerbatimInput BVerbatimInput LVerbatimInput', pathArg('file'));
rule('inputminted', pathArg('file', { arg: 1 }));
rule('bibliography', pathArg('bib', { list: true }));
rule('addbibresource addglobalbib addsectionbib', pathArg('bibres'));
rule('usepackage RequirePackage', pathArg('sty', { list: true }));
rule('documentclass LoadClass', pathArg('cls'));
rule('bibliographystyle', pathArg('bst'));
rule('graphicspath', { type: 'gpath' });

const NOT_CITE = /^(?:At|Declare|New|Renew|Provide|set|every)|citetext|citestyle|citereset|citeindex/i;
const NOT_REF = new Set(['href', 'xref', 'hyperref']);

/** Cosa vogliono dire gli argomenti di \name, o null. loose: anche i comandi \…ref mai visti. */
function rulesOf(name, aliases, loose) {
  const known = RULES.get(name);
  if (known) return known;
  if (/cite/i.test(name) && !NOT_CITE.test(name)) {
    const vol = /volcites?$/i.test(name); // \volcite{volume}{chiave}
    return [{ type: 'cite', arg: vol ? 1 : 0, step: /cites$/i.test(name) ? (vol ? 2 : 1) : 0, list: true }];
  }
  if (aliases?.get(name)) return aliases.get(name);
  return loose && /ref$/i.test(name) && !NOT_REF.has(name) ? [{ type: 'ref', arg: 0 }] : null;
}

// Ambienti e comandi in cui label=… crea un'etichetta (in enumitem, tikz e fancyvrb è altro).
const NO_LABEL_ENV = /^(?:enumerate|itemize|description|tasks|questions|parts|tikzpicture|scope|axis|minted|[BL]?Verbatim)\*?$/;
const LABEL_OPT_COMMANDS = new Set(['lstinputlisting', 'tcbox', 'tcbincludegraphics']);

// ------------------------------------------------------------- lettura di un file

/** Salta gli spazi, ma non una riga vuota. */
function skipWs(t, i) {
  const m = /^[^\S\n]*(?:\n[^\S\n]*)?/.exec(t.slice(i, i + 400));
  return i + m[0].length;
}

// Oltre, una graffa rimasta aperta farebbe rileggere tutto il file a ogni comando.
const MAX_ARG = 5000;

/** Argomenti dopo un comando: fino a max gruppi {…}, con [..] <..> (e (..) se parens) in mezzo. */
function readArgs(t, i, max, parens) {
  const args = [];
  const opts = [];
  while (args.length < max) {
    const j = skipWs(t, i);
    let end = -1;
    if (t[j] === '{') {
      end = groupEnd(t, j, MAX_ARG);
      if (end > 0) args.push({ from: j + 1, to: end - 1 });
    } else if (t[j] === '[') {
      end = optEnd(t, j, MAX_ARG);
      if (end > 0) opts.push({ from: j + 1, to: end - 1 });
    } else if (t[j] === '<' || (parens && t[j] === '(')) {
      const m = /^(?:<[^<>\n]*>|\([^()\n]*\))/.exec(t.slice(j, j + 200));
      if (m) end = j + m[0].length;
    }
    if (end < 0) break;
    i = end;
  }
  return { args, opts };
}

/** Divide un intervallo alle virgole fuori dalle graffe. */
function commaParts(t, { from, to }) {
  const out = [];
  let start = from;
  let depth = 0;
  for (let i = from; i < to; i++) {
    if (t[i] === '\\') i++;
    else if (t[i] === '{') depth++;
    else if (t[i] === '}') depth--;
    else if (t[i] === ',' && depth === 0) { out.push({ from: start, to: i }); start = i + 1; }
  }
  out.push({ from: start, to });
  return out;
}

/** Toglie gli spazi ai bordi; null se vuoto, su più righe o interrotto da codice nascosto. */
function trimmed(t, { from, to }) {
  while (from < to && /\s/.test(t[from])) from++;
  while (to > from && /\s/.test(t[to - 1])) to--;
  const name = t.slice(from, to);
  return name && !/[\n\0]/.test(name) ? { name, from, to } : null;
}

function unquoted(t, r) {
  return r && /^"[^"]+"$/.test(r.name) ? trimmed(t, { from: r.from + 1, to: r.to - 1 }) : r;
}

/** Valori di label=… in un elenco di opzioni. */
function labelOptions(t, range) {
  const out = [];
  for (const part of commaParts(t, range)) {
    const m = /^(\s*label\s*=\s*)([^]*)$/.exec(t.slice(part.from, part.to));
    if (!m) continue;
    let r = trimmed(t, { from: part.from + m[1].length, to: part.to });
    if (r && /^\{[^{}]*\}$/.test(r.name)) r = trimmed(t, { from: r.from + 1, to: r.to - 1 });
    if (r && !/[\\{}()]/.test(r.name)) out.push({ type: 'label', ...r });
  }
  return out;
}

// \newcommand\figref[1]{…}: qui il comando viene definito, non usato.
const DEFINING = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand|(?:New|Renew|Provide|Declare)DocumentCommand|[gex]?def|let)\*?\s*\{?\s*$/;

/** Tutti i collegamenti in t: { type, name, from, to, command, … }. */
function scanCommands(t, aliases, loose) {
  const items = [];
  const re = /\\(?:([a-zA-Z@]+)\*?|[^])/g;
  let m;
  while ((m = re.exec(t))) {
    const command = m[1];
    if (!command) continue;
    const start = re.lastIndex;
    if (DEFINING.test(t.slice(Math.max(0, m.index - 40), m.index))) continue;
    if (command === 'begin') {
      const env = /^\s*\{([^{}\n]*)\}/.exec(t.slice(start, start + 100));
      if (!env) continue;
      const after = readArgs(t, start + env[0].length, 1);
      if (!NO_LABEL_ENV.test(env[1])) for (const o of after.opts) items.push(...labelOptions(t, o));
      if (env[1] === 'displaycquote' && after.args[0]) {
        const r = trimmed(t, after.args[0]);
        if (r) items.push({ type: 'cite', command, ...r });
      }
      continue;
    }
    const rules = rulesOf(command, aliases, loose);
    if (!rules && !LABEL_OPT_COMMANDS.has(command)) continue;
    const many = rules?.some((r) => r.step);
    const need = many ? Infinity : Math.max(1, ...(rules || []).map((r) => (r.type === 'import' ? 2 : (r.arg || 0) + 1)));
    const { args, opts } = readArgs(t, start, need, many);
    if (LABEL_OPT_COMMANDS.has(command)) for (const o of opts) items.push(...labelOptions(t, o));
    for (const r of rules || []) {
      if (r.type === 'import') {
        if (args.length < 2) continue;
        const dir = trimmed(t, args[0]) || { name: '', from: args[0].from, to: args[0].from };
        const file = trimmed(t, args[1]);
        if (!file) continue;
        const name = dir.name ? dir.name.replace(/\/+$/, '') + '/' + file.name : file.name;
        items.push({ type: 'path', spec: SPECS.tex, command, first: r.first, imports: true, ...file, name, dir, file });
        continue;
      }
      if (r.type === 'gpath') {
        for (let i = args[0]?.from; i < args[0]?.to; i++) {
          if (t[i] !== '{') continue;
          const end = groupEnd(t, i);
          const g = trimmed(t, { from: i + 1, to: end - 1 });
          if (g) items.push({ type: 'gpath', command, group: m.index, ...g });
          i = end - 1;
        }
        continue;
      }
      const ranges = r.opt ? opts.slice(0, 1) : r.step ? args.filter((_, k) => k >= r.arg && (k - r.arg) % r.step === 0) : args.slice(r.arg, r.arg + 1);
      for (const range of ranges) {
        for (const part of r.list ? commaParts(t, range) : [range]) {
          let item = trimmed(t, part);
          if (r.type === 'path') item = unquoted(t, item);
          if (item) items.push({ ...r, command, ...item });
        }
      }
    }
    // \documentclass[../main.tex]{subfiles}: l'opzione è il file principale.
    if (command === 'documentclass' && args[0] && opts[0] && t.slice(args[0].from, args[0].to).trim() === 'subfiles') {
      const r = trimmed(t, opts[0]);
      if (r) items.push({ type: 'path', spec: SPECS.tex, command: 'subfiles', first: 'from', inOpt: true, ...r });
    }
    // \input nome, senza graffe.
    if (command === 'input' && !args.length) {
      const u = /^\s+([^\s{}\\\0[\]%]+)/.exec(t.slice(start, start + 400));
      if (u) {
        const from = start + u[0].length - u[1].length;
        items.push({ type: 'path', spec: SPECS.tex, command, noSpace: true, name: u[1], from, to: start + u[0].length });
      }
    }
  }
  return items;
}

const BIB_LINKS = { crossref: 'cite', xref: 'cite', xdata: 'cite', related: 'cite', entryset: 'cite', ids: 'bibkey' };

/** Chiavi delle voci di un .bib e campi che citano altre voci. */
function scanBib(text) {
  const items = [];
  const re = /@\s*([a-zA-Z]+)\s*([{(])/g;
  let m;
  while ((m = re.exec(text))) {
    const start = re.lastIndex;
    const close = m[2] === '{' ? '}' : ')';
    const type = m[1].toLowerCase();
    const key = /^\s*([^\s,{}()=#"%\\]+)\s*(?=[,})])/.exec(text.slice(start, start + 500));
    const entry = !['comment', 'string', 'preamble'].includes(type);
    if (entry && !key) continue;
    // Se manca la graffa finale ci si ferma alla voce dopo.
    const next = /\n[^\S\n]*@\s*[a-zA-Z]+\s*[{(]\s*[^\s,{}()="]+\s*,/g;
    next.lastIndex = start;
    const limit = next.exec(text)?.index ?? text.length;
    if (key && entry) {
      const from = start + key[0].indexOf(key[1]);
      items.push({ type: 'bibkey', name: key[1], from, to: from + key[1].length });
    }
    let depth = 0;
    let i = start;
    for (; i < limit; i++) {
      const c = text[i];
      if (c === '\\') { i++; continue; }
      if (c === '{') { depth++; continue; }
      if (depth === 0 && c === close) break;
      if (c === '}') { depth--; continue; }
      if (depth || !entry || !/[a-z]/i.test(c) || !/[,\s]/.test(text[i - 1])) continue;
      const f = /^([a-z]+)\s*=\s*(?:\{([^{}]*)\}|"([^"{}]*)")/i.exec(text.slice(i, i + 4000));
      if (!f) continue;
      const kind = Object.hasOwn(BIB_LINKS, f[1].toLowerCase()) && BIB_LINKS[f[1].toLowerCase()];
      const to = i + f[0].length - 1;
      if (kind) {
        for (const part of commaParts(text, { from: to - (f[2] ?? f[3]).length, to })) {
          const r = trimmed(text, part);
          if (r) items.push({ type: kind, ...r });
        }
      }
      i = to;
    }
    re.lastIndex = Math.max(start, i);
  }
  for (const it of scanCommands(text)) if (it.type === 'cite' || it.type === 'ref') items.push(it);
  return items;
}

// ------------------------------------------------------- macro che avvolgono un comando

/**
 * \newcommand{\figref}[1]{Figura~\ref{#1}}: \figref{x} vale come \ref{x}. Solo se l'argomento
 * serve esclusivamente a quello: se viene anche stampato, rinominarlo cambierebbe il testo.
 */
function collectAliases(docs) {
  const out = new Map();
  const bodies = [];
  const add = (name, nargs, optional, body) => {
    if (rulesOf(name)) return;
    const items = scanCommands(body);
    const rules = [];
    for (let k = 1 + optional; k <= nargs; k++) {
      const uses = items.filter((it) => it.name === `#${k}` && it.type !== 'gpath' && !it.dir);
      if (!uses.length || body.split(`#${k}`).length - 1 !== uses.length) continue;
      const { type, spec, first, list, noSpace } = uses[0];
      if (uses.some((u) => u.type !== type || u.spec !== spec || u.first !== first)) continue;
      rules.push({ type, spec, first, list, noSpace, param: `#${k}`, arg: k - 1 - optional });
    }
    const value = rules.length ? rules : null;
    // Definita due volte in modo diverso: non ci si fida.
    out.set(name, out.has(name) && JSON.stringify(out.get(name)) !== JSON.stringify(value) ? null : value);
  };
  const re = /\\(?:(?:re)?newcommand|providecommand|DeclareRobustCommand)\*?\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\[(\d)\]\s*|\\(?:New|Renew|Provide|Declare)DocumentCommand\s*\{?\s*\\([a-zA-Z@]+)\s*\}?\s*\{([\sm]*)\}\s*|\\[gex]?def\s*\\([a-zA-Z@]+)((?:#\d)+)\s*/g;
  for (const d of docs) {
    const t = d.live;
    for (const m of t.matchAll(re)) {
      let i = m.index + m[0].length;
      let optional = 0;
      if (m[1] && t[i] === '[') {
        optional = 1;
        i = optEnd(t, i);
        if (i < 0) continue;
        i = skipWs(t, i);
      }
      const end = t[i] === '{' ? groupEnd(t, i) : -1;
      if (end < 0) continue;
      const nargs = m[1] ? Number(m[2]) : m[3] ? m[4].replace(/\s/g, '').length : m[6].length / 2;
      const name = m[1] || m[3] || m[5];
      add(name, nargs, optional, t.slice(i + 1, end - 1));
      bodies.push({ d, name, from: i, to: end });
    }
  }
  // Lì dentro #1 non è un punto dubbio: si guardano gli usi della macro.
  for (const b of bodies) if (out.get(b.name)) (b.d.wrappers ||= []).push({ ...b, params: out.get(b.name).map((r) => r.param) });
  return out;
}

const isBib = (file) => /\.bib$/i.test(file || '');

/** Legge tutti i sorgenti: Map file → { text, live, items }, con riga e colonna su richiesta. */
function readSources(sources, loose = false) {
  const entries = [...sources].filter(([, t]) => typeof t === 'string');
  const envs = new Set(VERBATIM_ENVS);
  for (const [file, t] of entries) {
    if (isBib(file)) continue;
    for (const m of t.matchAll(/\\(?:lstnewenvironment|DefineVerbatimEnvironment|newtcblisting|DeclareTCBListing)\s*(?:\[[^\]\n]*\])?\s*\{([^{}\n]+)\}/g)) envs.add(m[1]);
  }
  const out = new Map();
  for (const [file, text] of entries) {
    const v = isBib(file) ? { live: '', comments: '' } : split(text, envs);
    if (v.comments) v.comments = split(v.comments, envs, false).live;
    out.set(file, { text, ...v });
  }
  const aliases = collectAliases([...out.values()]);
  for (const [file, d] of out) {
    if (isBib(file)) {
      d.items = scanBib(d.text);
    } else {
      const commented = scanCommands(d.comments, aliases, loose);
      for (const m of d.comments.matchAll(/^(\s*!\s*TeX\s+root\s*=\s*)(\S[^\n]*)$/gim)) {
        const from = m.index + m[1].length;
        const r = trimmed(d.comments, { from, to: from + m[2].length });
        if (r) commented.push({ type: 'path', spec: SPECS.tex, command: 'root', first: 'from', ...r });
      }
      d.items = [...scanCommands(d.live, aliases, loose), ...commented.map((it) => ({ ...it, commented: true }))];
    }
    d.items.sort((a, b) => a.from - b.from);
  }
  return out;
}

/** pos → { line, column } da 1. */
function locator(text) {
  const starts = [0];
  for (let i = text.indexOf('\n'); i >= 0; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  return (pos) => {
    let lo = 0;
    let hi = starts.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (starts[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return { line: lo + 1, column: pos - starts[lo] + 1, start: starts[lo] };
  };
}

/** Raccoglie le modifiche e i punti dubbi di un file (name: il nome da mettere nei risultati). */
function collector(name, text, edits, unsure) {
  const at = locator(text);
  const seen = new Set();
  return {
    edit({ from, to }, newText) {
      const oldText = text.slice(from, to);
      if (oldText === newText) return;
      const { line, column } = at(from);
      edits.push({ file: name, line, column, oldText, newText });
    },
    doubt(pos) {
      const { line, start } = at(pos);
      if (seen.has(line)) return;
      seen.add(line);
      const nl = text.indexOf('\n', start);
      unsure.push({ file: name, line, text: text.slice(start, nl < 0 ? undefined : nl).trim().slice(0, 160) });
    },
  };
}

const byPlace = (a, b) => (a.file === b.file ? a.line - b.line || (a.column || 0) - (b.column || 0) : a.file < b.file ? -1 : 1);

// ------------------------------------------------------------- simboli e definizioni

/**
 * Simbolo sotto il cursore: { kind, name, from, to, command } o null. file serve per riconoscere i
 * .bib; sources (facoltativo) per le macro definite in altri file. Con \import name è cartella + file.
 */
export function symbolAt(text, pos, file = '', sources = new Map()) {
  const doc = readSources(new Map([...sources, [file, text]]), true).get(file);
  const inside = (r) => r && r.from <= pos && pos <= r.to;
  const it = doc.items.find((x) => x.type !== 'gpath' && (inside(x) || inside(x.dir)));
  if (!it || hasMacro(it.name) || it.spec?.hidden) return null;
  const { from, to } = inside(it.dir) ? it.dir : it;
  return { kind: it.type === 'path' ? it.spec.kind : it.type, name: it.name, from, to, command: it.command || '' };
}

/** File del progetto prima o dopo lo spostamento, con quello che serve a risolvere i percorsi. */
function makeWorld(paths, mainFile, gps, imported) {
  const exact = new Set(paths);
  const lower = new Map(); // Windows non distingue maiuscole e minuscole
  for (const p of exact) lower.set(p.toLowerCase(), lower.has(p.toLowerCase()) ? null : p);
  return {
    gps, imported,
    known: new Map(), // percorsi già risolti
    mainDir: dirOf(mainFile || ''),
    has: (p) => (exact.has(p) ? p : lower.get(p.toLowerCase()) || null),
  };
}

function worldOf(docs, paths, mainFile) {
  const all = [...new Set([...paths, ...docs.keys()])];
  const mainDir = dirOf(mainFile || '');
  const gps = [];
  for (const [file, d] of docs) {
    for (const it of d.items) {
      if (it.type !== 'gpath' || it.commented || hasMacro(it.name) || isAbsolute(it.name)) continue;
      const dir = join(mainDir, it.name);
      if (dir !== null) gps.push({ dir, group: file + ':' + it.group });
    }
  }
  const world = makeWorld(all, mainFile, gps, new Set());
  // Dentro un file aperto con \import o \subfile i percorsi partono anche dalla sua cartella.
  for (const [file, d] of docs) {
    for (const it of d.items) {
      if (it.imports && !it.commented) for (const t of resolve(it, file, world)?.targets || []) world.imported.add(dirOf(t));
    }
  }
  world.known.clear(); // imported cambia i casi dubbi
  return { all, world };
}

/**
 * File indicato da un percorso scritto in from: { targets, alts, base, omitted } o null. Come LaTeX, si
 * parte dalla cartella del file principale, poi \graphicspath; come ripiego la cartella di from e la
 * radice del progetto (vedi resolveTarget in texanalysis.js). targets ha più file se l'estensione
 * è omessa e ce ne sono diversi; alts sono i file che LaTeX potrebbe prendere al loro posto.
 */
function resolve(it, from, w) {
  const { name, spec, first, imports } = it;
  if (!name || hasMacro(name) || isAbsolute(name) || name.endsWith('/')) return null;
  const key = [spec.id, first, !!imports, dirOf(from), name].join('|');
  if (!w.known.has(key)) w.known.set(key, search(it, from, w));
  return w.known.get(key);
}

function search({ name, spec, first, imports }, from, w) {
  const here = { kind: 'from', dir: dirOf(from) };
  const main = { kind: 'main', dir: w.mainDir };
  const root = { kind: 'root', dir: '' };
  const gps = spec.gp ? w.gps.map((g, index) => ({ kind: 'gp', index, ...g })) : [];
  const hits = [];
  for (const base of first === 'from' ? [here, main, root] : [main, ...gps, here, root]) {
    const p = join(base.dir, name);
    if (!p) continue;
    for (const exts of spec.exts(name)) {
      const found = new Map();
      for (const ext of exts) {
        const f = w.has(p + ext);
        if (f && !found.has(f)) found.set(f, ext);
      }
      if (found.size) { hits.push({ base, found }); break; }
    }
  }
  if (!hits.length) return null;
  const hit = hits[0];
  const omitted = [...hit.found.values()][0] !== '';
  // \subimport parte dalla cartella del file solo se anche lui è stato importato, altrimenti dal
  // principale; subfiles e !TEX root sempre dalla propria.
  const own = first === 'from' && !imports;
  const imported = w.imported.has(here.dir);
  const alts = new Set();
  for (const h of hits.slice(1)) {
    const doubtful = (h.base.kind === 'from' && imported)
      || (h.base.kind === 'main' && imports && !imported)
      || (h.base.kind === 'gp' && hit.base.kind === 'gp' && h.base.group !== hit.base.group)
      || (h.base.kind === 'gp' && omitted && [...h.found.values()].some((e) => ![...hit.found.values()].includes(e)));
    if (doubtful) for (const f of h.found.keys()) if (!hit.found.has(f)) alts.add(f);
  }
  const strong = { main: !own, gp: true, from: own || imported, root: false }[hit.base.kind];
  return { targets: [...hit.found.keys()], alts: [...alts], base: hit.base, omitted, strong };
}

const NAMESPACE = { label: 'label', ref: 'label', cite: 'bibkey', bibkey: 'bibkey' };

/** Dove è definito il simbolo: { file, line, column, length }, { file } per i file, o null. */
export function findDefinition(symbol, { sources = new Map(), paths = [], mainFile = '', file = '' } = {}) {
  if (!symbol) return null;
  const docs = readSources(sources);
  const def = NAMESPACE[symbol.kind];
  if (def) {
    // I .bib prima dei \bibitem; a parità, il file aperto prima degli altri.
    const order = [...docs.keys()].sort((a, b) => isBib(b) - isBib(a) || (b === file) - (a === file));
    for (const f of order) {
      const d = docs.get(f);
      const it = d.items.find((x) => x.type === def && x.name === symbol.name && !x.commented);
      if (!it) continue;
      const { line, column } = locator(d.text)(it.from);
      return { file: f, line, column, length: symbol.name.length };
    }
    return null;
  }
  const known = RULES.get(symbol.command)?.[0] || {};
  const spec = known.spec || KIND_SPEC[symbol.kind];
  if (!spec) return null;
  const first = ['root', 'subfiles'].includes(symbol.command) ? 'from' : known.first;
  const r = resolve({ name: symbol.name, spec, first }, file, worldOf(docs, paths, mainFile).world);
  return r ? { file: r.targets[0] } : null;
}

/** null se il nome va bene, altrimenti il motivo. */
export function validName(kind, name) {
  const s = typeof name === 'string' ? name : '';
  if (!s.trim()) return 'Scrivi un nome.';
  if (s !== s.trim()) return 'Il nome non può iniziare o finire con uno spazio.';
  if (/[\0-\x1f\x7f]/.test(s)) return 'Il nome deve stare su una riga sola.';
  const key = NAMESPACE[kind] === 'bibkey';
  if (key && /\s/.test(s)) return 'Una chiave non può contenere spazi.';
  const bad = (key ? /[\\{}%#,~^$&"[\]='()<>@]/ : NAMESPACE[kind] ? /[\\{}%#,~^$&"[\]=<>]/ : /[\\{}%#~^$&"/:*?<>|]/).exec(s);
  if (bad) return `Il nome non può contenere il carattere ${bad[0]}`;
  if (!NAMESPACE[kind] && /\.$/.test(s)) return 'Il nome non può finire con un punto.';
  return null;
}

// Comandi con del testo o un nome d'altro tipo: un argomento uguale al nome cercato non è un collegamento.
const TEXT_COMMANDS = new Set(('begin end texttt textbf textit textsc textrm textsf emph underline text mbox url nolinkurl path '
  + 'section subsection subsubsection paragraph chapter part caption title author date footnote index newcommand '
  + 'renewcommand usetheme usetikzlibrary pagestyle color textcolor hypertarget item gls newtheorem hyperref href').split(' '));

/** Percorre {valore} e chiave=valore non riconosciuti come collegamenti. */
function looseTokens(doc, visit) {
  let k = 0;
  const known = doc.items.flatMap((it) => (it.dir ? [it.dir, it] : [it])).filter((it) => !it.commented);
  for (const m of doc.live.matchAll(/\{(?=([^{}\n\0]+)\})|=(?=(\s*[^\s,{}[\]=\0]+)\s*[,\]}])/g)) {
    const r = trimmed(doc.live, { from: m.index + 1, to: m.index + 1 + (m[1] ?? m[2]).length });
    if (!r) continue;
    while (k < known.length && known[k].to < r.from) k++;
    if (known.slice(k, k + 3).some((it) => it.from <= r.to && it.to >= r.from)) continue;
    const before = /\\([a-zA-Z@]+)\*?\s*(?:\[[^\][\n]*\])?\s*$/.exec(doc.live.slice(Math.max(0, m.index - 120), m.index));
    if (m[1] && before && TEXT_COMMANDS.has(before[1])) continue;
    visit(r);
  }
}

/** Espressione per un nome con macro o #1 in mezzo; null se non c'è niente di fisso. */
function macroPattern(name) {
  const parts = name.replace(/\\(?:detokenize|string|subfix|unexpanded)(?![a-zA-Z@])\s*/g, '').replace(/[{}]/g, '')
    .split(/\\[a-zA-Z@]+\*?\s*|\\[^]|#+\d?/);
  return { source: parts.map(escapeRe).join('.*'), fixed: parts.some((p) => /[\p{L}\p{N}]/u.test(p)) };
}

/**
 * Rinomina un'etichetta o una chiave in tutto il progetto: { edits, conflict, missing, unsure }.
 * conflict: il nome nuovo c'è già; missing: la definizione non è nei sorgenti. In entrambi i casi, e con
 * un nome non valido (error), edits è vuoto. unsure: punti che usano il nome ma non si sa come.
 */
export function renameSymbolEdits(symbol, newName, { sources = new Map() } = {}) {
  const none = { edits: [], conflict: false, missing: false, unsure: [] };
  const def = NAMESPACE[symbol?.kind];
  if (!def || newName === symbol.name) return none;
  const error = validName(symbol.kind, newName);
  if (error) return { ...none, error };
  const old = symbol.name;
  const docs = readSources(sources);
  const live = [...docs.values()].flatMap((d) => d.items).filter((it) => it.type === def && !it.commented);
  // BibTeX considera uguali le chiavi che cambiano solo per le maiuscole.
  const clash = def === 'bibkey'
    ? live.some((it) => it.name !== old && it.name.toLowerCase() === newName.toLowerCase())
    : live.some((it) => it.name === newName);
  if (clash) return { ...none, conflict: true };
  if (!live.some((it) => it.name === old)) return { ...none, missing: true };

  const edits = [];
  const unsure = [];
  for (const [file, d] of docs) {
    const c = collector(file, d.text, edits, unsure);
    for (const it of d.items) {
      if (NAMESPACE[it.type] !== def) continue;
      if (it.name === old) {
        c.edit(it, newName);
      } else if (def === 'bibkey' && !it.commented && it.name.toLowerCase() === old.toLowerCase()) {
        c.doubt(it.from); // per BibTeX è la stessa voce, per biber no
      } else if (!it.commented && hasMacro(it.name)) {
        const { source, fixed } = macroPattern(it.name);
        if (fixed && new RegExp(`^${source}$`).test(old)) c.doubt(it.from);
      }
    }
    looseTokens(d, (r) => { if (r.name.replace(/\s*<[^<>]*>$/, '') === old) c.doubt(r.from); }); // \hyperlink{diapositiva<2>}
  }
  return { edits: edits.sort(byPlace), conflict: false, missing: false, unsure: unsure.sort(byPlace) };
}

// ------------------------------------------------------------- spostamento di file

const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x));

/** Il percorso contiene qualcosa che LaTeX, in quel punto, potrebbe non leggere? */
function unsafePath(t, it) {
  return /[\\{}%#~^$&"]|\s{2}|^\s|\s$|[^\S ]/.test(t)
    || (/ /.test(t) && (it.noSpace || it.spec?.noSpace))
    || (/,/.test(t) && it.list)
    || (/[[\]]/.test(t) && it.inOpt);
}

/** Mantiene «./» all'inizio, se c'era e ha ancora senso. */
const keepDot = (old, t) => (/^\.\//.test(old) && !/^\.\.(?:\/|$)/.test(t) ? './' + t : t);

/** Percorsi da provare per arrivare ai file want dopo lo spostamento, dal preferito. */
function* spellings(it, r, want, after, from) {
  const main = after.mainDir;
  const dirs = { main: [main], gp: [after.gps[r.base.index]?.dir, main], from: [dirOf(from), main], root: ['', main] }[r.base.kind];
  for (const dir of dirs) {
    if (dir === undefined) continue;
    const rels = want.map((p) => relPath(dir, p));
    if (r.base.kind === 'gp' && dir !== main && rels[0].startsWith('../')) continue;
    const stems = new Set(rels.map(stemOf));
    // Un punto nel nome di un'immagine senza estensione la confonderebbe: meglio scriverla.
    const dotted = it.spec.gp && rels.length === 1 && /\.[^/]*$/.test(stemOf(rels[0]).replace(/^(?:\.\.\/)+/, ''))
      && !/\.[^./]*$/.test(it.name);
    if (r.omitted && stems.size === 1 && !dotted) yield keepDot(it.name, [...stems][0]);
    if (rels.length === 1) yield keepDot(it.name, rels[0]);
  }
}

/** Argomenti nuovi di \import{cartella/}{file}: { dir, file } da provare. */
function* importSpellings(it, r, want, after, from, moved) {
  const baseOf = (w, f) => ({ main: w.mainDir, from: dirOf(f), root: '' })[r.base.kind];
  const base = baseOf(after, from);
  const forms = (rel) => (r.omitted ? [stemOf(rel), rel] : [rel]);
  if (!it.dir.name) {
    for (const f of forms(relPath(base, want[0]))) yield { dir: '', file: keepDot(it.file.name, f) };
    return;
  }
  const slash = /\/$/.test(it.dir.name) ? '/' : '';
  const old = join(r.base.dir, it.dir.name);
  for (const dir of [old === null ? null : moved(old), dirOf(want[0])]) {
    if (dir === null) continue;
    const inner = relPath(dir, want[0]);
    if (inner.startsWith('../') && !it.file.name.startsWith('../')) continue;
    const d = relPath(base, dir);
    for (const f of forms(inner)) yield { dir: d ? keepDot(it.dir.name, d) + slash : './', file: keepDot(it.file.name, f) };
  }
}

/**
 * Modifiche ai percorsi scritti nei sorgenti per spostare o rinominare un file o una cartella:
 * { edits, unsure: [{ file, line, text }] }. sources, paths e mainFile sono quelli di PRIMA dello
 * spostamento; i file nei risultati hanno già il percorso di DOPO. unsure (text: la riga) sono i
 * punti non toccati che lo spostamento può rompere.
 */
export function renameFileEdits(oldRel, newRel, { sources = new Map(), paths = [], mainFile = '' } = {}) {
  const edits = [];
  const unsure = [];
  const src = cleanRel(oldRel);
  const dst = cleanRel(newRel);
  if (!src || !dst || src === dst || dst.startsWith(src + '/')) return { edits, unsure };
  const moved = (p) => (p === src ? dst : p.startsWith(src + '/') ? dst + p.slice(src.length) : p);

  const docs = readSources(sources);
  const { all, world: before } = worldOf(docs, paths, mainFile);
  const after = makeWorld(all.map(moved), moved(mainFile || ''), before.gps.map((g) => ({ ...g, dir: moved(g.dir) })), new Set([...before.imported].map(moved)));
  for (const d of [...before.imported]) if (all.some((p) => p === src && dirOf(p) === d)) after.imported.add(dirOf(dst));
  const gone = all.filter((p) => moved(p) !== p);
  // cap1 → Cap1: su Windows il vecchio nome funziona ancora, altrove no.
  const caseOnly = src.toLowerCase() === dst.toLowerCase();
  // Spostato da solo, il file principale cambia la partenza di tutti i percorsi: si segnala e basta.
  const mainAlone = src === mainFile && dirOf(src) !== dirOf(dst);

  for (const [file, d] of docs) {
    if (isBib(file)) continue;
    const from = moved(file);
    const c = collector(from, d.text, edits, unsure);
    const doubt = (it) => { if (!it.commented) c.doubt(it.from); };
    const edit = (it, range, text) => (mainAlone ? doubt(it) : c.edit(range, text));

    for (const it of d.items) {
      if (it.type === 'gpath') {
        if (hasMacro(it.name)) {
          const re = new RegExp(`^${macroPattern(it.name.replace(/\/+$/, '')).source}$`);
          if (gone.some((p) => re.test(relPath(before.mainDir, dirOf(p))))) doubt(it);
          continue;
        }
        const dir = isAbsolute(it.name) ? null : join(before.mainDir, it.name);
        if (dir === null) continue;
        const text = relPath(after.mainDir, moved(dir));
        if (text === relPath(before.mainDir, dir)) continue;
        const full = text ? keepDot(it.name, text) + (/\/$/.test(it.name) ? '/' : '') : './';
        if (unsafePath(full, it)) doubt(it); else edit(it, it, full);
        continue;
      }
      if (it.type !== 'path') continue;
      if (hasMacro(it.name)) {
        const wrapped = d.wrappers?.some((b) => b.from < it.from && it.to < b.to && b.params.includes(it.name));
        if (!it.commented && !wrapped && mayMatch(it, file, gone, before)) c.doubt(it.from);
        continue;
      }

      const r = resolve(it, file, before);
      const now = resolve(it, from, after);
      if (!r) {
        // Non si sa dove porta, ma il nome è quello di un file spostato (percorso assoluto, TEXINPUTS…).
        if (!now?.strong && gone.some((p) => looksLike(it, p))) doubt(it);
        continue;
      }
      const want = r.targets.map(moved);
      const alts = r.alts.map(moved);
      const good = (x) => x && sameSet(x.targets, want) && sameSet(x.alts, alts) && (x.strong || x.base.kind === r.base.kind);
      if (good(now) && !(caseOnly && !sameSet(want, r.targets))) continue;
      if (r.alts.length) { doubt(it); continue; }

      if (it.dir) {
        const pick = [...importSpellings(it, r, want, after, from, moved)]
          .find((s) => good(resolve({ ...it, name: s.dir ? s.dir.replace(/\/+$/, '') + '/' + s.file : s.file }, from, after)));
        if (!pick || unsafePath(pick.dir, it) || unsafePath(pick.file, it)) { doubt(it); continue; }
        edit(it, it.dir, pick.dir);
        edit(it, it.file, pick.file);
        continue;
      }
      const pick = [...spellings(it, r, want, after, from)].find((s) => good(resolve({ ...it, name: s }, from, after)));
      if (!pick || unsafePath(pick, it)) doubt(it); else edit(it, it, pick);
    }

    // Percorsi in comandi che non si conoscono (\miaimmagine{img/a.png}, inputpath=codice/…).
    looseTokens(d, (r) => {
      if (!/[/.]/.test(r.name) || hasMacro(r.name) || isAbsolute(r.name)) return;
      const old = lookup(r.name, file, before, all);
      if (old && lookup(r.name, from, after, all.map(moved)) !== moved(old)) c.doubt(r.from);
    });
  }
  return { edits: edits.sort(byPlace), unsure: unsure.sort(byPlace) };
}

/** Un percorso con macro può indicare uno dei file spostati? */
function mayMatch(it, from, gone, w) {
  const { source, fixed } = macroPattern(it.name);
  // Un argomento da solo (\input{#1}) può essere qualunque file del tipo giusto.
  const type = { image: /\.(?:pdf|png|jpe?g|eps|ps|svg|gif|bmp|tiff?|webp)$/i, bibfile: /\.bib$/i, input: /\.(?:tex|ltx|tikz|pgf|pdf_tex)$/i }[it.spec.kind];
  const re = new RegExp(`^(?:\\./)?${source}$`, 'i');
  const dirs = new Set([w.mainDir, dirOf(from), '', ...(it.spec.gp ? w.gps.map((g) => g.dir) : [])]);
  return gone.some((p) => {
    if (!fixed) return type.test(p);
    return [...dirs].some((dir) => {
      const rel = relPath(dir, p);
      return re.test(rel) || (it.spec.exts('').flat().includes((/\.[^./]+$/.exec(p)?.[0] || '').toLowerCase()) && re.test(stemOf(rel)));
    });
  });
}

/** p finisce con il percorso scritto (o viceversa, per i percorsi assoluti)? */
function looksLike(it, p) {
  if (/^[a-z]{2,}:\/\//i.test(it.name)) return false;
  const t = it.name.replace(/^(?:\.{1,2}\/)+/, '').toLowerCase();
  if (!t) return false;
  const implicit = it.spec.exts(t).flat().includes((/\.[^./]+$/.exec(p)?.[0] || '').toLowerCase());
  return [p, implicit ? stemOf(p) : p].map((x) => x.toLowerCase()).some((x) => ('/' + x).endsWith('/' + t) || t.endsWith('/' + x));
}

/** File o cartella del progetto a cui porta un percorso in un comando sconosciuto, o null. */
function lookup(name, from, w, all) {
  for (const dir of [w.mainDir, ...w.gps.map((g) => g.dir), dirOf(from), '']) {
    const p = join(dir, name);
    if (!p) continue;
    if (w.has(p)) return p;
    if (/\//.test(name)) {
      if (all.some((x) => x.startsWith(p + '/'))) return p;
      const f = all.find((x) => stemOf(x) === p);
      if (f) return p;
    }
  }
  return null;
}
