import test from 'node:test';
import assert from 'node:assert/strict';
import { parsePages, formatPages } from '../src/renderer/pagerange.js';

const pagine = (testo, totale = 10) => parsePages(testo, totale).pages;

test('parsePages: pagine singole e intervalli', () => {
  assert.deepEqual(pagine('1-3, 5'), [1, 2, 3, 5]);
  assert.deepEqual(pagine('7'), [7]);
  assert.deepEqual(pagine('8-'), [8, 9, 10]);
  assert.deepEqual(pagine('-3'), [1, 2, 3]);
  assert.deepEqual(pagine('10-'), [10]);
});

test('parsePages: scritture tolleranti, in ordine e senza doppioni', () => {
  assert.deepEqual(pagine(' 5 ; 1 - 3 2,'), [1, 2, 3, 5]);
  assert.deepEqual(pagine('1–3'), [1, 2, 3]);
  assert.deepEqual(pagine('4-2'), [2, 3, 4]);
});

test('parsePages: errori', () => {
  for (const t of ['', '  ', ',', null]) assert.match(parsePages(t, 10).error, /Scrivi quali pagine/);
  for (const t of ['a', '1-2-3', '-', '1.5']) assert.match(parsePages(t, 10).error, /Non capisco/);
  assert.match(parsePages('0', 10).error, /pagina 0 non c'è/);
  assert.match(parsePages('2-11', 10).error, /pagina 11 non c'è/);
  assert.match(parsePages('12-', 10).error, /pagina 12 non c'è/);
  assert.match(parsePages('1-999999999999', 10).error, /non c'è/);
});

test('formatPages', () => {
  assert.equal(formatPages([1, 2, 3, 5]), '1-3, 5');
  assert.equal(formatPages([4]), '4');
  assert.equal(formatPages([1, 2, 4, 6, 7]), '1-2, 4, 6-7');
  assert.equal(formatPages([]), '');
});
