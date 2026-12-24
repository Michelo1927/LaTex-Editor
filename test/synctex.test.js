'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const zlib = require('zlib');
const { loadSynctex, forwardSearch, inverseSearch } = require('../src/main/synctex.js');

// bp -> sp (inverse of the loader's conversion)
const sp = (bp) => Math.round((bp * 65536 * 72.27) / 72);
const near = (a, b, eps = 0.01) => assert.ok(Math.abs(a - b) < eps, `${a} !~ ${b}`);

const fixture = [
  'SyncTeX Version:1',
  'Input:1:./main.tex',
  'Input:2:./chap/intro.tex',
  'Output:pdf',
  'Magnification:1000',
  'Unit:1',
  'X Offset:0',
  'Y Offset:0',
  'Content:',
  '!8',
  '{1',
  `[1,1:${sp(72)},${sp(72)}:${sp(450)},${sp(700)},0`,
  `(1,5:${sp(72)},${sp(100)}:${sp(450)},${sp(10)},${sp(3)}`,
  `x1,5:${sp(72)},${sp(100)}`,
  `k1,5:${sp(100)},${sp(100)}:${sp(5)}`,
  ')',
  `(2,3:${sp(72)},${sp(130)}:${sp(450)},${sp(10)},${sp(3)}`,
  `g2,3:${sp(80)},${sp(130)}`,
  ')',
  `h2,4:${sp(72)},${sp(160)}:${sp(450)},${sp(10)},${sp(3)}`,
  ']',
  '}1',
  '{2',
  `[1,20:${sp(72)},${sp(72)}:${sp(450)},${sp(700)},0`,
  `(1,20:${sp(72)},${sp(200)}:${sp(450)},${sp(10)},${sp(3)}`,
  `$1,20:${sp(150)},${sp(200)}`,
  ')',
  ']',
  '}2',
  'Postamble:',
  'Count:5',
  '',
].join('\n');

let tmp, baseDir;
test.before(() => {
  tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'synctex-'));
  baseDir = path.join(tmp, 'proj');
  fs.mkdirSync(baseDir);
  fs.writeFileSync(path.join(tmp, 'plain.synctex'), fixture);
  fs.writeFileSync(path.join(tmp, 'main.synctex.gz'), zlib.gzipSync(fixture));
});
test.after(() => fs.rmSync(tmp, { recursive: true, force: true }));

for (const name of ['plain.synctex', 'main.synctex.gz']) {
  test(`load ${name}: forward and inverse`, async () => {
    const data = await loadSynctex(path.join(tmp, name), { baseDir });
    const main = path.join(baseDir, 'main.tex');
    const intro = path.join(baseDir, 'chap', 'intro.tex');

    let r = forwardSearch(data, { file: main, line: 5 });
    assert.strictEqual(r.page, 1);
    near(r.x, 72); near(r.y, 90); near(r.height, 13); near(r.width, 450);

    // second input, hbox line
    r = forwardSearch(data, { file: intro, line: 3 });
    assert.strictEqual(r.page, 1);
    near(r.y, 120);

    // line with no record -> closest following (line 4 -> void hbox of intro)
    r = forwardSearch(data, { file: intro, line: 2 });
    assert.strictEqual(r.page, 1);
    near(r.y, 120);

    // line on second page, via next-lines fallback (18 -> 20)
    r = forwardSearch(data, { file: main, line: 18 });
    assert.strictEqual(r.page, 2);
    near(r.y, 190);

    assert.strictEqual(forwardSearch(data, { file: path.join(baseDir, 'other.tex'), line: 1 }), null);
    assert.strictEqual(forwardSearch(data, { file: main, line: 500 }), null);

    // inverse: smallest hbox containing point
    const fl = (r) => r && { file: r.file, line: r.line };
    let inv = fl(inverseSearch(data, { page: 1, x: 200, y: 98 }));
    assert.deepStrictEqual(inv, { file: main.replace(/\\/g, '/'), line: 5 });
    inv = fl(inverseSearch(data, { page: 1, x: 200, y: 128 }));
    assert.deepStrictEqual(inv, { file: intro.replace(/\\/g, '/'), line: 3 });
    // outside every hbox -> nearest record (closer to line-3 hbox)
    inv = fl(inverseSearch(data, { page: 1, x: 200, y: 138 }));
    assert.strictEqual(inv.line, 3);
    assert.strictEqual(inverseSearch(data, { page: 9, x: 1, y: 1 }), null);
  });
}

test('comparison of paths is case-insensitive on win32 and normalizes separators', async () => {
  const data = await loadSynctex(path.join(tmp, 'plain.synctex'), { baseDir });
  const odd = path.join(baseDir, 'chap', '..', 'MAIN.tex');
  const r = forwardSearch(data, { file: odd, line: 5 });
  if (process.platform === 'win32') assert.strictEqual(r.page, 1);
  else assert.strictEqual(r, null);
});

// Regressione: Tectonic scrive "Input:N:" vuoti per i file interni del bundle e
// la pagina è avvolta in box con quei tag: l'inversa non deve restituirli.
test('inverse search ignores empty Tectonic inputs', () => {
  const { parseSynctex, inverseSearch } = require('../src/main/synctex.js');
  const base = path.resolve('proj');
  const text = [
    'SyncTeX Version:1', 'Input:1:main.tex', 'Input:62:', 'Output:pdf', 'Magnification:1000', 'Unit:1',
    'X Offset:0', 'Y Offset:0', 'Content:', '{1',
    '[62,14:4736287,49353213:26607616,44616926,0',
    '(62,14:4736287,11938693:26607616,44616926,0',
    '(1,16:7750943,11938693:23592960,773718,0', ')', ')', ']', '}1', '',
  ].join('\n');
  const data = parseSynctex(text, base);
  const bp = (sp) => (sp / 65536) * (72 / 72.27);
  const r = inverseSearch(data, { page: 1, x: bp(9000000), y: bp(11938693) - 2 });
  assert.ok(r);
  assert.strictEqual(path.basename(r.file), 'main.tex');
  assert.strictEqual(r.line, 16);
});

// Regressione: un file aperto dopo la prima pagina (\include) è dichiarato con "Input:"
// dentro il contenuto; ignorandolo, il doppio clic portava alla riga di \include nel main.
test('files declared after Content are known to both searches', () => {
  const { parseSynctex } = require('../src/main/synctex.js');
  const base = path.resolve('proj');
  const text = [
    'SyncTeX Version:1', 'Input:1:main.tex', 'Output:pdf', 'Magnification:1000', 'Unit:1',
    'X Offset:0', 'Y Offset:0', 'Content:',
    '{1', `(1,5:${sp(72)},${sp(100)}:${sp(450)},${sp(10)},${sp(3)}`, `g1,5:${sp(80)},${sp(100)}`, ')', '}1',
    'Input:17:cap/due.tex',
    '{2', `[1,15:${sp(72)},${sp(700)}:${sp(450)},${sp(650)},0`,
    `(1,15:${sp(72)},${sp(200)}:${sp(450)},${sp(10)},${sp(3)}`,
    `g17,9:${sp(120)},${sp(200)}`, `g1,15:${sp(522)},${sp(200)}`, ')', ']', '}2', '',
  ].join('\n');
  const data = parseSynctex(text, base);
  const due = path.join(base, 'cap', 'due.tex');
  const inv = inverseSearch(data, { page: 2, x: 100, y: 197 });
  assert.strictEqual(inv.file, due.replace(/\\/g, '/'));
  assert.strictEqual(inv.line, 9);
  assert.strictEqual(forwardSearch(data, { file: due, line: 9 }).page, 2);
});

test('refineWithWord finds the clicked word near the suggested line', () => {
  const { refineWithWord } = require('../src/main/synctex.js');
  const lines = ['\\section{Intro}', 'testo con astronave', 'apposta per verificare', '% astronave nel commento', 'fine'];
  assert.deepStrictEqual(refineWithWord(lines, 2, 'apposta'), { line: 3, column: 1 });
  assert.deepStrictEqual(refineWithWord(lines, 5, 'astronave'), { line: 2, column: 11 });
  assert.deepStrictEqual(refineWithWord(lines, 3, 'verifi-'), { line: 3, column: 13 });
  assert.deepStrictEqual(refineWithWord(lines, 3, 'inesistente'), { line: 3, column: null });
});
