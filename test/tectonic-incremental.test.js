'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { compile, _auxSuspect, _missingFile, _errorLines } = require('../src/main/tectonic');

test('_missingFile recognises an uncached package', () => {
  assert.ok(_missingFile("! LaTeX Error: File `ytableau.sty' not found."));
  assert.ok(_missingFile('! Font TU/lmr/m/n/14.4=[lmroman12-regular]:mapping=tex-text; at 14.4pt not loadable: Metric (TFM) file or installed font not found.'));
  // cache di Tectonic vuota (primo avvio): manca il file del formato LaTeX
  assert.ok(_missingFile('error: failed to open input file "tectonic-format-latex.tex"'));
  assert.ok(!_missingFile('! Undefined control sequence.'));
});

test('font PostScript non in cache: si riprova online', () => {
  const stderr = 'warning: qualcosa\nerror: something bad happened inside xdvipdfmx; its output follows:\n'
    + 'error: the xdvipdfmx engine had an unrecoverable error\n'
    + 'caused by: Cannot proceed without .vf or "physical" font for PDF output...';
  assert.ok(_missingFile(_errorLines('', stderr)));
  // un errore normale di xdvipdfmx no
  assert.ok(!_missingFile(_errorLines('', 'error: the xdvipdfmx engine had an unrecoverable error\ncaused by: Invalid object')));
});

test('_auxSuspect flags errors raised while reading auxiliary files', () => {
  assert.ok(_auxSuspect('! Undefined control sequence.\n<argument> ...\nl.12 \\begin\n{document}\n'));
  assert.ok(_auxSuspect('! Missing number.\nl.4 \\newlabel{x}{{1}\n'));
  assert.ok(!_auxSuspect('! Undefined control sequence.\nl.21 \\comandoinesistente\n\n'));
  assert.ok(!_auxSuspect(''));
});

// Integrazione con il vero Tectonic: solo se è disponibile (TECTONIC_EXE o la copia di sviluppo).
const exe = process.env.TECTONIC_EXE;
test('incremental compile resolves references in one pass', { skip: !exe || !fs.existsSync(exe) ? 'TECTONIC_EXE non impostato' : false, timeout: 300000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tinc-'));
  const out = path.join(dir, 'out');
  const main = path.join(dir, 'main.tex');
  const doc = (extra) => `\\documentclass{article}\n\\begin{document}\n\\section{Uno}\\label{s:uno}\nVedi la sezione \\ref{s:due}.${extra}\n\\section{Due}\\label{s:due}\nTesto.\n\\end{document}\n`;
  fs.writeFileSync(main, doc(''));
  const opts = { tectonicPath: exe, projectDir: dir, mainFile: 'main.tex', outDir: out };

  const r1 = await compile(opts);
  assert.ok(r1.ok, r1.stderr);
  assert.strictEqual(r1.mode, 'full');

  // modifica di testo: 1 sola esecuzione, riferimento ancora risolto
  fs.writeFileSync(main, doc(' Una frase in più.'));
  const r2 = await compile(opts);
  assert.ok(r2.ok, r2.stderr);
  assert.strictEqual(r2.mode, 'incremental');
  assert.strictEqual(r2.runs, 1);
  const log2 = fs.readFileSync(r2.logPath, 'utf8');
  assert.ok(!/undefined/.test(log2.replace(/\\undefined/g, '')), 'riferimenti non risolti');

  // nuova sezione prima di "Due": l'etichetta cambia numero → seconda esecuzione
  fs.writeFileSync(main, doc('\n\\section{Nuova}'));
  const r3 = await compile(opts);
  assert.ok(r3.ok, r3.stderr);
  assert.strictEqual(r3.runs, 2);
  const aux = fs.readFileSync(path.join(out, 'main.aux'), 'utf8');
  assert.match(aux, /\\newlabel\{s:due\}\{\{3\}/);

  // errore vero: nessun nuovo tentativo da zero
  fs.writeFileSync(main, doc(' \\comandoinesistente'));
  const r4 = await compile(opts);
  assert.ok(!r4.ok);
  assert.strictEqual(r4.runs, 1);
  fs.rmSync(dir, { recursive: true, force: true });
});
