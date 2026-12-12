'use strict';
const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { findTectonic, compile, cancelCompile, _assetSuffix } = require('../src/main/tectonic');

function tmp() {
  return fs.mkdtempSync(path.join(os.tmpdir(), 'tectonic-test-'));
}

test('_assetSuffix selects the right asset per platform', () => {
  assert.strictEqual(_assetSuffix('win32', 'x64'), 'x86_64-pc-windows-msvc.zip');
  assert.strictEqual(_assetSuffix('darwin', 'x64'), 'x86_64-apple-darwin.tar.gz');
  assert.strictEqual(_assetSuffix('darwin', 'arm64'), 'aarch64-apple-darwin.tar.gz');
  assert.strictEqual(_assetSuffix('linux', 'x64'), 'x86_64-unknown-linux-gnu.tar.gz');
  assert.throws(() => _assetSuffix('freebsd', 'x64'));
});

test('findTectonic returns an existing customPath', async () => {
  const dir = tmp();
  const fake = path.join(dir, 'my-tectonic.exe');
  fs.writeFileSync(fake, '');
  try {
    assert.strictEqual(await findTectonic({ userDataDir: dir, customPath: fake }), fake);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('findTectonic ignores a missing customPath and returns string|null', async () => {
  const dir = tmp();
  try {
    const r = await findTectonic({ userDataDir: dir, customPath: path.join(dir, 'nope') });
    assert.ok(r === null || typeof r === 'string');
    assert.notStrictEqual(r, path.join(dir, 'nope'));
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('findTectonic falls back to <userDataDir>/bin', async () => {
  const dir = tmp();
  const bin = path.join(dir, 'bin');
  fs.mkdirSync(bin);
  const exe = path.join(bin, process.platform === 'win32' ? 'tectonic.exe' : 'tectonic');
  fs.writeFileSync(exe, '');
  try {
    const r = await findTectonic({ userDataDir: dir });
    assert.ok(typeof r === 'string' && fs.existsSync(r)); // PATH hit or local copy
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

// Fake "tectonic": node itself runs a script that parses the same argv.
const FAKE = `
const fs = require('fs'), path = require('path');
const a = process.argv.slice(2);
const out = a[a.indexOf('--outdir') + 1];
const base = path.basename(process.argv[1], '.js');
console.log('fake out'); console.error('fake err');
if (process.env.FAKE_HANG) { setInterval(() => {}, 1000); }
else if (process.env.FAKE_FAIL) { process.exit(1); }
else { fs.writeFileSync(path.join(out, base + '.pdf'), '%PDF'); fs.writeFileSync(path.join(out, base + '.log'), 'log'); }
`;

test('compile with a fake engine produces a fresh pdf and creates outDir', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'main.js'), FAKE);
  const chunks = [];
  try {
    const r = await compile({
      tectonicPath: process.execPath, projectDir: dir, mainFile: 'main.js',
      outDir: path.join(dir, 'build', 'out'), onOutput: (c) => chunks.push(c),
    });
    assert.strictEqual(r.ok, true);
    assert.strictEqual(r.exitCode, 0);
    assert.strictEqual(r.cancelled, false);
    assert.ok(r.pdfPath && fs.existsSync(r.pdfPath));
    assert.ok(r.logPath);
    assert.strictEqual(r.synctexPath, null);
    assert.match(r.stdout, /fake out/);
    assert.match(r.stderr, /fake err/);
    assert.match(chunks.join(''), /fake out/);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compile ignores a stale pdf when the run fails', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'main.js'), FAKE);
  fs.mkdirSync(path.join(dir, 'out'));
  const stale = path.join(dir, 'out', 'main.pdf');
  fs.writeFileSync(stale, 'old');
  const old = new Date(Date.now() - 3600 * 1000);
  fs.utimesSync(stale, old, old);
  process.env.FAKE_FAIL = '1';
  try {
    const r = await compile({ tectonicPath: process.execPath, projectDir: dir, mainFile: 'main.js', outDir: 'out' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.exitCode, 1);
    assert.strictEqual(r.pdfPath, null);
  } finally {
    delete process.env.FAKE_FAIL;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('cancelCompile kills a running compile', async () => {
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'main.js'), FAKE);
  process.env.FAKE_HANG = '1';
  try {
    const p = compile({ tectonicPath: process.execPath, projectDir: dir, mainFile: 'main.js', outDir: 'out' });
    await new Promise((r) => setTimeout(r, 400));
    assert.strictEqual(cancelCompile(), true);
    const r = await p;
    assert.strictEqual(r.cancelled, true);
    assert.strictEqual(r.ok, false);
    assert.strictEqual(cancelCompile(), false);
  } finally {
    delete process.env.FAKE_HANG;
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

test('compile reports spawn failure without throwing', async () => {
  const dir = tmp();
  try {
    const r = await compile({ tectonicPath: path.join(dir, 'missing.exe'), projectDir: dir, mainFile: 'main.tex', outDir: 'out' });
    assert.strictEqual(r.ok, false);
    assert.strictEqual(r.pdfPath, null);
    assert.ok(r.stderr.length > 0);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});
