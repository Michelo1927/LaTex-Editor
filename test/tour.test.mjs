import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { placeCard, tourSteps } from '../src/renderer/tour.js';

const CARD = { width: 340, height: 200 };
const MINIMA = { width: 900, height: 530 };
const rect = (left, top, right, bottom) => ({ left, top, right, bottom });

/** Il riquadro sta tutto nella finestra e non copre la parte in luce. */
function libero(target, win) {
  const p = placeCard(target, CARD, win);
  assert.ok(p.left >= 0 && p.top >= 0 && p.left + CARD.width <= win.width && p.top + CARD.height <= win.height, 'dentro la finestra');
  assert.ok(p.left >= target.right || p.left + CARD.width <= target.left || p.top >= target.bottom || p.top + CARD.height <= target.top, 'non copre la parte mostrata');
  return p;
}

test('placeCard: accanto ai pannelli, sotto e sopra alle barre', () => {
  assert.ok(libero(rect(0, 44, 180, 506), MINIMA).left > 180, 'barra laterale: a destra');
  assert.ok(libero(rect(576, 44, 900, 506), MINIMA).left < 236, 'PDF: a sinistra');
  assert.ok(libero(rect(860, 6, 892, 38), MINIMA).top > 38, 'pulsante in alto a destra: sotto');
  assert.ok(libero(rect(190, 508, 240, 528), MINIMA).top < 308, 'tasto Log: sopra');
});

test('placeCard: al centro senza niente da mostrare, in fondo se non c\'è posto', () => {
  assert.deepEqual(placeCard(null, CARD, MINIMA), { left: 280, top: 165 });
  const p = placeCard(rect(185, 142, 571, 506), CARD, MINIMA); // l'editor nella finestra minima
  assert.ok(p.top > 142 + 5 * 22 && p.top + CARD.height < 506, 'le prime righe restano libere');
});

test('tourSteps: ogni tappa mostra qualcosa che esiste nella pagina', () => {
  const html = fs.readFileSync(new URL('../src/renderer/index.html', import.meta.url), 'utf8');
  for (const hasProject of [true, false]) {
    const steps = tourSteps(hasProject);
    assert.equal(steps.length, 9, 'il README parla di nove tappe');
    assert.deepEqual(steps.map((s) => !!s.welcome), steps.map((_, i) => !hasProject && (i === 0 || i === 8)));
    for (const { target, title, text } of steps) {
      assert.ok(title && text);
      const nome = target.slice(1);
      assert.match(html, target[0] === '#' ? new RegExp(`id="${nome}"`) : new RegExp(`class="[^"]*\\b${nome}\\b`), target);
    }
  }
});
