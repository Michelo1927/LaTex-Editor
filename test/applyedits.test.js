'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { applyEdits } = require('../src/main/applyedits');

const L1 = (s) => Buffer.from(s, 'latin1');
const E = (file, line, column, oldText, newText) => ({ file, line, column, oldText, newText });

function tmp(t, files = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'applyedits-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'progetto');
  for (const [f, c] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true });
    fs.writeFileSync(path.join(dir, f), c);
  }
  return dir;
}
const read = (dir, f) => fs.readFileSync(path.join(dir, f));

test('più file, più modifiche sulla stessa riga, fine riga misti conservati', async (t) => {
  const dir = tmp(t, { 'a.tex': 'x\r\n\\cref{a,b,a}\r\nfine\nultima\r\n', 'cap/b.tex': '\\label{a}' });
  const r = await applyEdits(dir, [E('a.tex', 2, 7, 'a', 'lungo'), E('a.tex', 2, 11, 'a', 'lungo'), E('a.tex', 4, 1, 'ultima', 'u'), E('cap/b.tex', 1, 8, 'a', 'lungo')]);
  assert.deepEqual(r, { files: ['a.tex', 'cap/b.tex'], count: 4, skipped: [] });
  assert.equal(read(dir, 'a.tex').toString(), 'x\r\n\\cref{lungo,b,lungo}\r\nfine\nu\r\n');
  assert.equal(read(dir, 'cap/b.tex').toString(), '\\label{lungo}');
});

test('modifiche e poi inverse: byte identici (Latin-1, BOM, UTF-16)', async (t) => {
  const s = 'però \\ref{è}\r\n\\ref{è} e\n';
  for (const buf of [L1(s), Buffer.from('\uFEFF' + s), Buffer.from('\uFEFF' + s, 'utf16le'), Buffer.from('\uFEFF' + s, 'utf16le').swap16()]) {
    const dir = tmp(t, { 'a.tex': buf });
    await applyEdits(dir, [E('a.tex', 1, 11, 'è', 'città'), E('a.tex', 2, 6, 'è', 'città')]);
    assert.notDeepEqual(read(dir, 'a.tex'), buf);
    const r = await applyEdits(dir, [E('a.tex', 2, 6, 'città', 'è'), E('a.tex', 1, 11, 'città', 'è')]);
    assert.equal(r.count, 2);
    assert.deepEqual(read(dir, 'a.tex'), buf);
  }
});

test('Latin-1: resta tale, e con un carattere che non ci sta diventa UTF-8 senza perdere niente', async (t) => {
  const dir = tmp(t, { 'a.tex': L1('è \\ref{a}\r\n') });
  await applyEdits(dir, [E('a.tex', 1, 8, 'a', 'b')]);
  assert.deepEqual(read(dir, 'a.tex'), L1('è \\ref{b}\r\n'));
  await applyEdits(dir, [E('a.tex', 1, 8, 'b', '→')]);
  assert.equal(read(dir, 'a.tex').toString('utf8'), 'è \\ref{→}\r\n');
});

test('un punto cambiato: quel file resta intero, gli altri si modificano', async (t) => {
  const dir = tmp(t, { 'a.tex': '\\ref{a}\n\\ref{b}\n', 'b.tex': '\\ref{a}' });
  const r = await applyEdits(dir, [E('a.tex', 1, 6, 'a', 'z'), E('a.tex', 2, 6, 'a', 'z'), E('b.tex', 1, 6, 'a', 'z'), E('manca.tex', 1, 1, 'a', 'z')]);
  assert.deepEqual(r, { files: ['b.tex'], count: 1, skipped: ['a.tex', 'manca.tex'] });
  assert.equal(read(dir, 'a.tex').toString(), '\\ref{a}\n\\ref{b}\n');
});

test('sovrapposte, fuori dal testo o su più righe: rifiutate', async (t) => {
  const bad = [
    [E('a.tex', 1, 1, 'abc', 'x'), E('a.tex', 1, 3, 'cd', 'y')],
    [E('a.tex', 1, 1, 'ab', 'x'), E('a.tex', 1, 1, 'ab', 'x')],
    [E('a.tex', 1, 2, '', 'x'), E('a.tex', 1, 2, 'b', 'y')],
    [E('a.tex', 9, 1, 'a', 'x')], [E('a.tex', 0, 1, 'a', 'x')], [E('a.tex', 1, 0, 'a', 'x')], [E('a.tex', 1, 1.5, 'a', 'x')],
    [E('a.tex', 1, 5, '', 'x'), E('a.tex', 1, 6, '', 'x')],
    [E('a.tex', 1, 1, 'a', 'x\ny')], [E('a.tex', 1, 1, 'abcd\ne', 'x')], [E('a.tex', 1, 1, 'a', undefined)],
    [E('a.tex', 1, 1, 'a', '\ud800')],
  ];
  const dir = tmp(t, { 'a.tex': 'abcd\nef' });
  for (const edits of bad) {
    assert.deepEqual(await applyEdits(dir, edits), { files: [], count: 0, skipped: ['a.tex'] });
    assert.equal(read(dir, 'a.tex').toString(), 'abcd\nef');
  }
  // Attaccate ma non sovrapposte vanno bene.
  assert.equal((await applyEdits(dir, [E('a.tex', 1, 1, 'ab', '1'), E('a.tex', 1, 3, 'cd', '2')])).count, 2);
  assert.equal(read(dir, 'a.tex').toString(), '12\nef');
});

test('percorsi fuori dal progetto e file binari rifiutati', async (t) => {
  const dir = tmp(t, { 'a.tex': 'a', 'x.bin': Buffer.from([97, 0, 98]), '..nota.tex': 'a' });
  const out = path.join(dir, '..', 'fuori.tex');
  fs.writeFileSync(out, 'a');
  const r = await applyEdits(dir, [E('../fuori.tex', 1, 1, 'a', 'z'), E(out, 1, 1, 'a', 'z'), E('.', 1, 1, 'a', 'z'), E('x.bin', 1, 1, 'a', 'z'), E('..nota.tex', 1, 1, 'a', 'z')]);
  assert.deepEqual(r.files, ['..nota.tex']);
  assert.deepEqual(r.skipped.sort(), ['../fuori.tex', out, '.', 'x.bin'].sort());
  assert.equal(fs.readFileSync(out, 'utf8'), 'a');
  assert.deepEqual(await applyEdits(dir, []), { files: [], count: 0, skipped: [] });
  assert.deepEqual(await applyEdits(dir, undefined), { files: [], count: 0, skipped: [] });
});

test('lo stesso file scritto in due modi si modifica una volta sola', async (t) => {
  const dir = tmp(t, { 'cap/a.tex': 'a b' });
  const r = await applyEdits(dir, [E('cap/a.tex', 1, 1, 'a', 'x'), E('cap/./a.tex', 1, 3, 'b', 'y')]);
  assert.deepEqual(r, { files: ['cap/a.tex'], count: 2, skipped: [] });
  assert.equal(read(dir, 'cap/a.tex').toString(), 'x y');
});

test('scrittura impossibile: il file va in skipped e si continua', async (t) => {
  const dir = tmp(t, { 'a.tex': 'a', 'b.tex': 'a' });
  const rename = fs.promises.rename;
  t.after(() => { fs.promises.rename = rename; });
  fs.promises.rename = async (a, b) => {
    if (b.endsWith('a.tex')) throw Object.assign(new Error('disco pieno'), { code: 'ENOSPC' });
    return rename(a, b);
  };
  const r = await applyEdits(dir, [E('a.tex', 1, 1, 'a', 'z'), E('b.tex', 1, 1, 'a', 'z')]);
  assert.deepEqual(r, { files: ['b.tex'], count: 1, skipped: ['a.tex'] });
  assert.equal(read(dir, 'a.tex').toString(), 'a');
  assert.deepEqual(fs.readdirSync(dir).sort(), ['a.tex', 'b.tex']);
});
