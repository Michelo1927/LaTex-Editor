// Suite di regressione end-to-end: un processo Electron per scenario, al massimo 4 insieme.
//   node test/e2e/run.mjs [--app <cartella>] [--only nome,nome]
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
const scenari = require('./scenarios.cjs');
const { creaContesto } = require('./util.cjs');

const PARALLELI = 4;
const LIMITE_MS = 45000;

const { values } = parseArgs({ options: { app: { type: 'string' }, only: { type: 'string' } } });
const appDir = path.resolve(values.app || radice);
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
  const env = { ...process.env, E2E_APP: appDir, E2E_WORK: work, E2E_OUT: out, E2E_SCEN: scenario.nome, E2E_ROLE: ruolo };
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
  console.log(`${errore ? '✖' : '✔'} ${scenario.nome} (${secondi} s)`);
  if (errore) console.log('    ' + errore.replace(/\n/g, '\n    '));
  return !errore;
}

const inizio = Date.now();
console.log(`App: ${appDir}`);
const coda = [...scelti];
let falliti = 0;
await Promise.all(Array.from({ length: PARALLELI }, async () => {
  while (coda.length) {
    if (!(await esegui(coda.shift()))) falliti++;
  }
}));
console.log(`\n${scelti.length - falliti} superati, ${falliti} falliti in ${((Date.now() - inizio) / 1000).toFixed(1)} s`);
process.exitCode = falliti ? 1 : 0;
