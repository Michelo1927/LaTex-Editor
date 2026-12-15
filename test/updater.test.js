const test = require('node:test');
const assert = require('node:assert');
const { canSelfUpdate, isNewer } = require('../src/main/updater.js');

test('isNewer: confronto delle versioni', () => {
  assert.strictEqual(isNewer('0.3.0', '0.2.4'), true);
  assert.strictEqual(isNewer('v0.2.10', '0.2.9'), true);
  assert.strictEqual(isNewer('0.2.4', '0.2.4'), false);
  assert.strictEqual(isNewer('0.2.4', '0.3.0'), false);
  assert.strictEqual(isNewer('1.0', '0.9.9'), true);
  assert.strictEqual(isNewer('0.3.0', '0.3.0-beta.2'), true);
  assert.strictEqual(isNewer('0.3.0-beta.10', '0.3.0-beta.2'), true);
  assert.strictEqual(isNewer('0.3.0-beta.1', '0.3.0'), false);
});

test('canSelfUpdate: installer Windows e AppImage sì, macOS e .deb no', () => {
  assert.strictEqual(canSelfUpdate('win32', {}), true);
  assert.strictEqual(canSelfUpdate('linux', { APPIMAGE: '/tmp/LaTeX.AppImage' }), true);
  assert.strictEqual(canSelfUpdate('linux', {}), false);
  assert.strictEqual(canSelfUpdate('darwin', {}), false);
});

test('shortError: solo la prima riga, senza i dettagli HTTP', () => {
  const { shortError } = require('../src/main/updater.js');
  const e = new Error('Cannot find latest.yml in the latest release artifacts (https://example/latest.yml): HttpError: 404 \n"method: GET"\nHeaders: {}');
  assert.strictEqual(shortError(e), 'Cannot find latest.yml in the latest release artifacts (https://example/latest.yml):');
  assert.strictEqual(shortError('x'.repeat(300)).length, 218);
  assert.strictEqual(shortError(null), 'errore sconosciuto');
});
