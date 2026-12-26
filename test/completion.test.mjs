import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { EditorState } from '@codemirror/state';
import { CompletionContext } from '@codemirror/autocomplete';
import { latexCompletionSource, buildProjectIndex } from '../src/renderer/completion.js';
import { commands, environments } from '../src/renderer/latex-data.js';

const require = createRequire(import.meta.url);
const { templates } = require('../src/main/templates.js');

const files = [
  { path: 'main.tex', content: '\\section{A}\\label{sec:intro}\n% \\label{sec:commented}\n\\begin{figure}\\label{fig:one}\\end{figure}' },
  { path: 'chap/two.tex', content: '\\label{fig:two} \\label{eq:one}' },
  { path: 'references.bib', content: '@book{knuth1984,\n author={K}\n}\n@Article{ein:1905 ,\n title={x}\n}\n@comment{nokey, x}\n@string{foo = "bar"}' },
  { path: 'img\\pic.png', content: '' },
  { path: 'img/doc.pdf', content: '' },
];
const index = buildProjectIndex(files);

// Run the completion source with "|" marking the cursor.
function run(docWithCursor, { explicit = false } = {}) {
  const pos = docWithCursor.indexOf('|');
  const doc = docWithCursor.replace('|', '');
  const state = EditorState.create({ doc });
  const ctx = new CompletionContext(state, pos, explicit);
  const res = latexCompletionSource(() => index)(ctx);
  return { res, pos, labels: res ? res.options.map((o) => o.label) : [] };
}

test('buildProjectIndex: labels, cite keys, files', () => {
  assert.deepEqual(index.labels.sort(), ['eq:one', 'fig:one', 'fig:two', 'sec:intro']);
  assert.deepEqual(index.citeKeys.sort(), ['ein:1905', 'knuth1984']);
  assert.ok(index.files.includes('chap/two.tex'));
  assert.ok(index.files.includes('img/pic.png'), 'backslashes normalised');
  assert.equal(index.files.length, files.length);
});

test('commands after backslash', () => {
  const { res, pos, labels } = run('hello \\sec|');
  assert.ok(res);
  assert.equal(res.from, pos - 4);
  assert.ok(labels.includes('\\section'));
  assert.ok(res.validFor.test('\\sec'));
  assert.equal(res.options.find((o) => o.label === '\\section').type, 'keyword');
});

test('no completion for bare text or line break', () => {
  assert.equal(run('plain text|').res, null);
  assert.equal(run('a \\\\|').res, null);
  assert.equal(run('a \\|', { explicit: false }).res?.from, 2);
});

test('\\begin{ lists environments as snippets', () => {
  const { res, pos, labels } = run('\\begin{ite|');
  assert.ok(res);
  assert.equal(res.from, pos - 3);
  assert.equal(res.to, pos);
  assert.ok(labels.includes('itemize'));
  const opt = res.options.find((o) => o.label === 'itemize');
  assert.equal(opt.type, 'type');
  assert.equal(typeof opt.apply, 'function');
});

test('\\begin{| with auto-closed brace swallows it', () => {
  const { res, pos } = run('\\begin{|}');
  assert.equal(res.to, pos + 1);
});

test('\\ref{ offers labels (index + current doc)', () => {
  const { res, pos, labels } = run('see \\ref{fig:|');
  assert.equal(res.from, pos - 4);
  assert.ok(labels.includes('fig:one') && labels.includes('fig:two'));
  assert.ok(!labels.includes('sec:commented'));
  assert.equal(res.options[0].type, 'variable');
  const doc = run('\\label{local:x}\n\\eqref{|');
  assert.ok(doc.labels.includes('local:x'));
});

test('\\cite{ with comma separated list', () => {
  const { res, pos, labels } = run('\\cite{a,|');
  assert.equal(res.from, pos);
  assert.deepEqual(labels.sort(), ['ein:1905', 'knuth1984']);
  assert.equal(res.options[0].type, 'constant');
  const r2 = run('\\citep[p.~3]{knuth1984, ei|');
  assert.equal(r2.res.from, r2.pos - 2);
  const r3 = run('\\cref{fig:one,fig:|');
  assert.equal(r3.res.from, r3.pos - 4);
  assert.ok(r3.labels.includes('fig:two'));
});

const bibIndex = buildProjectIndex([
  { path: 'uno.bib', content: '@article{rossi2020,\n author={Rossi, Anna and Bianchi, Lea and Neri, Ugo},\n title={Gli algoritmi della Città},\n year=2020\n}\n\n@book{verdi1999, author={Giuseppe Verdi and Mario Rossi}, title={Opere scelte}, year={1999}}' },
  { path: 'due.bib', content: '@misc{rossi2020, title={Doppione}}\n@misc{Zeta}' },
]);

function cite(docWithCursor, idx = bibIndex) {
  const pos = docWithCursor.indexOf('|');
  const state = EditorState.create({ doc: docWithCursor.replace('|', '') });
  const res = latexCompletionSource(() => idx)(new CompletionContext(state, pos, false));
  return { res, pos, state, labels: res ? res.options.map((o) => o.label) : null };
}

test('indice: cites con autore, anno, titolo, file e riga; vale la prima di due chiavi uguali', () => {
  assert.deepEqual(bibIndex.cites, [
    { key: 'rossi2020', authors: 'Rossi et al.', year: '2020', title: 'Gli algoritmi della Città', file: 'uno.bib', line: 1 },
    { key: 'verdi1999', authors: 'Verdi e Rossi', year: '1999', title: 'Opere scelte', file: 'uno.bib', line: 7 },
    { key: 'Zeta', authors: '', year: '', title: '', file: 'due.bib', line: 2 },
  ]);
});

test('indice: un .bib uguale non si rilegge, uno cambiato sì', () => {
  const content = '@misc{a, title={Uno}}';
  const first = buildProjectIndex([{ path: 'x.bib', content }]).cites[0];
  assert.equal(buildProjectIndex([{ path: 'x.bib', content }, { path: 'm.tex', content: 'ciao' }]).cites[0], first);
  assert.equal(buildProjectIndex([{ path: 'x.bib', content: '@misc{a, title={Due}}' }]).cites[0].title, 'Due');
  assert.equal(buildProjectIndex([{ path: 'y.bib', content }]).cites[0].file, 'y.bib');
});

test('\\cite: si cerca per parole in chiave, autori e titolo', () => {
  assert.deepEqual(cite('\\cite{citta|}').labels, ['rossi2020']);
  assert.deepEqual(cite('\\cite{ROSSI al|}').labels, ['rossi2020']);
  assert.deepEqual(cite('\\cite{bianchi 2020|}').labels, ['rossi2020']); // autore nascosto da «et al.»
  assert.deepEqual(cite('\\cite{rossi|}').labels, ['rossi2020', 'verdi1999']);
  assert.equal(cite('\\cite{rossi zzz|}').labels, null);
  assert.deepEqual(cite('\\cite{|}').labels, ['rossi2020', 'verdi1999', 'Zeta']);
  const { res } = cite('\\cite{verdi|}');
  assert.equal(res.options[0].detail, 'Verdi e Rossi 1999 · Opere scelte');
  assert.equal(res.options[0].apply, undefined);
  assert.deepEqual(res.getMatch(res.options[0]), [0, 5]);
});

test('\\cite: si sostituisce tutto il testo cercato dopo l\'ultima virgola', () => {
  const { res, pos } = cite('\\cite{verdi1999, rossi ali|}');
  assert.equal(res, null);
  const r = cite('\\cite{verdi1999, rossi alg|}');
  assert.deepEqual(r.labels, ['rossi2020']);
  assert.equal(r.res.from, r.pos - 'rossi alg'.length);
  assert.equal(pos, r.pos);
});

test('\\cite: l\'elenco si rifà a ogni tasto', () => {
  const a = cite('\\cite{rossi|}');
  assert.equal(a.res.filter, false);
  assert.equal(a.res.validFor, undefined);
  const b = cite('\\cite{rossi opere|}');
  const next = a.res.update(a.res, 6, b.pos, new CompletionContext(b.state, b.pos, false));
  assert.deepEqual(next.options.map((o) => o.label), ['verdi1999']);
  assert.equal(next.options[0], a.res.options[1]); // stesso oggetto: la scelta resta ferma
  const c = cite('\\cite{rossi}|');
  assert.equal(a.res.update(a.res, 6, c.pos, new CompletionContext(c.state, c.pos, false)), null);
});

test('\\cite: senza cites nell\'indice si usano le chiavi', () => {
  const old = { labels: [], citeKeys: ['beta', 'alfa'], files: [] };
  assert.deepEqual(cite('\\cite{|}', old).labels, ['alfa', 'beta']);
  assert.deepEqual(cite('\\cite{be|}', old).labels, ['beta']);
});

test('file arguments', () => {
  assert.deepEqual(run('\\input{|').labels, ['main', 'chap/two']);
  assert.deepEqual(run('\\includegraphics[width=3cm]{im|').labels.sort(), ['img/doc.pdf', 'img/pic.png']);
  assert.deepEqual(run('\\bibliography{|').labels, ['references']);
});

test('\\end{ offers innermost unclosed environment first', () => {
  const { res, pos, labels } = run('\\begin{document}\n\\begin{itemize}\n\\item a\n\\begin{center}x\\end{center}\n\\end{|');
  assert.equal(res.from, pos);
  assert.equal(labels[0], 'itemize');
  assert.equal(labels[1], 'document');
  const sorted = [...res.options].sort((a, b) => (b.boost || 0) - (a.boost || 0));
  assert.equal(sorted[0].label, 'itemize');
  const closed = run('\\begin{a}\\end{a}\\end{|');
  assert.ok(closed.res.options.every((o) => o.boost === undefined), 'nothing open: no boosted option');
});

test('unknown argument command gives no completion', () => {
  assert.equal(run('\\textbf{ab|').res, null);
});

test('latex-data meets minimums and is well formed', () => {
  assert.ok(commands.length >= 200, `commands: ${commands.length}`);
  assert.ok(environments.length >= 50, `environments: ${environments.length}`);
  for (const c of commands) {
    assert.ok(c.label.startsWith('\\') && c.snippet && c.info, JSON.stringify(c));
    assert.ok(!c.snippet.includes('#{'), c.label);
  }
  for (const e of environments) assert.ok(e.name && typeof e.body === 'string' && e.info, e.name);
  for (const n of ['equation', 'align', 'figure', 'table', 'tabular', 'itemize', 'enumerate', 'description', 'frame', 'theorem']) {
    assert.ok(environments.some((e) => e.name === n), n);
  }
  const fig = environments.find((e) => e.name === 'figure').body;
  assert.ok(/\\centering/.test(fig) && /\\includegraphics/.test(fig) && /\\caption/.test(fig) && /\\label/.test(fig));
  assert.ok(new Set(commands.map((c) => c.label)).size === commands.length, 'unique labels');
});

test('templates are well formed', () => {
  const ids = templates.map((t) => t.id);
  for (const id of ['vuoto', 'articolo', 'relazione', 'beamer', 'lettera']) assert.ok(ids.includes(id), id);
  for (const t of templates) {
    assert.ok(t.name && t.description, t.id);
    assert.ok(t.mainFile in t.files, `${t.id}: mainFile missing`);
    const main = t.files[t.mainFile];
    assert.match(main, /\\documentclass/);
    assert.match(main, /\\end\{document\}/);
    if (/\\bibliography\{references\}/.test(main)) {
      assert.ok('references.bib' in t.files, `${t.id}: references.bib`);
      assert.equal(buildProjectIndex(Object.entries(t.files).map(([path, content]) => ({ path, content }))).citeKeys.length, 3);
    }
  }
  assert.match(templates.find((t) => t.id === 'beamer').files['main.tex'], /usetheme\{Madrid\}/);
  assert.match(templates.find((t) => t.id === 'articolo').files['main.tex'], /\\cite[pt]?\{/);
});
