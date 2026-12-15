// CodeMirror 6 completion source for LaTeX.
import { snippetCompletion } from '@codemirror/autocomplete';
import { commands, environments } from './latex-data.js';
import { extractMacros } from './mathpreview.js';

const REF_COMMANDS = new Set([
  'ref', 'eqref', 'autoref', 'cref', 'Cref', 'pageref', 'nameref', 'vref', 'Vref',
  'labelcref', 'crefrange', 'Crefrange', 'cpageref', 'Cpageref', 'hyperref',
]);
const LIST_REF_COMMANDS = new Set(['cref', 'Cref', 'crefrange', 'Crefrange', 'cpageref', 'Cpageref', 'labelcref']);
const TEX_FILE_COMMANDS = new Set(['input', 'include', 'subfile', 'includeonly']);
const BIB_COMMANDS = new Set(['bibliography']);
const BIB_FILE_COMMANDS = new Set(['addbibresource']);
const IMAGE_COMMANDS = new Set(['includegraphics']);

const IMAGE_RE = /\.(png|jpe?g|pdf|eps|svg|gif|bmp)$/i;
const CITE_ARG_RE = /cite/i;

// \name[opt]{arg-before-cursor
const ARG_RE = /\\([a-zA-Z@]+)\*?((?:\[[^\]\n]*\])*)\{([^{}\n]*)$/;

const stripComments = (s) => s.replace(/(?<!\\)%.*$/gm, '');

// ---- static option lists (built once)
const commandOptions = commands.map((c) =>
  snippetCompletion(c.snippet, { label: c.label, detail: c.info, type: 'keyword' })
);

function envTemplate(env) {
  let body = env.body || '';
  if (!body.includes('${')) body += '${}';
  return `${env.name}}\n\t${body.split('\n').join('\n\t')}\n\\end{${env.name}}`;
}

const envBeginOptions = environments.map((e) =>
  snippetCompletion(envTemplate(e), { label: e.name, detail: e.info, type: 'type' })
);

// ---- project index
export function buildProjectIndex(files) {
  const labels = new Set();
  const citeKeys = new Set();
  const paths = [];
  const macros = {};
  for (const f of files || []) {
    if (!f || typeof f.path !== 'string') continue;
    const path = f.path.replace(/\\/g, '/');
    paths.push(path);
    const content = typeof f.content === 'string' ? f.content : '';
    if (/\.tex$/i.test(path)) {
      for (const m of stripComments(content).matchAll(/\\label\s*\{([^{}]+)\}/g)) labels.add(m[1].trim());
      extractMacros(content, macros);
    } else if (/\.bib$/i.test(path)) {
      for (const m of content.matchAll(/@\s*([a-zA-Z]+)\s*[{(]\s*([^,\s{}]+)\s*,/g)) {
        if (/^(comment|string|preamble)$/i.test(m[1])) continue;
        citeKeys.add(m[2]);
      }
    }
  }
  return { labels: [...labels], citeKeys: [...citeKeys], files: paths, macros };
}

// ---- helpers
// Innermost unclosed environments before `pos`, innermost first.
function openEnvironments(text) {
  const stack = [];
  for (const m of stripComments(text).matchAll(/\\(begin|end)\s*\{([^{}]*)\}/g)) {
    if (m[1] === 'begin') stack.push(m[2]);
    else {
      const i = stack.lastIndexOf(m[2]);
      if (i >= 0) stack.length = i;
    }
  }
  return stack.reverse();
}

function simpleOptions(values, type, prefix = '') {
  return values.map((v) => ({ label: prefix + v, type }));
}

function argResult(context, kind, cmd, m, pos, index) {
  const arg = m[3];
  const listMode = kind === 'cite' || LIST_REF_COMMANDS.has(cmd);
  const cut = listMode ? arg.lastIndexOf(',') + 1 : 0;
  const raw = arg.slice(cut);
  const token = raw.trimStart();
  const from = pos - token.length;

  let options;
  let validFor = /^[^,{}\s]*$/;
  if (kind === 'ref') {
    const docLabels = [];
    for (const lm of stripComments(context.state.doc.toString()).matchAll(/\\label\s*\{([^{}]+)\}/g)) docLabels.push(lm[1].trim());
    options = simpleOptions([...new Set([...index.labels, ...docLabels])], 'variable');
  } else if (kind === 'cite') {
    options = simpleOptions(index.citeKeys, 'constant');
  } else if (kind === 'tex') {
    options = simpleOptions(index.files.filter((f) => /\.tex$/i.test(f)).map((f) => f.replace(/\.tex$/i, '')), 'text');
    validFor = /^[^,{}]*$/;
  } else if (kind === 'bib') {
    options = simpleOptions(index.files.filter((f) => /\.bib$/i.test(f)).map((f) => f.replace(/\.bib$/i, '')), 'text');
    validFor = /^[^{}]*$/;
  } else if (kind === 'bibfile') {
    options = simpleOptions(index.files.filter((f) => /\.bib$/i.test(f)), 'text');
    validFor = /^[^{}]*$/;
  } else if (kind === 'image') {
    options = simpleOptions(index.files.filter((f) => IMAGE_RE.test(f)), 'text');
    validFor = /^[^,{}]*$/;
  } else {
    return null;
  }
  if (!options.length) return null;
  return { from, options, validFor };
}

function beginEndResult(context, which, m, pos, tagStart) {
  const typed = m[3];
  const from = pos - typed.length;
  const next = context.state.sliceDoc(pos, pos + 1);
  const to = next === '}' ? pos + 1 : pos; // swallow an auto-closed brace
  const validFor = /^[A-Za-z*@]*$/;

  if (which === 'begin') {
    return { from, to, options: envBeginOptions, validFor };
  }

  // \end{: offer unclosed environments first (innermost on top)
  const before = context.state.sliceDoc(0, tagStart);
  const open = openEnvironments(before);
  const options = [];
  open.forEach((name, i) => {
    options.push({
      label: name,
      detail: i === 0 ? 'ambiente aperto' : 'ambiente aperto (esterno)',
      type: 'type',
      boost: 99 - i,
      apply: `${name}}`,
    });
  });
  const seen = new Set(open);
  for (const e of environments) {
    if (!seen.has(e.name)) options.push({ label: e.name, detail: e.info, type: 'type', apply: `${e.name}}` });
  }
  return { from, to, options, validFor };
}

/**
 * @param {() => {labels:string[], citeKeys:string[], files:string[]}} getProjectIndex
 * @returns {import('@codemirror/autocomplete').CompletionSource}
 */
export function latexCompletionSource(getProjectIndex) {
  return (context) => {
    const pos = context.pos;
    const line = context.state.doc.lineAt(pos);
    const before = line.text.slice(0, pos - line.from);

    // 1. argument completions: \begin{, \end{, \ref{, \cite{, \input{ ...
    const m = ARG_RE.exec(before);
    if (m) {
      const cmd = m[1];
      const tagStart = line.from + m.index;
      if (cmd === 'begin') return beginEndResult(context, 'begin', m, pos, tagStart);
      if (cmd === 'end') return beginEndResult(context, 'end', m, pos, tagStart);

      let kind = null;
      if (REF_COMMANDS.has(cmd)) kind = 'ref';
      else if (CITE_ARG_RE.test(cmd)) kind = 'cite';
      else if (TEX_FILE_COMMANDS.has(cmd)) kind = 'tex';
      else if (BIB_COMMANDS.has(cmd)) kind = 'bib';
      else if (BIB_FILE_COMMANDS.has(cmd)) kind = 'bibfile';
      else if (IMAGE_COMMANDS.has(cmd)) kind = 'image';
      if (kind) {
        let index;
        try {
          index = getProjectIndex ? getProjectIndex() : null;
        } catch {
          index = null;
        }
        return argResult(context, kind, cmd, m, pos, index || { labels: [], citeKeys: [], files: [] });
      }
      return null;
    }

    // 2. commands: backslash + letters
    const word = context.matchBefore(/\\[a-zA-Z@]*/);
    if (!word) return null;
    if (word.from > line.from && line.text[word.from - line.from - 1] === '\\') return null; // "\\" line break
    if (word.from === word.to && !context.explicit) return null;
    return { from: word.from, options: commandOptions, validFor: /^\\[a-zA-Z@]*$/ };
  };
}
