'use strict';
// Scenari end-to-end di citazioni, DOI, controllo prima della consegna, spiegazioni degli errori,
// biber, rinomina con i collegamenti e tabelle incollate. Stesse regole di scenarios.cjs.
const assert = require('node:assert/strict');
const path = require('path');
const { doc } = require('./util.cjs');

const uguale = (trovato, atteso, cosa) =>
  assert.equal(trovato, atteso, `${cosa}: atteso ${JSON.stringify(atteso)}, trovato ${JSON.stringify(trovato)}`);

function unProgetto(H, files, progetto) {
  const P = H.progetto('P', files);
  H.impostazioni({ lastProject: P, recent: [P], ...(progetto ? { projects: { [P]: progetto } } : {}) });
}

async function suDisco(H, rel, atteso, cosa = rel) {
  await H.aspetta(() => H.leggi(rel) === atteso, 4000);
  uguale(H.leggi(rel), atteso, cosa);
}

/** Aspetta la finestra di dialogo con quel titolo. */
const finestra = (H, titolo) => H.attendi(`!document.getElementById('modal-backdrop').hidden
  && document.getElementById('modal-title').textContent.includes(${JSON.stringify(titolo)})`, `finestra «${titolo}»`);
const chiusa = (H) => H.attendi(`document.getElementById('modal-backdrop').hidden`, 'finestra chiusa');
const premi = (H, tasto) => H.js(`[...document.querySelectorAll('.modal-buttons button')].find(b => b.textContent === ${JSON.stringify(tasto)}).click()`);
const corpo = (H) => H.js(`document.getElementById('modal-body').textContent`);
const riempi = (H, testo) => H.js(`document.getElementById('modal-input').value = ${JSON.stringify(testo)}`);
const avviso = (H, testo) => H.attendi(`[...document.querySelectorAll('.toast')].some(t => t.textContent.includes(${JSON.stringify(testo)}))`, `avviso «${testo}»`);

/** Rinomina dall'albero dei file, come F2. */
async function rinomina(H, file, nome) {
  await H.fuoco();
  await H.js(`(() => {
    const r = document.querySelector('.tree-item[data-path=${JSON.stringify(file)}]');
    r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 100 }));
    [...document.querySelectorAll('#context-menu button')].find(b => b.textContent === 'Rinomina').click();
  })()`);
  await H.attendi(`!!document.querySelector('#filetree input')`, 'campo di rinomina');
  await H.js(`document.querySelector('#filetree input').value = ${JSON.stringify(nome)}`);
  H.tasto('Return');
}

/** Mette il cursore subito dopo la prima occorrenza di testo. */
async function cursoreDopo(H, testo) {
  await H.fuoco();
  const p = await puntoDi(H, testo);
  const wc = H.win().webContents;
  wc.sendInputEvent({ type: 'mouseDown', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  wc.sendInputEvent({ type: 'mouseUp', x: p.x, y: p.y, button: 'left', clickCount: 1 });
  await H.sleep(150);
}

/** Coordinate dell'ultimo carattere di testo nell'editor. */
const puntoDi = (H, testo) => H.js(`(() => {
  const w = document.createTreeWalker(document.querySelector('.cm-content'), NodeFilter.SHOW_TEXT);
  let tutto = ''; const nodi = [];
  while (w.nextNode()) { nodi.push([tutto.length, w.currentNode]); tutto += w.currentNode.data; }
  const i = tutto.indexOf(${JSON.stringify(testo)});
  if (i < 0) throw new Error('testo non trovato nell\\'editor');
  const fine = i + ${testo.length} - 1;
  const [inizio, nodo] = nodi.filter(([k]) => k <= fine).pop();
  const r = document.createRange(); r.setStart(nodo, fine - inizio); r.setEnd(nodo, fine - inizio + 1);
  const b = r.getBoundingClientRect();
  return { x: Math.round(b.left + b.width / 2 - 1), y: Math.round(b.top + b.height / 2) };
})()`);

const incolla = (H, dati) => H.js(`(() => {
  const dt = new DataTransfer();
  for (const [t, v] of Object.entries(${JSON.stringify(dati)})) dt.setData(t, v);
  const el = document.querySelector('.cm-content'); el.focus();
  el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
})()`);

const CELLE = { 'text/plain': 'Nome\tCosto\nMele & pere\t1,50\nPane\t12\n',
  'text/html': '<table><tr><td>Nome</td><td>Costo</td></tr><tr><td>Mele &amp; pere</td><td>1,50</td></tr><tr><td>Pane</td><td>12</td></tr></table>' };

const CAPITOLI = {
  'main.tex': doc('PRINCIPALE\n\\input{cap1}\n\\input{cap10}\n% \\input{cap1}\nVedi \\ref{sec:uno}.'),
  'cap1.tex': '\\section{Uno}\r\n\\label{sec:uno}\r\nVedi \\cref{sec:uno,sec:dieci}.\r\n',
  'cap10.tex': '\\section{Dieci}\n\\label{sec:dieci}\n',
};

module.exports = [
  {
    nome: 'rename-file-links',
    prepara: (H) => unProgetto(H, CAPITOLI),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await rinomina(H, 'cap1.tex', 'intro.tex');
      await finestra(H, 'Aggiornare anche i collegamenti?');
      const testo = await corpo(H);
      assert.match(testo, /2 punti/);
      assert.match(testo, /cap1 → intro/);
      uguale(H.leggi('P/main.tex'), CAPITOLI['main.tex'], 'niente deve cambiare prima della conferma');
      await premi(H, 'Rinomina e aggiorna');
      await suDisco(H, 'P/main.tex', CAPITOLI['main.tex'].replaceAll('{cap1}', '{intro}'));
      uguale(H.leggi('P/intro.tex'), CAPITOLI['cap1.tex'], 'intro.tex');
      uguale(H.leggi('P/cap10.tex'), CAPITOLI['cap10.tex'], 'cap10.tex');
      await H.aspetta(async () => (await H.testo()).includes('\\input{intro}'), 3000);
      uguale(await H.testo(), CAPITOLI['main.tex'].replaceAll('{cap1}', '{intro}'), "l'editor");
      await H.scrivi('Z');
      await suDisco(H, 'P/main.tex', 'Z' + CAPITOLI['main.tex'].replaceAll('{cap1}', '{intro}'), 'main.tex dopo aver scritto');
    },
  },
  {
    nome: 'rename-file-links-choices',
    prepara: (H) => unProgetto(H, CAPITOLI),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await rinomina(H, 'cap1.tex', 'intro.tex');
      await finestra(H, 'Aggiornare anche i collegamenti?');
      await premi(H, 'Annulla');
      await H.sleep(300);
      assert.ok(H.leggi('P/cap1.tex') === CAPITOLI['cap1.tex'], 'con Annulla il file non cambia nome');
      await H.attendi(`!!document.querySelector('.tree-item[data-path="cap1.tex"]') && !document.querySelector('#filetree input')`, 'albero com\'era');
      await rinomina(H, 'cap1.tex', 'intro.tex');
      await finestra(H, 'Aggiornare anche i collegamenti?');
      await premi(H, 'Rinomina soltanto');
      await H.aspetta(() => H.leggi('P/intro.tex') === CAPITOLI['cap1.tex'], 3000);
      await H.sleep(500);
      uguale(H.leggi('P/intro.tex'), CAPITOLI['cap1.tex'], 'intro.tex');
      uguale(H.leggi('P/main.tex'), CAPITOLI['main.tex'], 'main.tex non deve cambiare');
    },
  },
  {
    // Il testo scritto mentre si riscrivono i file resta, e ogni file tiene la sua fine riga.
    nome: 'rename-label',
    prepara: (H) => unProgetto(H, CAPITOLI),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const { rename } = require('fs').promises;
      require('fs').promises.rename = async (da, a) => { if (/cap1\.tex$/.test(a)) await H.sleep(600); return rename(da, a); };
      await cursoreDopo(H, 'ref{sec:u');
      H.tasto('F2');
      await finestra(H, 'Rinomina etichetta');
      await riempi(H, 'sec:dieci');
      await premi(H, 'Continua');
      await H.attendi(`/scegli un altro nome/.test(document.getElementById('modal-body').textContent)`, 'nome già usato, nella stessa finestra');
      await riempi(H, 'sec:inizio');
      await premi(H, 'Continua');
      await finestra(H, 'Rinominare in 3 punti?');
      await premi(H, 'Rinomina');
      await H.sleep(150);
      await H.scrivi('QUI');
      await suDisco(H, 'P/cap1.tex', CAPITOLI['cap1.tex'].replaceAll('sec:uno', 'sec:inizio'));
      await H.aspetta(() => /QUI/.test(H.leggi('P/main.tex')), 4000);
      const main = H.leggi('P/main.tex');
      assert.ok(main.includes('QUI'), 'il testo scritto durante la rinomina deve restare: ' + main);
      uguale(main.replace('QUI', ''), CAPITOLI['main.tex'].replaceAll('sec:uno', 'sec:inizio'), 'main.tex senza il testo aggiunto');
      const versioni = await H.js(`api.history.list().then(l => l.length)`);
      assert.ok(versioni >= 1, 'prima di cambiare i file si salva una versione');
    },
  },
  {
    nome: 'go-to-definition',
    prepara: (H) => unProgetto(H, { ...CAPITOLI, 'main.tex': CAPITOLI['main.tex'] + '% \\cite{rossi}\n', 'r.bib': '@book{verdi,\n title={x}}\n\n@book{rossi,\n title={y}}\n' }),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      const p = await puntoDi(H, 'ref{sec:u');
      const wc = H.win().webContents;
      for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: p.x, y: p.y, button: 'left', clickCount: 1, modifiers: ['control'] });
      await H.attendi(`document.querySelector('.file-tab.active').dataset.path === 'cap1.tex'`, 'cap1.tex aperto con Ctrl+clic');
      await H.aspetta(async () => (await H.riga()) === 2, 3000);
      uguale(await H.riga(), 2, "riga dell'etichetta");
      uguale(await H.js(`(() => { const s = window.__symbolAt; return typeof s; })()`), 'function', 'menu del tasto destro');
      await H.scheda('main.tex');
      await H.attendi(`document.querySelector('.cm-content').textContent.includes('PRINCIPALE')`, 'scheda main.tex');
      await cursoreDopo(H, 'input{cap10');
      H.tasto('F12');
      await H.attendi(`document.querySelector('.file-tab.active').dataset.path === 'cap10.tex'`, 'cap10.tex aperto con F12');
      assert.deepEqual(H.leggi('P/main.tex'), CAPITOLI['main.tex'] + '% \\cite{rossi}\n', 'seguire un collegamento non cambia il testo');
    },
  },
  {
    nome: 'paste-table',
    prepara: (H) => unProgetto(H, { 'main.tex': doc('PRINCIPALE') }),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await incolla(H, CELLE);
      await finestra(H, 'Incolla come tabella?');
      assert.match(await corpo(H), /3 righe × 2 colonne/);
      await premi(H, 'Annulla');
      await H.sleep(900);
      uguale(H.leggi('P/main.tex'), doc('PRINCIPALE'), 'Annulla non incolla niente');
      await incolla(H, CELLE);
      await finestra(H, 'Incolla come tabella?');
      await premi(H, 'Solo il testo');
      await suDisco(H, 'P/main.tex', CELLE['text/plain'] + doc('PRINCIPALE'), 'solo il testo');
      await incolla(H, CELLE);
      await finestra(H, 'Incolla come tabella?');
      await riempi(H, 'La spesa (100%)');
      await premi(H, 'Tabella');
      await H.aspetta(() => /tabular/.test(H.leggi('P/main.tex')), 3000);
      const t = H.leggi('P/main.tex');
      assert.match(t, /\\begin\{tabular\}\{lr\}/);
      assert.match(t, /Mele \\& pere & 1,50 \\\\/);
      assert.match(t, /\\caption\{La spesa \(100\\%\)\}/);
      assert.match(t, /\\label\{tab:la-spesa-100\}/);
      assert.ok(t.endsWith(doc('PRINCIPALE')) && t.startsWith(CELLE['text/plain']), 'il testo intorno deve restare');
      // Codice con tabulazioni: si incolla come sempre, senza domande.
      await incolla(H, { 'text/plain': 'if (a) {\n\treturn b;\n}\n' });
      await H.sleep(900);
      assert.ok(await H.js(`document.getElementById('modal-backdrop').hidden`), 'nessuna domanda per del codice');
      assert.ok(H.leggi('P/main.tex').includes('if (a) {\n\treturn b;\n}\n'), 'il codice incollato');
    },
  },
  {
    nome: 'doi-cite',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'r.bib': '@article{watson1953,\n  title = {Altro},\n  doi = {10.1000/altro}\n}\n' });
      const doi = require(path.join(H.appDir, 'src', 'main', 'doi.js'));
      const vero = doi.fetchDoi;
      H.richieste = 0;
      doi.fetchDoi = (d, o) => vero(d, { ...o, fetchImpl: async () => { // niente rete
        H.richieste++;
        return d.includes('manca') ? new Response('no', { status: 404 })
          : new Response(' @article{WATSON_1953, title={Molecular Structure}, DOI={10.1038/171737a0}, author={WATSON, J. D. and CRICK, F. H. C.}, year={1953}, month=Apr }',
            { status: 200, headers: { 'content-type': 'application/x-bibtex' } });
      } });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const cita = async (doi) => {
        H.menu('doi-cite');
        await finestra(H, 'Cita da DOI');
        await riempi(H, doi);
        await premi(H, 'Aggiungi');
      };
      await cita('https://doi.org/10.1038/171737a0');
      await H.aspetta(() => /\\cite/.test(H.leggi('P/main.tex')), 4000);
      uguale(H.leggi('P/main.tex'), '\\cite{watson1953a}' + doc('PRINCIPALE'), 'main.tex');
      const bib = H.leggi('P/r.bib');
      assert.ok(bib.startsWith('@article{watson1953,\n  title = {Altro},'), 'le voci di prima restano');
      assert.match(bib, /@article\{watson1953a,/);
      await cita('10.1038/171737A0'); // già nel progetto: si cita senza scaricarla di nuovo
      await H.aspetta(() => H.leggi('P/main.tex').startsWith('\\cite{watson1953a}\\cite{watson1953a}'), 4000);
      uguale(H.leggi('P/main.tex'), '\\cite{watson1953a}\\cite{watson1953a}' + doc('PRINCIPALE'), 'seconda citazione');
      uguale(H.leggi('P/r.bib'), bib, 'il .bib non cambia');
      uguale(H.richieste, 1, 'richieste a doi.org');
      await cita('10.1000/manca');
      await H.attendi(`!!document.querySelector('.toast.error')`, 'errore per un DOI che non esiste');
      uguale(H.leggi('P/r.bib'), bib, 'il .bib dopo un DOI che non esiste');
    },
  },
  {
    // Mentre doi.org risponde si continua a scrivere e a selezionare: la citazione va dove la si era chiesta.
    nome: 'doi-slow',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'grande.bib': '@article{watson1953,\n  title = {Altro}\n}\n% ' + 'x'.repeat(2.1 * 1024 * 1024) + '\n' });
      const doi = require(path.join(H.appDir, 'src', 'main', 'doi.js'));
      const vero = doi.fetchDoi;
      doi.fetchDoi = (d, o) => vero(d, { ...o, fetchImpl: async () => {
        await H.sleep(700);
        return new Response('@article{x, title={Molecular Structure}, DOI={10.1038/171737a0}, author={WATSON, J. D.}, year={1953} }', { status: 200 });
      } });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      await cursoreDopo(H, 'PRIN');
      H.menu('doi-cite');
      await finestra(H, 'Cita da DOI');
      await riempi(H, 'non è un doi');
      await premi(H, 'Aggiungi');
      await H.attendi(`/non sembra un DOI/.test(document.getElementById('modal-body').textContent)`, 'DOI sbagliato, nella stessa finestra');
      uguale(await H.js(`document.getElementById('modal-input').value`), 'non è un doi', 'il testo scritto resta');
      await riempi(H, '10.1038/171737a0');
      await premi(H, 'Aggiungi');
      await H.sleep(100);
      const prima = (await H.testo());
      await H.js(`document.querySelector('.cm-content').focus()`);
      H.win().webContents.selectAll(); // selezionato quando arriva la risposta: non va sostituito
      await H.aspetta(() => /\\cite/.test(H.leggi('P/main.tex')), 6000);
      const main = H.leggi('P/main.tex');
      const chiave = /\\cite\{([^}]+)\}/.exec(main)?.[1];
      uguale(main.replace(/\\cite\{[^}]+\}/, ''), prima, 'il testo intorno');
      assert.match(main, /PRI?N?\\cite\{[^}]+\}N?CIPALE/);
      assert.notEqual(chiave, 'watson1953', 'la chiave già presa in un .bib troppo grande per l\'indice');
      assert.ok(H.leggi('P/grande.bib').includes(`@article{${chiave},`), 'la voce scaricata c\'è, con la chiave citata');
    },
  },
  {
    // Logo richiamato da un .sty, e testo scritto mentre si rinomina.
    nome: 'rename-in-style',
    prepara: (H) => unProgetto(H, { 'main.tex': doc('PRINCIPALE\n\\includegraphics{logo}'), 'stile.sty': '\\newcommand{\\testa}{\\includegraphics{logo.png}}\r\n', 'logo.png': 'x' }),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const project = require(path.join(H.appDir, 'src', 'main', 'project.js'));
      const { rename } = project;
      project.rename = async (...a) => { await rename(...a); await H.sleep(500); };
      await rinomina(H, 'logo.png', 'stemma.png');
      await finestra(H, 'Aggiornare anche i collegamenti?');
      assert.match(await corpo(H), /stile\.sty:1/);
      await premi(H, 'Rinomina e aggiorna');
      await H.sleep(200);
      await H.scrivi('NUOVA\nRIGA\n'); // le righe scorrono prima che si correggano i collegamenti
      await suDisco(H, 'P/stile.sty', '\\newcommand{\\testa}{\\includegraphics{stemma.png}}\r\n');
      await suDisco(H, 'P/main.tex', 'NUOVA\nRIGA\n' + doc('PRINCIPALE\n\\includegraphics{stemma}'));
    },
  },
  {
    // Menu del tasto destro con del testo selezionato: vale il punto cliccato, non il cursore.
    nome: 'context-menu-selection',
    prepara: (H) => unProgetto(H, CAPITOLI),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      const p = await puntoDi(H, 'ref{sec:u');
      await H.js(`document.querySelector('.cm-content').focus()`);
      H.win().webContents.selectAll();
      await H.sleep(150);
      const s = await H.js(`window.__symbolAt(${p.x}, ${p.y})`);
      uguale(s?.name, 'sec:uno', 'etichetta sotto il mouse');
      H.menu({ action: 'rename-symbol', pos: s.pos });
      await finestra(H, 'Rinomina etichetta');
      assert.match(await corpo(H), /sec:uno/);
    },
  },
  {
    nome: 'delivery-check',
    prepara: (H) => unProgetto(H, {
      'main.tex': doc('PRINCIPALE \\ref{non:esiste}\n\\input{cap}\n% TODO: rileggere'),
      'cap.tex': 'Testo\n\\label{a}\n\\label{a}\n\\includegraphics{manca}\n',
    }),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      H.menu('close-project');
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      uguale(await H.js(`document.querySelector('#project-menu [data-action="delivery-check"]').disabled`), true, 'senza progetto la voce è spenta');
      H.apri(H.dir('P'));
      await H.pronto('P', 'PRINCIPALE');
      H.menu('delivery-check');
      await H.attendi(`!document.getElementById('log-checks').hidden && /non:esiste/.test(document.getElementById('log-checks').textContent)`, 'controllo prima della consegna');
      const testo = await H.js(`document.getElementById('log-checks').textContent`);
      for (const atteso of [/manca/, /rileggere/, /cap\.tex:3/]) assert.match(testo, atteso);
      // Clic su una riga: si apre il file in quel punto.
      await H.js(`(() => { const r = [...document.querySelectorAll('#log-checks *')].filter(e => e.textContent.includes('cap.tex:4')).pop(); r.click(); })()`);
      await H.attendi(`document.querySelector('.file-tab.active').dataset.path === 'cap.tex'`, 'cap.tex aperto');
      await H.aspetta(async () => (await H.riga()) === 4, 3000);
      uguale(await H.riga(), 4, 'riga aperta');
      // Si aggiorna mentre si scrive.
      H.scrivifile('P/manca.png', 'x');
      await H.attendi(`!/cap\\.tex:4/.test(document.getElementById('log-checks').textContent)`, 'elenco aggiornato');
      await H.scrivi('Z');
      await H.attendi(`/ricompila per un controllo aggiornato/.test(document.getElementById('log-checks').textContent)`, 'avviso che il testo è cambiato');
    },
  },
  {
    nome: 'error-help',
    prepara: (H) => unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'avvisi-finti.txt': 'warning: main.tex:3: Reference `x\' on page 1 undefined\n' }),
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.js(`document.getElementById('btn-log').click()`);
      await H.attendi(`!!document.querySelector('#log-problems .help')`, 'spiegazione in italiano');
      assert.match(await H.js(`document.querySelector('#log-problems .msg').textContent`), /Reference `x' on page 1 undefined/);
    },
  },
  {
    // Niente finestre e niente download: solo la spiegazione nel log, e si continua a scrivere.
    nome: 'biber-missing',
    prepara: (H) => unProgetto(H, { 'main.tex': doc('PRINCIPALE') }),
    async esegui(H) {
      const tectonic = require(path.join(H.appDir, 'src', 'main', 'tectonic.js'));
      const vera = tectonic.compile;
      let manca = 'missing';
      tectonic.compile = async (o) => {
        const r = await vera(o);
        return manca ? { ...r, ok: false, pdfPath: null, stderr: 'error: program not found\n', needsBiber: { reason: manca, version: '2.17' } } : r;
      };
      await H.pronto('P', 'PRINCIPALE');
      H.menu('compile');
      const nelLog = (re) => H.attendi(`${re}.test(document.getElementById('log-problems').textContent)`, String(re));
      await nelLog(/biber 2\.17: su questo computer non c'è\..*backend=bibtex/);
      uguale(await H.js(`document.querySelectorAll('#log-problems .diag').length`), 1, 'una riga sola');
      uguale(await H.js(`document.querySelectorAll('#log-problems button').length`), 0, 'nessun pulsante');
      assert.ok(await H.js(`document.getElementById('modal-backdrop').hidden`), 'nessuna finestra');
      await H.fuoco();
      await H.scrivi('NUOVA\n');
      await suDisco(H, 'P/main.tex', 'NUOVA\n' + doc('PRINCIPALE'));
      manca = 'mismatch';
      H.menu('compile');
      await nelLog(/quello installato è di un'altra versione/);
      manca = null;
      H.menu('compile');
      await H.attendi(`/Compilato/.test(document.getElementById('status-msg').textContent) && !/biber/.test(document.getElementById('log-problems').textContent)`, 'compilazione riuscita');
    },
  },
  {
    // Primo avvio, senza progetti: domanda, tutte le tappe, spunta alla fine.
    nome: 'tour-first-run',
    prepara: (H) => H.impostazioni({ showTour: true }),
    async esegui(H) {
      const spunta = () => JSON.parse(H.leggi('ud', 'settings.json')).showTour;
      const titolo = () => H.js(`document.getElementById('tour-title')?.textContent`);
      const premi = (nome) => H.js(`document.querySelector('.tour-${nome}').click()`);
      await H.attendi(`/giro/.test(document.getElementById('tour-title')?.textContent)`, 'domanda iniziale');
      assert.ok(await H.js(`!document.getElementById('welcome').hidden && document.querySelector('.tour-never').checkVisibility()`), 'schermata iniziale e spunta visibili');
      // «Non ora» senza spunta: la prossima volta lo propone ancora. Con la spunta no.
      await premi('skip');
      await H.sleep(400);
      uguale(await titolo(), undefined, 'giro chiuso');
      uguale(spunta(), true, 'senza spunta si ripropone');
      H.menu('tour');
      await H.attendi(`/1 di 9/.test(document.querySelector('.tour-count')?.textContent)`, 'dal menu parte dalla prima tappa');
      const visti = new Set();
      for (let i = 1; i <= 9; i++) {
        visti.add(await titolo());
        await H.sleep(260); // la luce si sposta in 0,2 s
        const r = await H.js(`(() => { const q = (s) => { const { left, top, right, bottom } = document.querySelector(s).getBoundingClientRect(); return { left, top, right, bottom }; };
          return { luce: q('.tour-spot'), carta: q('.tour-card'), w: innerWidth, h: innerHeight, fuoco: document.activeElement.className }; })()`);
        assert.ok(r.luce.right - r.luce.left > 20 && r.luce.bottom - r.luce.top > 15, `tappa ${i}: niente in luce`);
        assert.ok(r.carta.left >= 0 && r.carta.top >= 0 && r.carta.right <= r.w && r.carta.bottom <= r.h, `tappa ${i}: riquadro fuori dalla finestra`);
        assert.match(r.fuoco, /tour-next/, `tappa ${i}: tastiera sul pulsante`);
        uguale(await H.js(`document.getElementById('welcome').hidden`), i > 1 && i < 9, `tappa ${i}: schermata iniziale nascosta`);
        if (i < 9) await premi('next');
      }
      uguale(visti.size, 9, 'tappe diverse');
      assert.ok(await H.js(`!!document.querySelector('.tour-page') && document.querySelector('.tour-never input').checked`), 'esempio e spunta alla fine');
      await premi('next');
      uguale(await H.js(`document.querySelectorAll('#tour, .tour-page, .tour-source, .tour-files, [inert], .tour-example').length`), 0, 'resti del giro');
      assert.ok(await H.js(`!document.getElementById('welcome').hidden`), 'si torna alla schermata iniziale');
      await H.aspetta(() => spunta() === false, 3000);
      uguale(spunta(), false, 'scelta ricordata');
      H.win().webContents.reload();
      await H.sleep(300);
      await H.attendi(`!!document.querySelector('.template')`, 'riavvio');
      await H.sleep(300);
      uguale(await titolo(), undefined, 'con la spunta non si propone più');
    },
  },
  {
    // Con un progetto aperto: la tastiera non arriva all'editor e i pannelli tornano com'erano.
    nome: 'tour-with-project',
    prepara(H) {
      const P = H.progetto('P', { 'main.tex': doc('PRINCIPALE'), 'due.tex': 'SECONDO\n' });
      H.impostazioni({ showTour: true, lastProject: P, recent: [P], layoutMode: 'editor', sidebarHidden: true, sidebarTab: 'outline',
        projects: { [P]: { mainFile: 'main.tex', lastFile: 'main.tex', openTabs: ['main.tex', 'due.tex'] } } });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      const vista = () => H.js(`[document.getElementById('workspace').className, document.querySelector('.side-tabs .active').dataset.side].join()`);
      const prima = await vista();
      await H.attendi(`!!document.getElementById('tour')`, 'domanda iniziale');
      H.tasto('Return');
      await H.attendi(`/1 di 9/.test(document.querySelector('.tour-count').textContent)`, 'prima tappa');
      assert.match(await vista(), /layout-split.*files/);
      H.tasto('Right');
      await H.attendi(`/2 di 9/.test(document.querySelector('.tour-count').textContent)`, 'freccia avanti');
      for (const t of ['a', 'Backspace', 'Delete']) H.tasto(t);
      await H.win().webContents.insertText('NO');
      const schede = () => H.js(`document.querySelectorAll('.file-tab').length`);
      const quante = await schede();
      H.win().webContents.sendInputEvent({ type: 'keyDown', keyCode: 'W', modifiers: ['control'] });
      await H.sleep(200);
      uguale(await schede(), quante, 'schede aperte');
      H.tasto('Escape');
      await H.attendi(`!document.getElementById('tour')`, 'giro chiuso con Esc');
      uguale(await vista(), prima, 'pannelli come prima');
      await H.sleep(1000); // oltre il salvataggio automatico
      uguale(H.leggi('P/main.tex'), doc('PRINCIPALE'), 'il file non deve cambiare');
      const s = JSON.parse(H.leggi('ud', 'settings.json'));
      uguale([s.layoutMode, s.sidebarHidden, s.sidebarTab, s.showTour].join(), 'editor,true,outline,true', 'impostazioni');
      // «Annulla» dai menu durante il giro non deve togliere testo dal documento coperto.
      await H.scrivi('PAROLA ');
      await suDisco(H, 'P/main.tex', 'PAROLA ' + doc('PRINCIPALE'), 'testo scritto prima del giro');
      H.menu('tour');
      await H.attendi(`!!document.getElementById('tour')`, 'giro sopra il testo appena scritto');
      H.win().webContents.undo();
      await H.sleep(1000); // oltre il salvataggio automatico
      uguale(H.leggi('P/main.tex'), 'PAROLA ' + doc('PRINCIPALE'), 'Annulla durante il giro');
      H.tasto('Escape');
      await H.attendi(`!document.getElementById('tour') && document.activeElement.classList.contains('cm-content')`, 'cursore di nuovo nel testo');
      // Dopo una finestra di dialogo comparsa sopra il giro, Invio va avanti.
      H.menu('tour');
      await H.attendi(`!!document.getElementById('tour')`, 'giro dal menu');
      await H.js(`(document.getElementById('modal-backdrop').hidden = false, document.activeElement.blur())`);
      H.tasto('Right');
      await H.sleep(150);
      assert.match(await H.js(`document.querySelector('.tour-count').textContent`), /1 di 9/, 'con una finestra davanti il giro sta fermo');
      await H.js(`document.getElementById('modal-backdrop').hidden = true`);
      H.tasto('Return');
      await H.attendi(`/2 di 9/.test(document.querySelector('.tour-count').textContent)`, 'Invio dopo la finestra');
      H.tasto('Escape');
      await H.attendi(`!document.getElementById('tour')`, 'giro chiuso');
      // Una scorciatoia chiude il giro e fa il suo lavoro.
      H.menu('tour');
      await H.attendi(`!!document.getElementById('tour')`, 'giro dal menu');
      H.menu('settings');
      await H.attendi(`!document.getElementById('tour') && !document.getElementById('modal-backdrop').hidden`, 'impostazioni al posto del giro');
    },
  },
  {
    nome: 'download-pages',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc(Array(5).fill('testo').join('\\newpage ')) });
    },
    async esegui(H) {
      const { dialog } = require('electron');
      const proposti = [];
      let salvaIn = null; // null: si annulla
      dialog.showSaveDialog = async (_w, o) => {
        proposti.push(path.basename(o.defaultPath));
        return salvaIn ? { canceled: false, filePath: H.dir(salvaIn) } : { canceled: true, filePath: '' };
      };
      const contenuto = async (file) => {
        const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
        const pdf = await getDocument({ data: new Uint8Array(H.byte(file)), verbosity: 0 }).promise;
        const testi = [];
        for (let i = 1; i <= pdf.numPages; i++) testi.push((await (await pdf.getPage(i)).getTextContent()).items.map((x) => x.str).join(''));
        return testi.join(' | ');
      };
      const scegli = (v) => H.js(`document.querySelector('.pages-form input[value="${v}"]').click()`);
      const scriviPagine = (t) => H.js(`(() => { const i = document.getElementById('pages-list'); i.value = ${JSON.stringify(t)}; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      const nota = () => H.js(`document.getElementById('pages-hint').textContent`);
      await H.pronto('P', 'testo');
      await H.attendi(`document.getElementById('pdf-page').textContent === '1 / 5'`, 'PDF di 5 pagine');
      await H.fuoco();

      // Invio subito: tutto il PDF, identico a quello compilato.
      salvaIn = 'tutto.pdf';
      await H.js(`document.getElementById('pdf-download').click()`);
      await finestra(H, 'Scarica PDF');
      H.tasto('Return');
      await avviso(H, 'PDF salvato in');
      uguale(proposti.pop(), 'main.pdf', 'nome proposto per tutto il PDF');
      // Un clic sull'avviso mostra il file nella cartella; se il file non c'è più, apre la cartella.
      const aperti = [];
      H.shell.showItemInFolder = (f) => { aperti.push(['file', f]); };
      H.shell.openPath = async (d) => { aperti.push(['cartella', d]); return ''; };
      const cliccaAvviso = async (parte = '.toast-open') => {
        await H.sleep(300); // l'avviso entra scorrendo
        const q = await H.js(`(() => { const r = document.querySelector('${parte}').getBoundingClientRect(); return { x: Math.round(r.left + r.width / 2), y: Math.round(r.top + r.height / 2) }; })()`);
        for (const type of ['mouseDown', 'mouseUp']) H.win().webContents.sendInputEvent({ type, ...q, button: 'left', clickCount: 1 });
        await H.attendi(`!document.querySelector('.toast.action')`, 'avviso chiuso dal clic');
        if (parte === '.toast-open') await H.aspetta(() => aperti.length, 2000);
        else await H.sleep(200);
      };
      const fuoco = `document.activeElement.className + '#' + document.activeElement.id`;
      const fuocoPrima = await H.js(fuoco);
      await cliccaAvviso();
      uguale(JSON.stringify(aperti.pop()), JSON.stringify(['file', H.dir('tutto.pdf')]), 'file mostrato dal clic sull\'avviso');
      uguale(await H.js(fuoco), fuocoPrima, 'fuoco dopo il clic sull\'avviso');
      salvaIn = 'sparito.pdf';
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      H.tasto('Return');
      await avviso(H, 'sparito.pdf');
      proposti.pop();
      require('fs').rmSync(H.dir('sparito.pdf'));
      await cliccaAvviso();
      uguale(JSON.stringify(aperti.pop()), JSON.stringify(['cartella', path.dirname(H.dir('sparito.pdf'))]), 'cartella aperta se il file non c\'è più');
      // Lo stesso avviso per il progetto esportato in ZIP. La ✕ lo chiude e basta.
      salvaIn = 'progetto.zip';
      for (const parte of ['.toast-open', '.toast-close']) {
        H.menu('export-zip');
        await avviso(H, 'Progetto esportato in');
        uguale(proposti.pop(), 'P.zip', 'nome proposto per lo ZIP');
        await cliccaAvviso(parte);
        uguale(JSON.stringify(aperti.splice(0)), JSON.stringify(parte === '.toast-open' ? [['file', H.dir('progetto.zip')]] : []), `cosa apre ${parte}`);
        uguale(await H.js(fuoco), fuocoPrima, `fuoco dopo il clic su ${parte}`);
      }
      uguale(await contenuto('tutto.pdf'), [1, 2, 3, 4, 5].map((n) => `P, pagina ${n}`).join(' | '), 'tutto il PDF');

      // Alcune pagine: scrivere nel campo sceglie da solo «Solo alcune pagine».
      salvaIn = 'alcune.pdf';
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      await scriviPagine('4-, 2');
      uguale(await H.js(`document.querySelector('.pages-form input:checked').value`), 'some', 'scelta dopo aver scritto');
      const conto = () => H.js(`document.getElementById('pages-count').textContent`);
      const fogli = () => H.js(`[...document.querySelectorAll('.pp-page')].map(e => e.dataset.page).join()`);
      uguale(await conto(), '3 pagine su 5', 'quante pagine');
      uguale(await fogli(), '2,4,5', 'fogli nell\'anteprima');
      // I fogli sono disegnati davvero (non bianchi) e sono quelli giusti: pagine diverse, disegni diversi.
      const disegni = `[...document.querySelectorAll('.pp-sheet canvas')].map(c => { const d = c.getContext('2d').getImageData(0, 0, c.width, c.height).data; let s = 0; for (let i = 0; i < d.length; i += 4) if (d[i] < 128) s = (s * 31 + i) % 1000003; return s; })`;
      await H.attendi(`${disegni}.length === 3`, 'fogli disegnati');
      const impronte = await H.js(disegni);
      assert.ok(impronte.every(Boolean) && new Set(impronte).size === 3, `disegni dei fogli: ${impronte}`);
      // Con pagine sbagliate restano i fogli di prima, sbiaditi.
      await scriviPagine('4-, 2, 9');
      uguale(await fogli(), '2,4,5', 'fogli con un errore nel campo');
      assert.ok(await H.js(`document.getElementById('pages-preview').classList.contains('stale')`), 'anteprima sbiadita con un errore');
      uguale(await H.js(`[...document.querySelectorAll('.pp-remove')].filter(b => b.checkVisibility()).length`), 0, '✕ con un errore nel campo');
      // La ✕ toglie un foglio e riscrive il campo, anche partendo da tutte le pagine.
      await scegli('all');
      uguale(await fogli(), '1,2,3,4,5', 'fogli con tutte le pagine');
      for (const n of [1, 3]) await H.js(`document.querySelector('.pp-page[data-page="${n}"] .pp-remove').click()`);
      uguale(await H.js(`document.getElementById('pages-list').value`), '2, 4-5', 'campo dopo aver tolto due fogli');
      uguale(await fogli(), '2,4,5', 'fogli dopo averne tolti due');
      // Più grandi e più piccole.
      const largo = () => H.js(`document.querySelector('.pp-sheet').clientWidth`);
      const prima = await largo();
      await H.js(`document.querySelector('.pp-zoom button:last-child').click()`);
      assert.ok(await largo() > prima * 1.5, 'pagine più grandi');
      await H.js(`document.querySelector('.pp-zoom button').click()`);
      uguale(await largo(), prima, 'pagine di nuovo più piccole');
      // Se intanto finisce una compilazione, l'anteprima e il conto seguono il PDF nuovo.
      const n = H.compilazioni.length;
      H.scrivifile('P/main.tex', doc(Array(6).fill('testo').join('\\newpage ')));
      H.menu('compile');
      await H.aspetta(() => H.compilazioni[n]?.finita, 5000);
      await H.attendi(`document.getElementById('pages-count').textContent === '3 pagine su 6'`, 'conto con il PDF nuovo');
      uguale(await fogli(), '2,4,5', 'fogli con il PDF nuovo');
      await H.attendi(`${disegni}.length === 3`, 'fogli ridisegnati');
      H.scrivifile('P/main.tex', doc(Array(5).fill('testo').join('\\newpage ')));
      H.menu('compile');
      await H.attendi(`document.getElementById('pages-count').textContent === '3 pagine su 5'`, 'conto con il PDF di prima');
      // Il comando ripetuto con la finestra aperta non la ricomincia da capo.
      H.menu('export-pdf');
      await H.sleep(150);
      uguale(await H.js(`document.getElementById('pages-list').value`), '2, 4-5', 'pagine scritte dopo un secondo Ctrl+E');
      await premi(H, 'Scarica…');
      await avviso(H, 'Pagine 2, 4-5 salvate in');
      uguale(proposti.pop(), 'main (pagine 2, 4-5).pdf', 'nome proposto per alcune pagine');
      uguale(await contenuto('alcune.pdf'), 'P, pagina 2 | P, pagina 4 | P, pagina 5', 'pagine scelte');

      // Pagine sbagliate: la finestra resta aperta e dice perché.
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      uguale(await H.js(`document.querySelectorAll('.toast.action').length`), 0, 'avvisi cliccabili sopra una finestra di dialogo');
      await scegli('some');
      await premi(H, 'Scarica…');
      assert.match(await nota(), /Scrivi quali pagine/);
      await scriviPagine('3-9');
      H.tasto('Return');
      await H.sleep(150);
      assert.match(await nota(), /La pagina 9 non c'è: il PDF va da 1 a 5/);
      assert.ok(await H.js(`!document.getElementById('modal-backdrop').hidden`), 'con pagine sbagliate la finestra resta aperta');
      uguale(proposti.length, 0, 'finestre di salvataggio aperte con pagine sbagliate');
      await premi(H, 'Annulla');
      await chiusa(H);
      uguale(proposti.length, 0, 'finestre di salvataggio aperte dopo Annulla');

      // Solo la pagina che si sta guardando.
      salvaIn = 'una.pdf';
      await H.js(`document.querySelectorAll('.pdf-page')[2].scrollIntoView()`);
      await H.attendi(`document.getElementById('pdf-page').textContent === '3 / 5'`, 'terza pagina in vista');
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      await scegli('current');
      await premi(H, 'Scarica…');
      await avviso(H, 'Pagina 3 salvata in');
      uguale(proposti.pop(), 'main (pagina 3).pdf', 'nome proposto per una pagina');
      uguale(await contenuto('una.pdf'), 'P, pagina 3', 'pagina in vista');
      uguale(await H.js(`document.getElementById('pdf-page').textContent`), '3 / 5', 'il PDF mostrato non cambia');

      // Un clic del mouse sulla scritta «Solo alcune pagine» porta nel campo.
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      const p = await H.js(`(() => { const r = document.querySelector('.pages-form input[value="some"] + span').getBoundingClientRect(); return { x: Math.round(r.left + 20), y: Math.round(r.top + r.height / 2) }; })()`);
      for (const type of ['mouseDown', 'mouseUp']) H.win().webContents.sendInputEvent({ type, ...p, button: 'left', clickCount: 1 });
      await H.attendi(`document.activeElement.id === 'pages-list'`, 'cursore nel campo delle pagine');
      await premi(H, 'Annulla');

      // Con il PDF nascosto non c'è una pagina che si sta guardando.
      await H.js(`document.querySelector('#layout-seg [data-layout="editor"]').click()`);
      H.menu('export-pdf');
      await finestra(H, 'Scarica PDF');
      uguale(await H.js(`[...document.querySelectorAll('.pages-form input[type="radio"]')].map(r => r.value).join()`), 'all,some', 'scelte con il PDF nascosto');
    },
  },
  {
    nome: 'dialog-tab',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc(Array(5).fill('testo').join('\\newpage ')) });
    },
    async esegui(H) {
      await H.pronto('P', 'testo');
      await H.attendi(`document.getElementById('pdf-page').textContent === '1 / 5'`, 'PDF di 5 pagine');
      await H.fuoco();
      const prima = await H.testo();
      const tab = async (indietro) => {
        for (const type of ['keyDown', 'keyUp']) H.win().webContents.sendInputEvent({ type, keyCode: 'Tab', modifiers: indietro ? ['shift'] : [] });
        await H.sleep(60);
        return H.js(`(() => { const e = document.activeElement;
          return !e.closest('#modal-backdrop') ? 'FUORI: ' + (e.id || e.className || e.tagName) : e.value || e.id || e.textContent; })()`);
      };
      const giro = async (n, indietro) => { const visti = []; for (let i = 0; i < n; i++) visti.push(await tab(indietro)); return visti.join(' > '); };
      const nellEditor = () => H.js(`!!document.activeElement.closest('.cm-content')`);
      const daEditor = async (azione, titolo) => {
        await H.js(`document.querySelector('.cm-content').focus()`);
        H.menu(azione);
        await finestra(H, titolo);
      };

      // Scelte, campo e pulsanti: Tab fa il giro nei due versi.
      await daEditor('export-pdf', 'Scarica PDF');
      await H.js(`document.querySelector('.pp-scroll').id = 'ANTEPRIMA'; document.querySelectorAll('.pp-zoom button').forEach((b, i) => { b.id = i ? 'pp-grandi' : 'pp-piccole'; })`);
      uguale(await giro(5), 'pages-list > Annulla > Scarica… > ANTEPRIMA > pp-piccole', 'giro con Tab');
      uguale(await giro(3), 'pp-grandi > all > pages-list', 'giro con Tab, seconda parte');
      uguale(await giro(6, true), 'all > pp-grandi > pp-piccole > ANTEPRIMA > Scarica… > Annulla', 'giro con Maiusc+Tab');
      H.tasto('Return'); // su Annulla
      await chiusa(H);
      await H.sleep(150);
      assert.ok(await nellEditor(), 'chiusa la finestra si torna nell\'editor');

      // Finestra che non prende il fuoco da sola: Tab parte dall'editor, entra e non cambia il testo.
      await daEditor('shortcuts', 'Scorciatoie');
      const visti = await giro(4);
      assert.ok(!visti.includes('FUORI') && visti.includes('OK'), `giro nelle scorciatoie: ${visti}`);
      H.tasto('Escape');
      await chiusa(H);
      assert.ok(await nellEditor(), 'chiuse le scorciatoie si torna nell\'editor');

      // Finestra piena di comandi.
      await daEditor('settings', 'Impostazioni');
      const tanti = await giro(24);
      assert.ok(!tanti.includes('FUORI'), `giro nelle impostazioni: ${tanti}`);
      H.tasto('Escape');
      await chiusa(H);
      uguale(await H.testo(), prima, 'testo dell\'editor dopo tutti i Tab');
    },
  },
  {
    nome: 'dialog-typing',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('testo') });
    },
    async esegui(H) {
      await H.pronto('P', 'testo');
      await H.fuoco();
      const wc = H.win().webContents;
      const batti = async (testo) => {
        for (const c of testo) {
          wc.sendInputEvent({ type: 'keyDown', keyCode: c === ' ' ? 'Space' : c });
          wc.sendInputEvent({ type: 'char', keyCode: c });
          wc.sendInputEvent({ type: 'keyUp', keyCode: c === ' ' ? 'Space' : c });
        }
        await H.sleep(120);
      };
      const aperta = () => H.js(`!document.getElementById('modal-backdrop').hidden`);
      await H.js(`document.querySelector('.cm-content').focus()`);
      await batti('prima');
      const prima = await H.testo();
      assert.ok(prima.includes('prima'), 'i tasti arrivano all\'editor');

      // Lettere, spazi, cancellazione e «Annulla» del menu non toccano il documento dietro né chiudono la finestra.
      const intatto = async (cosa) => {
        await batti('zq z');
        H.tasto('Backspace');
        wc.undo();
        await H.sleep(150);
        uguale(await H.testo(), prima, `testo dietro la finestra: ${cosa}`);
        assert.ok(await aperta(), `la finestra resta aperta: ${cosa}`);
      };
      for (const [azione, titolo] of [['shortcuts', 'Scorciatoie'], ['settings', 'Impostazioni'], ['word-count', 'parole']]) {
        H.menu(azione);
        await finestra(H, titolo);
        await intatto(titolo);
        // Dopo un clic sul velo il fuoco non è più di nessuno.
        for (const type of ['mouseDown', 'mouseUp']) wc.sendInputEvent({ type, x: 8, y: 300, button: 'left', clickCount: 1 });
        await intatto(titolo + ', dopo un clic sul velo');
        H.tasto('Escape');
        await chiusa(H);
        assert.ok(await H.js(`!!document.activeElement.closest('.cm-content')`), `chiusa «${titolo}» si torna nell'editor`);
      }

      // Con del testo selezionato: taglia e incolla (eventi finti, per non toccare gli appunti veri), anche se
      // il fuoco torna all'editor perché finisce un'operazione partita prima.
      await H.js(`document.querySelector('.cm-content').focus()`);
      for (let i = 0; i < 3; i++) wc.sendInputEvent({ type: 'keyDown', keyCode: 'Left', modifiers: ['shift'] });
      await H.sleep(120);
      H.menu('settings');
      await finestra(H, 'Impostazioni');
      const appunti = (tipo) => H.js(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'INCOLLATO');
        document.querySelector('.cm-content').dispatchEvent(new ClipboardEvent('${tipo}', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
      for (const tipo of ['cut', 'paste']) {
        await appunti(tipo);
        uguale(await H.testo(), prima, `testo dietro la finestra: ${tipo}`);
      }
      await H.js(`document.querySelector('.cm-content').focus()`);
      for (const tasto of ['Backspace', 'Delete', 'Ctrl+Z']) {
        if (tasto === 'Ctrl+Z') wc.sendInputEvent({ type: 'keyDown', keyCode: 'Z', modifiers: ['control'] });
        else H.tasto(tasto);
        await H.sleep(120);
        uguale(await H.testo(), prima, `testo dietro la finestra, con il fuoco nell'editor: ${tasto}`);
      }
      H.tasto('Escape');
      await chiusa(H);
      await H.js(`document.querySelector('.cm-content').focus()`);
      H.tasto('Right'); // toglie la selezione e torna alla fine della parola

      // Una finestra che si apre durante una rinomina nell'albero non conferma il nome a metà.
      await H.js(`(() => { document.querySelector('.tree-item[data-path="main.tex"]').dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 100 }));
        [...document.querySelectorAll('#context-menu button')].find(b => b.textContent === 'Rinomina').click(); })()`);
      await H.js(`document.querySelector('.tree-rename').value = 'me'`);
      H.menu('settings');
      await finestra(H, 'Impostazioni');
      await H.sleep(300);
      assert.ok(H.esiste('P', 'main.tex') && !H.esiste('P', 'me'), 'il file ha ancora il suo nome');
      H.tasto('Escape');
      await chiusa(H);
      await H.js(`document.querySelector('.cm-content').focus()`);

      // La finestra di avanzamento, che non ha pulsanti.
      const tectonic = require(path.join(H.appDir, 'src', 'main', 'tectonic.js'));
      let finisci;
      tectonic.findTectonic = async () => null;
      tectonic.downloadTectonic = () => new Promise((_ok, no) => { finisci = () => no(new Error('niente rete')); });
      H.menu('compile');
      await finestra(H, 'Tectonic');
      const conferma = await H.js(`[...document.querySelectorAll('.modal-buttons button')].map(b => b.textContent).join()`);
      assert.match(conferma, /Scarica Tectonic/);
      await intatto('Tectonic mancante');
      await premi(H, 'Scarica Tectonic');
      await finestra(H, 'Download di Tectonic');
      await intatto('avanzamento');
      H.tasto('Tab');
      await intatto('avanzamento, dopo Tab');
      finisci();
      await finestra(H, 'Download non riuscito');
      H.tasto('Return');
      await chiusa(H);

      await H.sleep(100);
      await batti('dopo');
      uguale(await H.testo(), prima.replace('prima', 'primadopo'), 'si riprende a scrivere da dove si era');
    },
  },
];
