import test from 'node:test';
import assert from 'node:assert/strict';
import { inkPoints, letterAt } from '../src/renderer/letterdust.js';

test('inkPoints: solo i punti che non sono carta bianca o trasparente', () => {
  const px = [
    [255, 255, 255, 255], [0, 0, 0, 255], [240, 240, 240, 255], // carta, testo, quasi bianco
    [255, 128, 0, 255], [0, 0, 0, 0], [20, 20, 160, 255], // immagine, trasparente, link blu
  ];
  assert.deepEqual(inkPoints(Uint8ClampedArray.from(px.flat()), 3, 2), [[1, 0], [0, 1], [2, 1]]);
});

test('letterAt: parte dall\'editor, passa sopra e arriva sulla pagina', () => {
  const p = { x0: 100, y0: 300, x1: 900, y1: 200, lift: 80, delay: 0.2 };
  assert.equal(letterAt(p, 0.2), null, 'prima del suo turno non si vede');
  assert.equal(letterAt(p, 0.86), null, 'arrivata');
  const inizio = letterAt(p, 0.201);
  assert.ok(Math.abs(inizio.x - 100) < 1 && Math.abs(inizio.y - 300) < 1 && inizio.alpha === 1);
  const mezzo = letterAt(p, 0.2 + 0.65 / 2);
  assert.ok(Math.abs(mezzo.x - 500) < 1 && mezzo.y < 200, 'a metà è al centro, più in alto dei due estremi');
  const fine = letterAt(p, 0.849);
  assert.ok(Math.abs(fine.x - 900) < 1 && Math.abs(fine.y - 200) < 1 && fine.alpha < 0.05, 'si spegne arrivando');
});
