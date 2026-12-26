'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const { fetchDoi } = require('../src/main/doi.js');
const { mergeBib } = require('../src/main/zotero.js');

const WATSON = ' @article{WATSON_1953, title={Molecular Structure of Nucleic Acids}, volume={171}, ISSN={1476-4687}, url={http://dx.doi.org/10.1038/171737a0}, DOI={10.1038/171737a0}, number={4356}, journal={Nature}, author={WATSON, J. D. and CRICK, F. H. C.}, year={1953}, month=Apr, pages={737–738} }\n';
const reply = (text, status = 200) => async () => new Response(text, { status });
const ask = (text, opts) => fetchDoi('10.1000/x', { fetchImpl: reply(text), ...opts });
const entry = (fields) => ask(`@article{K, ${fields}}`);

test('voce riscritta: un campo per riga, chiave leggibile, mese valido', async () => {
  const calls = [];
  const fetchImpl = async (url, opts) => {
    calls.push({ url, opts });
    return new Response(WATSON);
  };
  const { key, bib } = await fetchDoi(' https://doi.org/10.1038/171737a0 ', { fetchImpl });
  assert.equal(key, 'watson1953');
  assert.equal(bib, [
    '@article{watson1953,',
    '  author = {WATSON, J. D. and CRICK, F. H. C.},',
    '  title = {Molecular Structure of Nucleic Acids},',
    '  journal = {Nature},',
    '  year = {1953},',
    '  month = apr,',
    '  volume = {171},',
    '  number = {4356},',
    '  pages = {737--738},',
    '  issn = {1476-4687},',
    '  url = {http://dx.doi.org/10.1038/171737a0},',
    '  doi = {10.1038/171737a0},',
    '}',
  ].join('\n'));
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://doi.org/10.1038/171737a0');
  assert.deepEqual(calls[0].opts.headers, { Accept: 'application/x-bibtex', 'User-Agent': 'latex-editor' });
});

test('la voce passa intatta da mergeBib', async () => {
  const { key, bib } = await ask('@article{K, title={Riga uno\n@book{x, y} fine}, author={M{\\"u}ller, A}, year=2001}');
  assert.equal(key, 'muller2001');
  assert.deepEqual(mergeBib('@misc{a,\n}\n', bib), { text: `@misc{a,\n}\n\n${bib}\n`, added: [key] });
});

test('chiave: suffissi, accenti, enti, senza autore o anno', async () => {
  const key = async (fields, existingKeys) => (await ask(`@article{K, ${fields}}`, { existingKeys })).key;
  const w = 'author={Watson, J}, year={1953}';
  assert.equal(await key(w, ['Watson1953']), 'watson1953a');
  assert.equal(await key(w, new Set(['watson1953', 'watson1953a', 'watson1953b'])), 'watson1953c');
  const all = ['watson1953', ...'abcdefghijklmnopqrstuvwxyz'].map((c, i) => (i ? `watson1953${c}` : c));
  assert.equal(await key(w, all), 'watson1953aa');
  assert.equal(await key('author={Jos{\\\'e} Garc\\\'{\\i}a}, year={2001}'), 'garcia2001');
  assert.equal(await key('author={Çelik-Øst, A}, year={2001}'), 'celikost2001');
  assert.equal(await key('author={van der Berg, J}, year={2001}'), 'vanderberg2001');
  assert.equal(await key('author={The pandas development team, }, year={2001}'), 'pandas2001');
  assert.equal(await key('author={ and Robitaille, T}, year={2001}'), 'robitaille2001');
  assert.equal(await key('author={山田, 太郎}, title={The Quantum thing}, year={2001}'), 'quantum2001');
  assert.equal(await key('title={The Quantum thing}'), 'quantum');
  assert.equal(await key('title={山}'), 'voce');
});

test('nomi: via quelli vuoti, gli enti tra graffe', async () => {
  const { bib } = await entry('author={ and The pandas team, and Rossi, A.}');
  assert.match(bib, /author = \{\{The pandas team\} and Rossi, A\.\},/);
});

test('mesi', async () => {
  const month = async (v) => /month = (.*),/.exec((await entry(`title={T}, month=${v}`)).bib)[1];
  assert.equal(await month('Sept'), 'sep');
  assert.equal(await month('{4}'), 'apr');
  assert.equal(await month('"December"'), 'dec');
  assert.equal(await month('{Jul/Aug}'), '{Jul/Aug}');
});

test('caratteri speciali protetti nel testo, non in url e doi', async () => {
  const { bib } = await entry('title={A_b & 50% di C# già \\& $x_1$ {\\"o}}, journal={Astronomy &amp; Astrophysics}, note={costa $5}, url={https://a.it/x_y?a=1&b=%20#z}, doi={10.1000/a_b}');
  assert.ok(bib.includes('title = {A\\_b \\& 50\\% di C\\# già \\& $x_1$ {\\"o}},'), bib);
  assert.ok(bib.includes('journal = {Astronomy \\& Astrophysics},'));
  assert.ok(bib.includes('note = {costa \\$5},'));
  assert.ok(bib.includes('url = {https://a.it/x_y?a=1&b=%20#z},'));
  assert.ok(bib.includes('doi = {10.1000/a_b},'));
});

test('caratteri che con i modelli dell\'app sparirebbero dal PDF diventano comandi', async () => {
  const { key, bib } = await entry('author={Zadrożny, A. and Królak, A. and Weßels, P. and D’Antonio, S. and Łoś, J.}, title={L’α-sinucleina — “10 µm”}, note={$α$ – già}, url={https://a.it/–}, year={2016}');
  assert.equal(key, 'zadrozny2016');
  assert.ok(bib.includes("author = {Zadro{\\.z}ny, A. and Królak, A. and We{\\ss}els, P. and D'Antonio, S. and {\\L}o{\\'s}, J.},"), bib);
  assert.ok(bib.includes("title = {L'{$\\alpha$}-sinucleina --- ``10 {$\\mu$}m''},"), bib);
  assert.ok(bib.includes('note = {$α$ -- già},'), bib);
  assert.ok(bib.includes('url = {https://a.it/–},'), bib);
  assert.equal((await entry('author={Čapek, K.}, year={1920}')).key, 'capek1920');
});

test('HTML nei titoli', async () => {
  const { bib } = await entry('title={Il <i>DNA</i> e CO<sub>2</sub> con <mml:math><mml:mi>x</mml:mi></mml:math> &lt; 3}');
  assert.ok(bib.includes('title = {Il \\emph{DNA} e CO\\textsubscript{2} con x < 3},'), bib);
});

test('DOI codificato nell\'indirizzo', async () => {
  let asked;
  await fetchDoi('10.1002/(SICI)1097<1::AID>3.0.CO;2-M#x?y', { fetchImpl: async (u) => { asked = u; return new Response(WATSON); } });
  assert.equal(asked, 'https://doi.org/10.1002/(SICI)1097%3C1%3A%3AAID%3E3.0.CO%3B2-M%23x%3Fy');
});

test('DOI non valido: nessuna richiesta', async () => {
  const fetchImpl = () => assert.fail('non doveva chiedere nulla');
  for (const d of ['', null, 'ciao', '10.1000', '10.1000/', '10.1000/a b', '10.1000/../../x', 'https://altro.it/10.1000/x']) {
    await assert.rejects(fetchDoi(d, { fetchImpl }), /DOI valido/, String(d));
  }
});

test('risposte che non sono una voce sola', async () => {
  const bad = [
    '<!DOCTYPE html><html></html>', '', '{"title":"x"}', '@comment{a, b={c}}', '@article{a, title={x}', '@article{a}',
    '@article{a, title={x}} @article{b, title={y}}', '@article{a, title={x}} <script>', `@article{a, title={${'x'.repeat(300000)}}}`,
  ];
  for (const b of bad) await assert.rejects(ask(b), /non è disponibile una voce/, b.slice(0, 40));
});

test('errori di rete e del servizio', async () => {
  const run = (fetchImpl, opts) => fetchDoi('10.1000/x', { fetchImpl, ...opts });
  await assert.rejects(run(reply('', 404)), /DOI non trovato/);
  await assert.rejects(run(reply('', 406)), /non è disponibile una voce/);
  await assert.rejects(run(reply('', 503)), /Riprova tra poco/);
  await assert.rejects(run(async () => { throw new TypeError('fetch failed'); }), /connessione a Internet/);
  await assert.rejects(run(() => new Promise(() => {}), { timeoutMs: 20 }), /non ha risposto in tempo/);
  // le intestazioni arrivano, il testo no
  const slow = async () => new Response(new ReadableStream({ start() {} }));
  await assert.rejects(run(slow, { timeoutMs: 20 }), /non ha risposto in tempo/);
});
