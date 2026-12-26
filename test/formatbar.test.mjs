import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  slugify, wrapText, tableSnippet, figureSnippet, renderSnippet, listText,
  changeSectionLine, toggleCommentText, filterItems, citeRows,
} from '../src/renderer/formatbar.js';

test('slugify', () => {
  assert.equal(slugify('Il mio Grafico!'), 'il-mio-grafico');
  assert.equal(slugify('  Città è così  '), 'citta-e-cosi');
  assert.equal(slugify('***'), '');
  assert.equal(slugify(undefined), '');
});

test('wrapText', () => {
  assert.equal(wrapText('\\textbf{', 'ciao'), '\\textbf{ciao}');
  assert.equal(wrapText('$', 'x^2', '$'), '$x^2$');
  assert.equal(wrapText('\\textit{', ''), '\\textit{}');
});

test('tableSnippet structure', () => {
  const t = tableSnippet(2, 3, 'Risultati finali');
  const plain = renderSnippet(t);
  assert.match(plain, /^\\begin\{table\}\[htbp\]\n {2}\\centering\n {2}\\begin\{tabular\}\{lll\}/);
  assert.equal((plain.match(/\\hline/g) || []).length, 3);
  assert.equal((plain.match(/\\\\$/gm) || []).length, 2);
  assert.equal((plain.match(/ & /g) || []).length, 4);
  assert.match(plain, /\\caption\{Risultati finali\}/);
  assert.match(plain, /\\label\{tab:risultati-finali\}/);
  assert.match(plain, /\\end\{tabular\}\n {2}\\caption/);
  assert.ok(plain.endsWith('\\end{table}'));
  // numbered tab stops
  assert.match(t, /\$\{1:titolo\} & \$\{2:titolo\} & \$\{3:titolo\}/);
  assert.match(t, /\$\{4:testo\}/);
});

test('tableSnippet clamps and handles empty caption', () => {
  const t = tableSnippet(0, 99);
  assert.match(renderSnippet(t), /\{l{20}\}/);
  assert.match(t, /\\caption\{\$\{\d+\}\}/);
  assert.match(t, /\\label\{tab:\$\{\d+:nome\}\}/);
});

test('figureSnippet', () => {
  const s = figureSnippet({ path: 'img/mio grafico.png', width: 0.6, caption: 'Un grafico' });
  const plain = renderSnippet(s);
  assert.match(plain, /^\\begin\{figure\}\[htbp\]\n {2}\\centering/);
  assert.match(plain, /\\includegraphics\[width=0\.6\\textwidth\]\{img\/mio grafico\.png\}/);
  assert.match(plain, /\\caption\{Un grafico\}/);
  assert.match(plain, /\\label\{fig:un-grafico\}/);
  assert.ok(plain.endsWith('\\end{figure}'));
});

test('figureSnippet defaults and explicit label', () => {
  const s = figureSnippet({ path: 'img/pic' });
  assert.match(s, /width=0\.8\\textwidth\]\{img\/pic\}/);
  assert.match(s, /\\caption\{\$\{1\}\}/);
  assert.match(s, /\\label\{fig:pic\}/);
  assert.match(figureSnippet({ path: 'a', caption: 'x', label: 'fig:custom' }), /\\label\{fig:custom\}/);
  assert.match(figureSnippet({ path: 'a', width: 'boh' }), /width=0\.8/);
});

test('snippet text is escaped against field syntax', () => {
  assert.ok(!/\$\{[^}]*pwned/.test(figureSnippet({ path: 'a', caption: '${pwned}' })));
});

test('listText', () => {
  assert.equal(listText('itemize', 'uno\ndue'), '\\begin{itemize}\n  \\item uno\n  \\item due\n\\end{itemize}');
  assert.equal(listText('enumerate', '\\item a\n\n  b '), '\\begin{enumerate}\n  \\item a\n  \\item b\n\\end{enumerate}');
  assert.equal(listText('itemize', ''), '\\begin{itemize}\n  \\item\n\\end{itemize}');
});

test('changeSectionLine', () => {
  assert.equal(changeSectionLine('\\section{Intro}', 'subsection'), '\\subsection{Intro}');
  assert.equal(changeSectionLine('  \\chapter*{Pre}', 'paragraph'), '  \\paragraph*{Pre}');
  assert.equal(changeSectionLine('testo normale', 'section'), null);
});

test('toggleCommentText', () => {
  assert.equal(toggleCommentText('a\n\n  b'), '% a\n\n  % b');
  assert.equal(toggleCommentText('% a\n  % b'), 'a\n  b');
  assert.equal(toggleCommentText('% a\nb'), '% % a\n% b');
});

test('filterItems', () => {
  const items = ['fig:uno', 'eq:fig', 'tab:due'];
  assert.deepEqual(filterItems(items, 'FIG'), ['fig:uno', 'eq:fig']);
  assert.deepEqual(filterItems(items, ''), items);
  assert.deepEqual(filterItems(items, 'zzz'), []);
});

test('citeRows: la riga «Aggiungi dal DOI» sta davanti, solo se chi integra la gestisce', () => {
  const cites = [
    { key: 'rossi2020', authors: 'Rossi', year: '2020', title: 'Città' },
    { key: 'verdi1999', authors: 'Verdi', year: '1999', title: 'Opere' },
  ];
  assert.deepEqual(citeRows(cites, 'citta', true), [cites[0]]);
  assert.deepEqual(citeRows(cites, '', true), cites);
  assert.deepEqual(citeRows(cites, 'https://doi.org/10.1038/171737a0', true), [{ doi: '10.1038/171737a0' }]);
  assert.deepEqual(citeRows(cites, '10.1038/171737a0', false), []);
});
