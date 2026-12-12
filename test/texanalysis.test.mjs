import test from 'node:test';
import assert from 'node:assert/strict';
import {
  resolveDocumentFiles, buildOutline, wordCount, stripComments,
} from '../src/renderer/texanalysis.js';

const project = () => new Map([
  ['main.tex', [
    '\\documentclass{article}',
    '\\usepackage{amsmath}',
    '\\begin{document}',
    '\\section{Intro}',
    '\\input{cap/intro}',
    '% \\input{cap/ghost}',
    '\\include{cap/two}',
    '\\end{document}',
  ].join('\n')],
  ['cap/intro.tex', 'Hello world here.\n\\subsection[Short]{A \\emph{long} title}\nText \\input{main}\n'],
  ['cap/two.tex', '\\section*{Second {nested} part}\\label{s:2}\nmore words\n'],
  ['cap/ghost.tex', '\\section{Ghost}'],
]);

test('stripComments keeps escaped percent and line count', () => {
  const s = stripComments('a 50\\% b % c\nd\\\\% e\nf');
  assert.equal(s, 'a 50\\% b \nd\\\\\nf');
});

test('resolveDocumentFiles: order, comments, cycles', () => {
  assert.deepEqual(resolveDocumentFiles(project(), 'main.tex'), ['main.tex', 'cap/intro.tex', 'cap/two.tex']);
});

test('resolveDocumentFiles: fallback alphabetical when main missing', () => {
  const f = project();
  f.set('notes.txt', 'x');
  assert.deepEqual(resolveDocumentFiles(f, 'nope.tex'), ['cap/ghost.tex', 'cap/intro.tex', 'cap/two.tex', 'main.tex']);
  assert.deepEqual(resolveDocumentFiles(f), ['cap/ghost.tex', 'cap/intro.tex', 'cap/two.tex', 'main.tex']);
});

test('resolveDocumentFiles: \\import, \\subimport, \\subfile, relative dirs', () => {
  const f = new Map([
    ['main.tex', '\\import{chap/}{a}\\subfile{chap/b}'],
    ['chap/a.tex', '\\subimport{sub}{c}'],
    ['chap/sub/c.tex', '\\input{d}'],
    ['chap/sub/d.tex', 'x'],
    ['chap/b.tex', 'y'],
  ]);
  assert.deepEqual(resolveDocumentFiles(f, 'main.tex'),
    ['main.tex', 'chap/a.tex', 'chap/sub/c.tex', 'chap/sub/d.tex', 'chap/b.tex']);
});

test('buildOutline: nesting, titles, files, lines', () => {
  const o = buildOutline(project(), 'main.tex');
  assert.equal(o.length, 2);
  assert.equal(o[0].kind, 'section');
  assert.equal(o[0].level, 2);
  assert.equal(o[0].title, 'Intro');
  assert.equal(o[0].file, 'main.tex');
  assert.equal(o[0].line, 4);
  assert.equal(o[0].children.length, 1);
  const sub = o[0].children[0];
  assert.equal(sub.kind, 'subsection');
  assert.equal(sub.title, 'A long title');
  assert.equal(sub.file, 'cap/intro.tex');
  assert.equal(sub.line, 2);
  assert.equal(o[1].title, 'Second nested part');
  assert.equal(o[1].file, 'cap/two.tex');
  assert.equal(o[1].line, 1);
  assert.deepEqual(o[1].children, []);
});

test('buildOutline: hierarchy with chapters/parts, starred, math and special chars', () => {
  const f = new Map([['m.tex', [
    '\\part{P}', '\\chapter{C1}', '\\section{S1 $x^2$ \\& more}', '\\paragraph{pp}',
    '\\chapter*{C2}', '\\section{S2} % \\section{no}',
  ].join('\n')]]);
  const o = buildOutline(f, 'm.tex');
  assert.equal(o.length, 1);
  assert.equal(o[0].kind, 'part');
  assert.equal(o[0].children.length, 2);
  assert.equal(o[0].children[0].children[0].title, 'S1 $x^2$ & more');
  assert.equal(o[0].children[0].children[0].children[0].kind, 'paragraph');
  assert.equal(o[0].children[0].children[0].children[0].level, 5);
  assert.equal(o[0].children[1].title, 'C2');
  assert.equal(o[0].children[1].children.length, 1);
});

test('buildOutline: fallback without main file', () => {
  const o = buildOutline(project(), 'missing.tex');
  assert.deepEqual(o.map((n) => n.title), ['Ghost', 'Second nested part', 'Intro']);
  assert.equal(o[0].children[0].title, 'A long title');
});

test('wordCount: sample document', () => {
  const f = new Map([['main.tex', [
    '\\documentclass{article}',
    '\\usepackage{foo}',
    'preamble words ignored',
    '\\begin{document}',
    '\\section{Two Words}',
    'One two three \\emph{four} five~six. % comment here',
    'Math $a+b$ and \\(c\\) and $$d$$ and \\[e\\].',
    '\\begin{equation} x = y \\label{eq:1} \\end{equation}',
    'See \\ref{foo} and \\cite{bar} ok.',
    '\\begin{figure}[htbp]',
    '\\includegraphics[width=3cm]{img.png}',
    '\\caption{A nice picture}',
    '\\end{figure}',
    '\\begin{table}\\begin{tabular}{cc} a & b \\\\ c & d \\end{tabular}\\caption{Tab}\\end{table}',
    '\\end{document}',
    'after end ignored',
  ].join('\n')]]);
  const w = wordCount(f, 'main.tex');
  assert.equal(w.headers, 2);
  assert.equal(w.captions, 4);
  assert.equal(w.inlineMath, 2);
  assert.equal(w.displayMath, 3);
  assert.equal(w.figures, 1);
  assert.equal(w.tables, 1);
  // line1: 6 ; "Math and and and": 4 ; "See and ok": 3 ; table cells a b c d: 4
  assert.equal(w.words, 6 + 4 + 3 + 4);
  assert.equal(w.perFile['main.tex'], w.words);
});

test('wordCount: included files and perFile', () => {
  const w = wordCount(project(), 'main.tex');
  // intro.tex: "Hello world here." (3) + "Text" (1) ; two.tex: "more words" (2)
  assert.equal(w.words, 6);
  assert.equal(w.headers, 1 + 3 + 3); // Intro, 'A long title', 'Second nested part'
  assert.equal(w.perFile['cap/intro.tex'], 4);
  assert.equal(w.perFile['cap/two.tex'], 2);
  assert.equal(w.perFile['main.tex'], 0);
});

test('wordCount: verbatim, macros definitions and empty project', () => {
  const f = new Map([['a.tex', [
    '\\newcommand{\\foo}[1]{ignored words #1}',
    'real text \\verb|not counted| here',
    '\\begin{verbatim}skip me\\end{verbatim}',
    'fran\\c{c}ais 50\\% done',
  ].join('\n')]]);
  const w = wordCount(f, 'a.tex');
  assert.equal(w.words, 6); // real text here, francais, 50, done
  const e = wordCount(new Map(), 'x.tex');
  assert.equal(e.words, 0);
  assert.deepEqual(buildOutline(new Map(), 'x.tex'), []);
});
