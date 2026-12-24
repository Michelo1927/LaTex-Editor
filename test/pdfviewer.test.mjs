import test from 'node:test';
import assert from 'node:assert/strict';
import {
  clientToPdfPoint,
  clampScale,
  pdfRectToCss,
  computeTops,
  pageIndexAt,
} from '../src/renderer/pdfviewer-utils.js';

test('clientToPdfPoint divides by scale', () => {
  assert.deepEqual(clientToPdfPoint(200, 100, 2), { x: 100, y: 50 });
  assert.deepEqual(clientToPdfPoint(30, 60, 0.5), { x: 60, y: 120 });
  assert.deepEqual(clientToPdfPoint(10, 10, 0), { x: 10, y: 10 });
});

test('clampScale limits to 0.25-5', () => {
  assert.equal(clampScale(0.1), 0.25);
  assert.equal(clampScale(9), 5);
  assert.equal(clampScale(1.5), 1.5);
  assert.equal(clampScale(NaN), 1);
});

test('pdfRectToCss scales and enforces min size', () => {
  assert.deepEqual(pdfRectToCss({ x: 10, y: 20, width: 100, height: 0 }, 2), {
    left: 20, top: 40, width: 200, height: 4,
  });
});

test('computeTops / pageIndexAt', () => {
  const heights = [100, 100, 50];
  const { tops, total } = computeTops(heights, 12, 12);
  assert.deepEqual(tops, [12, 124, 236]);
  assert.equal(total, 236 + 50 + 12);
  assert.equal(pageIndexAt(tops, heights, 0), 0);
  assert.equal(pageIndexAt(tops, heights, 123), 0);
  assert.equal(pageIndexAt(tops, heights, 124), 1);
  assert.equal(pageIndexAt(tops, heights, 9999), 2);
  assert.equal(pageIndexAt([], [], 5), -1);
});

import { rectToPercent, destTarget } from '../src/renderer/pdfviewer-utils.js';

test('rectToPercent normalizes and converts to percentages', () => {
  assert.deepEqual(rectToPercent([50, 80, 10, 40], 100, 200), { left: 10, top: 20, width: 40, height: 20 });
  assert.equal(rectToPercent([1, 1, 1, 5], 100, 100), null);
  assert.equal(rectToPercent(null, 100, 100), null);
});

test('destTarget converts bottom-left dest to top-left y', () => {
  assert.deepEqual(destTarget([{}, { name: 'XYZ' }, 72, 700, null], 800), { x: 72, y: 100 });
  assert.deepEqual(destTarget([{}, { name: 'XYZ' }, null, null, null], 800), { x: null, y: null });
  assert.deepEqual(destTarget([{}, { name: 'FitH' }, 500], 800), { x: null, y: 300 });
  assert.deepEqual(destTarget([{}, { name: 'FitR' }, 10, 20, 30, 600], 800), { x: 10, y: 200 });
  assert.deepEqual(destTarget([{}, { name: 'Fit' }], 800), { x: null, y: null });
  assert.equal(destTarget([{}, { name: 'XYZ' }, 0, 900, 0], 800).y, 0);
});

import { buildPageText, foldText, findMatches, rangeRects } from '../src/renderer/pdfviewer-utils.js';

const fold = (s, cs) => foldText(s, cs).text;

test('foldText ignora accenti, maiuscole e spazi multipli; scompone le legature', () => {
  assert.equal(fold('Perché  È\nCOSÌ'), 'perche e cosi');
  assert.equal(fold('Perché', true), 'Perche');
  assert.equal(fold('ﬁne'), 'fine');
  assert.equal(fold('esem-\npio'), 'esempio');
  assert.equal(fold('Anti-\nCristo'), 'anticristo');
});

test('findMatches restituisce intervalli nel testo originale', () => {
  const str = 'Il perché è qui. PERCHE no.';
  const m = findMatches(foldText(str), fold('perche'));
  assert.deepEqual(m.map(([a, b]) => str.slice(a, b)), ['perché', 'PERCHE']);
  const cs = findMatches(foldText(str, true), fold('PERCHE', true));
  assert.deepEqual(cs.map(([a, b]) => str.slice(a, b)), ['PERCHE']);
  assert.deepEqual(findMatches(foldText(str), ''), []);
});

test('ricerca attraverso item e righe diverse', () => {
  const items = [
    { str: 'fine della', transform: [10, 0, 0, 10, 100, 700], width: 50, hasEOL: true },
    { str: 'riga', transform: [10, 0, 0, 10, 100, 688], width: 20 },
  ];
  const { str, starts } = buildPageText(items);
  assert.equal(str, 'fine della\nriga');
  assert.deepEqual(starts, [0, 11]);
  const [[a, b]] = findMatches(foldText(str), fold('della riga'));
  const rects = rangeRects(items, starts, 800, a, b);
  assert.equal(rects.length, 2);
  assert.equal(rects[0].x, 125); // 'fine ' = 5/10 della larghezza 50
  assert.equal(rects[0].width, 25);
  assert.equal(rects[1].x, 100);
  assert.equal(rects[1].width, 20);
  assert.ok(Math.abs(rects[0].y - (800 - 700 - 8.2)) < 1e-9);
});

test('nearestRect: dal margine sceglie la riga alla stessa altezza', async () => {
  const { nearestRect } = await import('../src/renderer/pdfviewer-utils.js');
  const line = (top, left = 100, right = 500) => ({ left, right, top, bottom: top + 14 });
  const rects = [line(100), line(118), line(136, 120)];
  assert.equal(nearestRect(rects, 40, 122), 1); // margine sinistro, seconda riga
  assert.equal(nearestRect(rects, 300, 116), 0); // interlinea, più vicina alla prima riga
  assert.equal(nearestRect(rects, 600, 145), 2); // margine destro, terza riga
  assert.equal(nearestRect(rects, 300, 400), 2); // sotto il testo: l'ultima riga
  assert.equal(nearestRect([], 0, 0), -1);
});

// Le immagini vanno trovate tutte e al posto giusto: nel PDF scuro sono le uniche a non cambiare.
test('imageRegions trova immagini normali, ripetute, in gruppi, ruotate e ritagliate', async () => {
  const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { imageRegions } = await import('../src/renderer/pdfviewer-utils.js');
  const { pdfConImmagini } = (await import('./e2e/util.cjs')).default;
  const task = pdfjs.getDocument({ data: new Uint8Array(pdfConImmagini()), verbosity: 0 });
  const page = await (await task.promise).getPage(1);
  const ops = await page.getOperatorList();
  // controllo del controllo: il PDF contiene davvero i casi difficili
  assert.ok(ops.fnArray.includes(pdfjs.OPS.beginGroup), 'gruppo di trasparenza');
  for (const scale of [1, 2.5]) {
    const regions = imageRegions(ops, pdfjs.OPS, page.getViewport({ scale }));
    // riquadri in coordinate PDF [x0, y0, x1, y1]
    const boxes = regions.map(({ box: [a, b, c, d] }) => [a * 600, 800 - d * 800, c * 600, 800 - b * 800].map(Math.round));
    assert.deepEqual(boxes, [
      [50, 650, 150, 730],
      [50, 500, 110, 560], [150, 500, 210, 560], [250, 500, 310, 560], [350, 500, 410, 560],
      [50, 350, 150, 430],
      [240, 330, 360, 450],
      [50, 200, 90, 240],
    ]);
  }
  await task.destroy();
});

// Durante il disegno pdf.js raggruppa le immagini ripetute (getOperatorList invece no).
test('imageRegions: comandi raggruppati e maschere di trasparenza', async () => {
  const { OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { imageRegions } = await import('../src/renderer/pdfviewer-utils.js');
  const viewport = { transform: [1, 0, 0, -1, 0, 100], width: 100, height: 100 };
  const run = (...ops) => imageRegions({ fnArray: ops.map((o) => o[0]), argsArray: ops.map((o) => o[1] ?? null) }, OPS, viewport)
    .map(({ box }) => box.map((v) => Math.round(v * 100)));
  assert.deepEqual(
    run([OPS.save], [OPS.transform, [2, 0, 0, 2, 0, 0]], [OPS.paintImageXObjectRepeat, ['a', 5, 10, [0, 0, 20, 10]]], [OPS.restore]),
    [[0, 80, 10, 100], [40, 60, 50, 80]],
  );
  assert.deepEqual(
    run([OPS.paintInlineImageXObjectGroup, [{}, [{ transform: [10, 0, 0, 10, 30, 0] }]]]),
    [[30, 90, 40, 100]],
  );
  // l'immagine dentro la definizione di una maschera non si vede; quella dopo sì
  assert.deepEqual(
    run([OPS.beginGroup, [{ smask: {} }]], [OPS.paintImageXObject, ['m', 1, 1]], [OPS.endGroup, [{}]],
      [OPS.transform, [50, 0, 0, 50, 0, 0]], [OPS.paintImageXObject, ['a', 1, 1]]),
    [[0, 50, 50, 100]],
  );
});
