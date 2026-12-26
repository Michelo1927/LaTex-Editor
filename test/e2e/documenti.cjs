'use strict';
// Documenti veri compilati con il Tectonic vero (npm run test:documenti): errori nel log, salto tra
// PDF e sorgente, compilazione incrementale. Le altre prove usano un Tectonic finto e qui non arrivano.
// Si controlla quello che vede chi usa l'app: la prima riga del pannello Log e dove porta un clic.
// Senza rete: solo pacchetti molto comuni, già scaricati da chi ha compilato qualche documento.
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { doc } = require('./util.cjs');

/** Aspetta la fine della compilazione numero n (da 1) e che la finestra ne mostri l'esito. */
async function compilato(H, n) {
  assert.ok(await H.aspetta(() => H.compilazioni[n - 1]?.finita, 40000), `compilazione ${n} non finita`);
  await H.attendi(`!document.getElementById('btn-compile').classList.contains('running')
    && /^(Compilato in|Compilazione (con|non))/.test(document.getElementById('status-msg').textContent)`, `esito della compilazione ${n}`);
  await H.sleep(150);
  return H.compilazioni[n - 1].esito;
}

/** File e riga in cui si trova il cursore (finché non si muove, la barra di stato non dice la riga: è la 1). */
const dove = async (H) => `${await H.js(`document.querySelector('.file-tab.active')?.dataset.path`)}:${await H.riga() || 1}`;

const prepara = (files, mainFile = 'main.tex') => (H) => {
  const P = H.dir('P');
  for (const [f, testo] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(P, f)), { recursive: true });
    fs.writeFileSync(path.join(P, f), testo);
  }
  H.impostazioni({ lastProject: P, recent: [P], projects: { [P]: { mainFile } } });
};

/**
 * Un documento sbagliato: la prima voce del log deve dire cosa non va e un clic deve portare lì.
 * atteso: percorso:riga (o più righe accettabili, quando TeX se ne accorge poco dopo).
 */
const errore = ({ nome, files, atteso, messaggio, gravita = 'error', ...altro }) => ({
  nome,
  vero: true,
  prepara: prepara(files),
  async esegui(H) {
    const r = await compilato(H, 1);
    assert.equal(r.ok, gravita !== 'error', `compilazione riuscita: ${r.ok}\n${r.stderr}`);
    if (await H.js(`document.getElementById('log-panel').hidden`)) await H.js(`document.getElementById('btn-log').click()`);
    const voci = await H.js(`[...document.querySelectorAll('#log-problems .diag')].map(d => d.textContent)`);
    const prima = await H.js(`document.querySelector('#log-problems .diag.${gravita} .msg')?.textContent`);
    assert.match(prima || '', messaggio, `messaggio della prima voce; nel log: ${JSON.stringify(voci)}`);
    // Con un errore preciso, che il motore si sia fermato non serve dirlo.
    if (gravita === 'error') assert.ok(!voci.some((v) => /something bad happened|unrecoverable error/i.test(v)), `righe inutili nel log: ${JSON.stringify(voci)}`);
    await H.js(`document.querySelector('#log-problems .diag.${gravita}').click()`);
    const attesi = [atteso].flat();
    await H.aspetta(async () => attesi.includes(await dove(H)), 2000);
    const trovato = await dove(H);
    assert.ok(attesi.includes(trovato), `un clic su «${prima}» deve portare a ${attesi.join(' o ')}, porta a ${trovato}`);
  },
  ...altro,
});

// ---------------------------------------------------------------- PDF ↔ sorgente
/** Riquadro sullo schermo di una parola del PDF (scorre fino alla sua pagina); null se non c'è. */
async function parolaNelPdf(H, pagina, parola) {
  await H.js(`document.querySelectorAll('.pdf-page')[${pagina - 1}].scrollIntoView()`);
  const trova = `(() => {
    const p = document.querySelectorAll('.pdf-page')[${pagina - 1}];
    const w = document.createTreeWalker(p.querySelector('.textLayer') || p, NodeFilter.SHOW_TEXT);
    while (w.nextNode()) {
      const i = w.currentNode.data.indexOf(${JSON.stringify(parola)});
      if (i < 0) continue;
      const r = document.createRange();
      r.setStart(w.currentNode, i); r.setEnd(w.currentNode, i + ${parola.length});
      const b = r.getBoundingClientRect();
      return { x: b.left, y: b.top, w: b.width, h: b.height };
    }
    return null;
  })()`;
  await H.attendi(`!!${trova}`, `«${parola}» a pagina ${pagina} del PDF`);
  await H.sleep(300); // lo scorrimento è finito
  return H.js(trova);
}

/** Doppio clic su ogni parola del PDF, poi ritorno: il punto evidenziato deve stare sulla stessa riga. */
const sincronia = ({ nome, files, mainFile, parole }) => ({
  nome,
  vero: true,
  prepara: prepara(files, mainFile),
  async esegui(H) {
    const r = await compilato(H, 1);
    assert.ok(r.ok, r.stderr);
    await H.attendi(`!document.getElementById('letter-dust')`, 'fine dell\'animazione');
    await H.js(`(() => { window.evidenziati = [];
      new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.classList?.contains('pdf-highlight')) {
        const b = n.getBoundingClientRect();
        evidenziati.push({ y: b.top, h: b.height, pagina: [...document.querySelectorAll('.pdf-page')].indexOf(n.parentNode) + 1 });
      } }).observe(document.getElementById('pdf-container'), { childList: true, subtree: true }); })()`);
    for (const [pagina, parola, atteso] of parole) {
      const p = await parolaNelPdf(H, pagina, parola);
      const punto = { x: Math.round(p.x + p.w / 2), y: Math.round(p.y + p.h / 2), button: 'left' };
      for (const clickCount of [1, 2]) {
        H.win().webContents.sendInputEvent({ type: 'mouseDown', clickCount, ...punto });
        H.win().webContents.sendInputEvent({ type: 'mouseUp', clickCount, ...punto });
      }
      await H.aspetta(async () => (await dove(H)) === atteso, 3000);
      assert.equal(await dove(H), atteso, `doppio clic su «${parola}» a pagina ${pagina} del PDF`);

      await H.js(`evidenziati.length = 0; document.getElementById('btn-sync-fwd').click()`);
      assert.ok(await H.aspetta(() => H.js('evidenziati.length > 0'), 3000), `da ${atteso} al PDF: niente di evidenziato`);
      const [e] = await H.js('evidenziati');
      assert.equal(e.pagina, pagina, `da ${atteso} al PDF: pagina evidenziata`);
      const ora = await parolaRiga(H, pagina, parola, e);
      assert.ok(ora, `da ${atteso} al PDF: il punto evidenziato non è sulla riga di «${parola}»`);
    }
  },
});

/** true se il riquadro evidenziato (misurato appena comparso) tocca la riga della parola. */
async function parolaRiga(H, pagina, parola, e) {
  const { y, h } = await H.js(`(() => {
    const p = document.querySelectorAll('.pdf-page')[${pagina - 1}];
    const s = [...p.querySelectorAll('.textLayer span')].find(n => n.textContent.includes(${JSON.stringify(parola)}));
    const b = s.getBoundingClientRect(); return { y: b.top, h: b.height }; })()`);
  return e.y < y + h && e.y + e.h > y;
}

// ---------------------------------------------------------------- compilazione incrementale
/** Testo con la sua posizione, e linee e riquadri, pagina per pagina: quello che si vede, non i byte del file. */
async function contenuto(file) {
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const pdf = await getDocument({ data: new Uint8Array(fs.readFileSync(file)), verbosity: 0 }).promise;
  const pagine = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const pagina = await pdf.getPage(i);
    const testo = (await pagina.getTextContent()).items.filter((t) => t.str.trim())
      .map((t) => `${t.str} @${t.transform.slice(4).map((v) => v.toFixed(1))}`);
    const ops = await pagina.getOperatorList();
    const disegni = ops.fnArray.flatMap((f, k) => ([OPS.constructPath, OPS.transform].includes(f)
      ? [JSON.stringify(ops.argsArray[k], (_, v) => (typeof v === 'number' ? Number(v.toFixed(1)) : v))] : []));
    pagine.push({ testo, disegni });
  }
  return pagine;
}

// Indice, riferimenti in avanti, citazioni, tabella su più pagine e un riquadro (\fbox: tcolorbox è troppo lento).
// hyperref, che triplica i tempi, è in una prova sola.
const RAPPORTO = (capitoli, pacchetto = 'longtable') => `\\documentclass{report}
\\usepackage{longtable,${pacchetto}}
\\begin{document}
\\tableofcontents
${capitoli.map((c) => `\\include{${c}}`).join('\n')}
\\begin{thebibliography}{9}
\\bibitem{primo} Un libro.
\\bibitem{secondo} Un altro libro.
\\end{thebibliography}
\\end{document}
`;
const ALFA = `\\chapter{Alfa}\\label{alfa}
Il capitolo dopo è il \\ref{beta}, a pagina \\pageref{beta}. Vedi \\cite{secondo}.
\\begin{longtable}{|l|r|}
\\hline nome & valore \\\\ \\hline
${Array.from({ length: 60 }, (_, i) => `voce ${i + 1} & ${i * 7} \\\\`).join('\n')}
\\hline
\\end{longtable}
`;
const BETA = `\\chapter{Beta}\\label{beta}
\\fbox{\\begin{minipage}{8cm}
Il capitolo prima è il \\ref{alfa}. Vedi \\cite{primo}.
\\end{minipage}}
\\section{Sezione}\\label{sez}
Questa è la sezione \\ref{sez}.
`;

/** Compila, cambia un file, ricompila e confronta con «Ricompila da zero». */
const incrementale = (nome, file, testo, pacchetto) => ({
  nome,
  vero: true,
  prepara: prepara({ 'main.tex': RAPPORTO(['alfa', 'beta'], pacchetto), 'alfa.tex': ALFA, 'beta.tex': BETA, 'nuovo.tex': '\\chapter{Nuovo}\nIn mezzo.\n' }),
  async esegui(H) {
    const compila = async (n, mode, selettore) => {
      if (selettore) await H.js(`document.querySelector('${selettore}').click()`);
      const r = await compilato(H, n);
      assert.ok(r.ok, r.stderr);
      assert.equal(r.mode, mode, `tipo della compilazione ${n}`);
      return contenuto(r.pdfPath);
    };
    const prima = await compila(1, 'full');
    H.scrivifile(path.join('P', file), testo);
    const veloce = await compila(2, 'incremental', '#btn-compile');
    const daZero = await compila(3, 'full', '#compile-menu [data-action="compile-clean"]');
    assert.notDeepEqual(daZero, prima, 'la modifica deve vedersi nel PDF');
    assert.equal(veloce.length, daZero.length, 'numero di pagine, rispetto a quello ricompilato da zero');
    daZero.forEach((p, i) => {
      assert.deepEqual(veloce[i].testo, p.testo, `testo di pagina ${i + 1} diverso da quello ricompilato da zero`);
      assert.deepEqual(veloce[i].disegni, p.disegni, `riquadri e linee di pagina ${i + 1} diversi da quelli ricompilati da zero`);
    });
  },
});

module.exports = [
  // ---- dopo ogni modifica il PDF deve essere uguale a quello ricompilato da zero
  // (per prime: sono le più lunghe)
  incrementale('incrementale-frase', 'beta.tex', BETA + 'Una frase in più.\n'),
  incrementale('incrementale-capitolo-in-mezzo', 'main.tex', RAPPORTO(['alfa', 'nuovo', 'beta'], 'hyperref'), 'hyperref'),
  incrementale('incrementale-capitolo-tolto', 'main.tex', RAPPORTO(['beta'])),

  // ---- errori: cosa dice il log e dove porta
  errore({
    nome: 'errore-file-incluso',
    files: { 'main.tex': doc('Testo.\n\\input{parti/uno}'), 'parti/uno.tex': 'Riga uno.\n\nRiga tre \\nonesiste qui.\n' },
    atteso: 'parti/uno.tex:3',
    messaggio: /Undefined control sequence/,
  }),
  errore({
    nome: 'errore-dopo-la-prima-pagina',
    files: {
      'main.tex': doc('Prima (con parentesi.\n\\include{capitolo uno}\n\\include{capitolo due}'),
      'capitolo uno.tex': 'Primo capitolo.\n',
      'capitolo due.tex': 'Secondo capitolo.\n\n\\nonesiste\n',
    },
    atteso: 'capitolo due.tex:3',
    messaggio: /Undefined control sequence/,
  }),
  errore({
    nome: 'graffa-non-chiusa',
    files: { 'main.tex': doc('Testo \\textbf{in grassetto senza chiusura.\n\nAltro paragrafo.') },
    atteso: 'main.tex:3',
    messaggio: /File ended while scanning use of/,
  }),
  errore({
    nome: 'graffa-non-chiusa-file-incluso',
    files: {
      'main.tex': doc('Prima \\textbf{bene}.\n\\input{parti/uno}\nDopo.'),
      'parti/uno.tex': 'Un \\textbf{titolo} chiuso.\n\nPoi \\section{Perché di notte (e non\ndi giorno)\n\nAltro paragrafo.\n',
    },
    atteso: 'parti/uno.tex:3',
    messaggio: /File ended while scanning use of/,
  }),
  errore({
    nome: 'ambiente-chiuso-male',
    files: { 'main.tex': doc('\\begin{itemize}\n\\item uno\n\\end{enumerate}') },
    atteso: 'main.tex:5',
    messaggio: /\\begin\{itemize\}.*ended by \\end\{enumerate\}/,
  }),
  errore({
    nome: 'dollaro-mancante',
    files: { 'main.tex': doc('Prima $x^2 dopo.\n\nAltra riga.') },
    atteso: ['main.tex:3', 'main.tex:4'], // TeX se ne accorge alla fine del paragrafo
    messaggio: /Missing \$ inserted/,
  }),
  errore({
    nome: 'immagine-mancante',
    files: { 'main.tex': '\\documentclass{article}\n\\usepackage{graphicx}\n\\begin{document}\nCiao\n\\includegraphics{non-esiste}\n\\end{document}\n' },
    atteso: 'main.tex:5',
    messaggio: /non-esiste.* not found/,
  }),
  errore({
    nome: 'pacchetto-mancante',
    files: { 'main.tex': '\\documentclass{article}\n\\usepackage{pacchettoinventato}\n\\begin{document}\nCiao\n\\end{document}\n' },
    atteso: ['main.tex:2', 'main.tex:3'], // TeX indica la riga dopo
    messaggio: /pacchettoinventato\.sty.* not found/,
  }),
  errore({
    nome: 'riferimento-mancante',
    files: { 'main.tex': doc('Testo.\n\nVedi \\ref{boh}.') },
    atteso: 'main.tex:5',
    messaggio: /Reference `boh'.*undefined/,
    gravita: 'warning', // il PDF c'è lo stesso
  }),

  // ---- doppio clic sul PDF e ritorno
  sincronia({
    nome: 'sincronia-capitoli',
    files: {
      'main.tex': '\\documentclass{report}\n\\begin{document}\n\\tableofcontents\n\\include{parti/a}\n\\include{parti/b}\n\\end{document}\n',
      'parti/a.tex': '\\chapter{Alfa}\n\nPrimo paragrafo.\n\nQui sta la parola melograno, a metà pagina.\n',
      'parti/b.tex': '\\chapter{Beta}\nUna riga del sorgente,\npoi quella con la parola zafferano,\npoi la fine del paragrafo.\n',
    },
    parole: [[2, 'melograno', 'parti/a.tex:5'], [3, 'zafferano', 'parti/b.tex:3']],
  }),
  sincronia({
    nome: 'sincronia-principale-in-cartella',
    mainFile: 'tesi/main.tex',
    files: {
      'tesi/main.tex': doc('Una castagna nel principale.\n\n\\input{capitolo due}'),
      'tesi/capitolo due.tex': 'Riga uno.\n\nUna nocciola nel capitolo.\n',
    },
    parole: [[1, 'castagna', 'tesi/main.tex:3'], [1, 'nocciola', 'tesi/capitolo due.tex:3']],
  }),
];
