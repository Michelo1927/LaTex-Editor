const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { exportZip, importZip } = require('../src/main/archive.js');

test('export and re-import a project as zip', async () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'arch-'));
  const proj = path.join(tmp, 'proj');
  fs.mkdirSync(path.join(proj, 'cap'), { recursive: true });
  fs.mkdirSync(path.join(proj, '.git'));
  fs.writeFileSync(path.join(proj, 'main.tex'), '\\documentclass{article}');
  fs.writeFileSync(path.join(proj, 'cap', 'uno.tex'), 'Ciao è');
  fs.writeFileSync(path.join(proj, '.git', 'HEAD'), 'x');
  const zip = path.join(tmp, 'out.zip');
  await exportZip(proj, zip);
  assert.ok(fs.statSync(zip).size > 0);
  assert.strictEqual(fs.readFileSync(zip).subarray(0, 2).toString(), 'PK');
  const dir = await importZip(zip, path.join(tmp, 'imported'));
  assert.strictEqual(fs.readFileSync(path.join(dir, 'cap', 'uno.tex'), 'utf8'), 'Ciao è');
  assert.ok(!fs.existsSync(path.join(dir, '.git')));
  fs.rmSync(tmp, { recursive: true, force: true });
});
