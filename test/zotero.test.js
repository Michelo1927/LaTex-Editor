'use strict';
const test = require('node:test');
const assert = require('node:assert');
const http = require('node:http');
const net = require('node:net');
const zotero = require('../src/main/zotero.js');

const ENTRY_A = '@article{alpha2020,\n  title = {Alpha},\n  year = {2020}\n}';
const ENTRY_B = '@book{beta2021,\n  title = {Beta},\n  year = {2021}\n}';

function startServer(handler) {
  return new Promise((resolve) => {
    const calls = [];
    const server = http.createServer((req, res) => {
      let body = '';
      req.on('data', (c) => { body += c; });
      req.on('end', () => {
        calls.push({ method: req.method, url: req.url, body });
        handler(req, res, body);
      });
    });
    server.listen(0, '127.0.0.1', () => {
      resolve({ url: `http://127.0.0.1:${server.address().port}`, server, calls });
    });
  });
}
const stop = (s) => new Promise((r) => { s.server.closeAllConnections?.(); s.server.close(r); });

function bbtHandler(opts = {}) {
  return (req, res, body) => {
    const u = req.url;
    if (u === '/connector/ping') { res.end('<html>Zotero is running</html>'); return; }
    if (u === '/better-bibtex/cayw?probe=true') { res.end('ready'); return; }
    if (u.startsWith('/better-bibtex/cayw?format=json')) {
      res.setHeader('Content-Type', 'application/json');
      res.end(opts.cancel ? '' : JSON.stringify([{ citekey: 'alpha2020' }, { citekey: 'beta2021' }]));
      return;
    }
    if (u === '/better-bibtex/json-rpc') {
      const req2 = JSON.parse(body);
      assert.strictEqual(req2.method, 'item.export');
      assert.deepStrictEqual(req2.params, [['alpha2020', 'beta2021'], 'Better BibTeX']);
      res.setHeader('Content-Type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: 1, result: opts.rpcResult }));
      return;
    }
    if (u.startsWith('/better-bibtex/export/library?')) {
      res.end(`${ENTRY_A}\n\n${ENTRY_B}\n`);
      return;
    }
    res.statusCode = 404; res.end();
  };
}

test('status: BBT presente', async () => {
  const s = await startServer(bbtHandler());
  try {
    assert.deepStrictEqual(await zotero.status({ baseUrl: s.url }), { running: true, betterBibtex: true });
  } finally { await stop(s); }
});

test('status: Zotero senza BBT', async () => {
  const s = await startServer((req, res) => {
    if (req.url === '/connector/ping') { res.end('ok'); return; }
    res.statusCode = 404; res.end();
  });
  try {
    assert.deepStrictEqual(await zotero.status({ baseUrl: s.url }), { running: true, betterBibtex: false });
  } finally { await stop(s); }
});

test('status: Zotero spento', async () => {
  const s = await startServer(() => {});
  const url = s.url;
  await stop(s);
  assert.deepStrictEqual(await zotero.status({ baseUrl: url }), { running: false, betterBibtex: false });
});

test('exportLibrary: via Better BibTeX (bibtex e biblatex)', async () => {
  const s = await startServer(bbtHandler());
  try {
    const txt = await zotero.exportLibrary({ baseUrl: s.url });
    assert.match(txt, /alpha2020/);
    assert.match(txt, /beta2021/);
    await zotero.exportLibrary({ baseUrl: s.url, format: 'biblatex' });
    const urls = s.calls.map((c) => c.url);
    assert.ok(urls.includes('/better-bibtex/export/library?/1/library.bibtex'));
    assert.ok(urls.includes('/better-bibtex/export/library?/1/library.biblatex'));
  } finally { await stop(s); }
});

test('exportLibrary: fallback API locale con paginazione', async () => {
  const total = 3;
  const items = ['@misc{k1,\n title={1}\n}', '@misc{k2,\n title={2}\n}', '@misc{k3,\n title={3}\n}'];
  const s = await startServer((req, res) => {
    if (req.url === '/connector/ping') { res.end('ok'); return; }
    if (req.url.startsWith('/api/users/0/items')) {
      const q = new URL(req.url, 'http://x').searchParams;
      assert.strictEqual(q.get('format'), 'bibtex');
      const start = Number(q.get('start'));
      res.setHeader('Total-Results', String(total));
      // serve 2 per page regardless of limit to exercise pagination
      res.end(items.slice(start, start + 2).join('\n\n'));
      return;
    }
    res.statusCode = 404; res.end();
  });
  try {
    const txt = await zotero.exportLibrary({ baseUrl: s.url });
    for (const k of ['k1', 'k2', 'k3']) assert.match(txt, new RegExp('@misc\\{' + k + ','));
    const starts = s.calls.filter((c) => c.url.startsWith('/api/')).map((c) => new URL(c.url, 'http://x').searchParams.get('start'));
    assert.deepStrictEqual(starts, ['0', '2']);
  } finally { await stop(s); }
});

test('exportLibrary: API locale non abilitata (403) → messaggio in italiano', async () => {
  const s = await startServer((req, res) => {
    if (req.url === '/connector/ping') { res.end('ok'); return; }
    res.statusCode = 403; res.end('Local API is not enabled');
  });
  try {
    await assert.rejects(zotero.exportLibrary({ baseUrl: s.url }), /Consenti ad altre applicazioni/);
  } finally { await stop(s); }
});

test('exportLibrary: connessione rifiutata', async () => {
  const srv = net.createServer();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  await new Promise((r) => srv.close(r));
  await assert.rejects(zotero.exportLibrary({ baseUrl: `http://127.0.0.1:${port}` }), { message: 'Zotero non è aperto. Avvialo e riprova.' });
  await assert.rejects(zotero.pickCitation({ baseUrl: `http://127.0.0.1:${port}` }), { message: 'Zotero non è aperto. Avvialo e riprova.' });
});

test('pickCitation: risultato JSON-RPC come stringa', async () => {
  const s = await startServer(bbtHandler({ rpcResult: `${ENTRY_A}\n\n${ENTRY_B}\n` }));
  try {
    const r = await zotero.pickCitation({ baseUrl: s.url });
    assert.deepStrictEqual(r.keys, ['alpha2020', 'beta2021']);
    assert.match(r.bib, /@article\{alpha2020/);
    assert.match(r.bib, /@book\{beta2021/);
  } finally { await stop(s); }
});

test('pickCitation: risultato JSON-RPC come array [codice, mime, testo]', async () => {
  const s = await startServer(bbtHandler({ rpcResult: [200, 'text/plain', `${ENTRY_A}\n\n${ENTRY_B}`] }));
  try {
    const r = await zotero.pickCitation({ baseUrl: s.url });
    assert.deepStrictEqual(r.keys, ['alpha2020', 'beta2021']);
    assert.match(r.bib, /@book\{beta2021/);
  } finally { await stop(s); }
});

test('pickCitation: utente annulla → vuoto', async () => {
  const s = await startServer(bbtHandler({ cancel: true }));
  try {
    assert.deepStrictEqual(await zotero.pickCitation({ baseUrl: s.url }), { keys: [], bib: '' });
    assert.ok(!s.calls.some((c) => c.url === '/better-bibtex/json-rpc'));
  } finally { await stop(s); }
});

test('pickCitation: senza Better BibTeX → errore chiaro', async () => {
  const s = await startServer((req, res) => {
    if (req.url === '/connector/ping') { res.end('ok'); return; }
    res.statusCode = 404; res.end();
  });
  try {
    await assert.rejects(zotero.pickCitation({ baseUrl: s.url }), /Installa Better BibTeX/);
  } finally { await stop(s); }
});

test('mergeBib: aggiunge solo chiavi nuove, testo esistente intatto', () => {
  const existing = '% my bib\n@string{foo = "bar"}\n@article{alpha2020,\n  title={Old}\n}\n';
  const incoming = `@comment{ignore,}\n@preamble{"x"}\n${ENTRY_A}\n\n${ENTRY_B}\n`;
  const r = zotero.mergeBib(existing, incoming);
  assert.deepStrictEqual(r.added, ['beta2021']);
  assert.ok(r.text.startsWith(existing));
  assert.strictEqual(r.text, existing + '\n' + ENTRY_B + '\n');
  assert.ok(!/ignore/.test(r.text));
});

test('mergeBib: file vuoto, ordine e duplicati nel testo in ingresso', () => {
  const r = zotero.mergeBib('', `${ENTRY_B}\n\n${ENTRY_A}\n\n${ENTRY_A}\n`);
  assert.deepStrictEqual(r.added, ['beta2021', 'alpha2020']);
  assert.strictEqual(r.text, `${ENTRY_B}\n\n${ENTRY_A}\n`);
});

test('mergeBib: nessuna novità → testo invariato', () => {
  const existing = ENTRY_A;
  const r = zotero.mergeBib(existing, ENTRY_A + '\n');
  assert.deepStrictEqual(r.added, []);
  assert.strictEqual(r.text, existing);
});

test('mergeBib: esistente senza newline finale', () => {
  const r = zotero.mergeBib(ENTRY_A, ENTRY_B);
  assert.strictEqual(r.text, `${ENTRY_A}\n\n${ENTRY_B}\n`);
});
