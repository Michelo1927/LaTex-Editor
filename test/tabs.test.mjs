import test from 'node:test';
import assert from 'node:assert/strict';
import { addTab, closeTab, renameTabs, removeTabs, moveTab, tabLabels } from '../src/renderer/tabs.js';

test('addTab: in fondo e senza doppioni', () => {
  const l = ['a.tex', 'b.tex'];
  assert.deepEqual(addTab(l, 'c.tex'), ['a.tex', 'b.tex', 'c.tex']);
  assert.equal(addTab(l, 'a.tex'), l);
});

test('closeTab: attiva la vicina a destra, poi a sinistra', () => {
  assert.deepEqual(closeTab(['a', 'b', 'c'], 'b'), { list: ['a', 'c'], next: 'c' });
  assert.deepEqual(closeTab(['a', 'b', 'c'], 'c'), { list: ['a', 'b'], next: 'b' });
  assert.deepEqual(closeTab(['a'], 'a'), { list: [], next: null });
});

test('renameTabs: file e cartelle', () => {
  assert.deepEqual(
    renameTabs(['main.tex', 'cap/uno.tex', 'cap/due.tex', 'capitoli.tex'], 'cap', 'capitoli-v2'),
    ['main.tex', 'capitoli-v2/uno.tex', 'capitoli-v2/due.tex', 'capitoli.tex'],
  );
  assert.deepEqual(renameTabs(['a.tex'], 'a.tex', 'b.tex'), ['b.tex']);
});

test('removeTabs: toglie una cartella e sceglie la nuova attiva', () => {
  const l = ['main.tex', 'cap/uno.tex', 'cap/due.tex', 'bib.bib'];
  assert.deepEqual(removeTabs(l, 'cap', 'cap/uno.tex'), { list: ['main.tex', 'bib.bib'], next: 'bib.bib' });
  assert.deepEqual(removeTabs(l, 'cap', 'main.tex'), { list: ['main.tex', 'bib.bib'], next: 'main.tex' });
  assert.deepEqual(removeTabs(['cap/uno.tex'], 'cap', 'cap/uno.tex'), { list: [], next: null });
});

test('moveTab', () => {
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'c', 'a'), ['c', 'a', 'b']);
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'a', null), ['b', 'c', 'a']);
  assert.deepEqual(moveTab(['a', 'b', 'c'], 'a', 'c'), ['b', 'a', 'c']);
});

test('tabLabels: la cartella solo quando i nomi si ripetono', () => {
  const m = tabLabels(['main.tex', 'cap1/intro.tex', 'cap2/intro.tex', 'intro.tex']);
  assert.deepEqual(m.get('main.tex'), { name: 'main.tex', dir: '' });
  assert.deepEqual(m.get('cap1/intro.tex'), { name: 'intro.tex', dir: 'cap1' });
  assert.deepEqual(m.get('intro.tex'), { name: 'intro.tex', dir: '/' });
});
