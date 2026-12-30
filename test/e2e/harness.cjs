'use strict';
// Processo principale Electron di un singolo scenario end-to-end (lanciato da run.mjs).
// Isola i dati utente, sostituisce Tectonic con un compilatore finto (tranne negli scenari di
// documenti.cjs e schermate.cjs, che hanno "vero") e poi carica la vera app: lo scenario guida la
// finestra con executeJavaScript, insertText e i comandi di menu.

const { app, BrowserWindow, shell } = require('electron');
const fs = require('fs');
const path = require('path');
const scenari = [...require('./scenarios.cjs'), ...require('./documenti.cjs'), ...require('./schermate.cjs')];
const { creaContesto, pdfMinimo, pdfConImmagini, pdfPagine } = require('./util.cjs');

const APP = process.env.E2E_APP;
const WORK = process.env.E2E_WORK;
const OUT = process.env.E2E_OUT;
const RUOLO = process.env.E2E_ROLE || '';
const scenario = process.env.E2E_TESTO ? require('./testo.cjs').combina(process.env.E2E_SCEN)
  : scenari.find((s) => s.nome === process.env.E2E_SCEN);

const rapporto = []; // quello che uno scenario vuole far stampare a run.mjs
const esito = (ok, messaggio = '') => fs.writeFileSync(OUT, JSON.stringify({ ok, messaggio, rapporto }));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

process.on('uncaughtException', (e) => {
  esito(false, 'eccezione nel processo principale: ' + (e.stack || e));
  app.exit(1);
});

// I dati dell'app stanno nella cartella temporanea: mai quelli veri dell'utente.
fs.mkdirSync(path.join(WORK, 'ud'), { recursive: true });
app.setPath('userData', path.join(WORK, 'ud'));
// Le finestre di più scenari si sovrappongono: niente rallentamenti perché coperte.
for (const s of ['disable-renderer-backgrounding', 'disable-background-timer-throttling', 'disable-backgrounding-occluded-windows']) {
  app.commandLine.appendSwitch(s);
}
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion');
if (scenario?.foto) {
  app.commandLine.appendSwitch('force-device-scale-factor', '1'); // immagini uguali su ogni schermo
  app.getVersion = () => require(path.join(APP, 'package.json')).version; // altrimenti è quella di Electron
}
// Le finestre stanno fuori dallo schermo, senza icona nella barra e senza prendere la tastiera: non
// disturbano chi sta lavorando.
// Non basta tenerle nascoste (show: false): la pagina non si ridisegna e le schermate escono sbagliate.
BrowserWindow.prototype.show = function () {
  this.setFocusable(false);
  this.setSkipTaskbar(true);
  if (!this.isMaximized()) this.setPosition(-20000, -20000);
  this.showInactive();
};
// Una finestra massimizzata deve invece stare su uno schermo vero: la si rende trasparente anche ai clic.
const massimizza = BrowserWindow.prototype.maximize;
BrowserWindow.prototype.maximize = function () {
  this.setFocusable(false);
  this.setOpacity(0);
  this.setIgnoreMouseEvents(true);
  massimizza.call(this);
};

// ---------------------------------------------------------------- Tectonic finto
const compilazioni = []; // { progetto, annullata, finita, esito (solo con Tectonic vero) }
let inCorso = null;

const tectonic = require(path.join(APP, 'src', 'main', 'tectonic.js'));
const { compile, cancelCompile } = tectonic; // quelli veri
tectonic.findTectonic = async () => path.join(WORK, 'tectonic-finto.exe');
tectonic.cancelCompile = () => {
  if (!inCorso) return false;
  inCorso.annulla();
  return true;
};
tectonic.compile = ({ projectDir, mainFile, outDir, onOutput, onPartial }) => {
  if (inCorso) inCorso.annulla();
  const inizio = Date.now();
  const voce = { progetto: path.basename(projectDir), annullata: false, finita: false };
  compilazioni.push(voce);
  return new Promise((resolve) => {
    const fine = (dati) => {
      inCorso = null;
      resolve({
        ok: false, exitCode: null, pdfPath: null, synctexPath: null, logPath: null, stdout: '', stderr: '',
        durationMs: Date.now() - inizio, cancelled: false, runs: 1, mode: 'full', ...dati,
      });
    };
    let rifinitura = null;
    const timer = setTimeout(async () => {
      try {
        const sorgente = fs.readFileSync(path.join(projectDir, mainFile), 'utf8');
        if (sorgente.includes('\\comandoinesistente')) {
          return fine({ exitCode: 1, stderr: `error: ${mainFile}:3: Undefined control sequence\n` });
        }
        const out = path.resolve(projectDir, outDir);
        fs.mkdirSync(out, { recursive: true });
        const pdfPath = path.join(out, path.basename(mainFile, path.extname(mainFile)) + '.pdf');
        const pagine = sorgente.split('\\newpage').length;
        fs.writeFileSync(pdfPath, sorgente.includes('\\includegraphics') ? pdfConImmagini()
          : pagine > 1 ? pdfPagine(voce.progetto, pagine) : pdfMinimo(voce.progetto));
        if (onOutput) onOutput('note: compilazione finta completata\n');
        const avvisi = path.join(projectDir, 'avvisi-finti.txt'); // stderr scelto dallo scenario
        const dati = { ok: true, exitCode: 0, pdfPath, stderr: fs.existsSync(avvisi) ? fs.readFileSync(avvisi, 'utf8') : '' };
        if (H.ritardoRifinitura) { // seconda passata: prima si mostra il PDF
          await onPartial({ ...dati, durationMs: 30000, runs: 1, stderr: 'warning: main.tex:1: Reference `nuova\' undefined\n' + dati.stderr });
          if (voce.annullata) return;
          await new Promise((r) => { rifinitura = setTimeout(r, H.ritardoRifinitura); });
          dati.runs = 2;
        }
        voce.finita = true;
        fine(dati);
      } catch (e) {
        fine({ exitCode: 1, stderr: 'error: ' + e.message });
      }
    }, H.ritardoCompilazione);
    inCorso = {
      annulla() {
        clearTimeout(timer);
        clearTimeout(rifinitura);
        voce.annullata = true;
        fine({ cancelled: true });
      },
    };
  });
};

// ---------------------------------------------------------------- Tectonic vero
if (scenario?.vero) {
  tectonic.findTectonic = async () => process.env.E2E_TECTONIC;
  tectonic.cancelCompile = cancelCompile;
  tectonic.compile = async (opzioni) => {
    const voce = { progetto: path.basename(opzioni.projectDir), annullata: false, finita: false };
    compilazioni.push(voce);
    voce.esito = await compile(opzioni);
    voce.annullata = voce.esito.cancelled;
    voce.finita = true;
    return voce.esito;
  };
  // Niente rete: l'esito non deve dipendere dalla linea, e le prove non scaricano pacchetti.
  for (const v of ['HTTP_PROXY', 'HTTPS_PROXY', 'ALL_PROXY']) process.env[v] = 'http://127.0.0.1:9';
  for (const v of ['NO_PROXY', 'no_proxy']) delete process.env[v];
}

// ---------------------------------------------------------------- strumenti per gli scenari
const ctx = creaContesto(WORK);
const H = {
  ...ctx,
  app,
  appDir: APP,
  ruolo: RUOLO,
  sleep,
  shell,
  compilazioni,
  rapporto, // schermate scattate, con le misure
  ritardoCompilazione: 60,
  ritardoRifinitura: 0, // se > 0 servono due passate
  win: () => BrowserWindow.getAllWindows()[0],
  finestre: () => BrowserWindow.getAllWindows(),
  js: (codice) => H.win().webContents.executeJavaScript(codice, true),
  menu: (azione) => H.win().webContents.send('menu', azione),
  apri: (dir) => H.menu({ action: 'open-recent', dir }),
  /** Aspetta che fn() (anche async) sia vera; false se scade il tempo. */
  async aspetta(fn, ms = 5000) {
    const t = Date.now();
    for (;;) {
      try { if (await fn()) return true; } catch { /* riprova */ }
      if (Date.now() - t > ms) return false;
      await sleep(15);
    }
  },
  /** Come aspetta, su un'espressione valutata nella pagina; errore se scade. */
  async attendi(espressione, cosa, ms = 10000) {
    if (!(await H.aspetta(() => H.js(espressione), ms))) throw new Error('tempo scaduto in attesa di: ' + cosa);
  },
  /** Aspetta che il progetto sia aperto, con quel testo nell'editor e la compilazione finita. */
  async pronto(progetto, testo) {
    await H.attendi(`document.getElementById('project-name')?.textContent === ${JSON.stringify(progetto)}
      && [...document.querySelectorAll('.cm-line')].some(l => l.textContent.includes(${JSON.stringify(testo)}))
      && !document.getElementById('btn-compile').classList.contains('running')
      && !!document.getElementById('status-compile').textContent`, `progetto ${progetto} pronto (testo "${testo}")`);
    await sleep(150);
  },
  testo: () => H.js(`[...document.querySelectorAll('.cm-line')].map(l => l.textContent).join('\\n')`),
  async scrivi(testo) {
    await H.js(`document.querySelector('.cm-content').focus()`);
    await H.win().webContents.insertText(testo);
  },
  scheda: (p) => H.js(`document.querySelector('.file-tab[data-path=${JSON.stringify(p)}]').click()`),
  /** Dà il fuoco alla pagina (scatena l'evento 'focus', come quando si torna nella finestra). */
  async fuoco() {
    const wc = H.win().webContents;
    // Gli altri scenari aprono finestre che possono prendere il fuoco: la pagina deve credere di
    // averlo sempre, altrimenti per esempio il campo di rinomina si chiude da solo.
    if (!wc.debugger.isAttached()) {
      wc.debugger.attach();
      await wc.debugger.sendCommand('Emulation.setFocusEmulationEnabled', { enabled: true });
    }
    wc.focus();
    await sleep(150);
  },
  /** Tasto vero (non un evento sintetico della pagina); prima serve H.fuoco(). */
  tasto(keyCode) {
    const wc = H.win().webContents;
    wc.sendInputEvent({ type: 'keyDown', keyCode });
    if (keyCode === 'Return') wc.sendInputEvent({ type: 'char', keyCode: '\r' });
    wc.sendInputEvent({ type: 'keyUp', keyCode });
  },
  riga: () => H.js(`Number((document.getElementById('status-cursor').textContent.match(/Riga (\\d+)/) || [])[1])`),
};

// ---------------------------------------------------------------- avvio
if (!scenario) throw new Error('Scenario sconosciuto: ' + process.env.E2E_SCEN);
if (RUOLO !== 'secondo') scenario.prepara(H);
require(path.join(APP, 'src', 'main', 'main.js'));

app.whenReady().then(async () => {
  while (!H.win()) await sleep(15);
  try {
    await scenario.esegui(H);
    if (RUOLO !== 'secondo') esito(true);
    // Negli scenari di chiusura l'app deve terminare da sola; altrimenti la chiudiamo noi.
    // Il secondo processo di single-instance deve invece uscire per conto suo.
    if (!scenario.chiudeDaSola && RUOLO !== 'secondo') app.exit(0);
  } catch (e) {
    esito(false, e.code === 'ERR_ASSERTION' ? e.message : String(e.stack || e));
    app.exit(1);
  }
});
