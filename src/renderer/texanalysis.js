// Pure LaTeX project analysis: document file order, outline, word count.
// No DOM, no Node APIs. `files` is a Map<path, string> with '/'-separated paths.

// ---------------------------------------------------------------- helpers

function toMap(files) {
  if (files instanceof Map) return files;
  return new Map(Object.entries(files || {}));
}

function normPath(p) {
  const out = [];
  for (const part of String(p).replace(/\\/g, '/').split('/')) {
    if (part === '' || part === '.') continue;
    if (part === '..') out.pop();
    else out.push(part);
  }
  return out.join('/');
}

function dirOf(p) {
  const i = p.lastIndexOf('/');
  return i < 0 ? '' : p.slice(0, i);
}

function joinPath(a, b) {
  return normPath(a ? a + '/' + b : b);
}

/** Remove comments (unescaped %) keeping line structure. */
export function stripComments(text) {
  const lines = String(text).replace(/\r\n?/g, '\n').split('\n');
  for (let k = 0; k < lines.length; k++) {
    const l = lines[k];
    let idx = l.indexOf('%');
    while (idx >= 0) {
      let bs = 0;
      for (let b = idx - 1; b >= 0 && l[b] === '\\'; b--) bs++;
      if (bs % 2 === 0) break;
      idx = l.indexOf('%', idx + 1);
    }
    if (idx >= 0) lines[k] = l.slice(0, idx);
  }
  return lines.join('\n');
}

/** text[i] === '{' -> index just after the matching '}' (text.length if unbalanced). */
function groupEnd(t, i) {
  let depth = 0;
  for (let j = i; j < t.length; j++) {
    const c = t[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') depth++;
    else if (c === '}') { depth--; if (depth === 0) return j + 1; }
  }
  return t.length;
}

/** text[i] === '[' -> index just after the matching ']' (brace-aware). */
function optEnd(t, i) {
  let depth = 0;
  for (let j = i + 1; j < t.length; j++) {
    const c = t[j];
    if (c === '\\') { j++; continue; }
    if (c === '{') depth++;
    else if (c === '}') depth--;
    else if (c === ']' && depth <= 0) return j + 1;
  }
  return t.length;
}

function skipWs(t, i) {
  while (i < t.length && /\s/.test(t[i])) i++;
  return i;
}

// ------------------------------------------------------- file resolution

const INCLUDE_RE =
  /\\(input|include|subfile)\s*\{([^{}]*)\}|\\(import|subimport)\*?\s*\{([^{}]*)\}\s*\{([^{}]*)\}|\\input\s+([^\s{}\\]+)/g;

function resolveTarget(files, fromFile, m) {
  const fromDir = dirOf(fromFile);
  const variants = (t) => {
    t = t.trim();
    if (!t) return [];
    return /\.tex$/i.test(t) ? [t] : [t + '.tex', t];
  };
  let cands = [];
  if (m[3]) {
    const full = (m[4] || '').trim().replace(/\/+$/, '') + '/' + (m[5] || '').trim();
    const bases = m[3] === 'subimport' ? [fromDir, ''] : ['', fromDir];
    for (const b of bases) for (const v of variants(full)) cands.push(joinPath(b, v));
  } else {
    const t = m[2] !== undefined ? m[2] : m[6];
    for (const b of ['', fromDir]) for (const v of variants(t || '')) cands.push(joinPath(b, v));
  }
  return cands.find((c) => files.has(c)) || null;
}

/**
 * Expand the document in reading order.
 * Returns { order: string[], pieces: [{file, start, end}], texts: Map<file, stripped text> }.
 * Each piece is a slice of a file's stripped text between two include commands.
 */
function expand(filesIn, mainFile) {
  const files = toMap(filesIn);
  const texts = new Map();
  const getText = (f) => {
    if (!texts.has(f)) texts.set(f, stripComments(files.get(f) || ''));
    return texts.get(f);
  };
  const order = [];
  const pieces = [];
  const main = mainFile ? normPath(mainFile) : '';

  if (main && files.has(main)) {
    const seen = new Set();
    const visit = (file, stack) => {
      if (!seen.has(file)) { seen.add(file); order.push(file); }
      const text = getText(file);
      const re = new RegExp(INCLUDE_RE.source, 'g');
      let pos = 0;
      let m;
      while ((m = re.exec(text))) {
        const target = resolveTarget(files, file, m);
        if (!target || stack.has(target) || target === file) continue;
        pieces.push({ file, start: pos, end: m.index });
        pos = m.index + m[0].length;
        const next = new Set(stack);
        next.add(target);
        visit(target, next);
      }
      pieces.push({ file, start: pos, end: text.length });
    };
    visit(main, new Set([main]));
  } else {
    const all = [...files.keys()].filter((k) => /\.tex$/i.test(k)).sort();
    for (const f of all) {
      order.push(f);
      pieces.push({ file: f, start: 0, end: getText(f).length });
    }
  }
  return { order, pieces, texts };
}

export function resolveDocumentFiles(files, mainFile) {
  return expand(files, mainFile).order;
}

// --------------------------------------------------------------- outline

const SECTION_KINDS = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph'];
const TITLE_DROP = new Set([
  'label', 'footnote', 'thanks', 'index', 'cite', 'citep', 'citet', 'ref', 'pageref', 'eqref',
  'vspace', 'hspace',
]);
const TITLE_NAMES = { LaTeX: 'LaTeX', TeX: 'TeX', LaTeXe: 'LaTeX2e' };

function cleanTitle(raw) {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    const c = raw[i];
    if (c === '$') {
      let j = i + 1;
      while (j < raw.length && !(raw[j] === '$' && raw[j - 1] !== '\\')) j++;
      out += raw.slice(i, Math.min(j + 1, raw.length));
      i = j + 1;
      continue;
    }
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+)\*?/.exec(raw.slice(i, i + 40));
      if (m) {
        const name = m[1];
        i += m[0].length;
        if (TITLE_DROP.has(name)) {
          while (raw[i] === '[') i = optEnd(raw, i);
          const k = skipWs(raw, i);
          if (raw[k] === '{') i = groupEnd(raw, k);
        } else if (name === 'texorpdfstring') {
          let k = skipWs(raw, i);
          if (raw[k] === '{') k = groupEnd(raw, k);
          k = skipWs(raw, k);
          if (raw[k] === '{') {
            const e = groupEnd(raw, k);
            out += cleanTitle(raw.slice(k + 1, e - 1));
            i = e;
          } else i = k;
        } else if (TITLE_NAMES[name]) {
          out += TITLE_NAMES[name];
        } else {
          out += ' ';
        }
        continue;
      }
      const n = raw[i + 1];
      if (n && '%&$#_{}'.includes(n)) out += n;
      else out += ' ';
      i += 2;
      continue;
    }
    if (c === '{' || c === '}') { i++; continue; }
    out += c === '~' ? ' ' : c;
    i++;
  }
  return out.replace(/\s+/g, ' ').trim();
}

export function buildOutline(filesIn, mainFile) {
  const { pieces, texts } = expand(filesIn, mainFile);
  const lineStarts = new Map();
  const lineOf = (file, pos) => {
    let ls = lineStarts.get(file);
    if (!ls) {
      ls = [0];
      const t = texts.get(file);
      for (let k = 0; k < t.length; k++) if (t[k] === '\n') ls.push(k + 1);
      lineStarts.set(file, ls);
    }
    let lo = 0;
    let hi = ls.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if (ls[mid] <= pos) lo = mid; else hi = mid - 1;
    }
    return lo + 1;
  };

  const roots = [];
  const stack = []; // open nodes
  for (const p of pieces) {
    const text = texts.get(p.file);
    const re = /\\(part|chapter|section|subsection|subsubsection|paragraph)(\*?)(?![a-zA-Z@])/g;
    re.lastIndex = p.start;
    let m;
    while ((m = re.exec(text)) && m.index < p.end) {
      if (m.index > 0 && text[m.index - 1] === '\\') continue;
      let j = m.index + m[0].length;
      j = skipWs(text, j);
      if (text[j] === '[') j = skipWs(text, optEnd(text, j));
      if (text[j] !== '{') continue;
      const e = groupEnd(text, j);
      const rawTitle = text.slice(j + 1, e - 1);
      if (rawTitle.includes('#')) continue; // macro definition body
      const level = SECTION_KINDS.indexOf(m[1]);
      const node = {
        level,
        kind: m[1],
        title: cleanTitle(rawTitle),
        file: p.file,
        line: lineOf(p.file, m.index),
        starred: m[2] === '*',
        children: [],
      };
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop();
      if (stack.length) stack[stack.length - 1].children.push(node);
      else roots.push(node);
      stack.push(node);
      re.lastIndex = e;
    }
  }
  return roots;
}

// ------------------------------------------------------------ word count

const DISPLAY_ENVS = new Set([
  'equation', 'align', 'gather', 'multline', 'flalign', 'eqnarray', 'displaymath', 'alignat', 'dmath',
]);
const SKIP_ENVS = new Set([
  'verbatim', 'Verbatim', 'lstlisting', 'minted', 'tikzpicture', 'thebibliography', 'comment',
  'filecontents', 'pgfpicture',
]);
const ENV_ARGS = {
  tabular: 1, array: 1, longtable: 1, tabularx: 2, tabulary: 2, minipage: 1, multicols: 1,
  tabu: 1, figure: 0, table: 0, wrapfigure: 2, wraptable: 2,
};
const HEADER_CMDS = new Set([
  'part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph', 'subparagraph', 'title',
]);
const ACCENT_CMDS = new Set(['c', 'v', 'u', 'H', 'k', 'r', 't', 'b', 'd']);
const IGNORE_ARGS = {};
for (const n of [
  'label', 'ref', 'eqref', 'pageref', 'autoref', 'cref', 'Cref', 'nameref', 'vref', 'cite', 'citep',
  'citet', 'citealp', 'citeauthor', 'citeyear', 'parencite', 'textcite', 'autocite', 'footcite',
  'nocite', 'usepackage', 'RequirePackage', 'documentclass', 'includegraphics', 'input', 'include',
  'subfile', 'bibliography', 'bibliographystyle', 'addbibresource', 'url', 'graphicspath',
  'pagestyle', 'thispagestyle', 'hypersetup', 'vspace', 'hspace', 'usetikzlibrary', 'color',
  'textcolor', 'colorbox', 'geometry', 'bibitem', 'index', 'includepdf', 'lstinputlisting',
  'tikzset', 'captionsetup', 'author', 'date', 'href', 'pagecolor', 'linespread', 'renewcommand*',
]) IGNORE_ARGS[n] = 1;
for (const n of [
  'import', 'subimport', 'setcounter', 'addtocounter', 'setlength', 'addtolength', 'newtheorem',
  'DeclareMathOperator', 'newcolumntype', 'numberwithin', 'fontsize',
]) IGNORE_ARGS[n] = 2;
IGNORE_ARGS.definecolor = 3;
IGNORE_ARGS.newenvironment = 3;
IGNORE_ARGS.renewenvironment = 3;
const DEF_CMDS = new Set([
  'newcommand', 'renewcommand', 'providecommand', 'DeclareRobustCommand', 'def', 'gdef', 'edef',
  'let',
]);

function bsearchFile(ranges, pos) {
  let lo = 0;
  let hi = ranges.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (ranges[mid].start <= pos) lo = mid; else hi = mid - 1;
  }
  return ranges[lo].file;
}

export function wordCount(filesIn, mainFile) {
  const { order, pieces, texts } = expand(filesIn, mainFile);
  const r = {
    words: 0, headers: 0, captions: 0, inlineMath: 0, displayMath: 0, figures: 0, tables: 0,
    perFile: {},
  };
  for (const f of order) r.perFile[f] = 0;
  if (!pieces.length) return r;

  // Concatenate pieces; remember which file each range belongs to.
  let full = '';
  const ranges = [];
  for (const p of pieces) {
    ranges.push({ start: full.length, file: p.file });
    full += texts.get(p.file).slice(p.start, p.end) + '\n';
  }

  let bodyStart = 0;
  let bodyEnd = full.length;
  const mb = /\\begin\s*\{document\}/.exec(full);
  if (mb) {
    bodyStart = mb.index + mb[0].length;
    const me = /\\end\s*\{document\}/g;
    me.lastIndex = bodyStart;
    const e = me.exec(full);
    if (e) bodyEnd = e.index;
  }

  let tok = '';
  let tokStart = 0;
  const flush = (cat) => {
    if (tok && /[\p{L}\p{N}]/u.test(tok)) {
      r[cat]++;
      if (cat === 'words') r.perFile[bsearchFile(ranges, tokStart)]++;
    }
    tok = '';
  };
  const append = (ch, pos) => {
    if (!tok) tokStart = pos;
    tok += ch;
  };
  const findEnd = (from, tag) => {
    const k = full.indexOf(tag, from);
    return k < 0 ? bodyEnd : k + tag.length;
  };
  // Skip adjacent [..] and up to n {..} groups.
  const skipArgs = (i, n) => {
    while (full[i] === '[') i = optEnd(full, i);
    for (let k = 0; k < n; k++) {
      const j = skipWs(full, i);
      if (full[j] !== '{') break;
      i = groupEnd(full, j);
      while (full[i] === '[') i = optEnd(full, i);
    }
    return i;
  };

  function command(i, end, cat) {
    const n = full[i + 1];
    if (n === undefined) return i + 1;
    if (!/[a-zA-Z@]/.test(n)) {
      // control symbol
      if (n === '(') {
        flush(cat); r.inlineMath++;
        return Math.min(findEnd(i + 2, '\\)'), end);
      }
      if (n === '[') {
        flush(cat); r.displayMath++;
        return Math.min(findEnd(i + 2, '\\]'), end);
      }
      if (n === '\\') {
        flush(cat);
        let j = i + 2;
        if (full[j] === '*') j++;
        const lm = /^\[[^\]\n]*\]/.exec(full.slice(j, j + 24));
        return lm ? j + lm[0].length : j;
      }
      if (' ,;:!/><\n'.includes(n)) { flush(cat); return i + 2; }
      if ('%&$#_{}'.includes(n)) { append(n, i); return i + 2; }
      return i + 2; // accents and friends keep the word going
    }
    let j = i + 1;
    while (j < full.length && /[a-zA-Z@]/.test(full[j])) j++;
    const name = full.slice(i + 1, j);
    if (full[j] === '*') j++;

    if (ACCENT_CMDS.has(name) && full[j] === '{') return j; // \c{c}: no word break
    flush(cat);

    if (name === 'begin') {
      const k = skipWs(full, j);
      if (full[k] !== '{') return j;
      const ge = groupEnd(full, k);
      const env = full.slice(k + 1, ge - 1).trim();
      const base = env.replace(/\*$/, '');
      if (env === 'document') return ge;
      if (base === 'math') { r.inlineMath++; return Math.min(findEnd(ge, `\\end{${env}}`), end); }
      if (DISPLAY_ENVS.has(base)) { r.displayMath++; return Math.min(findEnd(ge, `\\end{${env}}`), end); }
      if (SKIP_ENVS.has(base)) return Math.min(findEnd(ge, `\\end{${env}}`), end);
      if (base === 'figure') r.figures++;
      else if (base === 'table') r.tables++;
      if (base in ENV_ARGS) return skipArgs(ge, ENV_ARGS[base]);
      return ge;
    }
    if (name === 'end') {
      const k = skipWs(full, j);
      return full[k] === '{' ? groupEnd(full, k) : j;
    }
    if (HEADER_CMDS.has(name)) {
      if (name === 'paragraph' || name === 'subparagraph') { /* same handling */ }
      while (full[j] === '[') j = optEnd(full, j);
      const k = skipWs(full, j);
      if (full[k] !== '{') return j;
      const ge = Math.min(groupEnd(full, k), end);
      scan(k + 1, ge - 1, 'headers');
      return ge;
    }
    if (name === 'caption' || name === 'captionof' || name === 'subcaption') {
      let k = j;
      if (name === 'captionof') {
        k = skipWs(full, k);
        if (full[k] === '{') k = groupEnd(full, k);
      }
      while (full[k] === '[') k = optEnd(full, k);
      k = skipWs(full, k);
      if (full[k] !== '{') return k;
      const ge = Math.min(groupEnd(full, k), end);
      scan(k + 1, ge - 1, 'captions');
      return ge;
    }
    if (name === 'verb' || name === 'lstinline') {
      const d = full[j];
      if (!d) return j;
      const k = full.indexOf(d, j + 1);
      return k < 0 ? end : k + 1;
    }
    if (DEF_CMDS.has(name)) {
      let k = skipWs(full, j);
      if (full[k] === '{') k = groupEnd(full, k);
      else if (full[k] === '\\') { k++; while (/[a-zA-Z@]/.test(full[k] || '')) k++; if (k === j + 1) k++; }
      while (k < end && full[k] !== '{' && full[k] !== '\n') k++;
      if (full[k] === '{') return groupEnd(full, k);
      // [n][default]{body} forms
      k = skipWs(full, k);
      while (full[k] === '[') k = optEnd(full, k);
      k = skipWs(full, k);
      return full[k] === '{' ? groupEnd(full, k) : k;
    }
    if (name === 'href') {
      const k = skipWs(full, j);
      return full[k] === '{' ? groupEnd(full, k) : j;
    }
    if (Object.prototype.hasOwnProperty.call(IGNORE_ARGS, name)) {
      return skipArgs(j, IGNORE_ARGS[name]);
    }
    return j;
  }

  function scan(i, end, cat) {
    while (i < end) {
      const c = full[i];
      if (c === '\\') { i = command(i, end, cat); continue; }
      if (c === '$') {
        flush(cat);
        if (full[i + 1] === '$') {
          const k = full.indexOf('$$', i + 2);
          r.displayMath++;
          i = k < 0 || k >= end ? end : k + 2;
        } else {
          let k = i + 1;
          while (k < end && !(full[k] === '$' && full[k - 1] !== '\\')) k++;
          r.inlineMath++;
          i = k + 1;
        }
        continue;
      }
      if (c === '{' || c === '}' || c === '#') { i++; continue; }
      if (/\s/.test(c) || c === '~' || c === '&') { flush(cat); i++; continue; }
      append(c, i);
      i++;
    }
    flush(cat);
  }

  scan(bodyStart, bodyEnd, 'words');
  return r;
}
