'use strict';
const test = require('node:test');
const assert = require('node:assert');
const { biberVersionFor, needsBiber } = require('../src/main/biber');

test('biberVersionFor: tabella di compatibilità del manuale', () => {
  assert.strictEqual(biberVersionFor('3.17'), '2.17');
  assert.strictEqual(biberVersionFor('3.18b'), '2.18');
  assert.strictEqual(biberVersionFor('3.5'), '2.6');
  assert.strictEqual(biberVersionFor('3.6'), '2.6');
  assert.strictEqual(biberVersionFor('3.7'), '2.7');
  assert.strictEqual(biberVersionFor('3.20'), '2.20');
  assert.strictEqual(biberVersionFor('3.23'), '2.24');
  for (const v of ['3.99', '2.9', 'boh', '', undefined]) assert.strictEqual(biberVersionFor(v), null);
});

const LOG = 'This is XeTeX\nPackage: biblatex 2022/02/02 v3.17 programmable bibliographies (PK/MW)\n';
// messaggi veri di Tectonic 0.17 e di biber (Biber.pm)
const MISMATCH = 'error: the external tool exited with an error code; its stdout was:\n\n===\n'
  + 'INFO - This is Biber 2.18\nERROR - Error: Found biblatex control file version 3.8, expected version 3.9.\n'
  + 'This means that your biber (2.18) and biblatex (3.17) versions are incompatible.\n===\n'
  + 'error: the external tool exited with error code 2\n';

test('needsBiber: manca', () => {
  const missing = { reason: 'missing', version: '2.17' };
  assert.deepStrictEqual(needsBiber({ stderr: 'Fontconfig error: x\nerror: program not found\n', log: LOG }), missing);
  assert.deepStrictEqual(needsBiber({ stderr: 'error: program not found\r\n', log: LOG.replace(/\n/g, '\r\n') }), missing);
  assert.deepStrictEqual(needsBiber({ stderr: 'error: No such file or directory (os error 2)\n', log: LOG }), missing);
  assert.deepStrictEqual(needsBiber({ stderr: 'error: program not found', log: LOG.replace('3.17', '3.99') }), { reason: 'missing', version: null });
});

test('needsBiber: versione sbagliata', () => {
  assert.deepStrictEqual(needsBiber({ stderr: MISMATCH, log: LOG }), { reason: 'mismatch', version: '2.17' });
  // senza log vale quello che dice biber; senza nemmeno quello, la versione del control file
  assert.deepStrictEqual(needsBiber({ stderr: MISMATCH.replace('(3.17)', '(3.19)') }), { reason: 'mismatch', version: '2.19' });
  assert.deepStrictEqual(needsBiber({ stderr: 'ERROR - Error: Found biblatex control file version 3.10, expected version 3.8.' }), { reason: 'mismatch', version: '2.19' });
});

test('needsBiber: gli altri errori non c\'entrano', () => {
  assert.strictEqual(needsBiber(), null);
  assert.strictEqual(needsBiber({ stderr: '', log: LOG }), null);
  // manca il .bib, non biber
  assert.strictEqual(needsBiber({ stderr: 'error: can\'t open path `a.bib`\ncaused by: not found\n', log: LOG }), null);
  assert.strictEqual(needsBiber({ stderr: 'error: the external tool exited with error code 2\n', log: LOG }), null);
  assert.strictEqual(needsBiber({ stderr: 'error: program not found\n', log: 'This is XeTeX\n' }), null);
  assert.strictEqual(needsBiber({ stderr: 'error: main.tex:3: Undefined control sequence', log: LOG }), null);
});
