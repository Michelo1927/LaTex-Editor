'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { parseDiagnostics, locatePackages, locateRunaway } = require('../src/main/logparser');

const projectDir = 'D:\\proj\\thesis';

const SAMPLE_LOG = [
  'This is XeTeX, Version 3.141592653-2.6-0.999995 (TeX Live 2024)',
  '(./main.tex',
  'LaTeX2e <2023-11-01> patch level 1',
  '(/usr/share/texmf/tex/latex/base/article.cls',
  'Document Class: article 2023/05/17 v1.4n Standard LaTeX document class',
  '(/usr/share/texmf/tex/latex/base/size10.clo))',
  '(./main.aux)',
  '(./chapters/intro.tex',
  '! Undefined control sequence.',
  'l.5 \\badmacro',
  '              {x}',
  '',
  'LaTeX Warning: Reference `fig:missing\' on page 1 undefined on input line 7.',
  '',
  'Overfull \\hbox (12.5pt too wide) in paragraph at lines 10--12',
  '[]\\OT1/cmr/m/n/10 Some very long text',
  ' []',
  '',
  ')',
  '(./chapters/outro.tex',
  '! Missing $ inserted.',
  '<inserted text> ',
  '                $',
  'l.3 a_',
  '      b',
  '',
  'Package hyperref Warning: Token not allowed in a PDF string (Unicode):',
  '(hyperref)                removing `math shift\' on input line 9.',
  '',
  ') (./main.bbl) )',
].join('\n');

test('undefined control sequence takes file and line from log', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const e = d.find((x) => x.message === 'Undefined control sequence.');
  assert.ok(e);
  assert.strictEqual(e.severity, 'error');
  assert.strictEqual(e.file, 'chapters/intro.tex');
  assert.strictEqual(e.line, 5);
  assert.match(e.raw, /badmacro/);
});

test('missing $ inserted in nested file after previous file closed', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const e = d.find((x) => /Missing \$ inserted/.test(x.message));
  assert.ok(e);
  assert.strictEqual(e.file, 'chapters/outro.tex');
  assert.strictEqual(e.line, 3);
});

test('LaTeX warning: reference undefined with input line', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const w = d.find((x) => /Reference `fig:missing'/.test(x.message));
  assert.ok(w);
  assert.strictEqual(w.severity, 'warning');
  assert.strictEqual(w.line, 7);
  assert.strictEqual(w.file, 'chapters/intro.tex');
});

test('package warning continuation lines are merged', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const w = d.find((x) => /hyperref/.test(x.message));
  assert.ok(w);
  assert.strictEqual(w.severity, 'warning');
  assert.strictEqual(w.line, 9);
  assert.match(w.message, /removing `math shift'/);
  assert.strictEqual(w.file, 'chapters/outro.tex');
});

test('overfull hbox is info with the first line', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const i = d.find((x) => x.severity === 'info');
  assert.ok(i);
  assert.strictEqual(i.line, 10);
  assert.strictEqual(i.file, 'chapters/intro.tex');
  assert.match(i.message, /^Overfull \\hbox/);
});

test('ordering: errors, then warnings, then info', () => {
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr: '', projectDir });
  const sev = d.map((x) => x.severity);
  const rank = { error: 0, warning: 1, info: 2 };
  for (let k = 1; k < sev.length; k++) assert.ok(rank[sev[k - 1]] <= rank[sev[k]]);
  assert.strictEqual(sev[0], 'error');
  assert.strictEqual(sev[sev.length - 1], 'info');
});

test('system files outside the project keep only the basename', () => {
  const log = [
    '(./main.tex',
    '(/usr/share/texmf/tex/latex/base/article.cls',
    '! LaTeX Error: Something odd.',
    'l.1 foo',
    ')',
  ].join('\n');
  const d = parseDiagnostics({ log, stderr: '', projectDir });
  assert.strictEqual(d[0].file, 'article.cls');
});

test('absolute path inside projectDir becomes relative', () => {
  const log = ['(D:\\proj\\thesis\\sub\\a.tex', '! Oops.', 'l.2 x', ')'].join('\n');
  const d = parseDiagnostics({ log, stderr: '', projectDir });
  assert.strictEqual(d[0].file, 'sub/a.tex');
});

test('tectonic stderr error and warning', () => {
  const stderr = [
    'note: connecting to the network',
    'error: ./chapters/intro.tex:5: Undefined control sequence',
    'warning: main.tex:3: Package foo warning',
    'error: halted on potentially-recoverable error as specified',
  ].join('\n');
  const d = parseDiagnostics({ log: '', stderr, projectDir });
  assert.strictEqual(d[0].severity, 'error');
  assert.strictEqual(d[0].file, 'chapters/intro.tex');
  assert.strictEqual(d[0].line, 5);
  assert.strictEqual(d[0].message, 'Undefined control sequence');
  const w = d.find((x) => x.severity === 'warning');
  assert.strictEqual(w.file, 'main.tex');
  assert.strictEqual(w.line, 3);
  const generic = d.find((x) => /halted/.test(x.message));
  assert.strictEqual(generic.file, null);
  assert.strictEqual(generic.line, null);
});

test('errors present in both stderr and log are deduplicated', () => {
  const stderr = 'error: ./chapters/intro.tex:5: Undefined control sequence\n';
  const d = parseDiagnostics({ log: SAMPLE_LOG, stderr, projectDir });
  const matches = d.filter((x) => /Undefined control sequence/.test(x.message));
  assert.strictEqual(matches.length, 1);
  assert.strictEqual(matches[0].line, 5);
  assert.strictEqual(matches[0].file, 'chapters/intro.tex');
});

test('lines wrapped at 79 characters are re-joined', () => {
  const long = 'LaTeX Warning: Citation `' + 'k'.repeat(40) + '\' on page 1 undefined on input line 12.';
  const wrapped = long.slice(0, 79) + '\n' + long.slice(79);
  assert.strictEqual(wrapped.split('\n')[0].length, 79);
  const d = parseDiagnostics({ log: '(./main.tex\n' + wrapped + '\n\n)', stderr: '', projectDir });
  assert.strictEqual(d.length, 1);
  assert.strictEqual(d[0].line, 12);
  assert.ok(d[0].message.includes('k'.repeat(40)));
});

test('parentheses in plain text do not corrupt the file stack', () => {
  const log = [
    '(./main.tex',
    'Some text (not a file) and (more',
    '(./a.tex',
    '! Oops.',
    'l.4 x',
    ')',
    ')',
  ].join('\n');
  const d = parseDiagnostics({ log, stderr: '', projectDir });
  assert.strictEqual(d[0].file, 'a.tex');
});

test('empty input gives empty list', () => {
  assert.deepStrictEqual(parseDiagnostics({ log: '', stderr: '', projectDir }), []);
  assert.deepStrictEqual(parseDiagnostics({}), []);
});

// Tectonic scrive i nomi come nel sorgente: \input{unico} -> "(unico", \input{cap due/uno} -> "(cap due/uno".
const FILES = ['main.tex', 'unico.tex', 'cap due/uno.tex', 'mio testo.tex', 'mio.tex'];
const parseFiles = (log, stderr = '') => parseDiagnostics({ log: log.join('\n'), stderr, projectDir, files: FILES, mainFile: 'main.tex' })
  .map(({ severity, file, line }) => [severity, file, line]);

test('file inclusi senza estensione: file giusto e nessun doppione fra log e stderr', () => {
  const log = [
    '(main.tex (inputenc.sty', ')', '[2] (unico [71]',
    'Overfull \\hbox (3.9pt too wide) in paragraph at lines 589--589', '[]|\\T1/lmr/m/n/10 testo (aperta,', ' []', '',
    'Underfull \\hbox (badness 10000) in paragraph at lines 1019--1020', '[]\\T1/lmtt/m/n/10 printf("a)")))', ' []', '',
    'LaTeX Warning: Reference `x\' on page 1 undefined on input line 1100.', '',
    ')', 'LaTeX Warning: Reference `y\' on page 2 undefined on input line 12.', '', ')',
  ];
  const stderr = [
    'warning: unico:589: Overfull \\hbox (3.9pt too wide) in paragraph at lines 589--589',
    'warning: unico:1020: Underfull \\hbox (badness 10000) in paragraph at lines 1019--1020',
  ].join('\n');
  assert.deepStrictEqual(parseFiles(log, stderr), [
    ['warning', 'unico.tex', 589], ['warning', 'unico.tex', 1019], ['warning', 'unico.tex', 1100], ['warning', 'main.tex', 12],
  ]);
});

test('file inclusi con spazi nel nome', () => {
  const box = (n) => [`Overfull \\hbox (1.0pt too wide) in paragraph at lines ${n}--${n}`, '[]x', ' []', ''];
  assert.deepStrictEqual(
    parseFiles(['(main.tex (cap due/uno', ...box(3), ') (mio testo.tex', ...box(5), ') (mio', ...box(7), '))'])
      .map((d) => d[1]),
    ['cap due/uno.tex', 'mio testo.tex', 'mio.tex'],
  );
});

test('paragrafo che finisce insieme al file incluso: conta dove comincia', () => {
  const msg = 'Overfull \\hbox (9.0pt too wide) in paragraph at lines 900--30';
  assert.deepStrictEqual(
    parseFiles(['(main.tex (unico [3]', ')', msg, '[]x', ' []', '', ')'], 'warning: main.tex:30: ' + msg),
    [['warning', 'unico.tex', 900]],
  );
});

test('file principale in una sottocartella: i nomi sono relativi alla sua', () => {
  const d = parseDiagnostics({
    log: '', stderr: 'warning: cap/uno:4: Prova', projectDir, files: ['tesi/main.tex', 'tesi/cap/uno.tex'], mainFile: 'tesi/main.tex',
  });
  assert.strictEqual(d[0].file, 'tesi/cap/uno.tex');
});

test('avvisi dei pacchetti: riga del file principale che li carica', () => {
  const mainText = '\\documentclass{article}\n% \\usepackage{inputenc}\n\\usepackage[utf8]{inputenc}\n\\usepackage{a, tikz}\n';
  const src = (file) => locatePackages([{ file, line: 73 }], { files: FILES, mainFile: 'main.tex', mainText })[0].source;
  assert.deepStrictEqual(src('inputenc.sty'), { file: 'main.tex', line: 3 });
  assert.deepStrictEqual(src('tikz.sty'), { file: 'main.tex', line: 4 });
  assert.strictEqual(src('shellesc.sty'), undefined);
  assert.strictEqual(src('unico.tex'), undefined);
});

// Graffa mai chiusa: TeX se ne accorge a file finito e non dice la riga (log veri di Tectonic).
async function graffa(log, stderr, sorgenti) {
  const trovati = parseDiagnostics({ log: log.join('\n'), stderr, projectDir, files: Object.keys(sorgenti), mainFile: 'main.tex' });
  return (await locateRunaway(trovati, (f) => {
    if (sorgenti[f] == null) throw new Error('non si legge');
    return sorgenti[f];
  })).map(({ file, line, severity }) => ({ file, line, severity }));
}

test('graffa mai chiusa: la riga è quella in cui si apre', async () => {
  const log = ['(main.tex (article.cls', '(size10.clo', ')', ') (ts1cmr.fd', ')', ')', 'Runaway argument?',
    '{due parole e (ancora). \\par Tre \\textbf {bene}. \\end {document} ', '! File ended while scanning use of \\textbf .',
    '<inserted text> ', '                \\par ', '<*> ', '    ', 'No pages of output.'];
  const testo = 'Uno \\textbf{due parole e (ancora)}.\n\nDue \\textbf{due parole % nota {\ne (ancora).\n\nTre \\textbf{bene}.\n\\end{document}\n';
  assert.deepStrictEqual(await graffa(log, 'error: !File ended while scanning use of \\textbf \n', { 'main.tex': testo }),
    [{ file: 'main.tex', line: 3, severity: 'error' }]);
  // Testo che non si ritrova nel sorgente: si va alla prima graffa mai chiusa.
  assert.deepStrictEqual(await graffa(log, '', { 'main.tex': 'a \\{ {b}\n\\emph{altro\n' }), [{ file: 'main.tex', line: 2, severity: 'error' }]);
  // Niente da trovare, o file che non si legge: almeno il file è giusto.
  assert.deepStrictEqual(await graffa(log, '', { 'main.tex': 'niente\n' }), [{ file: 'main.tex', line: null, severity: 'error' }]);
  assert.deepStrictEqual(await graffa(log, '', { 'main.tex': null }), [{ file: 'main.tex', line: null, severity: 'error' }]);
});

test('graffa mai chiusa in un file incluso: non la riga dell\'\\input', async () => {
  const log = ['(main.tex (article.cls', ')', ' (cap/uno)', 'Runaway argument?', '{questo testo molto lungo che TeX a un certo punto\\ETC.',
    '! File ended while scanning use of \\emph .', '<inserted text> ', '                \\par ', 'l.4 \\input{cap/uno}', '               ', 'No pages of output.'];
  assert.deepStrictEqual(await graffa(log, 'error: main.tex:4: File ended while scanning use of \\emph \n', {
    'main.tex': 'x\n',
    'cap/uno.tex': 'Riga uno.\n\nVedi \\emph{questo testo molto lungo\nche TeX a un certo punto smette di scrivere.\n',
  }), [{ file: 'cap/uno.tex', line: 3, severity: 'error' }]);
});

test('graffa mai chiusa: un file incluso già finito bene non c\'entra', async () => {
  const log = ['(main.tex (article.cls', ')', ' (cap/uno)', '[1]', 'Runaway argument?', '{testo di un pacchetto ',
    '! File ended while scanning use of \\foo .', '<inserted text> ', '                \\par ', 'l.40 \\bar', '', 'No pages of output.'];
  assert.deepStrictEqual(await graffa(log, '', { 'main.tex': 'x\n', 'cap/uno.tex': 'a {b\n' }), [{ file: 'main.tex', line: 40, severity: 'error' }]);
});

test('graffa mai chiusa: un testo di 79 caratteri non si unisce all\'errore', async () => {
  const testo = ('{' + 'parola '.repeat(20)).slice(0, 79);
  const log = ['(main.tex', ')', 'Runaway argument?', testo, '! File ended while scanning use of \\emph .', '<*> ', '',
    'LaTeX Warning: There were undefined references.', ''];
  const trovati = await graffa(log, '', { 'main.tex': 'uno\n\\emph{' + 'parola '.repeat(20) + '\n' });
  assert.deepStrictEqual(trovati.map((d) => `${d.severity} ${d.line}`), ['error 2', 'warning null']);
});
