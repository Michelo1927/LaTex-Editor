const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { decode, encode, readTextFile, writeTextFile } = require('../src/main/textfile');
const project = require('../src/main/project');
const { replaceInProject } = require('../src/main/search');
const { createHistory } = require('../src/main/history');

const L1 = (s) => Buffer.from(s, 'latin1');

function tmp(t, files = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'textfile-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), c);
  return dir;
}

test('decode/encode: tutti i byte di Windows-1252 tornano identici', () => {
  const all = Buffer.from(Array.from({ length: 256 }, (_, i) => i));
  const d = decode(all);
  assert.equal(d.encoding, 'windows-1252');
  assert.deepEqual(encode(d.text, d), all);
});

test('decode/encode: UTF-8 (con e senza BOM) e UTF-16 tornano identici', () => {
  const s = 'perché → 𝛼\r\nfine\n';
  for (const buf of [
    Buffer.from(s), Buffer.from('\uFEFF' + s), Buffer.from('\uFEFF' + s, 'utf16le'), Buffer.from('\uFEFF' + s, 'utf16le').swap16(),
    Buffer.alloc(0),
  ]) {
    const copy = Buffer.from(buf);
    const d = decode(buf);
    assert.equal(d.text, buf.length ? s : '');
    assert.deepEqual(encode(d.text, d), copy);
    assert.deepEqual(buf, copy); // decode non modifica il buffer in ingresso
  }
});

test('file Latin-1: accenti letti bene e codifica conservata al salvataggio', async (t) => {
  const dir = tmp(t, { 'a.tex': L1('perché è così\n') });
  const r = await project.openText(dir, 'a.tex');
  assert.deepEqual(r, { text: 'perché è così\n', encoding: 'windows-1252' });
  await project.writeText(dir, 'a.tex', r.text + 'città\n');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a.tex')), L1('perché è così\ncittà\n'));
});

test('file Latin-1 con un carattere che non ci sta: diventa UTF-8 senza perdere niente', async (t) => {
  const dir = tmp(t, { 'a.tex': L1('è\n') });
  await project.writeText(dir, 'a.tex', 'è → Ω\n');
  assert.equal(fs.readFileSync(path.join(dir, 'a.tex'), 'utf8'), 'è → Ω\n');
});

test('fine riga: CRLF resta CRLF, LF resta LF, l\'editor vede sempre \\n', async (t) => {
  const dir = tmp(t, { 'w.tex': 'a\r\nb\r\n', 'u.tex': 'a\nb\n' });
  assert.equal(await project.readText(dir, 'w.tex'), 'a\nb\n');
  await project.writeText(dir, 'w.tex', 'a\nb\nc\n');
  await project.writeText(dir, 'u.tex', 'a\nb\nc\n');
  assert.equal(fs.readFileSync(path.join(dir, 'w.tex'), 'utf8'), 'a\r\nb\r\nc\r\n');
  assert.equal(fs.readFileSync(path.join(dir, 'u.tex'), 'utf8'), 'a\nb\nc\n');
});

test('scrittura: file nuovo in UTF-8, nessun file temporaneo lasciato', async (t) => {
  const dir = tmp(t);
  await project.writeText(dir, 'cap/nuovo.tex', 'è\n');
  await Promise.all(Array.from({ length: 8 }, (_, i) => project.writeText(dir, `f${i}.tex`, 'x'.repeat(100000))));
  assert.equal(fs.readFileSync(path.join(dir, 'cap/nuovo.tex'), 'utf8'), 'è\n');
  assert.deepEqual(fs.readdirSync(path.join(dir, 'cap')), ['nuovo.tex']);
  assert.equal(fs.readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0);
});

test('scrittura: un collegamento simbolico viene seguito', async (t) => {
  const dir = tmp(t, { 'vero.tex': 'a\n' });
  try { fs.symlinkSync(path.join(dir, 'vero.tex'), path.join(dir, 'link.tex')); } catch { return t.skip('collegamenti simbolici non permessi'); }
  await writeTextFile(path.join(dir, 'link.tex'), 'b\n');
  assert.ok(fs.lstatSync(path.join(dir, 'link.tex')).isSymbolicLink());
  assert.equal((await readTextFile(path.join(dir, 'vero.tex'))).text, 'b\n');
});

test('sostituzione nel progetto: conserva Latin-1 e CRLF', async (t) => {
  const dir = tmp(t, { 'a.tex': L1('perché uno\r\ncosì uno\r\n') });
  const r = await replaceInProject(dir, ['a.tex'], { query: 'uno', replacement: 'più' });
  assert.equal(r.count, 2);
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a.tex')), L1('perché più\r\ncosì più\r\n'));
});

test('cronologia: testo Latin-1 leggibile e ripristino identico al byte', async (t) => {
  const dir = tmp(t, { 'a.tex': L1('così\r\n') });
  const h = createHistory({ storeDir: path.join(tmp(t), 'h') });
  const v = await h.snapshot(dir, ['a.tex']);
  assert.equal(await h.readFile(v.id, 'a.tex'), 'così\r\n');
  fs.writeFileSync(path.join(dir, 'a.tex'), 'altro');
  await h.restoreFile(dir, v.id, 'a.tex');
  assert.deepEqual(fs.readFileSync(path.join(dir, 'a.tex')), L1('così\r\n'));
});
