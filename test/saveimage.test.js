const test = require('node:test');
const assert = require('node:assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { saveImage, safeFileBase } = require('../src/main/project.js');

test('safeFileBase: nomi adatti a \\includegraphics', () => {
  assert.strictEqual(safeFileBase('Schermata del 15 dicembre'), 'Schermata-del-15-dicembre');
  assert.strictEqual(safeFileBase('perché è così.png'), 'perche-e-cosi');
  assert.strictEqual(safeFileBase('grafico v1.2'), 'grafico-v12');
  assert.strictEqual(safeFileBase('../../fuori'), 'fuori');
  assert.strictEqual(safeFileBase('***'), '');
});

test('saveImage: crea la cartella, non sovrascrive, resta nel progetto', async () => {
  const proj = fs.mkdtempSync(path.join(os.tmpdir(), 'img-'));
  const data = new Uint8Array([137, 80, 78, 71]);
  assert.strictEqual(await saveImage(proj, 'immagini', 'schema', 'png', data), 'immagini/schema.png');
  assert.strictEqual(await saveImage(proj, 'immagini/', 'schema', 'png', data), 'immagini/schema-2.png');
  assert.deepStrictEqual([...fs.readFileSync(path.join(proj, 'immagini', 'schema.png'))], [...data]);
  assert.strictEqual(await saveImage(proj, '', '', 'jpg', data), 'immagine.jpg');
  await assert.rejects(saveImage(proj, '../fuori', 'x', 'png', data), /fuori dal progetto/);
  await assert.rejects(saveImage(proj, 'immagini', 'x', 'exe', data), /non supportato/);
  fs.rmSync(proj, { recursive: true, force: true });
});
