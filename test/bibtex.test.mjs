import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseBib, citeInfo, latexToText, extractDoi, filterCites, bibCites, citesOf } from '../src/renderer/bibtex.js';

const info = (fields) => citeInfo({ key: 'k', type: 'misc', fields });

test('parseBib: graffe annidate, virgolette, #, @string, campi minuscoli e righe', () => {
  const src = [
    '% intestazione, scrivi a me@casa.it',
    '@string{cup = "Cambridge " # {UP}}',
    '@preamble{"\\newcommand{\\x}{y}"}',
    '@Article{ uno ,',
    '  Title = {Il {DNA} e {la {vita}}},',
    '  AUTHOR = "Rossi, {A.} and {\\"O}berg, B.",',
    '  publisher = cup # ", 2",',
    '  year = 2020, month = jan',
    '}',
    '@book(due, title = "Con } no")',
    '@book(tre, title = {Tonda (x)}, year = {1999}) @misc{quattro, note={stessa riga},}',
  ];
  for (const eol of ['\n', '\r\n']) {
    const got = parseBib(src.join(eol));
    assert.deepEqual(got[0], {
      key: 'uno',
      type: 'article',
      line: 4,
      fields: { title: 'Il {DNA} e {la {vita}}', author: 'Rossi, {A.} and {\\"O}berg, B.', publisher: 'Cambridge UP, 2', year: '2020', month: 'jan' },
    });
    assert.deepEqual(got.map((e) => [e.key, e.line]), [['uno', 4], ['due', 10], ['tre', 11], ['quattro', 11]]);
    assert.deepEqual(got[2].fields, { title: 'Tonda (x)', year: '1999' });
  }
});

test('parseBib: @comment saltato anche con voci dentro, o non chiuso', () => {
  assert.deepEqual(parseBib('@comment{\n@article{vecchia, title={x}}\n}\n@misc{nuova, title={y}}').map((e) => e.key), ['nuova']);
  assert.deepEqual(parseBib('@Comment jabref\n@comment{rotto\n@misc{a, title={y}}').map((e) => e.key), ['a']);
});

test('parseBib: le voci rotte non fanno perdere le altre', () => {
  const src = [
    '@article{a,', '  title = {Non chiuso,', '  author = {Rossi, Anna},', '  year = 2020', '}',
    '@article{b, title = {Manca la fine}',
    '@article{c, title = "virgolette aperte, year = 1}',
    '@article{', '@article{senza virgola title={x}}', '@article{d title',
    '@article{e, title={Senza virgola dopo} year={2001} = , boh, note=}',
    '@article{f', '@misc{g}', '@misc{h, title={Buona}}', '@article{i, author={Ultima',
  ].join('\n');
  const got = parseBib(src);
  assert.deepEqual(got.map((e) => e.key), ['a', 'b', 'c', 'e', 'g', 'h', 'i']);
  assert.equal(got[0].fields.author, 'Rossi, Anna');
  assert.equal(got[0].fields.year, '2020');
  assert.equal(got[3].fields.title, 'Senza virgola dopo');
  assert.equal(got[3].fields.year, '2001');
  assert.deepEqual(got[5].fields, { title: 'Buona' });
});

test('parseBib: valori strani in ingresso', () => {
  for (const v of ['', null, undefined, '@', '@@@{', '{{{', '}}}@misc{', '\ufeff']) assert.deepEqual(parseBib(v), []);
  assert.equal(parseBib('\ufeff@misc{a, title={x}}')[0].line, 1);
  assert.deepEqual(parseBib('@misc{a,}')[0].fields, {});
});

test('parseBib: tempo proporzionale al file, anche se è tutto rotto', () => {
  const n = 20000;
  const good = Array.from({ length: n }, (_, i) => `@article{k${i},\n  title = {Titolo {${i}}},\n  author = {Rossi, A. and Verdi, B.},\n  year = {2020}\n}\n`).join('\n');
  const cases = [
    good,
    '@article{x, title={\n'.repeat(n),
    '@comment{\n'.repeat(n),
    '@comment{ @article{x, title={'.repeat(n),
    `@article{x,${'a = {'.repeat(n)}`,
    `@article{x, ${'{ '.repeat(n)}`,
    ' '.repeat(n * 5) + '@'.repeat(n * 5),
  ];
  for (const [i, src] of cases.entries()) {
    const t = performance.now();
    const got = parseBib(src);
    if (i === 0) assert.equal(got.length, n);
    assert.ok(performance.now() - t < 3000, `caso ${i}: ${Math.round(performance.now() - t)} ms`);
  }
});

test('citeInfo: autori abbreviati', () => {
  const who = (author) => info({ author }).authors;
  assert.equal(who('Rossi, Mario'), 'Rossi');
  assert.equal(who('Mario Rossi and Verdi, Lea'), 'Rossi e Verdi');
  assert.equal(who('Rossi, M. and Verdi, L. and Neri, U.'), 'Rossi et al.');
  assert.equal(who('Rossi, M. and others'), 'Rossi et al.');
  assert.equal(who('Ludwig van Beethoven'), 'van Beethoven');
  assert.equal(who('van der Berg, Jan'), 'van der Berg');
  assert.equal(who('{Barnes and Noble} and {World Health Organization}'), 'Barnes and Noble e World Health Organization');
  assert.equal(who("Erd{\\H o}s, P. and {\\'E}. {\\v C}apek"), 'Erdős e Čapek');
  assert.equal(who(' and Robitaille, T.'), 'Robitaille'); // capita nelle voci prese da doi.org
  assert.equal(who('family=Rossi, given=Anna'), 'Rossi');
  assert.equal(info({ editor: 'Bianchi, C.' }).authors, 'Bianchi');
  assert.deepEqual(info({}), { authors: '', year: '', title: '' });
  assert.deepEqual(citeInfo(null), { authors: '', year: '', title: '' });
});

test('citeInfo: anno da year o date', () => {
  assert.equal(info({ year: '{1953}' }).year, '1953');
  assert.equal(info({ date: '2019-03-01/2020' }).year, '2019');
  assert.equal(info({ year: 'in stampa', date: '2019' }).year, 'in stampa');
});

test('latexToText: accenti, simboli, comandi', () => {
  const cases = [
    ["perch\\'e, citt\\`a, {\\\"o}, \\\"{u}, \\^\\i", 'perché, città, ö, ü, î'],
    ['\\v{c} \\c{c} \\c c \\~n \\k{a} \\u{g} \\.z \\=o \\r{u}', 'č ç ç ñ ą ğ ż ō ů'],
    ["na\\\"{\\i}ve, {\\'{e}}", 'naïve, é'],
    ['Stra{\\ss}e, \\O rsted, {\\AE}on, \\l{}odz, \\aa', 'Straße, Ørsted, Æon, łodz, å'],
    ['Il {DNA} \\emph{in vitro} \\textbf{x}', 'Il DNA in vitro x'],
    ['A \\& B, 50\\%, \\{x\\}, \\$5, a\\_b', 'A & B, 50%, {x}, $5, a_b'],
    ['``Ciao\'\' -- a---b~c', '“Ciao” – a—b c'],
    ['$\\alpha$-stabile, $x_{2}$', 'alpha-stabile, x_2'],
    ['già scritto, 山田', 'già scritto, 山田'],
  ];
  for (const [src, want] of cases) assert.equal(latexToText(src), want, src);
});

test('filterCites: tutte le parole, senza maiuscole né accenti, in ordine di vicinanza', () => {
  const cites = bibCites([
    '@misc{x1, title={Sul metodo di Rossini}}',
    '@misc{x2, author={Rossi, A. and B, C and M{\\"u}ller, D}, title={La citt\\`a}, doi={10.1/AbC}}',
    '@misc{rossi2020, title={Altro}}',
    '@misc{rossi, title={Altro}}',
    '@misc{x3, title={Carossi}}',
  ].join('\n'), 'a.bib');
  const keys = (q) => filterCites(cites, q).map((c) => c.key);
  assert.deepEqual(keys('ROSSI'), ['rossi', 'rossi2020', 'x1', 'x2', 'x3']);
  assert.deepEqual(keys('città rossi'), ['x2']);
  assert.deepEqual(keys('muller'), ['x2']);
  assert.deepEqual(keys('10.1/abc'), ['x2']);
  assert.deepEqual(keys('  , '), cites.map((c) => c.key));
  assert.deepEqual(keys('rossi zzz'), []);
});

test('citesOf: senza cites ricade sulle chiavi', () => {
  assert.deepEqual(citesOf({ citeKeys: ['a'] }), [{ key: 'a', authors: '', year: '', title: '' }]);
  assert.deepEqual(citesOf(null), []);
});

test('extractDoi', () => {
  const yes = {
    '10.1038/171737a0': '10.1038/171737a0',
    '  doi: 10.1038/171737a0. ': '10.1038/171737a0',
    'https://doi.org/10.1038/171737a0': '10.1038/171737a0',
    'http://dx.doi.org/10.1038/171737a0?utm=1#x': '10.1038/171737a0',
    'doi.org/10.1038/171737a0': '10.1038/171737a0',
    'https://doi.org/10.1002%2F(SICI)1097%3C1%3A%3AAID%3E3.0.CO%3B2-M': '10.1002/(SICI)1097<1::AID>3.0.CO;2-M',
    '(vedi 10.1016/S0140-6736(20)30183-5)': '10.1016/S0140-6736(20)30183-5',
    'Watson, Nature 171 (1953). https://doi.org/10.1038/171737a0.': '10.1038/171737a0',
    'https://onlinelibrary.wiley.com/doi/full/10.1002/abc.123/pdf': '10.1002/abc.123',
    '{10.1007/978-3-319-24574-4\\_28}': '10.1007/978-3-319-24574-4_28',
  };
  for (const [src, want] of Object.entries(yes)) assert.equal(extractDoi(src), want, src);
  for (const no of ['', null, 'rossi 2020', '10.1038', '10.1038/', '10.12/abc', '3.10.1038/x', 'https://doi.org/', '10.1038/ x']) assert.equal(extractDoi(no), null, String(no));
});
