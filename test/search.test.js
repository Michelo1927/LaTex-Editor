'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { buildRegex, searchProject, replaceInProject } = require('../src/main/search.js');

function makeProject() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'search-test-'));
  fs.mkdirSync(path.join(dir, 'sec'));
  fs.writeFileSync(path.join(dir, 'main.tex'), 'Hello world\r\nfoo bar foo\r\nlast line');
  fs.writeFileSync(path.join(dir, 'sec', 'a.tex'), 'foo\nFoo\nfoobar\nà foo è\n');
  fs.writeFileSync(path.join(dir, 'b.tex'), 'nothing here\n');
  return dir;
}

test('buildRegex: flags, escaping, errors', () => {
  const re = buildRegex({ query: 'a.b', regex: false, caseSensitive: false });
  assert.ok(re.global && re.unicode && re.ignoreCase);
  assert.ok(re.test('a.b'));
  re.lastIndex = 0;
  assert.ok(!re.test('axb'));
  assert.ok(!buildRegex({ query: 'x', caseSensitive: true }).ignoreCase);
  assert.throws(() => buildRegex({ query: '(', regex: true }), /^Error: Espressione regolare non valida: /);
});

test('search: case, whole word, regex, sorting, columns', async () => {
  const dir = makeProject();
  const files = ['sec/a.tex', 'main.tex', 'b.tex'];
  let r = await searchProject(dir, files, { query: 'foo' });
  assert.deepStrictEqual(r.results.map((x) => `${x.file}:${x.line}:${x.column}`), [
    'main.tex:2:1', 'main.tex:2:9',
    'sec/a.tex:1:1', 'sec/a.tex:2:1', 'sec/a.tex:3:1', 'sec/a.tex:4:3',
  ]);
  assert.strictEqual(r.truncated, false);
  const first = r.results[1];
  assert.strictEqual(first.length, 3);
  assert.strictEqual(first.before + first.match + first.after, first.preview);
  assert.strictEqual(first.match, 'foo');

  r = await searchProject(dir, files, { query: 'foo', caseSensitive: true });
  assert.strictEqual(r.results.length, 5);
  r = await searchProject(dir, files, { query: 'foo', wholeWord: true });
  assert.strictEqual(r.results.length, 5); // foobar excluded
  r = await searchProject(dir, files, { query: 'fo+', regex: true, wholeWord: true, caseSensitive: true });
  assert.strictEqual(r.results.length, 4);
  r = await searchProject(dir, files, { query: '' });
  assert.deepStrictEqual(r, { results: [], truncated: false });
  await assert.rejects(searchProject(dir, files, { query: '[', regex: true }), /Espressione regolare non valida/);
  // missing / escaping paths are skipped
  r = await searchProject(dir, ['nope.tex', '../x.tex', 'b.tex'], { query: 'nothing' });
  assert.strictEqual(r.results.length, 1);
});

test('search: truncation and long-line preview', async () => {
  const dir = makeProject();
  fs.writeFileSync(path.join(dir, 'big.tex'), 'x\n'.repeat(2500));
  const r = await searchProject(dir, ['big.tex'], { query: 'x' });
  assert.strictEqual(r.results.length, 2000);
  assert.strictEqual(r.truncated, true);
  fs.writeFileSync(path.join(dir, 'long.tex'), 'a'.repeat(500) + 'NEEDLE' + 'b'.repeat(500));
  const l = (await searchProject(dir, ['long.tex'], { query: 'NEEDLE' })).results[0];
  assert.ok(l.preview.length <= 164);
  assert.strictEqual(l.match, 'NEEDLE');
  assert.strictEqual(l.column, 501);
});

test('replace: preserves line endings, writes only changed, $1', async () => {
  const dir = makeProject();
  const files = ['main.tex', 'sec/a.tex', 'b.tex'];
  const bBefore = fs.statSync(path.join(dir, 'b.tex')).mtimeMs;
  const r = await replaceInProject(dir, files, { query: 'foo', replacement: 'X$1', wholeWord: true, caseSensitive: true });
  assert.deepStrictEqual(r.files.sort(), ['main.tex', 'sec/a.tex']);
  assert.strictEqual(r.count, 4);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'main.tex'), 'utf8'), 'Hello world\r\nX$1 bar X$1\r\nlast line');
  assert.strictEqual(fs.readFileSync(path.join(dir, 'sec/a.tex'), 'utf8'), 'X$1\nFoo\nfoobar\nà X$1 è\n');
  assert.strictEqual(fs.statSync(path.join(dir, 'b.tex')).mtimeMs, bBefore);

  const r2 = await replaceInProject(dir, ['sec/a.tex'], { query: '(fo)(o)bar', regex: true, replacement: '$2-$1-$9', caseSensitive: true });
  assert.strictEqual(r2.count, 1);
  assert.strictEqual(fs.readFileSync(path.join(dir, 'sec/a.tex'), 'utf8'), 'X$1\nFoo\no-fo-\nà X$1 è\n');
});

test('replace: dice quali file non ha potuto leggere o scrivere', async () => {
  const dir = makeProject();
  for (const f of ['x.tex', 'y.tex', 'z.tex']) fs.writeFileSync(path.join(dir, f), 'gufo');
  const { readFile, rename } = fs.promises;
  const errore = (code) => Object.assign(new Error(code), { code });
  fs.promises.readFile = async (p, ...a) => { if (/x\.tex$/.test(p)) throw errore('EBUSY'); return readFile(p, ...a); };
  fs.promises.rename = async (da, a) => { if (/y\.tex$/.test(a)) throw errore('ENOSPC'); return rename(da, a); };
  try {
    const r = await replaceInProject(dir, ['x.tex', 'y.tex', 'z.tex', 'sparito.tex'], { query: 'gufo', replacement: 'civetta' });
    assert.deepStrictEqual(r, { files: ['z.tex'], count: 1, skipped: ['x.tex', 'y.tex'] });
  } finally {
    Object.assign(fs.promises, { readFile, rename });
  }
  assert.strictEqual(fs.readFileSync(path.join(dir, 'y.tex'), 'utf8'), 'gufo');
});
