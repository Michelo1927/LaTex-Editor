'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { createHistory } = require('../src/main/history');

function setup() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'hist-'));
  const proj = path.join(root, 'proj');
  const store = path.join(root, 'store');
  fs.mkdirSync(proj);
  return { root, proj, store, hist: createHistory({ storeDir: store }) };
}
const write = (proj, rel, data) => {
  const f = path.join(proj, rel);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, data);
};

test('snapshot, dedupe, changed and list order', async () => {
  const { proj, hist } = setup();
  write(proj, 'main.tex', 'v1');
  const v1 = await hist.snapshot(proj, ['main.tex']);
  assert.deepStrictEqual(v1.changed.added, ['main.tex']);
  assert.strictEqual(await hist.snapshot(proj, ['main.tex']), null);
  write(proj, 'main.tex', 'v2');
  write(proj, 'ch/a.tex', 'A');
  const v2 = await hist.snapshot(proj, ['main.tex', 'ch/a.tex']);
  assert.deepStrictEqual(v2.changed.modified, ['main.tex']);
  assert.deepStrictEqual(v2.changed.added, ['ch/a.tex']);
  const v3 = await hist.snapshot(proj, ['main.tex'], { auto: false });
  assert.deepStrictEqual(v3.changed.removed, ['ch/a.tex']);
  const list = await hist.list();
  assert.strictEqual(list.length, 3);
  assert.strictEqual(list[0].id, v3.id);
  assert.strictEqual(list[0].auto, false);
  assert.strictEqual(await hist.readFile(v1.id, 'main.tex'), 'v1');
  assert.strictEqual(await hist.readFile(v2.id, 'main.tex'), 'v2');
  assert.strictEqual(await hist.readFile(v2.id, 'nope.tex'), null);
});

test('label forces a version and setLabel works', async () => {
  const { proj, hist } = setup();
  write(proj, 'a.tex', 'x');
  await hist.snapshot(proj, ['a.tex']);
  const lab = await hist.snapshot(proj, ['a.tex'], { label: 'Bozza', auto: false });
  assert.ok(lab);
  assert.strictEqual(lab.label, 'Bozza');
  assert.deepStrictEqual(lab.changed, { added: [], modified: [], removed: [] });
  await hist.setLabel(lab.id, null);
  assert.strictEqual((await hist.list())[0].label, null);
  await hist.setLabel(lab.id, 'Finale');
  assert.strictEqual((await hist.list())[0].label, 'Finale');
});

test('binary files and big files', async () => {
  const { proj, hist } = setup();
  const bin = Buffer.from([0x89, 0x50, 0, 1, 2, 255]);
  write(proj, 'img.png', bin);
  write(proj, 'big.bin', Buffer.alloc(5 * 1024 * 1024 + 1, 65));
  const v = await hist.snapshot(proj, ['img.png', 'big.bin', 'missing.tex']);
  assert.deepStrictEqual(Object.keys(v.files), ['img.png']);
  assert.strictEqual(await hist.readFile(v.id, 'img.png'), null);
  write(proj, 'img.png', 'text now');
  await hist.restoreFile(proj, v.id, 'img.png');
  assert.deepStrictEqual(fs.readFileSync(path.join(proj, 'img.png')), bin);
});

test('restoreFile and restoreAll create dirs and keep newer files', async () => {
  const { proj, hist } = setup();
  write(proj, 'main.tex', 'old');
  write(proj, 'sec/one.tex', 'one');
  const v = await hist.snapshot(proj, ['main.tex', 'sec/one.tex']);
  write(proj, 'main.tex', 'new');
  fs.rmSync(path.join(proj, 'sec'), { recursive: true });
  write(proj, 'later.tex', 'later');
  await hist.restoreFile(proj, v.id, 'sec/one.tex');
  assert.strictEqual(fs.readFileSync(path.join(proj, 'sec/one.tex'), 'utf8'), 'one');
  assert.strictEqual(fs.readFileSync(path.join(proj, 'main.tex'), 'utf8'), 'new');
  const rels = (await hist.restoreAll(proj, v.id)).sort();
  assert.deepStrictEqual(rels, ['main.tex', 'sec/one.tex']);
  assert.strictEqual(fs.readFileSync(path.join(proj, 'main.tex'), 'utf8'), 'old');
  assert.strictEqual(fs.readFileSync(path.join(proj, 'later.tex'), 'utf8'), 'later');
});

test('path traversal is rejected', async () => {
  const { root, proj, store, hist } = setup();
  write(proj, 'a.tex', 'a');
  const v = await hist.snapshot(proj, ['a.tex']);
  // tamper index to include an escaping path
  const idxPath = path.join(store, 'index.json');
  const idx = JSON.parse(fs.readFileSync(idxPath, 'utf8'));
  idx.versions[0].files['../evil.tex'] = idx.versions[0].files['a.tex'];
  fs.writeFileSync(idxPath, JSON.stringify(idx));
  await assert.rejects(hist.restoreFile(proj, v.id, '../evil.tex'));
  await assert.rejects(hist.restoreAll(proj, v.id));
  assert.ok(!fs.existsSync(path.join(root, 'evil.tex')));
  // snapshot ignores escaping paths
  write(root, 'outside.tex', 'o');
  const v2 = await hist.snapshot(proj, ['a.tex', '../outside.tex'], { label: 'x' });
  assert.deepStrictEqual(Object.keys(v2.files), ['a.tex']);
});

test('concurrent snapshots are serialized', async () => {
  const { proj, hist } = setup();
  write(proj, 'a.tex', 'same');
  const results = await Promise.all(Array.from({ length: 8 }, () => hist.snapshot(proj, ['a.tex'])));
  assert.strictEqual(results.filter(Boolean).length, 1);
  assert.strictEqual((await hist.list()).length, 1);
});

test('pruning keeps labeled and newest 300 auto, gc removes blobs', async () => {
  const { proj, store, hist } = setup();
  write(proj, 'a.tex', 'content 0');
  const first = await hist.snapshot(proj, ['a.tex'], { label: 'Keep' });
  const firstHash = first.files['a.tex'];
  for (let i = 1; i <= 303; i++) {
    write(proj, 'a.tex', 'content ' + i);
    await hist.snapshot(proj, ['a.tex']);
  }
  const list = await hist.list();
  assert.strictEqual(list.length, 301);
  assert.ok(list.some((v) => v.label === 'Keep'));
  assert.ok(fs.existsSync(path.join(store, 'blobs', firstHash)));
  // dropped autos (content 1..3) have no blob left
  const blobs = fs.readdirSync(path.join(store, 'blobs'));
  assert.strictEqual(blobs.length, 301);
  assert.strictEqual(await hist.readFile(list[list.length - 1].id, 'a.tex'), 'content 0');
});

test('index persists across instances', async () => {
  const { proj, store, hist } = setup();
  write(proj, 'a.tex', 'persist');
  const v = await hist.snapshot(proj, ['a.tex']);
  const again = createHistory({ storeDir: store });
  assert.strictEqual((await again.list())[0].id, v.id);
  assert.strictEqual(await again.readFile(v.id, 'a.tex'), 'persist');
});
