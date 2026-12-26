import test from 'node:test';
import assert from 'node:assert';
import { ChangeSet, Text } from '@codemirror/state';
import { rebase } from '../src/renderer/rebase.js';

/** edits: modifiche { from, to, insert } fatte nell'editor una dopo l'altra. */
function merge(base, edits, theirs) {
  let written = ChangeSet.empty(base.length);
  for (const e of edits) written = written.compose(ChangeSet.of(e, written.newLength));
  const mine = written.apply(Text.of(base.split('\n')));
  return rebase(written, base, theirs).apply(mine).toString();
}
const cane = (t) => t.replaceAll('gatto', 'cane');

test('le modifiche fatte sul disco e quelle scritte intanto restano tutte e due', () => {
  const base = 'Il gatto nero.\nRiga due.\nUn altro gatto.\nFine.';
  const at = base.indexOf('due') + 3;
  assert.strictEqual(merge(base, [{ from: at, insert: ', nuova' }], cane(base)), 'Il cane nero.\nRiga due, nuova.\nUn altro cane.\nFine.');
  assert.strictEqual(merge(base, [{ from: base.length, insert: '\nAncora.' }, { from: 0, insert: 'Ciao. ' }], cane(base)), 'Ciao. ' + cane(base) + '\nAncora.');
  assert.strictEqual(merge(base, [], cane(base)), cane(base));
  assert.strictEqual(merge(base, [{ from: 0, insert: 'x' }], base), 'x' + base);
});

test('nello stesso punto non si perde quello che si sta scrivendo', () => {
  const base = 'a\nIl gatto\nb';
  assert.match(merge(base, [{ from: 10, insert: ' grigio' }], 'a\nIl cane\nb'), /^a\nIl cane grigio\nb$/);
  const out = merge(base, [{ from: base.length, insert: ' parola' }], 'tutto diverso');
  assert.ok(out.includes('parola') && out.replace(' parola', '') === 'tutto diverso', out);
  // Una riga cancellata da chi scrive e cambiata sul disco
  assert.ok(!merge(base, [{ from: 2, to: 11 }], 'a\nIl cane\nb').includes('gatto'));
});

test('parole scritte a caso, anche fra righe uguali: ci sono tutte e il resto è quello del disco', () => {
  let seed = 7;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) % 2147483648; return (seed >> 8) % n; };
  for (let i = 0; i < 500; i++) {
    const base = Array.from({ length: 1 + rnd(12) }, () => ['gatto', 'il gatto e il gatto', '', 'riga'][rnd(4)]).join('\n');
    const edits = [];
    let text = base;
    for (let k = 0; k < 1 + rnd(4); k++) {
      const [from, insert] = [rnd(text.length + 1), `<${k}>`];
      if (/<\d?$/.test(text.slice(0, from))) continue; // non dentro una parola già scritta
      edits.push({ from, insert });
      text = text.slice(0, from) + insert + text.slice(from);
    }
    const out = merge(base, edits, cane(base));
    for (const { insert } of edits) assert.strictEqual(out.split(insert).length, 2, JSON.stringify([base, text, out]));
    assert.strictEqual(out.replace(/<\d>/g, ''), cane(base));
  }
});
