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
