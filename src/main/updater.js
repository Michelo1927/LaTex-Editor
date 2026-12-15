// Aggiornamenti da GitHub Releases.
// - Installer Windows (NSIS) e AppImage su Linux: electron-updater scarica la nuova versione
//   in background e chiede se riavviare; altrimenti la installa alla chiusura.
// - macOS (app non firmata) e pacchetto .deb non si possono aggiornare da soli: si controlla
//   solo se c'è una versione nuova e si propone la pagina di download.
const https = require('https');

const OWNER = 'Michelo1927';
const REPO = 'LaTex-Editor';
const RELEASES_URL = `https://github.com/${OWNER}/${REPO}/releases/latest`;
const FIRST_CHECK_MS = 15 * 1000;
const CHECK_EVERY_MS = 6 * 60 * 60 * 1000;

/** L'installazione corrente può aggiornarsi da sola? */
function canSelfUpdate(platform = process.platform, env = process.env) {
  if (platform === 'win32') return true;
  if (platform === 'linux') return !!env.APPIMAGE;
  return false;
}

/** Prima riga del messaggio d'errore, abbastanza corta per un avviso. */
function shortError(err) {
  const msg = String(err && err.message ? err.message : err || 'errore sconosciuto');
  const line = msg.split('\n')[0].replace(/\s*HttpError:.*$/, '').trim();
  return line.length > 220 ? line.slice(0, 217) + '…' : line;
}

/** a è una versione più recente di b? ("v0.3.0" > "0.2.10"; a parità, la versione finale batte la beta). */
function isNewer(a, b) {
  const parse = (v) => {
    const [main, pre = ''] = String(v || '').trim().replace(/^v/i, '').split('-', 2);
    return { nums: main.split('.').map((n) => parseInt(n, 10) || 0), pre };
  };
  const x = parse(a);
  const y = parse(b);
  for (let i = 0; i < Math.max(x.nums.length, y.nums.length); i++) {
    const d = (x.nums[i] || 0) - (y.nums[i] || 0);
    if (d) return d > 0;
  }
  if (x.pre === y.pre) return false;
  if (!x.pre) return true;
  if (!y.pre) return false;
  return x.pre.localeCompare(y.pre, 'en', { numeric: true }) > 0;
}

// Ultima release pubblicata su GitHub: { version, url } (solo per il controllo senza installazione).
function latestRelease() {
  return new Promise((resolve, reject) => {
    const req = https.get(`https://api.github.com/repos/${OWNER}/${REPO}/releases/latest`, {
      headers: { 'User-Agent': 'LaTeX-Editor-updater', Accept: 'application/vnd.github+json' },
      timeout: 15000,
    }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { body += c; });
      res.on('end', () => {
        if (res.statusCode !== 200) return reject(new Error(`GitHub ha risposto ${res.statusCode}`));
        try {
          const j = JSON.parse(body);
          resolve({ version: String(j.tag_name || '').replace(/^v/i, ''), url: j.html_url || RELEASES_URL });
        } catch (e) {
          reject(e);
        }
      });
    });
    req.on('timeout', () => req.destroy(new Error('Tempo scaduto')));
    req.on('error', reject);
  });
}

/**
 * @param {{ getWindow(): Electron.BrowserWindow|null, isEnabled(): boolean, beforeInstall?(): Promise<void> }} opts
 */
function createUpdater({ getWindow, isEnabled, beforeInstall = async () => {} }) {
  const { app, dialog, shell } = require('electron');
  let updater = null;
  let manual = false;
  let checking = false;
  let downloaded = null;
  let offered = null; // versione già proposta (per non chiedere di nuovo a ogni controllo)

  const box = (opts) => {
    const win = getWindow();
    return win && !win.isDestroyed() ? dialog.showMessageBox(win, opts) : dialog.showMessageBox(opts);
  };
  const info = (message, detail = '') => box({ type: 'info', title: 'Aggiornamenti', message, detail, buttons: ['OK'] });

  async function offerRestart(version) {
    const { response } = await box({
      type: 'info',
      title: 'Aggiornamento pronto',
      message: `La versione ${version} di LaTeX Editor è pronta.`,
      detail: 'Riavvia ora per installarla, oppure verrà installata alla chiusura dell\'app.',
      buttons: ['Riavvia ora', 'Più tardi'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response !== 0) return;
    try { await beforeInstall(); } catch { /* si installa comunque: i file sono già salvati di continuo */ }
    setImmediate(() => updater.quitAndInstall(false, true));
  }

  async function offerDownload(version, url) {
    const { response } = await box({
      type: 'info',
      title: 'Nuova versione disponibile',
      message: `È disponibile LaTeX Editor ${version} (hai la ${app.getVersion()}).`,
      detail: process.platform === 'darwin'
        ? 'Su macOS l\'aggiornamento va installato a mano: scarica il nuovo .dmg.'
        : 'Scarica il nuovo pacchetto dalla pagina della versione.',
      buttons: ['Apri la pagina di download', 'Più tardi'],
      defaultId: 0,
      cancelId: 1,
    });
    if (response === 0) shell.openExternal(url || RELEASES_URL);
  }

  function loadUpdater() {
    if (updater) return updater;
    ({ autoUpdater: updater } = require('electron-updater'));
    updater.autoDownload = true;
    updater.autoInstallOnAppQuit = true;
    updater.logger = null;
    updater.on('update-not-available', () => {
      if (manual) info('Hai già l\'ultima versione.', `LaTeX Editor ${app.getVersion()}`);
      manual = false;
    });
    updater.on('update-available', (i) => {
      if (manual) info(`Sto scaricando la versione ${i.version}…`, 'Ti avviso quando è pronta da installare.');
      manual = false;
    });
    updater.on('update-downloaded', (i) => {
      downloaded = i.version;
      offerRestart(i.version);
    });
    // Durante il controllo l'errore arriva anche come eccezione e lo gestisce check();
    // qui restano quelli del download.
    updater.on('error', (err) => {
      if (checking) return;
      if (manual) info('Download dell\'aggiornamento non riuscito.', shortError(err));
      else console.warn('Aggiornamenti:', shortError(err));
      manual = false;
    });
    return updater;
  }

  // Controllo senza installazione: confronta con l'ultima release di GitHub.
  async function checkByApi(isManual) {
    const latest = await latestRelease();
    if (isNewer(latest.version, app.getVersion())) {
      if (isManual || offered !== latest.version) {
        offered = latest.version;
        await offerDownload(latest.version, latest.url);
      }
    } else if (isManual) {
      await info('Hai già l\'ultima versione.', `LaTeX Editor ${app.getVersion()}`);
    }
    manual = false;
  }

  /** Controlla se c'è una nuova versione; manual = scelto dal menu (mostra sempre un esito). */
  async function check({ manual: isManual = false } = {}) {
    if (!app.isPackaged) {
      if (isManual) info('Gli aggiornamenti funzionano solo nell\'app installata.', 'Questa è una copia di sviluppo (npm start).');
      return;
    }
    if (downloaded) return offerRestart(downloaded);
    if (checking) return;
    checking = true;
    manual = isManual;
    try {
      if (canSelfUpdate()) {
        try {
          await loadUpdater().checkForUpdates();
        } catch (err) {
          // Una release pubblicata senza latest*.yml (es. quelle precedenti a questa funzione)
          // non si può installare da sola: si propone almeno la pagina di download.
          if (!/latest[\w-]*\.yml/.test(shortError(err))) throw err;
          await checkByApi(isManual);
        }
      } else {
        await checkByApi(isManual);
      }
    } catch (err) {
      if (isManual) info('Controllo degli aggiornamenti non riuscito.', shortError(err));
      else console.warn('Aggiornamenti:', shortError(err));
      manual = false;
    } finally {
      checking = false;
    }
  }

  /** Controlli automatici: poco dopo l'avvio e poi ogni 6 ore, se abilitati nelle impostazioni. */
  function start() {
    if (!app.isPackaged) return;
    const tick = () => { if (isEnabled()) check(); };
    setTimeout(tick, FIRST_CHECK_MS);
    setInterval(tick, CHECK_EVERY_MS).unref?.();
  }

  return { start, check };
}

module.exports = { createUpdater, canSelfUpdate, isNewer, shortError, RELEASES_URL };
