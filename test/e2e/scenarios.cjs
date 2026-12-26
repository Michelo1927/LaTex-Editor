'use strict';
// Scenari end-to-end: descrivono il comportamento CORRETTO dell'app.
//   prepara(H)   crea progetti e impostazioni prima del caricamento dell'app
//   esegui(H)    guida la finestra (nel processo Electron)
//   verifica(c)  controlli fatti da run.mjs dopo la fine del processo
//   orchestra(c) usata al posto del lancio singolo (più processi)
const assert = require('node:assert/strict');
const fs = require('fs');
const path = require('path');
const { doc } = require('./util.cjs');

const uguale = (trovato, atteso, cosa) =>
  assert.equal(trovato, atteso, `${cosa}: atteso ${JSON.stringify(atteso)}, trovato ${JSON.stringify(trovato)}`);

/** Aspetta che il file abbia il contenuto atteso, poi lo verifica. */
async function suDisco(H, rel, atteso, cosa, ms = 3000) {
  await H.aspetta(() => H.leggi(rel) === atteso, ms);
  uguale(H.leggi(rel), atteso, cosa);
}

/** Due progetti con un main.tex ciascuno, A aperto. */
function dueProgetti(H) {
  const A = H.progetto('A', { 'main.tex': doc('TESTO DI A') });
  const B = H.progetto('B', { 'main.tex': doc('TESTO DI B') });
  H.impostazioni({ lastProject: A, recent: [A, B] });
}

/** Un progetto P con i file dati, aperto all'avvio. */
function unProgetto(H, files, progetto) {
  const P = H.progetto('P', files);
  H.impostazioni({ lastProject: P, recent: [P], ...(progetto ? { projects: { [P]: progetto } } : {}) });
}

const testoEditor = async (H, atteso, cosa, ms = 3000) => {
  await H.aspetta(async () => (await H.testo()) === atteso, ms);
  uguale(await H.testo(), atteso, cosa);
};

/** «Salva una versione» con quel nome; dà l'avviso che compare. */
async function salvaVersione(H, nome) {
  H.menu('history-label');
  await H.attendi(`!document.getElementById('modal-input').hidden && document.getElementById('modal-input').offsetParent`, 'richiesta del nome');
  await H.js(`(() => { document.getElementById('modal-input').value = ${JSON.stringify(nome)};
    [...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Salva versione').click(); })()`);
  const avviso = `[...document.querySelectorAll('.toast')].map(t => t.textContent).find(t => t.includes(${JSON.stringify(nome)}))`;
  await H.attendi(`!!${avviso}`, 'esito della versione');
  return H.js(avviso);
}

const menuAlbero = (H, file, voce) => H.js(`(() => {
  const r = document.querySelector('.tree-item[data-path=${JSON.stringify(file)}]');
  r.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, clientX: 50, clientY: 100 }));
  [...document.querySelectorAll('#context-menu button')].find(b => b.textContent === ${JSON.stringify(voce)}).click();
})()`);

// ---- chiusura della finestra
const UNO = doc('PRIMO FILE');
const DUE = 'SECONDO FILE\n';
const GRANDE = doc('INIZIO\n' + ('parola '.repeat(14) + '\n').repeat(Math.ceil((5 * 1024 * 1024) / 99)));

// ---- cursore e file modificati fuori
const RIGHE = doc(Array.from({ length: 30 }, (_, i) => 'riga ' + i).join('\n'));
const FUORI = RIGHE + '% aggiunta da fuori\n';
const CRLF = RIGHE.replace(/\n/g, '\r\n');

async function vaiAllaRiga(H, n) {
  await H.fuoco(); // una volta sola, prima di muoversi
  await H.js(`document.querySelector('.cm-content').focus()`);
  for (let i = 1; i < n; i++) H.tasto('Down');
  await H.aspetta(async () => (await H.riga()) === n, 2000);
  uguale(await H.riga(), n, 'riga del cursore prima della prova');
}

// ---- latin1
const LATIN1 = Buffer.from(doc('perché è così'), 'latin1');

const BATTUTE = 'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ01234567';

module.exports = [
  {
    nome: 'switch-same-name',
    prepara: dueProgetti,
    async esegui(H) {
      await H.pronto('A', 'TESTO DI A');
      H.apri(H.dir('B'));
      await H.attendi(`document.getElementById('project-name').textContent === 'B'`, 'progetto B aperto');
      await testoEditor(H, doc('TESTO DI B'), "l'editor deve mostrare il testo di B");
      await H.sleep(200);
      await H.scrivi('X');
      await suDisco(H, 'B/main.tex', 'X' + doc('TESTO DI B'), 'B/main.tex dopo aver scritto un carattere');
      uguale(H.leggi('A/main.tex'), doc('TESTO DI A'), 'A/main.tex non deve cambiare');
    },
  },
  {
    nome: 'dirty-switch',
    prepara: dueProgetti,
    async esegui(H) {
      await H.pronto('A', 'TESTO DI A');
      await H.scrivi('NUOVO ');
      await H.sleep(100);
      H.apri(H.dir('B'));
      await H.attendi(`document.getElementById('project-name').textContent === 'B'`, 'progetto B aperto');
      await H.sleep(1200); // oltre il salvataggio automatico (700 ms)
      uguale(H.leggi('A/main.tex'), 'NUOVO ' + doc('TESTO DI A'), 'A/main.tex deve avere il testo appena scritto');
      uguale(H.leggi('B/main.tex'), doc('TESTO DI B'), 'B/main.tex deve restare identico');
    },
  },
  {
    nome: 'typing-during-switch',
    prepara: dueProgetti,
    async esegui(H) {
      const project = require(path.join(H.appDir, 'src', 'main', 'project.js'));
      const vero = project.readIndexSources;
      let rallentata = false;
      project.readIndexSources = async (dir, tree) => {
        if (path.basename(dir) === 'B') {
          rallentata = true;
          await H.sleep(1500);
        }
        return vero(dir, tree);
      };
      await H.pronto('A', 'TESTO DI A');
      H.apri(H.dir('B'));
      await H.sleep(400);
      await H.scrivi('Z');
      await H.attendi(`document.getElementById('project-name').textContent === 'B'`, 'progetto B aperto');
      await H.sleep(1200);
      assert.ok(rallentata, "l'apertura di B non è passata da readIndexSources: il ritardo non è stato applicato");
      uguale(H.leggi('A/main.tex'), 'Z' + doc('TESTO DI A'), 'A/main.tex deve avere il testo scritto durante il cambio');
      uguale(H.leggi('B/main.tex'), doc('TESTO DI B'), 'B/main.tex deve restare identico');
      await testoEditor(H, doc('TESTO DI B'), "alla fine l'editor deve mostrare B");
    },
  },
  {
    nome: 'close-two-files',
    chiudeDaSola: true,
    ripeti: 3,
    prepara(H) {
      unProgetto(H, { 'main.tex': UNO, 'due.tex': DUE }, { mainFile: 'main.tex', lastFile: 'main.tex', openTabs: ['main.tex', 'due.tex'] });
    },
    async esegui(H) {
      await H.pronto('P', 'PRIMO FILE');
      await H.scrivi('UNO ');
      await H.scheda('due.tex');
      await H.attendi(`document.querySelector('.cm-content').textContent.includes('SECONDO FILE')`, 'scheda due.tex');
      await H.scrivi('DUE ');
      await H.attendi(`document.querySelector('.cm-content').textContent.includes('DUE SECONDO')`, 'testo in due.tex');
      H.win().close();
    },
    verifica(c) {
      uguale(c.leggi('P/main.tex'), 'UNO ' + UNO, 'main.tex dopo la chiusura');
      uguale(c.leggi('P/due.tex'), 'DUE ' + DUE, 'due.tex dopo la chiusura');
    },
  },
  {
    nome: 'close-big',
    chiudeDaSola: true,
    prepara(H) {
      unProgetto(H, { 'main.tex': GRANDE });
    },
    async esegui(H) {
      await H.pronto('P', 'INIZIO');
      await H.scrivi('ULTIMA ');
      await H.sleep(150);
      H.win().close();
    },
    verifica(c) {
      const atteso = Buffer.from('ULTIMA ' + GRANDE);
      const trovato = c.byte('P/main.tex');
      assert.ok(trovato.equals(atteso), `main.tex da 5 MB dopo la chiusura: attesi ${atteso.length} byte con la modifica, `
        + `trovati ${trovato.length} byte che iniziano con ${JSON.stringify(trovato.subarray(0, 30).toString())}`);
    },
  },
  {
    nome: 'maximized-lost-screen',
    chiudeDaSola: true,
    prepara(H) {
      const P = H.progetto('P', { 'main.tex': doc('PRINCIPALE') });
      H.impostazioni({ lastProject: P, recent: [P], windowBounds: { x: 50000, y: 100, width: 1000, height: 600, maximized: true } });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const { screen } = require('electron');
      const w = H.win();
      assert.ok(w.isMaximized(), 'la finestra deve aprirsi massimizzata');
      uguale(screen.getDisplayMatching(w.getBounds()).id, screen.getPrimaryDisplay().id, 'schermo della finestra');
      w.setFullScreen(true);
      assert.ok(await H.aspetta(() => w.isFullScreen(), 3000), 'F11 deve portare a schermo intero');
      await H.sleep(300);
      w.close();
    },
    verifica(c) {
      const b = JSON.parse(c.leggi('ud', 'settings.json')).windowBounds;
      uguale(b.maximized, true, 'stato massimizzato salvato chiudendo da F11');
      uguale(b.width, 1000, 'larghezza da non massimizzata salvata');
      assert.ok(b.x < 50000, `la posizione salvata deve stare su uno schermo collegato, trovato x=${b.x}`);
    },
  },
  {
    nome: 'external-background',
    prepara(H) {
      unProgetto(H,
        { 'main.tex': doc('PRINCIPALE'), 'cap.tex': 'CAP VECCHIO\n', 'r.bib': '@book{vecchia,\n title={x}}\n' },
        { mainFile: 'main.tex', lastFile: 'cap.tex', openTabs: ['main.tex', 'cap.tex'] });
    },
    async esegui(H) {
      await H.pronto('P', 'CAP VECCHIO'); // cap.tex è così caricato nell'editor
      await H.scheda('main.tex');
      await H.attendi(`document.querySelector('.cm-content').textContent.includes('PRINCIPALE')`, 'scheda main.tex');
      await H.sleep(300);
      H.scrivifile('P/cap.tex', 'CAP MODIFICATO FUORI\n');
      H.scrivifile('P/r.bib', '@book{nuova,\n title={x}}\n');
      await H.sleep(1000);
      await H.js(`dispatchEvent(new Event('focus'))`); // l'utente torna nella finestra
      await H.sleep(600);
      await H.scheda('cap.tex');
      await H.attendi(`document.querySelector('.file-tab.active').dataset.path === 'cap.tex'
        && document.querySelector('.cm-content').textContent.includes('CAP')`, 'scheda cap.tex');
      await testoEditor(H, 'CAP MODIFICATO FUORI\n', 'la scheda cap.tex deve mostrare il testo nuovo', 2000);
      await H.scrivi('Z');
      await suDisco(H, 'P/cap.tex', 'ZCAP MODIFICATO FUORI\n', 'cap.tex dopo aver scritto deve conservare il testo esterno');
      await H.js(`[...document.querySelectorAll('.fb-btn')].find(b => b.title.startsWith('Citazione')).click()`);
      await H.attendi(`!!document.querySelector('.fb-list li')`, 'elenco delle citazioni');
      const chiavi = await H.js(`[...document.querySelectorAll('.fb-list li')].map(l => l.textContent)`);
      assert.ok(chiavi.some((c) => c.startsWith('nuova')), `il selettore delle citazioni deve proporre "nuova", propone ${JSON.stringify(chiavi)}`);
    },
  },
  {
    nome: 'external-current',
    prepara(H) {
      unProgetto(H, { 'main.tex': RIGHE });
    },
    async esegui(H) {
      await H.pronto('P', 'riga 0');
      await vaiAllaRiga(H, 10);
      H.scrivifile('P/main.tex', FUORI);
      const mostrato = () => H.aspetta(async () => (await H.testo()) === FUORI, 1200);
      if (!(await mostrato())) await H.js(`dispatchEvent(new Event('focus'))`);
      await mostrato();
      uguale(await H.testo(), FUORI, "l'editor deve mostrare il testo cambiato fuori");
      uguale(await H.riga(), 10, 'riga del cursore dopo la ricarica');
      await H.sleep(1500);
      uguale(H.leggi('P/main.tex'), FUORI, 'main.tex deve restare la versione esterna');
    },
  },
  {
    nome: 'typing-while-watching',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('CORPO') });
    },
    async esegui(H) {
      await H.pronto('P', 'CORPO');
      for (let i = 0; i < BATTUTE.length; i++) {
        await H.scrivi(BATTUTE[i]);
        await H.sleep((i + 1) % 15 ? 60 : 900);
      }
      const atteso = BATTUTE + doc('CORPO');
      await testoEditor(H, atteso, "l'editor deve avere tutti i caratteri in ordine");
      await suDisco(H, 'P/main.tex', atteso, 'main.tex deve avere tutti i caratteri in ordine');
    },
  },
  {
    nome: 'latin1',
    prepara(H) {
      unProgetto(H, { 'main.tex': LATIN1 });
    },
    async esegui(H) {
      await H.pronto('P', 'perch');
      uguale((await H.testo()).split('\n')[2], 'perché è così', "l'editor deve mostrare le lettere accentate");
      await H.scrivi('x');
      const atteso = Buffer.concat([Buffer.from('x'), LATIN1]);
      await H.aspetta(() => H.byte('P/main.tex').equals(atteso), 3000);
      uguale(H.byte('P/main.tex').toString('hex'), atteso.toString('hex'), 'byte su disco (Windows-1252 con in più solo la x)');
    },
  },
  {
    nome: 'crlf',
    prepara(H) {
      unProgetto(H, { 'main.tex': CRLF });
    },
    async esegui(H) {
      await H.pronto('P', 'riga 0');
      await vaiAllaRiga(H, 13);
      for (let i = 0; i < 2; i++) {
        await H.js(`dispatchEvent(new Event('focus'))`);
        await H.sleep(400);
      }
      uguale(await H.riga(), 13, 'riga del cursore dopo due ritorni alla finestra');
      await H.scrivi('x');
      const righe = CRLF.split('\r\n');
      righe[12] = 'x' + righe[12];
      await suDisco(H, 'P/main.tex', righe.join('\r\n'), 'main.tex deve avere la x sulla riga 13 e tutte le righe CRLF');
    },
  },
  {
    // Barra in alto (vista al centro, Compila con il menu) e tasto Log nella barra di stato.
    nome: 'toolbar',
    prepara(H) { unProgetto(H, { 'main.tex': doc('\\comandoinesistente') }); },
    async esegui(H) {
      await H.pronto('P', 'comandoinesistente');
      const clic = (id) => H.js(`document.getElementById('${id}').click()`);
      const stato = () => H.js(`(() => {
        const r = (id) => document.getElementById(id).getBoundingClientRect();
        const seg = r('layout-seg');
        return {
          centro: Math.abs((seg.left + seg.right) / 2 - innerWidth / 2) <= 1,
          logSottoEditor: Math.abs(r('btn-log').left - r('editor-pane').left) <= 12,
          log: document.getElementById('log-panel').getClientRects().length > 0,
          menu: !document.getElementById('compile-menu').hidden,
          auto: !document.getElementById('compile-auto').hidden,
          spunta: document.getElementById('menu-auto').getAttribute('aria-checked'),
          errori: document.getElementById('badge-errors').textContent };
      })()`);
      const base = { centro: true, logSottoEditor: true, log: true, menu: false, auto: false, spunta: 'false', errori: '1' };
      assert.deepEqual(await stato(), base, 'dopo una compilazione con errori');
      await clic('btn-log');
      assert.deepEqual(await stato(), { ...base, log: false }, 'log chiuso dal tasto');

      await clic('btn-compile-menu');
      assert.equal((await stato()).menu, true, 'menu di Compila aperto');
      await clic('btn-project-menu');
      assert.equal((await stato()).menu, false, 'un menu alla volta');
      await clic('btn-compile-menu');
      await clic('menu-auto');
      assert.deepEqual(await stato(), { ...base, log: false, auto: true, spunta: 'true' }, 'compilazione automatica attiva');
      await H.aspetta(() => JSON.parse(H.leggi('ud', 'settings.json')).autoCompile === true, 3000);
      uguale(JSON.parse(H.leggi('ud', 'settings.json')).autoCompile, true, 'scelta ricordata');
      await clic('menu-auto');
      assert.equal((await stato()).auto, false, 'compilazione automatica spenta');

      const prima = H.compilazioni.length;
      await H.js(`document.querySelector('#compile-menu [data-action="compile-clean"]').click()`);
      assert.ok(await H.aspetta(() => H.compilazioni.length === prima + 1, 3000), 'ricompila da zero');
      await H.attendi(`!document.getElementById('btn-compile').classList.contains('running')`, 'fine compilazione');

      await clic('btn-log');
      await H.js(`document.querySelector('[data-layout="pdf"]').click()`);
      assert.equal((await stato()).log, false, 'nella vista PDF il pannello è nascosto');
      await clic('btn-log');
      assert.deepEqual(await stato(), base, 'Log dalla vista PDF passa a Entrambi e si apre');
      await clic('btn-sidebar');
      await H.sleep(200);
      assert.deepEqual(await stato(), base, 'allineato anche senza barra laterale');
    },
  },
  {
    // Un clic su un avviso apre il file giusto alla riga giusta, anche se Tectonic lo chiama senza .tex.
    nome: 'log-click',
    prepara(H) {
      unProgetto(H, {
        'main.tex': '\\documentclass{article}\n\\usepackage[utf8]{inputenc}\n\\begin{document}\n\\input{unico}\n\\end{document}\n',
        'unico.tex': Array.from({ length: 80 }, (_, i) => 'riga ' + (i + 1)).join('\n'),
        'avvisi-finti.txt': 'warning: unico:60: Overfull \\hbox (3.9pt too wide) in paragraph at lines 60--60\n'
          + 'warning: inputenc.sty: inputenc package ignored\nwarning: inputenc.sty:9: inputenc package ignored\nwarning: shellesc.sty:3: Shell escape disabled\n',
      });
    },
    async esegui(H) {
      await H.pronto('P', 'documentclass');
      await H.js(`document.getElementById('btn-log').click()`);
      const clicca = async (testo) => {
        await H.js(`[...document.querySelectorAll('#log-problems .diag')].find(r => r.textContent.includes(${JSON.stringify(testo)})).click()`);
        await H.sleep(400);
        return [await H.js(`document.querySelector('.file-tab.active').dataset.path`), await H.riga()];
      };
      assert.deepEqual(await clicca('Overfull'), ['unico.tex', 60], 'avviso in un file incluso');
      assert.deepEqual(await clicca('shellesc'), ['unico.tex', 60], 'pacchetto non caricato dal progetto: resta dov\'è');
      assert.ok(await H.js(`document.getElementById('toasts').textContent.includes('shellesc.sty')`), 'spiega perché');
      assert.deepEqual(await clicca('inputenc.sty:9'), ['main.tex', 2], 'pacchetto: riga che lo carica');
    },
  },
  {
    // Se servono più passate il PDF si vede già dopo la prima; se intanto si scrive, si riparte subito.
    nome: 'pdf-early',
    prepara(H) {
      unProgetto(H, { 'main.tex': '\\documentclass{article}\n\\begin{document}\nciao\n\\end{document}\n', 'avvisi-finti.txt': 'warning: main.tex:3: Overfull \\hbox (1.0pt too wide)\n' });
      H.ritardoRifinitura = 2500;
    },
    async esegui(H) {
      const stato = () => H.js(`({ msg: document.getElementById('status-msg').textContent, gira: document.getElementById('btn-compile').classList.contains('running'),
        coperto: !document.getElementById('pdf-overlay').hidden, pdf: document.getElementById('pdf-page').textContent, log: document.getElementById('log-problems').textContent })`);
      await H.attendi(`document.getElementById('status-msg').textContent.includes('aggiorno indice')`, 'PDF dopo la prima passata');
      await H.attendi(`document.getElementById('pdf-page').textContent.includes('/')`, 'PDF visibile');
      let s = await stato();
      assert.equal(H.compilazioni[0].finita, false, 'la seconda passata è ancora in corso');
      assert.ok(!s.gira && !s.coperto, 'il PDF non è coperto e Compila è libero');
      assert.ok(s.msg.startsWith('Compilato in 30.0 s'), s.msg);
      assert.ok(s.log.includes('Overfull') && !s.log.includes('undefined'), 'niente falsi "riferimento non definito"');
      await H.pronto('P', 'documentclass'); // la seconda passata finisce
      s = await stato();
      assert.ok(H.compilazioni[0].finita && /^Compilato in [\d.]+ s$/.test(s.msg), s.msg);

      H.ritardoRifinitura = 60000; // non finirebbe mai: chi compila di nuovo non deve aspettarla
      await H.js(`document.getElementById('btn-compile').click()`);
      await H.aspetta(async () => H.compilazioni.length === 2 && (await stato()).msg.includes('aggiorno indice'));
      H.ritardoRifinitura = 0;
      await H.js(`document.getElementById('btn-compile').click()`);
      assert.ok(await H.aspetta(() => H.compilazioni.length === 3 && H.compilazioni[2].finita), 'riparte subito');
      assert.ok(H.compilazioni[1].annullata, 'la rifinitura vecchia è interrotta');
      assert.ok(await H.aspetta(async () => /^Compilato in [\d.]+ s$/.test((await stato()).msg)), 'esito finale');

      H.ritardoRifinitura = 60000; // interrotta a mano: il PDF resta valido
      await H.js(`document.getElementById('btn-compile').click()`);
      await H.aspetta(async () => (await stato()).msg.includes('aggiorno indice'));
      H.menu('cancel-compile');
      assert.ok(await H.aspetta(async () => (await stato()).msg.includes('da aggiornare')), 'esito dopo l\'interruzione');
      assert.equal(H.compilazioni.length, 4);
    },
  },
  {
    // Primo PDF: le lettere volano dall'editor alla pagina. Poi solo dissolvenza; niente se il
    // sistema chiede meno animazioni o se l'editor non si vede.
    nome: 'letter-dust',
    prepara(H) {
      dueProgetti(H);
      H.ritardoCompilazione = 900;
    },
    async esegui(H) {
      await H.fuoco();
      const movimento = (value) => H.win().webContents.debugger.sendCommand('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-reduced-motion', value }] });
      await movimento('no-preference');
      await H.attendi(`!!document.getElementById('pdf-wrap')`, 'pagina caricata');
      await H.js(`(() => {
        window.viste = { polvere: 0, copie: 0 };
        new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) {
          if (n.id === 'letter-dust') viste.polvere++;
          if (n.classList?.contains('pdf-ghost')) viste.copie++;
        } }).observe(document.body, { childList: true, subtree: true });
      })()`);
      const stato = () => H.js(`({ ...viste, ora: !!document.getElementById('letter-dust') || !!document.querySelector('.pdf-ghost'),
        pagina: Number(getComputedStyle(document.querySelector('.pdf-page canvas')).opacity) })`);
      const ferma = async (atteso, cosa) => {
        await H.sleep(150);
        assert.ok(await H.aspetta(async () => !(await stato()).ora && (await stato()).pagina === 1), cosa + ': alla fine resta solo la pagina');
        const { polvere, copie } = await stato();
        assert.deepEqual({ polvere, copie }, atteso, cosa);
      };
      const ricompila = async () => {
        const n = H.compilazioni.length;
        await H.js(`document.getElementById('btn-compile').click()`);
        assert.ok(await H.aspetta(() => H.compilazioni.length === n + 1 && H.compilazioni[n].finita), 'ricompilato');
        await H.attendi(`document.getElementById('status-msg').textContent.startsWith('Compilato in')`, 'PDF ricaricato');
      };

      await H.attendi(`!!document.getElementById('letter-dust')`, 'polvere di lettere');
      assert.equal((await stato()).pagina, 0, 'la pagina affiora solo quando arrivano le lettere');
      assert.equal(await H.js(`document.elementFromPoint(innerWidth / 2 - 60, 200).id`) === 'letter-dust', false, 'non blocca il mouse');
      await H.scrivi('x'); // si può scrivere mentre volano
      assert.ok((await H.testo()).includes('x'), 'testo scritto');
      await ferma({ polvere: 1, copie: 0 }, 'primo PDF');

      H.ritardoCompilazione = 60;
      await ricompila();
      await ferma({ polvere: 1, copie: 1 }, 'ricompilazione: dissolvenza');
      await movimento('reduce');
      await ricompila();
      await ferma({ polvere: 1, copie: 1 }, 'meno animazioni: niente dissolvenza');
      await movimento('no-preference');

      await H.js(`document.querySelector('[data-layout="pdf"]').click()`);
      H.apri(H.dir('B'));
      await H.attendi(`document.getElementById('project-name').textContent === 'B' && !!document.querySelector('.pdf-page canvas')`, 'progetto B');
      await ferma({ polvere: 1, copie: 1 }, 'solo PDF: niente volo');

      // Finestra non visibile quando arriva il PDF: il volo aspetta che si torni nell'app.
      const visibile = (si) => H.js(`Object.defineProperty(document, 'hidden', { configurable: true, get: () => ${!si} });
        document.dispatchEvent(new Event('visibilitychange'))`);
      await H.js(`document.querySelector('[data-layout="split"]').click()`);
      await visibile(false);
      H.apri(H.dir('A'));
      assert.ok(await H.aspetta(() => H.compilazioni.at(-1).progetto === 'A' && H.compilazioni.at(-1).finita), 'A compilato');
      await H.attendi(`document.getElementById('project-name').textContent === 'A' && document.getElementById('status-msg').textContent.startsWith('Compilato in')`, 'progetto A');
      await ricompila(); // anche un secondo PDF, sempre senza guardare
      await H.sleep(300);
      assert.equal((await stato()).polvere, 1, 'non vola di nascosto');
      await visibile(true);
      assert.ok(await H.aspetta(async () => (await stato()).polvere === 2, 3000), 'vola al ritorno');
      await H.aspetta(async () => !(await stato()).ora);
      assert.equal((await stato()).polvere, 2, 'una volta sola');
      assert.equal((await stato()).pagina, 1, 'resta la pagina');
    },
  },
  {
    // PDF scuro: solo con il tema scuro e la spunta, e senza toccare i colori delle immagini.
    nome: 'dark-pdf',
    prepara(H) { unProgetto(H, { 'main.tex': doc('\\includegraphics{foto}') }); },
    async esegui(H) {
      await H.pronto('P', 'includegraphics');
      await H.attendi(`!!document.querySelector('.pdf-page canvas')`, 'pagina disegnata');
      await H.attendi(`!document.getElementById('letter-dust')`, 'fine dell\'animazione');
      const stato = () => H.js(`({
        spunta: document.getElementById('pdf-dark-toggle').getClientRects().length > 0,
        scuro: document.getElementById('pdf-container').classList.contains('pdf-dark'),
        copie: document.querySelectorAll('.pdf-images').length })`);
      /** Colore sullo schermo in un punto della pagina (coordinate PDF). */
      const colori = async (punti) => {
        await H.sleep(300);
        const p = await H.js(`(() => { const r = document.querySelector('.pdf-page').getBoundingClientRect();
          return { x: r.left, y: r.top, s: r.width / 600, w: innerWidth }; })()`);
        const foto = await H.win().webContents.capturePage();
        const { width } = foto.getSize();
        const bmp = foto.toBitmap(); // BGRA
        const k = width / p.w;
        return punti.map(([x, y]) => {
          const i = (Math.round((p.y + (800 - y) * p.s) * k) * width + Math.round((p.x + x * p.s) * k)) * 4;
          return [bmp[i + 2], bmp[i + 1], bmp[i]];
        });
      };
      const vicino = (c, atteso, cosa) => assert.ok(c.every((v, i) => Math.abs(v - atteso[i]) <= 8), `${cosa}: atteso ${atteso}, trovato ${c}`);
      const punti = [[100, 690], [280, 530], [380, 530], [100, 390], [300, 390], [70, 220], [200, 220], [325, 225], [500, 700]];

      assert.deepEqual(await stato(), { spunta: false, scuro: false, copie: 0 }, 'tema chiaro');
      await H.js(`document.getElementById('btn-theme').click()`);
      assert.deepEqual(await stato(), { spunta: true, scuro: false, copie: 0 }, 'tema scuro senza spunta');
      vicino((await colori(punti))[8], [255, 255, 255], 'pagina ancora chiara');

      await H.js(`document.getElementById('pdf-dark').click()`);
      assert.deepEqual(await stato(), { spunta: true, scuro: true, copie: 1 }, 'spunta attiva');
      const c = await colori(punti);
      const arancione = [230, 115, 0]; // attenuato del 10%
      ['normale', 'ripetuta 3', 'ripetuta 4'].forEach((n, i) => vicino(c[i], arancione, 'immagine ' + n));
      vicino(c[3], [230, 172, 115], 'immagine semitrasparente nel gruppo');
      vicino(c[4], arancione, 'immagine ruotata');
      vicino(c[5], arancione, 'immagine ritagliata');
      vicino(c[6], [25, 25, 25], 'fuori dal ritaglio');
      vicino(c[7], [230, 230, 230], 'maschera nera, adattata come il testo');
      vicino(c[8], [25, 25, 25], 'sfondo della pagina');

      await H.aspetta(() => JSON.parse(H.leggi('ud', 'settings.json')).pdfDark === true, 3000);
      uguale(JSON.parse(H.leggi('ud', 'settings.json')).pdfDark, true, 'scelta ricordata');
      await H.js(`document.getElementById('btn-theme').click()`);
      assert.deepEqual(await stato(), { spunta: false, scuro: false, copie: 0 }, 'di nuovo tema chiaro');
    },
  },
  {
    nome: 'wrong-pdf',
    prepara(H) {
      const A = H.progetto('progettoA', { 'main.tex': doc('TESTO DI A') });
      const B = H.progetto('progettoB', { 'main.tex': doc('\\comandoinesistente TESTOB') });
      H.impostazioni({ lastProject: A, recent: [A, B] });
    },
    async esegui(H) {
      await H.pronto('progettoA', 'TESTO DI A');
      // controllo del controllo: il testo del PDF finto si legge nel visualizzatore
      await H.attendi(`[...document.querySelectorAll('.pdf-page')].some(p => p.textContent.includes('progettoA'))`, 'testo del PDF di A');
      await H.js(`(() => {
        window.__pdfSbagliato = false;
        const controlla = () => {
          if (document.getElementById('project-name').textContent !== 'progettoB') return;
          if ([...document.querySelectorAll('.pdf-page')].some(p => p.textContent.includes('progettoA'))) window.__pdfSbagliato = true;
        };
        new MutationObserver(controlla).observe(document.body, { subtree: true, childList: true, characterData: true });
        setInterval(controlla, 25);
      })()`);
      H.ritardoCompilazione = 1500;
      H.menu('compile');
      await H.attendi(`document.getElementById('btn-compile').classList.contains('running')`, 'compilazione di A in corso');
      H.apri(H.dir('progettoB'));
      await H.attendi(`document.getElementById('project-name').textContent === 'progettoB'`, 'progetto B aperto');
      const compilatoB = await H.aspetta(() => H.compilazioni.some((c) => c.progetto === 'progettoB'), 5000);
      await H.aspetta(() => H.js(`!document.getElementById('btn-compile').classList.contains('running')`), 5000);
      await H.sleep(800); // il testo delle pagine compare poco dopo il caricamento
      assert.equal(await H.js('window.__pdfSbagliato'), false, 'il visualizzatore ha mostrato il PDF di A mentre era aperto il progetto B');
      assert.ok(compilatoB, 'il progetto B non è mai stato compilato');
    },
  },
  {
    nome: 'enter-on-cancel',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'capitolo.tex': 'CAP\n' });
    },
    async esegui(H) {
      const cestinati = [];
      H.shell.trashItem = async (p) => { cestinati.push(path.basename(p)); };
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      const invio = async (pulsante) => {
        await menuAlbero(H, 'capitolo.tex', 'Elimina');
        await H.attendi(`!document.getElementById('modal-backdrop').hidden`, 'finestra di conferma');
        await H.js(`[...document.querySelectorAll('#modal-buttons button')].find(b => b.textContent === '${pulsante}').focus()`);
        uguale(await H.js('document.activeElement.textContent'), pulsante, 'pulsante a fuoco');
        H.tasto('Return');
        await H.aspetta(() => H.js(`document.getElementById('modal-backdrop').hidden`), 2000);
        await H.sleep(400);
        assert.ok(await H.js(`document.getElementById('modal-backdrop').hidden`), `Invio su "${pulsante}" deve chiudere la finestra`);
      };
      await invio('Annulla');
      assert.deepEqual(cestinati, [], `Invio con "Annulla" a fuoco non deve cestinare nulla, cestinati: ${cestinati.join(', ')}`);
      await invio('Elimina');
      assert.deepEqual(cestinati, ['capitolo.tex'], `Invio con "Elimina" a fuoco deve cestinare capitolo.tex, cestinati: ${JSON.stringify(cestinati)}`);
    },
  },
  {
    nome: 'rename-during-refresh',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'capitolo.tex': 'CAP\n' });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      await H.fuoco();
      await menuAlbero(H, 'capitolo.tex', 'Rinomina');
      await H.attendi(`document.activeElement.classList.contains('tree-rename')`, 'campo di rinomina');
      await H.win().webContents.insertText('intro'); // sostituisce il nome selezionato, resta ".tex"
      const campo = () => H.js(`document.querySelector('.tree-rename')?.value ?? null`);
      uguale(await campo(), 'intro.tex', 'contenuto del campo di rinomina');
      H.scrivifile('P/altro.tex', 'ALTRO\n');
      await H.sleep(1500);
      uguale(await campo(), 'intro.tex', 'il campo di rinomina deve restare aperto durante l\'aggiornamento dell\'albero');
      H.tasto('Return');
      await H.aspetta(() => H.esiste('P/intro.tex'), 3000);
      assert.ok(H.esiste('P/intro.tex') && !H.esiste('P/capitolo.tex'),
        `dopo Invio il file deve chiamarsi intro.tex, nella cartella: ${fs.readdirSync(H.dir('P')).join(', ')}`);
      const inAlbero = () => H.js(`['intro.tex', 'altro.tex'].every(p => !!document.querySelector('.tree-item[data-path="' + p + '"]'))`);
      await H.aspetta(inAlbero, 3000);
      assert.ok(await inAlbero(), "l'albero deve mostrare intro.tex e altro.tex");
    },
  },
  {
    nome: 'zotero-other-project',
    prepara(H) {
      dueProgetti(H);
      const zotero = require(path.join(H.appDir, 'src', 'main', 'zotero.js'));
      zotero.status = async () => ({ running: true, betterBibtex: true });
      // Il selettore di Zotero resta aperto finché la prova non sceglie.
      zotero.pickCitation = () => new Promise((scegli) => { H.scegli = () => scegli({ keys: ['rossi'], bib: '@article{rossi,\n  title = {X}\n}\n' }); });
    },
    async esegui(H) {
      await H.pronto('A', 'TESTO DI A');
      H.menu('zotero-cite');
      assert.ok(await H.aspetta(() => H.scegli, 3000), 'il selettore di Zotero non si è aperto');
      H.apri(H.dir('B'));
      await H.pronto('B', 'TESTO DI B');
      H.scegli();
      await H.attendi(`[...document.querySelectorAll('.toast')].some(t => /altro progetto/.test(t.textContent))`, 'avviso che la citazione non è stata inserita');
      await H.sleep(1000);
      uguale(await H.testo(), doc('TESTO DI B'), "l'editor del progetto B non deve cambiare");
      for (const p of ['A', 'B']) assert.ok(!H.esiste(`${p}/references.bib`), `in ${p} non deve comparire references.bib`);
      // Senza cambiare progetto la citazione e la voce arrivano dove devono.
      H.scegli = null;
      H.menu('zotero-cite');
      await H.aspetta(() => H.scegli, 3000);
      H.scegli();
      assert.ok(await H.aspetta(() => /\\cite\{rossi\}/.test(H.leggi('B/main.tex')) && H.esiste('B/references.bib'), 4000), 'citazione e voce devono arrivare in B');
    },
  },
  {
    nome: 'zotero-project-changed-after-pick',
    prepara(H) {
      dueProgetti(H);
      const zotero = require(path.join(H.appDir, 'src', 'main', 'zotero.js'));
      zotero.status = async () => ({ running: true, betterBibtex: true });
      zotero.pickCitation = async () => {
        // Da qui l'albero di A si rilegge con calma, come in una cartella grande o in rete.
        const project = require(path.join(H.appDir, 'src', 'main', 'project.js'));
        const { listTree } = project;
        project.listTree = async (dir, ...altro) => {
          if (dir === H.dir('A')) await H.sleep(2500);
          return listTree(dir, ...altro);
        };
        H.scelto = true;
        return { keys: ['rossi'], bib: '@article{rossi,\n  title = {X}\n}\n' };
      };
    },
    async esegui(H) {
      await H.pronto('A', 'TESTO DI A');
      H.menu('zotero-cite');
      assert.ok(await H.aspetta(() => H.scelto, 3000), 'il selettore di Zotero non si è aperto');
      await H.sleep(300);
      H.apri(H.dir('B'));
      await H.pronto('B', 'TESTO DI B');
      await H.sleep(3500);
      uguale(await H.testo(), doc('TESTO DI B'), "l'editor del progetto B non deve cambiare");
      assert.ok(!H.esiste('B/references.bib'), 'in B non deve comparire references.bib');
    },
  },
  {
    nome: 'zotero-file-moved',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'capitolo.tex': 'CAP\n' });
      const zotero = require(path.join(H.appDir, 'src', 'main', 'zotero.js'));
      zotero.status = async () => ({ running: true, betterBibtex: true });
      zotero.pickCitation = () => new Promise((scegli) => { H.scegli = () => scegli({ keys: ['rossi'], bib: '@article{rossi,\n  title = {X}\n}\n' }); });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const apri = async (f, testo) => {
        await H.js(`document.querySelector('.tree-item[data-path="${f}"]').click()`);
        await testoEditor(H, testo, 'testo di ' + f);
      };
      const cita = async () => {
        H.scegli = null;
        H.menu('zotero-cite');
        assert.ok(await H.aspetta(() => H.scegli, 3000), 'il selettore di Zotero non si è aperto');
      };
      // Mentre si sceglie il file cambia nome e se ne apre un altro: la citazione segue il file.
      await apri('capitolo.tex', 'CAP\n');
      await cita();
      await H.fuoco();
      await menuAlbero(H, 'capitolo.tex', 'Rinomina');
      await H.attendi(`document.activeElement.classList.contains('tree-rename')`, 'campo di rinomina');
      await H.win().webContents.insertText('intro');
      H.tasto('Return');
      await H.attendi(`!!document.querySelector('.tree-item[data-path="intro.tex"]')`, 'file rinominato');
      await apri('main.tex', doc('PRINCIPALE'));
      H.scegli();
      assert.ok(await H.aspetta(() => /\\cite\{rossi\}/.test(H.leggi('P/intro.tex')), 5000), `la citazione deve arrivare in intro.tex, che contiene: ${H.leggi('P/intro.tex')}`);
      uguale(H.leggi('P/main.tex'), doc('PRINCIPALE'), 'main.tex non deve cambiare');
      assert.ok(!H.esiste('P/capitolo.tex'), 'il vecchio nome non deve ricomparire');
      // Il file sparisce: un avviso, e niente negli altri file.
      await cita();
      await apri('main.tex', doc('PRINCIPALE'));
      fs.rmSync(H.dir('P/intro.tex'));
      H.scegli();
      await H.attendi(`[...document.querySelectorAll('.toast')].some(t => /rossi.*non inserita.*intro\\.tex/.test(t.textContent))`, 'avviso che la citazione non è stata inserita');
      await H.sleep(1000);
      uguale(await H.testo(), doc('PRINCIPALE'), 'il testo di main.tex non deve cambiare');
    },
  },
  {
    nome: 'open-file-during-replace',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('gufo'), 'cap.tex': 'gufo del capitolo\n' });
      const search = require(path.join(H.appDir, 'src', 'main', 'search.js'));
      const { replaceInProject } = search;
      search.replaceInProject = async (...a) => { H.iniziata = true; await H.sleep(2000); return replaceInProject(...a); };
    },
    async esegui(H) {
      await H.pronto('P', 'gufo');
      await H.js(`(() => { window.confirm = () => true; document.querySelector('#sidebar [data-side="search"]').click();
        const [cerca, metti] = document.querySelectorAll('#side-search .sp-input'); metti.value = 'civetta'; cerca.value = 'gufo'; cerca.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await H.attendi(`/2 risultati/.test(document.querySelector('.sp-status').textContent)`, 'risultati');
      await H.js(`document.querySelector('#side-search .sp-btn').click()`);
      assert.ok(await H.aspetta(() => H.iniziata, 2000), 'la sostituzione non è partita');
      await H.js(`document.querySelector('.tree-item[data-path="cap.tex"]').click()`);
      await H.attendi(`document.getElementById('current-file').textContent === 'cap.tex'`, 'cap.tex scelto');
      await H.js(`document.querySelector('#editor .cm-content').focus()`);
      await H.scrivi('PERSO');
      assert.ok(!/PERSO/.test(await H.testo()), 'sotto il nome di cap.tex si sta scrivendo in main.tex');
      await testoEditor(H, 'civetta del capitolo\n', 'cap.tex aperto a sostituzione finita', 5000);
      await H.sleep(1500);
      uguale(H.leggi('P/main.tex'), doc('civetta'), 'main.tex');
      uguale(H.leggi('P/cap.tex'), 'civetta del capitolo\n', 'cap.tex');
    },
  },
  {
    nome: 'open-image-during-replace',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('gufo'), 'foto.png': Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64') });
      const search = require(path.join(H.appDir, 'src', 'main', 'search.js'));
      const { replaceInProject } = search;
      search.replaceInProject = async (...a) => { H.iniziata = true; await H.sleep(2000); return replaceInProject(...a); };
    },
    async esegui(H) {
      await H.pronto('P', 'gufo');
      await H.scrivi('PRIMA ');
      await H.js(`(() => { window.confirm = () => true; document.querySelector('#sidebar [data-side="search"]').click();
        const [cerca, metti] = document.querySelectorAll('#side-search .sp-input'); metti.value = 'civetta'; cerca.value = 'gufo'; cerca.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await H.attendi(`/1 risultato/.test(document.querySelector('.sp-status').textContent)`, 'risultati');
      await H.js(`document.querySelector('#side-search .sp-btn').click()`);
      assert.ok(await H.aspetta(() => H.iniziata, 2000), 'la sostituzione non è partita');
      await H.js(`document.querySelector('.tree-item[data-path="foto.png"]').click()`);
      await H.attendi(`document.getElementById('current-file').textContent === 'foto.png'`, 'foto.png scelta');
      await H.scrivi('PERSO');
      await H.attendi(`!!document.querySelector('#image-preview img')`, 'immagine aperta');
      await H.sleep(1500);
      uguale(H.leggi('P/main.tex'), 'PRIMA ' + doc('civetta'), 'main.tex: resta quello scritto prima, senza quello scritto sotto il nome della foto');
    },
  },
  {
    nome: 'replace-skipped-files',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('gufo'), 'bloccato.tex': 'gufo\n' });
    },
    async esegui(H) {
      await H.pronto('P', 'gufo');
      await H.js(`(() => { window.confirm = () => true; document.querySelector('#sidebar [data-side="search"]').click();
        const [cerca, metti] = document.querySelectorAll('#side-search .sp-input'); metti.value = 'civetta'; cerca.value = 'gufo'; cerca.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      await H.attendi(`/2 risultati/.test(document.querySelector('.sp-status').textContent)`, 'risultati');
      const { rename } = fs.promises;
      fs.promises.rename = async (da, a) => { if (/bloccato\.tex$/.test(a)) throw Object.assign(new Error('pieno'), { code: 'ENOSPC' }); return rename(da, a); };
      await H.js(`document.querySelector('#side-search .sp-btn').click()`);
      await H.attendi(`/sostituzion/.test(document.querySelector('.sp-status').textContent)`, 'esito della sostituzione');
      fs.promises.rename = rename;
      assert.match(await H.js(`document.querySelector('.sp-status').textContent`), /1 sostituzione in 1 file.*Non modificati.*: bloccato\.tex/s);
      uguale(H.leggi('P/bloccato.tex'), 'gufo\n', 'il file bloccato');
    },
  },
  {
    nome: 'rename-project-old-history',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('VECCHIO') });
      fs.mkdirSync(H.dir('Q'), { recursive: true });
      fs.writeFileSync(path.join(H.dir('Q'), 'main.tex'), doc('NUOVO'));
    },
    async esegui(H) {
      await H.pronto('P', 'VECCHIO');
      await H.js(`api.history.snapshot('Del vecchio progetto')`);
      H.menu('close-project');
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      // P sparisce e Q, mai aperto (quindi senza cronologia), prende il suo nome.
      fs.renameSync(H.dir('P'), H.dir('P-via'));
      await H.js(`api.projects.rename(${JSON.stringify(H.dir('Q'))}, 'P')`);
      H.apri(H.dir('P'));
      await H.pronto('P', 'NUOVO');
      const etichette = await H.js(`api.history.list().then(l => l.map(v => v.label).filter(Boolean).join())`);
      uguale(etichette, '', 'etichette ereditate dal vecchio progetto');
    },
  },
  {
    nome: 'label-refused-if-save-fails',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE') });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const { rename } = fs.promises;
      fs.promises.rename = async (da, a) => { if (/main\.tex$/.test(a)) throw Object.assign(new Error('disco pieno'), { code: 'ENOSPC' }); return rename(da, a); };
      await H.scrivi('ULTIME PAROLE ');
      assert.match(await salvaVersione(H, 'Consegna'), /non salvata.*main\.tex/);
      const etichette = () => H.js(`api.history.list().then(l => l.map(v => v.label).filter(Boolean))`);
      assert.deepStrictEqual(await etichette(), [], 'nessuna versione con il testo vecchio');
      fs.promises.rename = rename;
      assert.match(await salvaVersione(H, 'Finale'), /"Finale" salvata$/);
      const [{ id }] = await H.js(`api.history.list()`);
      uguale(await H.js(`api.history.read(${JSON.stringify(id)}, 'main.tex')`), 'ULTIME PAROLE ' + doc('PRINCIPALE'), 'main.tex nella versione');
    },
  },
  {
    nome: 'open-file-fails',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'cap.tex': 'capitolo\n', 'foto.png': 'x' });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const { readFile } = fs.promises;
      fs.promises.readFile = async (f, ...a) => { if (/(cap\.tex|foto\.png)$/.test(f)) throw Object.assign(new Error('EBUSY: resource busy or locked'), { code: 'EBUSY' }); return readFile(f, ...a); };
      const spenta = () => H.js(`[...document.querySelectorAll('.fb-btn')].every(b => b.disabled)`);
      for (const file of ['foto.png', 'cap.tex']) {
        await H.js(`document.querySelector('.tree-item[data-path="main.tex"]').click()`);
        await testoEditor(H, doc('PRINCIPALE'), 'main.tex aperto');
        await H.js(`document.querySelector('.tree-item[data-path="${file}"]').click()`);
        await H.attendi(`/non si riesce ad aprire/.test(document.getElementById('image-preview').textContent) && document.querySelector('#image-preview strong').textContent === '${file}'`, `avviso che ${file} non si apre`);
        assert.match(await H.js(`document.getElementById('image-preview').textContent`), /altro programma/);
        assert.ok(await spenta(), 'senza editor la barra di formattazione è spenta');
        await H.scrivi('PERSO');
        await H.sleep(1300);
        uguale(H.leggi('P/main.tex'), doc('PRINCIPALE'), `main.tex dopo aver scritto sotto il nome di ${file}`);
      }
      fs.promises.readFile = readFile;
      await H.js(`document.querySelector('#image-preview button').click()`);
      await testoEditor(H, 'capitolo\n', 'cap.tex dopo «Riprova»');
      assert.ok(!await spenta(), 'la barra di formattazione si riaccende');
      await H.scrivi('NUOVO ');
      await suDisco(H, 'P/cap.tex', 'NUOVO capitolo\n', 'cap.tex si può modificare');
    },
  },
  {
    nome: 'restore-all-after-rename',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRIMA'), 'cap.tex': 'capitolo\n' });
    },
    async esegui(H) {
      await H.pronto('P', 'PRIMA');
      const avviso = `[...document.querySelectorAll('.toast')].map(t => t.textContent).find(t => /Ripristinati/.test(t))`;
      const ripristina = async () => {
        await H.js(`document.querySelectorAll('.toast').forEach(t => t.remove())`);
        H.menu('history');
        await H.attendi(`!!document.querySelector('.hp-item .hp-chip')`, 'cronologia');
        await H.js(`window.confirm = () => true; [...document.querySelectorAll('.hp-item')].find(v => v.querySelector('.hp-chip')).click()`);
        await H.sleep(200);
        await H.js(`[...document.querySelectorAll('.hp-top button')].find(b => b.textContent === 'Ripristina tutto').click()`);
        await H.attendi(`!!${avviso}`, 'esito del ripristino');
        const testo = await H.js(avviso);
        H.menu('history');
        await H.sleep(200);
        return testo;
      };
      await H.js(`api.history.snapshot('Consegna')`);
      uguale(await ripristina(), 'Ripristinati 2 file.', 'avviso senza file in più');
      const rinomina = async (da, a) => {
        await menuAlbero(H, da, 'Rinomina');
        await H.js(`(() => { const i = document.querySelector('.tree-rename'); i.value = ${JSON.stringify(a)};
          i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
        await H.attendi(`!!document.querySelector('.tree-item[data-path=${JSON.stringify(a)}]')`, `${a} nell'albero`);
      };
      await rinomina('cap.tex', 'Cap.tex');
      if (fs.existsSync(H.dir('P', 'cap.tex'))) { // maiuscole e minuscole sono lo stesso file
        uguale(await ripristina(), 'Ripristinati 2 file.', 'avviso dopo aver cambiato solo le maiuscole');
      }
      await rinomina('main.tex', 'tesi.tex');
      await H.attendi(`document.getElementById('current-file').textContent === 'tesi.tex'`, 'tesi.tex aperto');
      const testo = await ripristina();
      assert.match(testo, /Non sono in quella versione.*: tesi\.tex\. Fra questi c'è il file principale, tesi\.tex/);
      assert.ok(H.esiste('P/main.tex') && H.esiste('P/tesi.tex'), 'il ripristino non cancella niente');
    },
  },
  {
    nome: 'narrow-tabs-and-toolbar',
    prepara(H) {
      const files = { 'main.tex': doc('PRINCIPALE') };
      for (const n of ['introduzione', 'risultati-principali', 'discussione', 'conclusioni']) files[`${n}.tex`] = `${n}\n`;
      unProgetto(H, files, { mainFile: 'main.tex', lastFile: 'main.tex', openTabs: Object.keys(files) });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const classi = () => H.js(`['more-left', 'more-right'].filter(c => document.getElementById('file-tabs').classList.contains(c)).join()`);
      // Righe verticali della barra: una fra due gruppi vicini, nessuna a inizio o a fine riga.
      const barra = () => H.js(`(() => {
        const g = [...document.querySelectorAll('.fb-group')].map(e => e.getBoundingClientRect());
        const taglio = document.querySelector('.fb-groups').getBoundingClientRect().left + 9;
        return { righe: new Set(g.map(r => Math.round(r.top + r.height / 2))).size,
          sbagliati: g.filter((r, i) => (r.left + 6 > taglio) !== (i > 0 && Math.abs(r.top - g[i - 1].top) < 4)).length,
          vecchi: document.querySelectorAll('.fb-sep').length };
      })()`);
      H.win().setContentSize(900, 560);
      await H.attendi(`innerWidth < 1000`, 'finestra piccola');
      await H.sleep(300);
      uguale(await classi(), 'more-right', 'altre schede a destra');
      const piccola = await barra();
      assert.ok(piccola.righe > 1, 'nella finestra piccola la barra va a capo');
      assert.deepStrictEqual([piccola.sbagliati, piccola.vecchi], [0, 0], 'separatori');
      await H.scheda('conclusioni.tex');
      await H.sleep(300);
      uguale(await classi(), 'more-left', "sull'ultima scheda ce ne sono altre solo a sinistra");
      H.win().setContentSize(1900, 700);
      await H.attendi(`innerWidth > 1500`, 'finestra grande');
      await H.sleep(300);
      uguale(await classi(), '', 'le schede ci stanno tutte');
      H.win().setContentSize(900, 560);
      await H.attendi(`innerWidth < 1000`, 'finestra di nuovo piccola');
      await H.sleep(300);
      uguale(await classi(), 'more-left', "restringendo la finestra la scheda attiva, l'ultima, resta in vista");
      H.win().setContentSize(1900, 700);
      await H.attendi(`innerWidth > 1500`, 'finestra di nuovo grande');
      await H.sleep(300);
      assert.deepStrictEqual(await barra(), { righe: 1, sbagliati: 0, vecchi: 0 }, 'separatori su una riga');
    },
  },
  {
    nome: 'label-names-missing-files',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'cap.tex': 'capitolo\n' });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const { readFile } = fs.promises;
      fs.promises.readFile = async (f, ...a) => { if (/cap\.tex$/.test(f)) throw Object.assign(new Error('bloccato'), { code: 'EBUSY' }); return readFile(f, ...a); };
      const parziale = await salvaVersione(H, 'Consegna');
      fs.promises.readFile = readFile;
      assert.match(parziale, /salvata, ma senza alcuni file\. Non si possono leggere: cap\.tex/);
      const intera = await salvaVersione(H, 'Finale');
      assert.ok(!/senza/.test(intera), intera);
    },
  },
  {
    nome: 'restore-needs-backup',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRIMA') });
    },
    async esegui(H) {
      await H.pronto('P', 'PRIMA');
      await H.js(`api.history.snapshot('Consegna')`);
      const [{ id }] = await H.js('api.history.list()');
      H.scrivifile('P/main.tex', doc('DOPO'));
      await testoEditor(H, doc('DOPO'), 'testo riletto dal disco');
      // La cronologia si legge ma non si può più scrivere: la versione di adesso andrebbe persa.
      const { rename } = fs.promises;
      fs.promises.rename = async (da, a) => { if (/index\.json$/.test(a)) throw new Error('bloccato'); return rename(da, a); };
      const errore = await H.js(`api.history.restoreFile(${JSON.stringify(id)}, 'main.tex').then(() => '', (e) => e.message)`);
      assert.match(errore, /Non ho ripristinato niente/);
      uguale(H.leggi('P/main.tex'), doc('DOPO'), 'il file non deve cambiare');
      fs.promises.rename = rename;
      await H.js(`api.history.restoreFile(${JSON.stringify(id)}, 'main.tex')`);
      await suDisco(H, 'P/main.tex', doc('PRIMA'), 'ripristino riuscito');
    },
  },
  {
    nome: 'switch-during-replace',
    prepara(H) {
      H.progetto('A', { 'main.tex': doc('Il gatto.') });
      H.progetto('B', { 'main.tex': doc('TESTO DI B') });
      H.impostazioni({ lastProject: H.dir('A'), recent: [H.dir('A'), H.dir('B')] });
      H.fermi = {};
      const { ipcMain } = require('electron');
      const handle = ipcMain.handle.bind(ipcMain);
      const ferma = (canale) => new Promise((via) => { H.fermi[canale] = via; });
      ipcMain.handle = (canale, fn) => handle(canale, async (...a) => {
        if (H.frena && canale === 'project:open') await ferma(canale);
        const r = await fn(...a);
        if (H.frena && canale === 'search:replace') await ferma(canale);
        return r;
      });
    },
    async esegui(H) {
      await H.pronto('A', 'Il gatto.');
      await H.js(`window.confirm = () => true; document.querySelector('[data-side="search"]').click()`);
      await H.js(`(() => { const [q, r] = document.querySelectorAll('#side-search .sp-input');
        for (const [e, v] of [[q, 'gatto'], [r, 'cane']]) { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
      await H.attendi(`!document.querySelector('#side-search .sp-btn').disabled`, 'risultati da sostituire');
      H.frena = true;
      H.apri(H.dir('B'));
      assert.ok(await H.aspetta(() => H.fermi['project:open'], 3000), 'B non si sta aprendo');
      await H.js(`document.querySelector('#side-search .sp-btn').click()`);
      assert.ok(await H.aspetta(() => H.fermi['search:replace'], 3000), 'la sostituzione non è partita');
      await H.scrivi('ULTIMA ');
      H.fermi['project:open']();
      await H.sleep(500);
      H.fermi['search:replace']();
      await H.pronto('B', 'TESTO DI B');
      assert.ok(await H.aspetta(() => /ULTIMA/.test(H.leggi('A/main.tex')), 3000), 'le lettere scritte in A sono andate perse');
      assert.match(H.leggi('A/main.tex'), /Il cane\./);
      uguale(H.leggi('B/main.tex'), doc('TESTO DI B'), 'B non deve cambiare');
    },
  },
  {
    nome: 'history-unreadable',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('TESTO') });
    },
    async esegui(H) {
      await H.pronto('P', 'TESTO');
      const { readFile } = fs.promises;
      fs.promises.readFile = async (f, ...a) => {
        if (/index\.json$/.test(f)) throw Object.assign(new Error('EBUSY'), { code: 'EBUSY' });
        return readFile(f, ...a);
      };
      const avviso = (re) => `[...document.querySelectorAll('.toast')].some(t => ${re}.test(t.textContent))`;
      H.menu('history-label');
      await H.attendi(`!!document.querySelector('.modal input')`, 'finestra dell\'etichetta');
      await H.js(`(() => { document.querySelector('.modal input').value = 'Consegna';
        [...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Salva versione').click(); })()`);
      await H.attendi(avviso('/Consegna. non salvata/'), 'avviso che la versione non è stata salvata', 4000);
      H.menu('history');
      await H.attendi(avviso('/Impossibile leggere la cronologia/'), 'avviso che la cronologia non si legge', 4000);
      assert.ok(await H.js(`document.getElementById('history-view').hidden`), 'non deve restare un riquadro vuoto');
    },
  },
  {
    nome: 'delete-unsavable',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE'), 'capitolo.tex': 'CAP\n' });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      // Mai il Cestino vero: se il finto non prende posto la prova si ferma qui.
      const cestino = async (f) => fs.rmSync(f);
      H.shell.trashItem = cestino;
      assert.equal(H.shell.trashItem, cestino);
      const { writeFile } = fs.promises;
      fs.promises.writeFile = async (f, ...a) => {
        if (/capitolo/.test(f)) throw Object.assign(new Error('ENOSPC'), { code: 'ENOSPC' });
        return writeFile(f, ...a);
      };
      await H.js(`document.querySelector('.tree-item[data-path="capitolo.tex"]').click()`);
      await H.attendi(`[...document.querySelectorAll('.cm-line')].some(l => l.textContent === 'CAP')`, 'capitolo aperto');
      await H.scrivi('X');
      await menuAlbero(H, 'capitolo.tex', 'Elimina');
      await H.attendi(`[...document.querySelectorAll('.modal button')].some(b => b.textContent === 'Elimina')`, 'conferma');
      await H.js(`[...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Elimina').click()`);
      assert.ok(await H.aspetta(() => !H.esiste('P/capitolo.tex'), 4000), 'il file che non si salva si deve poter eliminare');
      await H.sleep(1500);
      assert.ok(!H.esiste('P/capitolo.tex'), 'il file eliminato non deve ricomparire');
    },
  },
  {
    nome: 'history-restore-button',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRIMA ' + 'parola '.repeat(150) + 'fine') });
    },
    async esegui(H) {
      await H.pronto('P', 'PRIMA');
      H.menu('history');
      const pulsante = `[...document.querySelectorAll('.hp-top button')].find(b => b.textContent === 'Ripristina questo file')`;
      await H.attendi(`!!document.querySelector('.hp-file.active')`, 'file scelto nella cronologia');
      assert.ok(await H.js(`!${pulsante}.disabled`), 'con un file scelto il ripristino deve essere acceso');
      await H.attendi(`/parola/.test(document.querySelector('.hp-diff')?.textContent || '')`, 'confronto caricato');
      const oltre = await H.js(`(() => { const d = document.querySelector('.hp-diff'); return d.scrollWidth - d.clientWidth; })()`);
      uguale(oltre, 0, 'le righe lunghe del confronto devono andare a capo');
    },
  },
  {
    nome: 'panel-sizes-from-old-version',
    prepara(H) {
      const P = H.progetto('P', { 'main.tex': doc('PRINCIPALE') });
      H.impostazioni({ lastProject: P, recent: [P], layout: { sidebar: 0, pdf: 0, log: 220 }, windowBounds: { x: 0, y: 0, width: 1320, height: 780 } });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      H.win().setContentSize(1300, 750);
      await H.attendi(`innerWidth > 1200`, 'finestra grande');
      const largo = (id) => H.js(`document.getElementById('${id}').getBoundingClientRect().width`);
      uguale(await largo('sidebar'), 240, 'barra laterale salvata a 0');
      assert.ok(await largo('pdf-pane') > 400, `riquadro del PDF salvato a 0: è largo ${await largo('pdf-pane')} px`);
    },
  },
  {
    nome: 'small-window',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE') });
    },
    async esegui(H) {
      await H.pronto('P', 'PRINCIPALE');
      const largo = (id) => H.js(`document.getElementById('${id}').getBoundingClientRect().width`);
      H.win().setContentSize(1300, 750);
      await H.attendi(`innerWidth > 1200`, 'finestra grande');
      await H.sleep(400);
      uguale(await largo('sidebar'), 240, 'barra laterale nella finestra grande');
      const zoom = () => H.js(`document.getElementById('pdf-scale').textContent`);
      const intero = await zoom();
      H.win().setContentSize(900, 560);
      await H.attendi(`innerWidth < 1000`, 'finestra piccola');
      await H.sleep(200);
      uguale(await largo('sidebar'), 180, 'barra laterale nella finestra piccola');
      await H.sleep(300);
      assert.ok(parseInt(await zoom(), 10) < parseInt(intero, 10), 'nella finestra piccola il PDF deve rimpicciolire');
      assert.ok(await largo('editor-pane') >= 360, `al testo restano solo ${await largo('editor-pane')} px`);
      // Una misura scelta nella finestra piccola non cambia quella della grande.
      await H.js(`(() => { const m = (t, x, e) => e.dispatchEvent(new MouseEvent(t, { bubbles: true, cancelable: true, clientX: x, clientY: 300 }));
        m('mousedown', 180, document.getElementById('resizer-left')); m('mousemove', 200, window); m('mouseup', 200, window); })()`);
      uguale(await largo('sidebar'), 200, 'barra laterale trascinata');
      H.win().setContentSize(1300, 750);
      await H.attendi(`innerWidth > 1200`, 'finestra di nuovo grande');
      await H.sleep(400);
      uguale(await largo('sidebar'), 240, 'la finestra grande deve ritrovare la sua misura');
      // Il PDF adattato alla larghezza segue la finestra; un ingrandimento scelto a mano resta.
      const dopo = await zoom(); // la barra di scorrimento può spostarlo di un punto
      assert.ok(Math.abs(parseInt(dopo, 10) - parseInt(intero, 10)) <= 2, `tornando alla finestra grande il PDF è al ${dopo}, prima era al ${intero}`);
      await H.js(`document.getElementById('pdf-zoom-in').click()`);
      const scelto = await zoom();
      assert.notStrictEqual(scelto, intero, 'il pulsante deve ingrandire');
      H.win().setContentSize(900, 560);
      await H.attendi(`innerWidth < 1000`, 'finestra di nuovo piccola');
      await H.sleep(400);
      uguale(await zoom(), scelto, 'ingrandimento scelto a mano');
      // Chiuso il progetto, nella barra del PDF non resta niente di quello di prima.
      const pagina = () => H.js(`document.getElementById('pdf-page').textContent`);
      uguale(await pagina(), '1 / 1', 'numero di pagina');
      H.menu('close-project');
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      uguale(await zoom() + await pagina(), '', 'barra del PDF senza un progetto');
    },
  },
  {
    nome: 'no-project-controls',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('\\\\comandoinesistente') });
    },
    async esegui(H) {
      await H.attendi(`/correggi gli errori/.test(document.getElementById('pdf-empty').textContent)`, 'il riquadro vuoto deve dire che il PDF non è stato creato');
      assert.ok(await H.js(`document.getElementById('pdf-download').disabled`), 'senza PDF non si può scaricare');
      const zoom = `[...document.querySelectorAll('.pdf-toolbar .icon-btn')]`;
      assert.ok(await H.js(`${zoom}.length === 4 && ${zoom}.every(b => b.disabled)`), 'senza PDF lo zoom deve essere spento');
      const comandi = ['#btn-sidebar', '#btn-compile', '#btn-compile-menu', '#btn-history',
        ...['export-zip', 'word-count', 'history', 'close-project'].map((a) => `#project-menu [data-action="${a}"]`)];
      const accesi = () => H.js(`${JSON.stringify(comandi)}.filter(s => !document.querySelector(s).disabled).length`);
      uguale(await accesi(), comandi.length, 'comandi accesi con un progetto aperto');
      // «Inserisci figura»: il clic su una scritta porta al suo campo.
      await H.js(`document.querySelector('#formatbar [title^="Figura"]').click()`);
      await H.attendi(`document.querySelectorAll('.fb-form label').length === 4`, 'riquadro della figura');
      uguale(await H.js(`[...document.querySelectorAll('.fb-form label')].map(l => { l.click(); return l.control && l.control === document.activeElement; }).join()`), 'true,true,true,true', 'campi legati alle scritte');
      H.tasto('Escape');
      await H.js(`document.querySelector('#formatbar [title^="Tabella"]').click()`);
      await H.attendi(`!!document.querySelector('.fb-grid')`, 'riquadro della tabella');
      uguale(await H.js(`[...document.querySelectorAll('.fb-grid > *')].filter(c => { const r = c.getBoundingClientRect(); return r.width === 20 && r.height === 20; }).length`), 64, 'caselle della griglia della tabella');
      H.tasto('Escape');
      // Le finestre di dialogo si aprono dall'inizio, anche se quella di prima era scorsa.
      H.win().setContentSize(900, 560);
      H.menu('settings');
      await H.attendi(`!!document.getElementById('set-theme')`, 'impostazioni');
      await H.js(`document.getElementById('modal-body').scrollTop = 1e6`);
      assert.ok(await H.js(`document.getElementById('modal-body').scrollTop > 0`), 'le impostazioni devono scorrere');
      await H.js(`[...document.querySelectorAll('.modal button')].find(b => b.textContent === 'Annulla').click()`);
      H.menu('shortcuts');
      await H.attendi(`/Scorciatoie/.test(document.getElementById('modal-title').textContent) && !document.getElementById('modal-backdrop').hidden`, 'scorciatoie');
      uguale(await H.js(`document.getElementById('modal-body').scrollTop`), 0, 'scorrimento della finestra appena aperta');
      await H.js(`document.querySelector('.modal button').click()`);
      H.menu('close-project');
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      uguale(await accesi(), 0, 'comandi accesi senza un progetto');
      const nascosta = await H.js(`document.getElementById('workspace').classList.contains('sidebar-hidden')`);
      H.menu('toggle-sidebar');
      await H.sleep(200);
      uguale(await H.js(`document.getElementById('workspace').classList.contains('sidebar-hidden')`), nascosta, 'barra laterale senza un progetto');
      assert.ok(await H.js(`(() => { const r = document.querySelector('.recent-item').getBoundingClientRect(); return r.height > 0 && r.bottom <= document.getElementById('welcome').getBoundingClientRect().bottom; })()`), 'nella finestra minima il progetto recente si deve vedere senza scorrere');
    },
  },
  {
    nome: 'single-instance',
    prepara(H) {
      unProgetto(H, { 'main.tex': doc('PRINCIPALE') });
    },
    async esegui(H) {
      if (H.ruolo !== 'primo') return; // il secondo processo deve uscire da solo
      await H.pronto('P', 'PRINCIPALE');
      H.scrivifile('primo-pronto', '');
      assert.ok(await H.aspetta(() => H.esiste('controlla'), 20000), 'run.mjs non ha chiesto il controllo');
      uguale(H.finestre().length, 1, 'numero di finestre del primo processo');
      assert.ok(H.win().isVisible(), 'la finestra del primo processo deve restare visibile');
      uguale(await H.testo(), doc('PRINCIPALE'), "testo nell'editor del primo processo");
    },
    async orchestra({ contesto, avvia, aspetta, entro }) {
      const primo = avvia('primo');
      const pronto = await aspetta(() => contesto.esiste('primo-pronto') || primo.finito, 20000);
      assert.ok(pronto && !primo.finito, 'il primo processo non si è avviato: ' + (primo.leggiEsito()?.messaggio || primo.log()));
      const secondo = avvia('secondo');
      const uscito = await entro(secondo.uscita, 10000);
      const messaggio = uscito ? '' : 'il secondo processo è ancora in esecuzione dopo 10 s (nessun blocco di istanza singola)';
      if (!uscito) secondo.uccidi();
      contesto.scrivifile('controlla', '');
      await entro(primo.uscita, 10000);
      assert.ok(uscito, messaggio);
      const e = primo.leggiEsito();
      assert.ok(e?.ok, e?.messaggio || 'il primo processo è terminato senza esito: ' + primo.log());
    },
  },
  ...require('./funzioni.cjs'),
];
