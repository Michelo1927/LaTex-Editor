// Suite di regressione end-to-end: un processo Electron per scenario, al massimo 4 insieme.
//   node test/e2e/run.mjs [--documenti | --schermate | --testo] [--app <cartella>] [--only nome,nome]
// Con --documenti: solo i documenti veri di documenti.cjs, compilati con il Tectonic installato.
// Con --schermate: fotografa l'app (gruppi di schermate.cjs) in schermate/ e stampa le misure.
// Con --testo: combinazioni di azioni sul testo (testo.cjs), o solo quelle date con --prova "...".
// Uno scenario con "difettoNoto" deve fallire proprio per quel motivo: si segnala senza far fallire
// la suite. Se riesce, il difetto è corretto e l'etichetta va tolta.
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import fsp from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';

const qui = path.dirname(fileURLToPath(import.meta.url));
const radice = path.resolve(qui, '..', '..');
const require = createRequire(import.meta.url);
const electron = createRequire(path.join(radice, 'package.json'))('electron');
const { creaContesto } = require('./util.cjs');

const PARALLELI = 4;
const { values } = parseArgs({ options: { app: { type: 'string' }, only: { type: 'string' }, documenti: { type: 'boolean' }, schermate: { type: 'boolean' },
  testo: { type: 'boolean' }, prova: { type: 'string', multiple: true } } });
const vero = values.documenti || values.schermate; // con il Tectonic installato
const LIMITE_MS = vero ? 90000 : 45000; // Tectonic vero può essere lento
const appDir = path.resolve(values.app || radice);
const { combina, PROVE } = require('./testo.cjs');
let combinazioni;
try {
  combinazioni = values.testo && (values.prova || PROVE).map(combina);
} catch (e) {
  console.error(e.message);
  process.exit(2);
}
const scenari = combinazioni || require(values.schermate ? './schermate.cjs' : values.documenti ? './documenti.cjs' : './scenarios.cjs');
let scelti = scenari;
if (values.only) {
  const nomi = values.only.split(',').map((n) => n.trim()).filter(Boolean);
  const ignoti = nomi.filter((n) => !scenari.some((s) => s.nome === n));
  if (ignoti.length) {
    console.error(`Scenari sconosciuti: ${ignoti.join(', ')}\nDisponibili: ${scenari.map((s) => s.nome).join(', ')}`);
    process.exit(2);
  }
  scelti = scenari.filter((s) => nomi.includes(s.nome));
}
if (!fs.existsSync(path.join(appDir, 'dist', 'renderer.js'))) {
  console.error(`Manca ${path.join(appDir, 'dist', 'renderer.js')}: esegui prima "npm run build".`);
  process.exit(2);
}

if (vero) {
  // TECTONIC_EXE, quello nel PATH, o la copia scaricata dall'app installata (si usa solo l'eseguibile).
  const { findTectonic } = require(path.join(appDir, 'src', 'main', 'tectonic.js'));
  const dati = process.platform === 'win32' ? process.env.APPDATA
    : path.join(os.homedir(), ...(process.platform === 'darwin' ? ['Library', 'Application Support'] : ['.config']));
  process.env.E2E_TECTONIC = await findTectonic({ customPath: process.env.TECTONIC_EXE, userDataDir: path.join(dati, 'LaTeX Editor') }) || '';
  if (!process.env.E2E_TECTONIC) {
    console.error('Tectonic non trovato: installalo dall\'app oppure indica il percorso in TECTONIC_EXE.');
    process.exit(2);
  }
}

const FOTO = path.join(radice, 'schermate');
if (values.schermate) {
  // Via le immagini vecchie dei gruppi scelti: se uno scatto fallisce non deve restare quella di prima.
  fs.mkdirSync(FOTO, { recursive: true });
  for (const f of fs.readdirSync(FOTO)) if (scelti.some((s) => f.startsWith(s.nome + '-') && f.endsWith('.png'))) fs.rmSync(path.join(FOTO, f));
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** true se la promessa si risolve entro ms. */
const entro = (promessa, ms) => {
  let t;
  return Promise.race([
    promessa.then(() => true),
    new Promise((r) => { t = setTimeout(() => r(false), ms); }),
  ]).finally(() => clearTimeout(t));
};

/** Chiude un processo avviato da noi, con i suoi figli. */
function uccidiAlbero(figlio) {
  if (figlio.exitCode !== null || figlio.signalCode !== null) return;
  try {
    if (process.platform === 'win32') execFileSync('taskkill', ['/pid', String(figlio.pid), '/T', '/F'], { stdio: 'ignore' });
    else figlio.kill('SIGKILL');
  } catch { /* già terminato */ }
}

function lancia(scenario, work, ruolo, avviati) {
  const out = path.join(work, `esito-${ruolo || 'unico'}-${avviati.length}.json`);
  const env = { ...process.env, E2E_APP: appDir, E2E_WORK: work, E2E_OUT: out, E2E_FOTO: FOTO, E2E_TESTO: values.testo ? '1' : '', E2E_SCEN: scenario.nome, E2E_ROLE: ruolo };
  delete env.ELECTRON_RUN_AS_NODE; // alcuni terminali integrati la impostano
  const figlio = spawn(electron, [path.join(qui, 'harness.cjs')], { env, cwd: work, stdio: ['ignore', 'pipe', 'pipe'] });
  let coda = '';
  const raccogli = (d) => { coda = (coda + d).slice(-1500); };
  figlio.stdout.on('data', raccogli);
  figlio.stderr.on('data', raccogli);
  const p = {
    finito: false,
    codice: null,
    uccidi: () => uccidiAlbero(figlio),
    log: () => coda.trim(),
    leggiEsito() {
      try { return JSON.parse(fs.readFileSync(out, 'utf8')); } catch { return null; }
    },
  };
  p.uscita = new Promise((resolve) => {
    const fine = (codice) => { p.finito = true; p.codice = codice; resolve(); };
    figlio.on('exit', fine);
    figlio.on('error', (e) => { coda += e.message; fine(-1); });
  });
  avviati.push(p);
  return p;
}

/** Una singola esecuzione dello scenario in una cartella temporanea nuova. Lancia se fallisce. */
async function giro(scenario, scadenza, avviati) {
  const work = await fsp.mkdtemp(path.join(os.tmpdir(), 'latex-e2e-'));
  const contesto = creaContesto(work);
  const miei = [];
  try {
    const avvia = (ruolo = '') => {
      const p = lancia(scenario, work, ruolo, miei);
      avviati.push(p);
      return p;
    };
    if (scenario.orchestra) {
      await scenario.orchestra({
        contesto,
        avvia,
        entro,
        async aspetta(fn, ms) {
          const t = Date.now();
          while (!fn()) {
            if (Date.now() - t > ms) return false;
            await sleep(30);
          }
          return true;
        },
      });
      return;
    }
    const p = avvia();
    const uscito = await entro(p.uscita, Math.max(0, scadenza - Date.now()));
    const esito = p.leggiEsito();
    foto.push(...(esito?.rapporto || []));
    if (esito && !esito.ok) throw new Error(esito.messaggio);
    if (!uscito) throw new Error(esito ? "l'app non è terminata dopo la chiusura della finestra" : 'tempo scaduto');
    if (!esito) throw new Error(`processo terminato senza esito (codice ${p.codice}): ${p.log()}`);
    scenario.verifica?.(contesto);
  } finally {
    for (const p of miei) p.uccidi();
    await Promise.all(miei.map((p) => entro(p.uscita, 3000)));
    await fsp.rm(work, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 })
      .catch((e) => console.error(`Cartella temporanea non rimossa (${work}): ${e.message}`));
  }
}

async function esegui(scenario) {
  const inizio = Date.now();
  const scadenza = inizio + LIMITE_MS;
  const avviati = [];
  let timer;
  let errore = null;
  const giri = (async () => {
    const n = scenario.ripeti || 1;
    for (let i = 1; i <= n; i++) {
      try {
        await giro(scenario, scadenza, avviati);
      } catch (e) {
        throw new Error((n > 1 ? `[giro ${i} di ${n}] ` : '') + e.message);
      }
    }
  })();
  try {
    await Promise.race([
      giri,
      new Promise((_, rifiuta) => {
        timer = setTimeout(() => rifiuta(new Error(`superato il limite di ${LIMITE_MS / 1000} s`)), LIMITE_MS + 500);
      }),
    ]);
  } catch (e) {
    errore = e.message;
    for (const p of avviati) p.uccidi();
    await giri.catch(() => {});
  } finally {
    clearTimeout(timer);
  }
  const secondi = ((Date.now() - inizio) / 1000).toFixed(1);
  const noto = scenario.difettoNoto;
  if (noto && errore && noto.errore.test(errore)) {
    noti++;
    console.log(`⚠ ${scenario.nome} (${secondi} s), difetto noto: ${noto.cosa}`);
    console.log('    ' + errore.replace(/\n/g, '\n    '));
    return true;
  }
  if (noto && !errore) errore = 'il difetto noto non c\'è più: togli "difettoNoto" dallo scenario';
  console.log(`${errore ? '✖' : '✔'} ${scenario.nome} (${secondi} s)`);
  if (errore) console.log('    ' + errore.replace(/\n/g, '\n    '));
  return !errore;
}

const inizio = Date.now();
console.log(`App: ${appDir}`);
const coda = [...scelti];
let falliti = 0;
let noti = 0;
const foto = []; // { nome, misure }
await Promise.all(Array.from({ length: PARALLELI }, async () => {
  while (coda.length) {
    if (!(await esegui(coda.shift()))) falliti++;
  }
}));
console.log(`\n${scelti.length - falliti - noti} superati, ${falliti} falliti${noti ? `, ${noti} con un difetto noto` : ''} in ${((Date.now() - inizio) / 1000).toFixed(1)} s`);
if (values.schermate) {
  console.log(`\n${foto.length} schermate in ${FOTO}`);
  for (const f of foto) console.log(`  ${f.nome}.png`);
  const misure = new Map(); // cosa -> { elementi, schermate }
  for (const f of foto) for (const [cosa, elemento] of f.misure) {
    if (!misure.has(cosa)) misure.set(cosa, { elementi: new Set(), schermate: new Set() });
    misure.get(cosa).elementi.add(elemento);
    misure.get(cosa).schermate.add(f.nome);
  }
  console.log(`\nMisure da valutare (${misure.size}):`);
  for (const [cosa, { elementi, schermate }] of [...misure].sort(([a], [b]) => a.localeCompare(b, 'it'))) {
    console.log(`  ${cosa}: ${[...elementi].join(', ')}\n    in ${[...schermate][0]}${schermate.size > 1 ? ` e altre ${schermate.size - 1}` : ''}`);
  }
}
process.exitCode = falliti ? 1 : 0;
