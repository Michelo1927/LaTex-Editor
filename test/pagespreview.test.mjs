import test from 'node:test';
import assert from 'node:assert/strict';
import { autoColumns, sheetWidth } from '../src/renderer/pagespreview.js';

test('autoColumns: poche pagine grandi, molte più piccole', () => {
  assert.equal(autoColumns(1, 800), 1);
  assert.equal(autoColumns(2, 800), 2);
  assert.equal(autoColumns(4, 800), 2);
  assert.equal(autoColumns(5, 800), 3);
  assert.equal(autoColumns(70, 540), 2);
});

test('sheetWidth: le colonne riempiono la larghezza, una pagina sola sta tutta in vista', () => {
  assert.equal(sheetWidth({ columns: 2, width: 648, height: 500, ratio: 0.7, fit: false }), 300);
  assert.equal(sheetWidth({ columns: 1, width: 800, height: 556, ratio: 0.7, fit: true }), 350);
  assert.equal(sheetWidth({ columns: 1, width: 400, height: 2000, ratio: 0.7, fit: true }), 368);
  assert.equal(sheetWidth({ columns: 6, width: 100, height: 500, ratio: 0.7, fit: false }), 60);
});
