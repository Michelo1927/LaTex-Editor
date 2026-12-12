import test from 'node:test';
import assert from 'node:assert/strict';
import { sectionNumbers } from '../src/renderer/outlinepanel.js';

const n = (kind, title, children = [], starred = false) => ({ kind, title, starred, children, file: 'm.tex', line: 1 });

const byTitle = (outline) => {
  const nums = sectionNumbers(outline);
  const out = {};
  for (const [node, num] of nums) out[node.title] = num;
  return out;
};

test('article: section, subsection, subsubsection numbered; starred and paragraph skipped', () => {
  const o = [
    n('section', 'Intro', [n('subsection', 'A', [n('subsubsection', 'A1', [n('paragraph', 'P')])]), n('subsection', 'B')]),
    n('section', 'Ringraziamenti', [], true),
    n('section', 'Metodo', [n('subsection', 'C')]),
  ];
  assert.deepEqual(byTitle(o), { Intro: '1', A: '1.1', A1: '1.1.1', B: '1.2', Metodo: '2', C: '2.1' });
});

test('book: chapters prefix sections, subsubsection not numbered, counters reset', () => {
  const o = [
    n('part', 'Prima', [
      n('chapter', 'Uno', [n('section', 'S', [n('subsection', 'SS', [n('subsubsection', 'SSS')])])]),
      n('chapter', 'Due', [n('section', 'T')]),
    ]),
    n('part', 'Seconda', [n('chapter', 'Tre')]),
  ];
  assert.deepEqual(byTitle(o), { Prima: 'I', Uno: '1', S: '1.1', SS: '1.1.1', Due: '2', T: '2.1', Seconda: 'II', Tre: '3' });
});

test('empty outline', () => {
  assert.equal(sectionNumbers([]).size, 0);
});
