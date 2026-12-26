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

// Un finto biber: legge le citazioni dal .bcf e i titoli dai .bib, e scrive il .bbl per biblatex 3.17.
// Dalla cartella «vecchio» si comporta come un biber della versione sbagliata.
const FAKE_BIBER = String.raw`
const fs = require('fs'), path = require('path');
const args = process.argv.slice(1);
const me = path.basename(process.execPath).includes('biber') ? process.execPath : args.shift();
if (path.basename(path.dirname(me)) === 'vecchio') {
  console.log('ERROR - Error: Found biblatex control file version 3.8, expected version 3.9.\nThis means that your biber (2.18) and biblatex (3.17) versions are incompatible.');
  process.exit(2);
}
const base = path.basename(args.at(-1)).replace(/\.bcf$/, '');
const bcf = fs.readFileSync(base + '.bcf', 'utf8');
const bib = fs.readdirSync('.').filter((f) => f.endsWith('.bib')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');
const keys = [...new Set([...bcf.matchAll(/<bcf:citekey[^>]*>([^<]*)</g)].map((m) => m[1]))];
const entry = (k) => '\\entry{' + k + '}{book}{}\n\\name{author}{1}{}{{{hash=h}{family={Rossi},familyi={R\\bibinitperiod},given={Mario},giveni={M\\bibinitperiod}}}}\n'
  + ['namehash', 'fullhash', 'bibnamehash', 'authorbibnamehash', 'authornamehash', 'authorfullhash'].map((h) => '\\strng{' + h + '}{h}\n').join('')
  + '\\field{labelnamesource}{author}\n\\field{labeltitlesource}{title}\n\\field{title}{' + bib.split('{' + k + ',')[1].split('title={')[1].split('}')[0] + '}\n\\endentry\n';
fs.writeFileSync(base + '.bbl', '% $ biblatex auxiliary file $\n% $ biblatex bbl format version 3.2 $\n% Do not modify the above lines!\n'
  + '\\refsection{0}\n\\datalist[entry]{nty/global//global/global}\n' + keys.map(entry).join('') + '\\enddatalist\n\\endrefsection\n\\endinput\n');
process.exit(0);
`;

/** Mette il finto biber in dir con i nomi dati (su Windows è node.exe che carica lo script con NODE_OPTIONS). */
function putFakeBiber(dir, script, names) {
  fs.mkdirSync(dir, { recursive: true });
  for (const n of names) {
    if (process.platform === 'win32') fs.copyFileSync(process.execPath, path.join(dir, n + '.exe'));
    else fs.writeFileSync(path.join(dir, n), '#!' + process.execPath + '\n' + fs.readFileSync(script, 'utf8'), { mode: 0o755 });
  }
}

test('biblatex: manca biber, biber sbagliato, poi citazioni aggiornate con quello giusto', { skip: !exe || !fs.existsSync(exe) ? 'TECTONIC_EXE non impostato' : false, timeout: 600000 }, async () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tbib-'));
  const env = { ...process.env };
  const setPath = (p) => {
    for (const k of Object.keys(process.env)) if (k.toUpperCase() === 'PATH') delete process.env[k];
    process.env.PATH = p;
  };
  try {
    const script = path.join(dir, 'finto.js');
    fs.writeFileSync(script, FAKE_BIBER);
    const buono = path.join(dir, 'buono');
    const vecchio = path.join(dir, 'vecchio');
    putFakeBiber(buono, script, ['biber']);
    putFakeBiber(vecchio, script, ['biber']);
    const proj = path.join(dir, 'progetto');
    const out = path.join(dir, 'out');
    fs.mkdirSync(proj);
    const bib = (titolo) => fs.writeFileSync(path.join(proj, 'a.bib'), `@book{uno,\n title={${titolo}}}\n@book{due,\n title={Secondo}}\n`);
    const doc = (testo) => fs.writeFileSync(path.join(proj, 'main.tex'), `\\documentclass{article}\n\\usepackage[backend=biber]{biblatex}\n\\addbibresource{a.bib}\n\\begin{document}\n${testo}\n\\printbibliography\n\\end{document}\n`);
    const opts = { tectonicPath: exe, projectDir: proj, mainFile: 'main.tex', outDir: out };
    const bbl = () => fs.readFileSync(path.join(out, 'main.bbl'), 'utf8');
    const resolved = (r) => {
      assert.ok(r.ok, r.stderr);
      assert.strictEqual(r.needsBiber, null);
      assert.ok(!/undefined (?:references|citations)|Please \(re\)run/i.test(fs.readFileSync(r.logPath, 'utf8')), 'citazioni non risolte');
    };

    bib('Primo');
    doc('Ciao \\cite{uno}.');
    setPath(dir); // qui biber non c'è
    const manca = await compile(opts);
    assert.strictEqual(manca.ok, false);
    assert.deepStrictEqual(manca.needsBiber, { reason: 'missing', version: '2.17' });

    if (process.platform === 'win32') process.env.NODE_OPTIONS = '--require "' + script.replace(/\\/g, '/') + '"';
    setPath(vecchio);
    const sbagliato = await compile(opts);
    assert.strictEqual(sbagliato.ok, false);
    assert.deepStrictEqual(sbagliato.needsBiber, { reason: 'mismatch', version: '2.17' });

    setPath(buono);
    resolved(await compile(opts));
    assert.match(bbl(), /Primo/);
    assert.deepStrictEqual(fs.readdirSync(path.join(out, '.prev')), ['main.aux', 'main.bbl']);

    // solo testo: una passata
    doc('Ciao ciao \\cite{uno}.');
    const testo = await compile(opts);
    resolved(testo);
    assert.strictEqual(testo.runs, 1);

    // citazione nuova: tre, e dopo di nuovo una
    doc('Ciao \\cite{uno} e \\cite{due}.');
    const nuova = await compile(opts);
    resolved(nuova);
    assert.strictEqual(nuova.runs, 3);
    assert.match(bbl(), /Secondo/);
    const dopo = await compile(opts);
    resolved(dopo);
    assert.strictEqual(dopo.runs, 1);

    // .bib modificato, poi tolto: non deve ricomparire la copia vecchia
    bib('Cambiato');
    resolved(await compile(opts));
    assert.match(bbl(), /Cambiato/);
    fs.unlinkSync(path.join(proj, 'a.bib'));
    const senza = await compile(opts);
    assert.strictEqual(senza.ok, false);
    assert.strictEqual(senza.needsBiber, null);
    assert.match(senza.stderr, /a\.bib/);
  } finally {
    setPath(env.PATH || env.Path || '');
    if (env.NODE_OPTIONS === undefined) delete process.env.NODE_OPTIONS; else process.env.NODE_OPTIONS = env.NODE_OPTIONS;
    fs.rmSync(dir, { recursive: true, force: true, maxRetries: 5 });
  }
});
