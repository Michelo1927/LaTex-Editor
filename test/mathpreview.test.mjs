import test from 'node:test';
import assert from 'node:assert/strict';
import katex from 'katex';
import { findMathAt, extractMacros } from '../src/renderer/mathpreview.js';

const at = (text) => findMathAt(text.replace('|', ''), text.indexOf('|'));

test('findMathAt: formule in linea con $ e \\( \\)', () => {
  assert.deepEqual(at('Sia $x^|2 + 1$ positivo'), { from: 4, to: 13, tex: 'x^2 + 1', display: false });
  assert.equal(at('Sia \\(a_|n\\) e basta').tex, 'a_n');
  assert.equal(at('testo | fuori $x$'), null);
});

test('findMathAt: estremi compresi, $$ e \\[ \\] sono display', () => {
  const t = 'a $$\\int_0^1 f$$ b';
  assert.equal(findMathAt(t, 2).tex, '\\int_0^1 f');
  assert.equal(findMathAt(t, 2).display, true);
  assert.equal(findMathAt(t, 16).display, true); // sul $ di chiusura
  assert.equal(at('\\[ |\\sum_i i \\]').tex, '\\sum_i i');
});

test('findMathAt: \\$ e commenti non aprono formule', () => {
  assert.equal(at('costa 5\\$ e | 3\\$'), null);
  assert.equal(at('% $nel commento|$\nfuori'), null);
  assert.equal(at('% $x$\n$y|$').tex, 'y');
});

test('findMathAt: una formula in linea non attraversa una riga vuota', () => {
  assert.equal(at('prezzo $10\n\nnuovo | paragrafo $x$'), null);
});

test('findMathAt: ambienti, senza \\label e numerazione', () => {
  const eq = at('\\begin{equation}\\label{eq:a}\n E = m|c^2 \\nonumber\n\\end{equation}');
  assert.equal(eq.tex, 'E = mc^2');
  assert.equal(eq.display, true);
  const al = at('\\begin{align*}\n a &= |b \\\\\n c &= d\n\\end{align*}');
  assert.equal(al.tex, '\\begin{aligned}a &= b \\\\\n c &= d\\end{aligned}');
  assert.equal(at('\\begin{itemize} \\item $|x$ \\end{itemize}').tex, 'x');
});

test('extractMacros: newcommand, DeclareMathOperator, def', () => {
  const m = extractMacros(String.raw`
\newcommand{\R}{\mathbb{R}}
\renewcommand\norm[1]{\left\| #1 \right\|}
\DeclareMathOperator*{\argmax}{arg\,max}
\def\eps{\varepsilon}
\newcommand{\opt}[2][x]{#1 + #2}
% \newcommand{\commentato}{no}
`);
  assert.deepEqual(m, {
    '\\R': '\\mathbb{R}',
    '\\norm': '\\left\\| #1 \\right\\|',
    '\\argmax': '\\operatorname*{arg\\,max}',
    '\\eps': '\\varepsilon',
  });
});

test('KaTeX rende quello che prepara findMathAt, con le macro del progetto', () => {
  const macros = extractMacros('\\newcommand{\\R}{\\mathbb{R}}\\DeclareMathOperator{\\tr}{tr}');
  const seg = at('\\begin{align} f\\colon \\R^n &\\to |\\R \\\\ \\tr A &= 0 \\end{align}');
  const html = katex.renderToString(seg.tex, { displayMode: true, throwOnError: true, macros: { ...macros } });
  assert.match(html, /katex-display/);
});
