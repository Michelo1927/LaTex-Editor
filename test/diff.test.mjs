import test from 'node:test';
import assert from 'node:assert';
import { changesBetween, diffLines, minimalChange } from '../src/renderer/diff.js';

const summary = (d) => d.map((r) => (r.type === 'same' ? ' ' : r.type === 'add' ? '+' : '-') + r.text).join('|');

test('identical and empty inputs', () => {
  assert.deepStrictEqual(diffLines('', ''), []);
  assert.strictEqual(summary(diffLines('a\nb\n', 'a\nb\n')), ' a| b');
});

test('add and delete everything', () => {
  const add = diffLines('', 'x\ny');
  assert.deepStrictEqual(add.map((r) => [r.type, r.aLine, r.bLine]), [['add', null, 1], ['add', null, 2]]);
  const del = diffLines('x\ny', '');
  assert.deepStrictEqual(del.map((r) => [r.type, r.aLine, r.bLine]), [['del', 1, null], ['del', 2, null]]);
});

test('modification in the middle with line numbers', () => {
  const d = diffLines('a\nb\nc\nd', 'a\nB\nc\nd\ne');
  assert.strictEqual(summary(d), ' a|-b|+B| c| d|+e');
  assert.deepStrictEqual([d[1].aLine, d[1].bLine, d[2].aLine, d[2].bLine], [2, null, null, 2]);
  assert.deepStrictEqual([d[3].aLine, d[3].bLine], [3, 3]);
});

test('insertion shifts line numbers', () => {
  const d = diffLines('a\nb\nc', 'a\nx\ny\nb\nc');
  assert.strictEqual(summary(d), ' a|+x|+y| b| c');
  assert.deepStrictEqual([d[3].aLine, d[3].bLine], [2, 4]);
});

test('reconstructs both sides on random edits', () => {
  let seed = 12345;
  const rnd = (n) => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed % n; };
  for (let t = 0; t < 50; t++) {
    const a = Array.from({ length: rnd(40) }, () => 'l' + rnd(8));
    const b = Array.from({ length: rnd(40) }, () => 'l' + rnd(8));
    const d = diffLines(a.join('\n'), b.join('\n'));
    assert.deepStrictEqual(d.filter((r) => r.type !== 'add').map((r) => r.text), a);
    assert.deepStrictEqual(d.filter((r) => r.type !== 'del').map((r) => r.text), b);
  }
});

test('CRLF treated as LF and performance on large input', () => {
  assert.strictEqual(summary(diffLines('a\r\nb', 'a\nb')), ' a| b');
  const a = Array.from({ length: 20000 }, (_, i) => 'line ' + i);
  const b = a.slice();
  b[100] = 'changed'; b.splice(5000, 3); b.splice(15000, 0, 'new1', 'new2');
  const t0 = Date.now();
  const d = diffLines(a.join('\n'), b.join('\n'));
  assert.ok(Date.now() - t0 < 3000);
  assert.strictEqual(d.filter((r) => r.type === 'add').length, 3);
  assert.strictEqual(d.filter((r) => r.type === 'del').length, 4);
});

test('minimalChange: cambia solo la parte diversa', () => {
  const apply = (a, c) => (c ? a.slice(0, c.from) + c.insert + a.slice(c.to) : a);
  assert.equal(minimalChange('uguale', 'uguale'), null);
  assert.deepEqual(minimalChange('abXcd', 'abYYcd'), { from: 2, to: 3, insert: 'YY' });
  const cases = ['', 'a', 'aa', 'aaa', 'aba', 'abab', 'riga 1\nriga 2\n', 'riga 1\nriga 1\nriga 2\n', 'x\u{1D6FC}y', 'x\u{1D6FD}y'];
  for (const a of cases) for (const b of cases) assert.equal(apply(a, minimalChange(a, b)), b);
});

test('changesBetween: una modifica per ogni gruppo di righe diverse', () => {
  const apply = (a, changes) => [...changes].reverse().reduce((t, c) => t.slice(0, c.from) + c.insert + t.slice(c.to), a);
  const a = 'uno\ndue\ntre\nquattro\ncinque';
  const b = 'uno!\ndue\ntre\nquattro\nsei\ncinque\n';
  assert.deepStrictEqual(changesBetween(a, b)[0], { from: 3, to: 3, insert: '!' });
  assert.deepStrictEqual(changesBetween(a, a), []);
  for (const [x, y] of [[a, b], [b, a], ['', a], [a, ''], ['a\n\n\nb', 'a\n\nb\n'], ['a', 'a\n']]) assert.strictEqual(apply(x, changesBetween(x, y)), y);
});
