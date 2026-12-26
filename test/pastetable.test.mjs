import test from 'node:test';
import assert from 'node:assert/strict';
import { clipboardTable, tableLatex, tableRows, describeTable, insideTabular, insideArray } from '../src/renderer/pastetable.js';

const html = (rows, attrs = '') => `<html><head><style><!-- td {color:red} --></style></head><body><!--StartFragment--><table>${
  rows.map((r) => `<tr>${r.map((c) => `<td ${attrs}>${c}</td>`).join('')}</tr>`).join('')}</table></body></html>`;

test('clipboardTable: celle di Excel, con righe e colonne vuote in coda', () => {
  const rows = [['Nome', 'Età', ''], ['Anna', '31', ''], ['', '', '']];
  const text = rows.map((r) => r.join('\t')).join('\r\n') + '\r\n';
  assert.deepEqual(clipboardTable({ text, html: html(rows) }), { rows: [['Nome', 'Età'], ['Anna', '31']] });
  assert.deepEqual(clipboardTable({ text: 'a\tb\r\n', html: html([['a', 'b']]) }), { rows: [['a', 'b']] });
  assert.deepEqual(clipboardTable({ text: 'a\tb\nc\td' }), { rows: [['a', 'b'], ['c', 'd']] });
});

test('clipboardTable: a capo e virgolette come li scrive Excel', () => {
  const text = '"riga1\nriga2"\tb\r\n"dice ""ciao""\ne va"\t"resta"\r\n"non chiusa\t5" x\r\n';
  assert.deepEqual(clipboardTable({ text }).rows, [['riga1\nriga2', 'b'], ['dice "ciao"\ne va', '"resta"'], ['"non chiusa', '5" x']]);
});

test('clipboardTable: poche righe corte solo se nell\'html c\'è una tabella', () => {
  const rows = [['a', 'b'], ['c', 'd'], ['e', 'f'], ['totale']];
  const text = rows.map((r) => r.join('\t')).join('\n');
  assert.deepEqual(clipboardTable({ text, html: html(rows) }).rows[3], ['totale', '']);
  assert.equal(clipboardTable({ text }), null);
  assert.equal(clipboardTable({ text: 'intro\naltro\na\tb', html: html([['a', 'b']]) }), null);
});

test('clipboardTable: non scatta per codice, LaTeX e testo comune', () => {
  const no = (text, h) => assert.equal(clipboardTable({ text, html: h }), null, text);
  no('');
  no('una cella', html([['una cella']]));
  no('testo con\tuna tabulazione');
  no('prima riga\nseconda\tcon tab\nterza');
  no('\tif x\n\treturn y');
  no('int\ta;\nint\tb;');
  no('func f() {\n\tx := 1\n\treturn x\n}');
  no('a\tb\nc\td', '<meta charset="utf-8"><div style="white-space:pre"><span>a\tb</span></div>');
  no('\ta = 1\n\tb = 2', html([['1', 'a = 1'], ['2', 'b = 2']])); // codice su GitHub, coi numeri di riga
  no('a\t& b \\\\\nc\t& d \\\\');
  no('\\item\tuno\n\\item\tdue');
  no('\\textbf{a}\tb\nc\td');
  no('\\begin{tabular}{ll}\tx\na\tb', html([['a', 'b']]));
  no('\t\t\n\t\t', html([['', '', ''], ['', '', '']]));
  no('a\tb\nc\td', html([['a'], ['b']]));
  assert.equal(clipboardTable(), null);
  assert.ok(clipboardTable({ text: 'R&D\tC:\\temp\nx\ty' }));
});

test('clipboardTable: limiti di dimensione e html grande in tempo lineare', () => {
  assert.equal(clipboardTable({ text: 'a\tb\n'.repeat(301) }), null);
  assert.equal(clipboardTable({ text: ('a\t'.repeat(30) + 'b\n').repeat(2) }), null);
  assert.equal(clipboardTable({ text: 'a\tb\n'.repeat(100000) }), null);
  const t0 = Date.now();
  for (const bad of ['<', '<!--', '<td align', '<table ', '"<a b="', '<style>', '<td style=" ']) {
    clipboardTable({ text: 'a\tb\nc\td', html: bad.repeat(300000) });
  }
  clipboardTable({ text: 'a\tb\n' + '"a""\t'.repeat(30000) });
  assert.ok(Date.now() - t0 < 3000);
});

test('clipboardTable: allineamento dall\'html', () => {
  const h = '<TABLE><tr><td>A<td>B</td><td>C</td></tr>'
    + '<tr><td style="text-align: center" title="a>b">x</td><td align=right>1</td><td valign=center>z</td></tr>'
    + '<tr height=0 style=\'display:none\'><td width=64></td></tr></TABLE>';
  assert.deepEqual(clipboardTable({ text: 'A\tB\tC\r\nx\t1\tz\r\n', html: h }).align, ['c', 'r', 'l']);
  assert.equal(clipboardTable({ text: 'A\tB\nx\ty', html: html([['A', 'B'], ['x', 'y']], 'colspan=1 align=right') }).align, undefined);
});

test('tableLatex: stile di tableSnippet, numeri a destra', () => {
  assert.equal(tableLatex([['Voce', 'Costo'], ['Pane', '€ 5'], ['Latte']], { caption: 'Spesa è fatta' }), [
    '\\begin{table}[htbp]', '  \\centering', '  \\begin{tabular}{lr}', '    \\hline',
    '    \\textbf{Voce} & \\textbf{Costo} \\\\', '    \\hline',
    '    Pane & \\texteuro{} 5 \\\\', '    \\hline',
    '    Latte &  \\\\', '    \\hline',
    '  \\end{tabular}', '  \\caption{Spesa è fatta}', '  \\label{tab:spesa-e-fatta}', '\\end{table}',
  ].join('\n'));
  assert.equal(tableLatex([['A', 'B'], ['1', 'x']], { booktabs: true, float: false }),
    '\\begin{tabular}{rl}\n  \\toprule\n  A & B \\\\\n  \\midrule\n  1 & x \\\\\n  \\bottomrule\n\\end{tabular}');
  assert.match(tableLatex([['a', 'b']], { label: 'tab:mia', header: false, align: ['c', 'x'] }), /\{cl\}[\s\S]*\\hline\n {4}a & b [\s\S]*\\label\{tab:mia\}/);
  assert.equal(tableLatex([]), '');
});

test('tableLatex: quali colonne sono numeri', () => {
  const align = (...cells) => /\{tabular\}\{(.)/.exec(tableLatex(cells.map((c) => [c]), { header: false }))[1];
  for (const n of ['1.234,56', '1,234.56', '12%', '-3', '−3,5 %', '€ 5', '5 €', '-$1,200', '(12,5)', '1 234 567', '1,5E+03', '0,5', ',5', '2024']) {
    assert.equal(align(n), 'r', n);
  }
  for (const n of ['00184', '12/05/2024', '1.2.3', '5 kg', 'x1', '10:30', '%', '€', '1.23.456']) assert.equal(align(n), 'l', n);
  assert.equal(align('1', '', '-', '3'), 'r');
  assert.equal(align('', '-'), 'l');
});

test('tableRows: caratteri speciali e trappole', () => {
  assert.equal(tableRows([['& % $ # _ { } ~ ^ \\', 'x']]),
    '\\& \\% \\$ \\# \\_ \\{ \\} \\textasciitilde{} \\textasciicircum{} \\textbackslash{} & x \\\\');
  assert.equal(tableRows([['[a]', '[b]'], ['*', '**']]), '{[}a] & [b] \\\\\n{*} & ** \\\\');
  assert.equal(tableRows([['uno\n[due]\n*', '"a" --b']]),
    '\\begin{tabular}[t]{@{}l@{}}uno \\\\ {[}due] \\\\ {*}\\end{tabular} & \\textquotedbl{}a\\textquotedbl{} -{}-b \\\\');
  assert.equal(tableRows([['l’una – 1\u00a0m²', 'x\u0007\u200b ≤ α']]),
    "l'una -- 1~m\\texttwosuperior{} & x \\ensuremath{\\leq} \\ensuremath{\\alpha} \\\\");
  assert.equal(tableRows([['a'], ['b', 'c']]), 'a &  \\\\\nb & c \\\\');
});

test('describeTable', () => {
  assert.equal(describeTable([['a', 'b', 'c'], [], [], []]), '4 righe × 3 colonne');
  assert.equal(describeTable([['a']]), '1 riga × 1 colonna');
});

test('insideTabular', () => {
  assert.equal(insideTabular('\\begin{table}\n\\begin{tabular}{ll}\n a & b \\\\\n'), true);
  assert.equal(insideTabular('\\begin{tabularx}{\\textwidth}{lX}\n'), true);
  assert.equal(insideTabular('\\begin{longtable}{l} \\begin{tabular}{l}x\\end{tabular} '), true);
  assert.equal(insideTabular('\\begin{tabular*}{5cm}{l}\\end{tabular*}\n'), false);
  assert.equal(insideTabular('% \\begin{tabular}{l}\n'), false);
  assert.equal(insideTabular('\\begin{tabular}{l} 5\\% a \\\\% \\end{tabular}\n'), true);
  assert.equal(insideTabular('\\begin{table}\n'), false);
});

test('insideArray e righe in modalità matematica', () => {
  assert.equal(insideArray('\\[\\begin{array}{cc}\n'), true);
  assert.equal(insideArray('\\begin{array}{c}\\end{array}\\begin{tabular}{l}'), false);
  assert.equal(insideArray(''), false);
  assert.equal(tableRows([['x', '-1.5', 'ciao'], ['[1]', '', '1,5']], { math: true }),
    'x & -1.5 & \\mbox{ciao} \\\\\n\\mbox{[1]} &  & \\mbox{1,5} \\\\');
});
