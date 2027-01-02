// Processo principale Electron: finestra, protocollo app://, menu, IPC.
const { app, BrowserWindow, ipcMain, dialog, Menu, protocol, net, shell, nativeTheme, session, screen } = require('electron');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const { pathToFileURL } = require('url');

const project = require('./project');
const tectonic = require('./tectonic');
const { parseDiagnostics, locatePackages, locateRunaway } = require('./logparser');
const synctex = require('./synctex');
const { templates } = require('./templates');
const archive = require('./archive');
const search = require('./search');
const { applyEdits } = require('./applyedits');
const { fetchDoi } = require('./doi');
const { createHistory } = require('./history');
const zotero = require('./zotero');
const { createUpdater } = require('./updater');
const { restoreWindowState, trackWindowState } = require('./windowstate');

const APP_ROOT = path.resolve(__dirname, '..', '..');

// Una sola istanza per cartella dati: due copie si sovrascriverebbero impostazioni e compilazioni.
const isFirstInstance = app.requestSingleInstanceLock();
if (!isFirstInstance) {
  console.log('LaTeX Editor è già aperto: porto in primo piano quella finestra.');
  app.quit();
}
app.on('second-instance', () => {
  if (!win || win.isDestroyed()) return;
  if (win.isMinimized()) win.restore();
  win.focus();
});

protocol.registerSchemesAsPrivileged([
  { scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } },
]);

// ---------------------------------------------------------------- impostazioni
const DEFAULT_SETTINGS = {
  theme: 'light',
  autoCompile: true,
  autoCompileDelay: 1500,
  fontSize: 14,
  editorFont: '',
  lineHeight: 1.55,
  keymap: 'default', // default | vim | emacs
  spellcheck: true,
  spellLangs: ['it-IT', 'en-US'],
  layoutMode: 'split', // split | editor | pdf
  sidebarTab: 'files',
  zoteroUrl: 'http://127.0.0.1:23119',
  tectonicPath: '',
  autoUpdate: true, // controlla gli aggiornamenti all'avvio e ogni 6 ore
  pdfDark: false, // vale solo con il tema scuro
  showTour: true, // propone il giro guidato all'avvio
  layout: { sidebar: 240, pdf: 0.45, log: 220 },
  recent: [],
  lastProject: null,
  projects: {}, // dir -> { mainFile, lastFile }
  windowBounds: null, // { x, y, width, height, maximized }: misure da non massimizzata
};

// Prima di installare un aggiornamento (riavvio) il renderer salva i file modificati.
const updater = createUpdater({
  getWindow: () => win,
  isEnabled: () => settings.autoUpdate !== false,
  beforeInstall: () => flushRenderer(),
});

let settingsPath;
let settings = { ...DEFAULT_SETTINGS };

function loadSettings() {
  settingsPath = path.join(app.getPath('userData'), 'settings.json');
  try {
    settings = { ...DEFAULT_SETTINGS, ...JSON.parse(fs.readFileSync(settingsPath, 'utf8')) };
  } catch {
    settings = { ...DEFAULT_SETTINGS };
  }
}

let saveTimer = null;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = setTimeout(() => {
    try {
      fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2));
    } catch (e) {
      console.error('Impossibile salvare le impostazioni:', e);
    }
  }, 200);
}

// ---------------------------------------------------------------- stato
let win = null;
let current = null; // { dir, name, mainFile }
let syncCache = null; // { path, data }
let lastSynctexPath = null;
let watcher = null;
let watchTimer = null;

function send(channel, payload) {
  if (win && !win.isDestroyed()) win.webContents.send(channel, payload);
}

function requireProject() {
  if (!current) throw new Error('Nessun progetto aperto');
  return current;
}

// L'interfaccia dice sempre a quale progetto appartiene il file che legge o salva: mentre si
// passa da un progetto all'altro "current" è già quello nuovo, e un salvataggio in ritardo
// finirebbe nel file con lo stesso nome del progetto sbagliato.
const openedDirs = new Set(); // progetti aperti in questa sessione
function projectDir(dir) {
  if (dir == null) return requireProject().dir;
  if (!openedDirs.has(dir)) throw new Error('Progetto non aperto: ' + dir);
  return dir;
}

/** Fa salvare al renderer i file modificati. Restituisce quelli non salvati, o null se non risponde. */
async function flushRenderer(timeoutMs = 10000) {
  if (!win || win.isDestroyed() || win.webContents.isCrashed()) return [];
  let timer;
  try {
    return (await Promise.race([
      win.webContents.executeJavaScript('window.__saveAll ? window.__saveAll() : []'),
      new Promise((resolve) => { timer = setTimeout(() => resolve(null), timeoutMs); }),
    ]));
  } catch (e) {
    console.error('Salvataggio prima della chiusura:', e);
    return null;
  } finally {
    clearTimeout(timer);
  }
}

const historyDir = (dir) => path.join(app.getPath('userData'), 'history', dirHash(dir));

/** La cronologia sta sotto il percorso del progetto: se il progetto cambia nome deve seguirlo. */
async function moveHistory(from, to) {
  const [src, dest] = [historyDir(from), historyDir(to)];
  if (src === dest) return;
  // Versioni di un vecchio progetto che stava in quel percorso: si mettono da parte, non si mescolano.
  if (fs.existsSync(dest)) await fs.promises.rename(dest, `${dest}-${Date.now()}`);
  if (fs.existsSync(src)) await fs.promises.rename(src, dest);
}

function dirHash(dir) {
  return crypto.createHash('sha1').update(path.resolve(dir).toLowerCase()).digest('hex').slice(0, 12);
}

function outDirFor(dir) {
  return path.join(app.getPath('userData'), 'build', dirHash(dir));
}

// ---------------------------------------------------------------- cronologia
// Una versione automatica al massimo ogni 2 minuti mentre si lavora, una dopo ogni
// compilazione riuscita e una all'apertura del progetto (solo se qualcosa è cambiato).
let history = null;
let lastSnapshot = 0;
let snapTimer = null;
const SNAP_INTERVAL = 2 * 60 * 1000;

async function takeSnapshot(opts = {}) {
  if (!current || !history) return null;
  clearTimeout(snapTimer);
  snapTimer = null;
  const { dir } = current; // il progetto può cambiare mentre si aspetta
  const store = history;
  const files = project.flattenFiles(await project.listTree(dir));
  const v = await store.snapshot(dir, files, opts);
  if (store !== history) return v;
  lastSnapshot = Date.now();
  if (v) send('history:changed');
  return v;
}

/** Versione automatica: se non riesce si riprova alla prossima. */
async function snapshotNow(opts) {
  try {
    return await takeSnapshot(opts);
  } catch (e) {
    console.error('Cronologia:', e);
    return null;
  }
}

function scheduleSnapshot() {
  if (!history || snapTimer) return;
  const wait = Math.max(0, SNAP_INTERVAL - (Date.now() - lastSnapshot));
  snapTimer = setTimeout(() => snapshotNow(), wait);
}

function addRecent(dir) {
  settings.recent = [dir, ...settings.recent.filter((d) => d !== dir)].slice(0, 10);
  settings.lastProject = dir;
  saveSettings();
  buildMenu();
}

function startWatcher(dir) {
  if (watcher) watcher.close();
  watcher = null;
  clearTimeout(watchTimer);
  // Percorsi cambiati dall'ultimo avviso (null: sconosciuti, quindi vanno ricontrollati tutti).
  let changed = new Set();
  try {
    watcher = fs.watch(dir, { recursive: true }, (_evt, filename) => {
      if (filename && /(^|[\\/])\./.test(filename)) return;
      if (!filename) changed = null;
      else if (changed) changed.add(String(filename).split(path.sep).join('/'));
      clearTimeout(watchTimer);
      watchTimer = setTimeout(() => {
        send('fs:changed', changed && [...changed]);
        changed = new Set();
      }, 300);
    });
    watcher.on('error', () => {});
  } catch { /* fs.watch ricorsivo non disponibile */ }
}

async function openProject(dir) {
  if (!fs.existsSync(dir) || !fs.statSync(dir).isDirectory()) throw new Error('Cartella non trovata: ' + dir);
  const tree = await project.listTree(dir);
  const saved = settings.projects[dir] || {};
  let mainFile = saved.mainFile;
  if (!mainFile || !fs.existsSync(path.join(dir, mainFile))) mainFile = await project.detectMainFile(dir, tree);
  tectonic.cancelCompile(); // quella del progetto precedente non serve più
  openedDirs.add(dir);
  current = { dir, name: path.basename(dir), mainFile };
  settings.projects[dir] = { ...saved, mainFile };
  syncCache = null;
  lastSynctexPath = null;
  addRecent(dir);
  startWatcher(dir);
  clearTimeout(snapTimer);
  snapTimer = null;
  history = createHistory({ storeDir: historyDir(dir) });
  lastSnapshot = 0;
  snapshotNow();
  if (win) win.setTitle(`${current.name} — LaTeX Editor`);
  const sources = await project.readIndexSources(dir, tree);
  return { ...current, tree, lastFile: saved.lastFile || null, openTabs: saved.openTabs || [], sources };
}

// ---------------------------------------------------------------- menu
function buildMenu() {
  const m = (action) => () => send('menu', action);
  const recent = settings.recent.length
    ? settings.recent.map((d) => ({ label: d, click: () => send('menu', { action: 'open-recent', dir: d }) }))
    : [{ label: '(nessuno)', enabled: false }];
  const template = [
    {
      label: 'File',
      submenu: [
        { label: 'Nuovo progetto…', accelerator: 'CmdOrCtrl+Shift+N', click: m('new-project') },
        { label: 'Apri progetto…', accelerator: 'CmdOrCtrl+O', click: m('open-project') },
        { label: 'Progetti recenti', submenu: recent },
        { type: 'separator' },
        { label: 'Nuovo file', accelerator: 'CmdOrCtrl+N', click: m('new-file') },
        { label: 'Salva', accelerator: 'CmdOrCtrl+S', click: m('save') },
        { label: 'Apri cartella del progetto', click: () => current && shell.openPath(current.dir) },
        { label: 'Scarica PDF…', accelerator: 'CmdOrCtrl+E', click: m('export-pdf') },
        { label: 'Esporta progetto (ZIP)…', click: m('export-zip') },
        { label: 'Importa progetto da ZIP…', click: m('import-zip') },
        { type: 'separator' },
        { label: 'Impostazioni…', accelerator: 'CmdOrCtrl+,', click: m('settings') },
        { type: 'separator' },
        { label: 'Esci', role: 'quit' },
      ],
    },
    {
      label: 'Modifica',
      submenu: [
        { label: 'Annulla', role: 'undo' },
        { label: 'Ripeti', role: 'redo' },
        { type: 'separator' },
        { label: 'Taglia', role: 'cut' },
        { label: 'Copia', role: 'copy' },
        { label: 'Incolla', role: 'paste' },
        { label: 'Seleziona tutto', role: 'selectAll' },
        { type: 'separator' },
        { label: 'Trova e sostituisci', accelerator: 'CmdOrCtrl+F', click: m('find') },
        { label: 'Cerca nel progetto', accelerator: 'CmdOrCtrl+Shift+F', click: m('project-search') },
        { type: 'separator' },
        // F12 e F2 li gestisce l'editor: nell'albero dei file F2 rinomina il file.
        { label: 'Vai alla definizione', accelerator: 'F12', registerAccelerator: false, click: m('go-to-definition') },
        { label: 'Rinomina etichetta o chiave…', accelerator: 'F2', registerAccelerator: false, click: m('rename-symbol') },
      ],
    },
    {
      label: 'Compila',
      submenu: [
        { label: 'Compila', accelerator: 'CmdOrCtrl+Enter', click: m('compile') },
        { label: 'Ricompila da zero', click: m('compile-clean') },
        { label: 'Interrompi compilazione', click: m('cancel-compile') },
        { type: 'separator' },
        { label: 'Mostra nel PDF (SyncTeX)', accelerator: 'CmdOrCtrl+Alt+J', click: m('sync-forward') },
        { label: 'Mostra/nascondi log', accelerator: 'CmdOrCtrl+L', click: m('toggle-log') },
      ],
    },
    {
      label: 'Strumenti',
      submenu: [
        { label: 'Controllo prima della consegna', click: m('delivery-check') },
        { label: 'Conteggio parole', click: m('word-count') },
        { label: 'Struttura del documento', click: m('show-outline') },
        { label: 'Cronologia delle versioni', accelerator: 'CmdOrCtrl+H', click: m('history') },
        { label: 'Salva una versione con etichetta…', click: m('history-label') },
        { type: 'separator' },
        { label: 'Aggiungi una citazione da DOI…', click: m('doi-cite') },
        { label: 'Zotero: inserisci citazione…', click: m('zotero-cite') },
        { label: 'Zotero: importa la libreria nel .bib…', click: m('zotero-library') },
      ],
    },
    {
      label: 'Visualizza',
      submenu: [
        { label: 'Editor e PDF affiancati', accelerator: 'CmdOrCtrl+Alt+2', click: m('layout-split') },
        { label: 'Solo editor', accelerator: 'CmdOrCtrl+Alt+1', click: m('layout-editor') },
        { label: 'Solo PDF', accelerator: 'CmdOrCtrl+Alt+3', click: m('layout-pdf') },
        { label: 'Mostra/nascondi barra laterale', accelerator: 'CmdOrCtrl+Alt+0', click: m('toggle-sidebar') },
        { type: 'separator' },
        { label: 'Tema chiaro/scuro', accelerator: 'CmdOrCtrl+Shift+T', click: m('toggle-theme') },
        { label: 'Ingrandisci PDF', accelerator: 'CmdOrCtrl+=', click: m('pdf-zoom-in') },
        { label: 'Riduci PDF', accelerator: 'CmdOrCtrl+-', click: m('pdf-zoom-out') },
        { label: 'Adatta PDF alla larghezza', accelerator: 'CmdOrCtrl+0', click: m('pdf-fit-width') },
        { type: 'separator' },
        { label: 'Ricarica', accelerator: 'CmdOrCtrl+R', click: async () => { if ((await flushRenderer())?.length === 0) win.webContents.reload(); } },
        { label: 'Strumenti per sviluppatori', role: 'toggleDevTools' },
        { label: 'Schermo intero', role: 'togglefullscreen' },
      ],
    },
    {
      label: 'Aiuto',
      submenu: [
        { label: 'Giro guidato', click: m('tour') },
        { label: 'Scorciatoie da tastiera', click: m('shortcuts') },
        { label: 'Controlla aggiornamenti…', click: () => updater.check({ manual: true }) },
        { label: 'Sito di Tectonic', click: () => shell.openExternal('https://tectonic-typesetting.github.io/') },
        {
          label: 'Informazioni',
          click: () =>
            dialog.showMessageBox(win, {
              type: 'info',
              title: 'LaTeX Editor',
              message: `LaTeX Editor ${app.getVersion()}`,
              detail: `Editor LaTeX in stile Overleaf.\nElectron ${process.versions.electron} · Node ${process.versions.node}`,
            }),
        },
      ],
    },
  ];
  Menu.setApplicationMenu(Menu.buildFromTemplate(template));
}

// ---------------------------------------------------------------- diagnostiche
// Messaggi generici di Tectonic ("the XeTeX engine had an unrecoverable error"…) e
// avvisi innocui su "nullfont" (tipici di beamer) diventano info, così in cima restano
// gli errori con file e riga. Rimuove anche i duplicati esatti.
const GENERIC_RE = /something bad happened inside|unrecoverable error|halted on potentially-recoverable|you may need to load the `fontspec`|choose a different font that covers/i;
// Annunciano soltanto che il motore si è fermato: con un errore preciso in elenco non servono (restano nell'output grezzo).
const ENGINE_RE = /something bad happened inside|unrecoverable error|halted on potentially-recoverable/i;
function tidyDiagnostics(list) {
  const hasSpecificError = list.some((d) => d.severity === 'error' && d.file && d.line);
  const seen = new Set();
  const out = [];
  for (const d of list) {
    if (hasSpecificError && ENGINE_RE.test(d.message)) continue;
    let severity = d.severity;
    if (GENERIC_RE.test(d.message) && (hasSpecificError || severity !== 'error')) severity = 'info';
    if (/nullfont/i.test(d.message) && severity === 'warning') severity = 'info';
    const key = `${severity}|${d.file}|${d.line}|${d.message}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ ...d, severity });
  }
  const rank = { error: 0, warning: 1, info: 2 };
  return out.sort((a, b) => rank[a.severity] - rank[b.severity]);
}

/** Quello che serve alla finestra dopo una compilazione (finita, o dopo la prima passata). */
async function compileResult(p, res) {
  let log = '';
  if (res.logPath && fs.existsSync(res.logPath)) {
    try { log = fs.readFileSync(res.logPath, 'utf8'); } catch { /* ignore */ }
  }
  let diagnostics = [];
  try {
    const files = project.flattenFiles(await project.listTree(p.dir));
    const mainText = await project.readText(p.dir, p.mainFile).catch(() => '');
    const found = parseDiagnostics({
      log, stderr: res.stderr || '', projectDir: p.dir, files, mainFile: p.mainFile,
    });
    diagnostics = tidyDiagnostics(await locateRunaway(found, (rel) => project.readText(p.dir, rel)));
    diagnostics = locatePackages(diagnostics, { files, mainFile: p.mainFile, mainText });
  } catch (e) {
    console.error('Errore nel parser del log:', e);
  }
  let pdf = null;
  if (res.pdfPath && fs.existsSync(res.pdfPath)) pdf = new Uint8Array(fs.readFileSync(res.pdfPath));
  const stillOpen = current === p; // nel frattempo si può aver aperto un altro progetto
  if (res.synctexPath && stillOpen) {
    lastSynctexPath = res.synctexPath;
    syncCache = null;
  }
  const hasErrors = diagnostics.some((d) => d.severity === 'error');
  if (res.ok && pdf && !hasErrors && stillOpen) snapshotNow();
  return {
    ok: !!res.ok && !!pdf,
    hasErrors,
    needsBiber: res.needsBiber || null,
    exitCode: res.exitCode,
    pdf,
    diagnostics,
    log,
    output: (res.stdout || '') + (res.stderr || ''),
    durationMs: res.durationMs,
    runs: res.runs,
    mode: res.mode,
  };
}

// ---------------------------------------------------------------- IPC
function handle(channel, fn) {
  ipcMain.handle(channel, async (_e, ...args) => fn(...args));
}

function registerIpc() {
  // progetto
  handle('project:openDialog', async () => {
    const r = await dialog.showOpenDialog(win, { title: 'Apri progetto LaTeX', properties: ['openDirectory'] });
    if (r.canceled || !r.filePaths[0]) return null;
    return openProject(r.filePaths[0]);
  });
  handle('project:open', (dir) => openProject(dir));
  handle('project:templates', () => templates.map(({ id, name, description }) => ({ id, name, description })));
  handle('project:createFromTemplate', async (templateId) => {
    const tpl = templates.find((t) => t.id === templateId) || templates[0];
    const r = await dialog.showSaveDialog(win, {
      title: 'Crea nuovo progetto',
      buttonLabel: 'Crea progetto',
      defaultPath: path.join(app.getPath('documents'), 'Progetti LaTeX', tpl.id === 'vuoto' ? 'nuovo-progetto' : tpl.id),
      properties: ['createDirectory', 'showOverwriteConfirmation'],
    });
    if (r.canceled || !r.filePath) return null;
    const dir = r.filePath;
    if (fs.existsSync(dir) && fs.readdirSync(dir).length > 0) {
      throw new Error('La cartella scelta esiste già e non è vuota');
    }
    fs.mkdirSync(dir, { recursive: true });
    for (const [rel, content] of Object.entries(tpl.files)) {
      await project.writeText(dir, rel, content);
    }
    settings.projects[dir] = { mainFile: tpl.mainFile, lastFile: tpl.mainFile };
    return openProject(dir);
  });
  handle('project:recent', () => settings.recent.filter((d) => fs.existsSync(d)));
  handle('project:current', () => current);
  handle('project:close', () => {
    tectonic.cancelCompile();
    current = null;
    settings.lastProject = null;
    saveSettings();
    if (watcher) watcher.close();
    watcher = null;
    if (win) win.setTitle('LaTeX Editor');
  });
  handle('project:setMainFile', (rel) => {
    const p = requireProject();
    p.mainFile = rel;
    settings.projects[p.dir] = { ...(settings.projects[p.dir] || {}), mainFile: rel };
    saveSettings();
    return rel;
  });
  handle('project:setLastFile', (rel) => {
    if (!current) return;
    settings.projects[current.dir] = { ...(settings.projects[current.dir] || {}), lastFile: rel };
    saveSettings();
  });
  handle('project:setOpenTabs', (list) => {
    if (!current || !Array.isArray(list)) return;
    settings.projects[current.dir] = { ...(settings.projects[current.dir] || {}), openTabs: list.filter((p) => typeof p === 'string').slice(0, 50) };
    saveSettings();
  });

  // filesystem
  handle('fs:tree', () => project.listTree(requireProject().dir));
  handle('fs:open', (rel, dir) => project.openText(projectDir(dir), rel));
  handle('fs:read', (rel, dir) => project.readText(projectDir(dir), rel));
  handle('fs:readBinary', (rel) => project.readBinary(requireProject().dir, rel));
  handle('fs:write', async (rel, text, dir) => {
    const target = projectDir(dir);
    await project.writeText(target, rel, text);
    if (current && current.dir === target) scheduleSnapshot();
  });
  handle('fs:createFile', (rel, text) => project.createFile(requireProject().dir, rel, text || ''));
  handle('fs:createFolder', (rel) => project.createFolder(requireProject().dir, rel));
  handle('fs:saveImage', (relDir, name, ext, data) => project.saveImage(requireProject().dir, relDir, name, ext, data));
  handle('fs:rename', async (rel, newRel) => {
    const p = requireProject();
    await project.rename(p.dir, rel, newRel);
    if (p.mainFile === rel) {
      p.mainFile = newRel;
      settings.projects[p.dir].mainFile = newRel;
      saveSettings();
    } else if (p.mainFile && p.mainFile.startsWith(rel + '/')) {
      p.mainFile = newRel + p.mainFile.slice(rel.length);
      settings.projects[p.dir].mainFile = p.mainFile;
      saveSettings();
    }
  });
  handle('fs:remove', async (rel) => {
    await project.remove(requireProject().dir, rel, (abs) => shell.trashItem(abs));
    scheduleSnapshot();
  });
  handle('fs:importDialog', async (targetDir) => {
    const p = requireProject();
    const r = await dialog.showOpenDialog(win, {
      title: 'Importa file nel progetto',
      properties: ['openFile', 'multiSelections'],
      filters: [
        { name: 'File supportati', extensions: ['tex', 'bib', 'png', 'jpg', 'jpeg', 'pdf', 'eps', 'svg', 'sty', 'cls', 'bst', 'csv', 'txt'] },
        { name: 'Tutti i file', extensions: ['*'] },
      ],
    });
    if (r.canceled) return [];
    return project.importPaths(p.dir, r.filePaths, targetDir);
  });
  handle('fs:importPaths', (absPaths, targetDir) => project.importPaths(requireProject().dir, absPaths, targetDir));
  handle('fs:indexSources', async () => {
    const p = requireProject();
    return project.readIndexSources(p.dir, await project.listTree(p.dir));
  });

  // compilazione
  handle('compile:run', async (opts = {}) => {
    const p = requireProject();
    if (!p.mainFile) return { ok: false, error: 'Nessun file principale .tex nel progetto', diagnostics: [] };
    const tectonicPath = await tectonic.findTectonic({
      userDataDir: app.getPath('userData'),
      customPath: settings.tectonicPath,
    });
    if (!tectonicPath) return { ok: false, error: 'tectonic-missing', diagnostics: [] };
    const outDir = outDirFor(p.dir);
    fs.mkdirSync(outDir, { recursive: true });
    const res = await tectonic.compile({
      tectonicPath,
      projectDir: p.dir,
      mainFile: p.mainFile,
      outDir,
      incremental: !(opts && opts.clean),
      offline: settings.offlineCompile !== false,
      onOutput: (chunk) => send('compile:output', chunk),
      onPartial: async (r) => {
        const partial = await compileResult(p, r);
        if (current === p) send('compile:partial', { ...partial, dir: p.dir });
      },
    });
    if (res.cancelled) return { ok: false, cancelled: true, diagnostics: [] };
    return compileResult(p, res);
  });
  handle('compile:cancel', () => tectonic.cancelCompile());

  // Tectonic
  handle('tectonic:status', async () => ({
    path: await tectonic.findTectonic({ userDataDir: app.getPath('userData'), customPath: settings.tectonicPath }),
  }));
  handle('tectonic:download', () =>
    tectonic.downloadTectonic({
      userDataDir: app.getPath('userData'),
      onProgress: (p) => send('tectonic:progress', p),
    }),
  );
  handle('tectonic:chooseExe', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Seleziona l\'eseguibile di Tectonic',
      properties: ['openFile'],
      filters: process.platform === 'win32' ? [{ name: 'Eseguibili', extensions: ['exe'] }] : [],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    settings.tectonicPath = r.filePaths[0];
    saveSettings();
    return settings.tectonicPath;
  });

  // SyncTeX
  async function getSync() {
    if (!current || !lastSynctexPath || !fs.existsSync(lastSynctexPath)) return null;
    if (!syncCache || syncCache.path !== lastSynctexPath) {
      syncCache = { path: lastSynctexPath, data: await synctex.loadSynctex(lastSynctexPath, { baseDir: current.dir }) };
    }
    return syncCache.data;
  }
  handle('synctex:forward', async ({ file, line }) => {
    const data = await getSync();
    if (!data) return null;
    const abs = project.resolveSafe(current.dir, file);
    // forwardSearch guarda ±5 righe; per il preambolo o righe vuote proseguiamo in avanti.
    for (let l = line; l < line + 400; l += 11) {
      const r = synctex.forwardSearch(data, { file: abs, line: l });
      if (r) return r;
    }
    return null;
  });
  handle('synctex:inverse', async ({ page, x, y, word }) => {
    const data = await getSync();
    if (!data) return null;
    const r = synctex.inverseSearch(data, { page, x, y });
    if (!r || !r.file) return null;
    const relOf = (abs) => {
      const rel = project.toRel(current.dir, abs);
      return rel.startsWith('..') || path.isAbsolute(rel) ? null : rel;
    };
    // Affina con la parola cliccata, provando anche gli altri file/righe sulla stessa riga.
    if (word) {
      for (const c of [r, ...(r.alternatives || [])]) {
        const rel = relOf(c.file);
        if (!rel) continue;
        let lines;
        try { lines = (await project.readText(current.dir, rel)).split(/\r?\n/); } catch { continue; }
        const fine = synctex.refineWithWord(lines, c.line, word);
        if (fine.column) return { file: rel, line: fine.line, column: fine.column };
      }
    }
    const rel = relOf(r.file);
    return rel ? { file: rel, line: r.line, column: null } : null;
  });

  // esporta PDF: tutto (il file compilato), o solo le pagine già estratte dalla finestra { data, pages: '1-3, 5' }
  handle('pdf:export', async (extract) => {
    const p = requireProject();
    const base = path.basename(p.mainFile || 'documento.tex', '.tex');
    const src = path.join(outDirFor(p.dir), base + '.pdf');
    if (!fs.existsSync(src)) throw new Error('Nessun PDF compilato da esportare');
    let name = base;
    if (extract) {
      const pages = String(extract.pages);
      name += !/^[\d, -]{1,40}$/.test(pages) ? ' (estratto)' : ` (${/^\d+$/.test(pages) ? 'pagina' : 'pagine'} ${pages})`;
    }
    const r = await dialog.showSaveDialog(win, {
      title: 'Scarica PDF',
      defaultPath: path.join(p.dir, name + '.pdf'),
      filters: [{ name: 'PDF', extensions: ['pdf'] }],
    });
    if (r.canceled || !r.filePath) return null;
    if (extract) fs.writeFileSync(r.filePath, extract.data);
    else fs.copyFileSync(src, r.filePath);
    return r.filePath;
  });

  // mostra un file appena salvato in Esplora file; se intanto è stato spostato, apre la cartella
  handle('shell:showInFolder', async (file) => {
    if (fs.existsSync(file)) return shell.showItemInFolder(path.normalize(file));
    const error = await shell.openPath(path.dirname(file));
    if (error) throw new Error('La cartella non c\'è più: ' + path.dirname(file));
  });

  // ZIP
  handle('archive:export', async () => {
    const p = requireProject();
    const r = await dialog.showSaveDialog(win, {
      title: 'Esporta progetto (ZIP)',
      defaultPath: path.join(app.getPath('downloads'), p.name + '.zip'),
      filters: [{ name: 'Archivio ZIP', extensions: ['zip'] }],
    });
    if (r.canceled || !r.filePath) return null;
    await archive.exportZip(p.dir, r.filePath);
    return r.filePath;
  });
  handle('archive:import', async () => {
    const r = await dialog.showOpenDialog(win, {
      title: 'Importa progetto da ZIP',
      properties: ['openFile'],
      filters: [{ name: 'Archivio ZIP', extensions: ['zip'] }],
    });
    if (r.canceled || !r.filePaths[0]) return null;
    const zip = r.filePaths[0];
    const d = await dialog.showSaveDialog(win, {
      title: 'Cartella del nuovo progetto',
      buttonLabel: 'Crea progetto',
      defaultPath: path.join(app.getPath('documents'), 'Progetti LaTeX', path.basename(zip, '.zip')),
      properties: ['createDirectory'],
    });
    if (d.canceled || !d.filePath) return null;
    const dir = await archive.importZip(zip, d.filePath);
    return openProject(dir);
  });

  // gestione progetti (schermata iniziale)
  const forget = (dir) => {
    settings.recent = settings.recent.filter((d) => d !== dir);
    delete settings.projects[dir];
    if (settings.lastProject === dir) settings.lastProject = null;
    saveSettings();
    buildMenu();
  };
  const ensureNotOpen = (dir) => {
    if (current && path.resolve(current.dir) === path.resolve(dir)) throw new Error('Chiudi prima il progetto');
  };
  handle('projects:reveal', (dir) => shell.openPath(dir));
  handle('projects:forget', (dir) => forget(dir));
  handle('projects:rename', async (dir, newName) => {
    ensureNotOpen(dir);
    if (!newName || /[\\/:*?"<>|]/.test(newName)) throw new Error('Nome non valido');
    const dest = path.join(path.dirname(dir), newName);
    if (fs.existsSync(dest)) throw new Error(`Esiste già una cartella "${newName}"`);
    await fs.promises.rename(dir, dest);
    try {
      await moveHistory(dir, dest);
    } catch (e) {
      await fs.promises.rename(dest, dir);
      throw new Error(`Progetto non rinominato: la sua cronologia non si può spostare (${e.message})`);
    }
    openedDirs.delete(dir);
    settings.recent = settings.recent.map((d) => (d === dir ? dest : d));
    if (settings.projects[dir]) { settings.projects[dest] = settings.projects[dir]; delete settings.projects[dir]; }
    saveSettings();
    buildMenu();
    return dest;
  });
  handle('projects:duplicate', async (dir) => {
    let dest = dir + ' (copia)';
    for (let i = 2; fs.existsSync(dest); i++) dest = `${dir} (copia ${i})`;
    await fs.promises.cp(dir, dest, { recursive: true, filter: (src) => !/[\\/]\.git([\\/]|$)/.test(src) });
    settings.recent = [settings.recent[0], dest, ...settings.recent.slice(1)].filter(Boolean);
    settings.recent = [...new Set(settings.recent)].slice(0, 20);
    if (settings.projects[dir]) settings.projects[dest] = { ...settings.projects[dir] };
    saveSettings();
    buildMenu();
    return dest;
  });
  handle('projects:trash', async (dir) => {
    ensureNotOpen(dir);
    openedDirs.delete(dir);
    await shell.trashItem(dir);
    forget(dir);
  });

  // ricerca nel progetto
  const textFiles = async () =>
    project.flattenFiles(await project.listTree(requireProject().dir)).filter((f) => project.isTextFile(f));
  handle('search:run', async (opts) => search.searchProject(requireProject().dir, await textFiles(), opts));
  handle('search:replace', async (opts) => {
    const r = await search.replaceInProject(requireProject().dir, await textFiles(), opts);
    if (r.count) scheduleSnapshot();
    return r;
  });

  // cronologia
  const needHistory = () => {
    requireProject();
    if (!history) throw new Error('Cronologia non disponibile');
    return history;
  };
  handle('history:list', () => needHistory().list());
  handle('history:read', (id, rel) => needHistory().readFile(id, rel));
  handle('history:label', (id, label) => needHistory().setLabel(id, label));
  handle('history:snapshot', (label) => {
    if (!label) return snapshotNow();
    needHistory();
    return takeSnapshot({ label, auto: false }); // chiesta dall'utente: se non riesce deve saperlo
  });
  /** Salva lo stato attuale prima di riscrivere dei file: se non riesce, quello che si sta per sostituire andrebbe perso. */
  const protect = async (store, rels, notDone) => {
    try {
      if (store !== history) throw new Error('intanto è stato aperto un altro progetto');
      await takeSnapshot({ required: rels });
    } catch (e) {
      throw new Error(`${notDone}: la versione attuale non si può salvare nella cronologia (${e.message})`);
    }
  };
  const beforeRestore = (store, rels) => protect(store, rels, 'Non ho ripristinato niente');
  handle('history:protect', (rels) => protect(needHistory(), rels, 'Non ho cambiato niente'));
  // Rinomina di file, etichette e chiavi: corregge i punti che le usano, in più file insieme.
  handle('fs:linkSources', async (dir) => {
    if (requireProject().dir !== dir) throw new Error('Intanto è stato aperto un altro progetto');
    return project.readLinkSources(dir, await project.listTree(dir));
  });
  handle('fs:applyEdits', async (edits, dir) => {
    if (requireProject().dir !== dir) throw new Error('Intanto è stato aperto un altro progetto');
    await protect(needHistory(), [...new Set(edits.map((e) => e.file))], 'Collegamenti non aggiornati');
    const r = await applyEdits(dir, edits);
    if (r.count) scheduleSnapshot();
    return r;
  });
  handle('history:restoreFile', async (id, rel) => {
    const [store, { dir }] = [needHistory(), current];
    await beforeRestore(store, [rel]);
    await store.restoreFile(dir, id, rel);
  });
  handle('history:restoreAll', async (id) => {
    const [store, { dir }] = [needHistory(), current];
    await beforeRestore(store, await store.fileNames(id));
    return store.restoreAll(dir, id);
  });

  // Zotero
  const bibTarget = async () => {
    const p = requireProject();
    const bibs = project.flattenFiles(await project.listTree(p.dir)).filter((f) => /\.bib$/i.test(f));
    return bibs.includes('references.bib') ? 'references.bib' : bibs[0] || 'references.bib';
  };
  const mergeInto = async (rel, incoming) => {
    const p = requireProject();
    let existing = '';
    try {
      existing = await project.readText(p.dir, rel);
    } catch (e) {
      if (e.code !== 'ENOENT') throw e; // c'è ma non si legge: riscriverlo cancellerebbe le voci che contiene
    }
    const { text, added } = zotero.mergeBib(existing, incoming);
    if (added.length) await project.writeText(p.dir, rel, text);
    return added;
  };
  handle('zotero:status', () => zotero.status({ baseUrl: settings.zoteroUrl }));
  // Prima si aspetta Zotero (anche minuti), poi con merge si scrive nel .bib: solo allora l'editor smette di salvare.
  handle('zotero:pick', async () => {
    const r = await zotero.pickCitation({ baseUrl: settings.zoteroUrl });
    if (win) win.focus();
    return r;
  });
  handle('zotero:library', () => zotero.exportLibrary({ baseUrl: settings.zoteroUrl }));
  handle('zotero:merge', async (bib, dir) => {
    if (requireProject().dir !== dir) throw new Error('Intanto è stato aperto un altro progetto');
    const rel = await bibTarget();
    return { added: await mergeInto(rel, bib), bibFile: rel };
  });

  handle('doi:fetch', (doi, existingKeys) => fetchDoi(doi, { existingKeys }));

  // impostazioni
  handle('settings:get', () => {
    const { recent, projects, windowBounds, ...rest } = settings;
    return rest;
  });
  handle('settings:set', (partial) => {
    settings = { ...settings, ...partial };
    if (partial.theme) nativeTheme.themeSource = partial.theme;
    if (partial.spellLangs) applySpellLangs();
    saveSettings();
  });
  handle('app:version', () => app.getVersion());
  handle('app:checkUpdates', () => { updater.check({ manual: true }); });
  handle('shell:openExternal', (url) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
  });
  handle('window:toggleFullScreen', () => {
    if (win && !win.isDestroyed()) win.setFullScreen(!win.isFullScreen());
  });
}

function applySpellLangs() {
  try {
    const avail = session.defaultSession.availableSpellCheckerLanguages || [];
    const langs = (settings.spellLangs || []).filter((l) => !avail.length || avail.includes(l));
    // Su Windows si usa il correttore del sistema: le lingue vengono scelte da Windows.
    if (process.platform !== 'win32' && langs.length) session.defaultSession.setSpellCheckerLanguages(langs);
  } catch (e) {
    console.error('Correttore ortografico:', e);
  }
}

// ---------------------------------------------------------------- finestra
function createWindow() {
  const restored = restoreWindowState(
    settings.windowBounds,
    screen.getAllDisplays().map((d) => d.workArea),
    screen.getPrimaryDisplay().workArea,
  );
  nativeTheme.themeSource = settings.theme === 'dark' ? 'dark' : 'light';
  win = new BrowserWindow({
    ...restored.bounds,
    minWidth: 900,
    minHeight: 560,
    autoHideMenuBar: true,
    title: 'LaTeX Editor',
    backgroundColor: settings.theme === 'dark' ? '#1e2126' : '#f4f5f7',
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: false,
    },
  });
  const windowState = trackWindowState(win, restored);
  win.once('ready-to-show', () => {
    if (restored.maximized) win.maximize();
    win.show();
    windowState.opened();
  });
  win.on('enter-full-screen', () => send('window:fullscreen', true));
  win.on('leave-full-screen', () => send('window:fullscreen', false));
  // Prima di chiudere si aspetta che i file modificati siano scritti davvero sul disco.
  let closing = false;
  let canClose = false;
  win.on('close', (e) => {
    if (!canClose) {
      e.preventDefault();
      if (closing) return;
      closing = true;
      flushRenderer().then(async (unsaved) => {
        if (win.isDestroyed()) return;
        if (!unsaved || unsaved.length) {
          const { response } = await dialog.showMessageBox(win, {
            type: 'warning',
            title: 'Modifiche non salvate',
            message: 'Non è stato possibile salvare tutte le modifiche.',
            detail: unsaved ? unsaved.join('\n') : 'L\'editor non risponde.',
            buttons: ['Annulla', 'Chiudi senza salvare'],
            defaultId: 0,
            cancelId: 0,
          });
          if (response !== 1) return;
        }
        canClose = true;
        win.close();
      }).finally(() => { closing = false; });
      return;
    }
    settings.windowBounds = windowState.current();
    try { fs.writeFileSync(settingsPath, JSON.stringify(settings, null, 2)); } catch { /* ignore */ }
  });
  // Link esterni nel browser di sistema, mai nuove finestre Electron.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:\/\//.test(url)) shell.openExternal(url);
    return { action: 'deny' };
  });
  win.webContents.on('will-navigate', (e, url) => {
    if (!url.startsWith('app://')) e.preventDefault();
  });
  // Menu contestuale: suggerimenti ortografici + taglia/copia/incolla.
  win.webContents.on('context-menu', async (_e, params) => {
    const items = [];
    // Etichetta, chiave o file sotto il mouse nell'editor (null altrove).
    const symbol = params.isEditable
      ? await win.webContents.executeJavaScript(`window.__symbolAt?.(${params.x}, ${params.y}) ?? null`).catch(() => null) : null;
    if (symbol?.canGo) items.push({ label: 'Vai alla definizione', click: () => send('menu', { action: 'go-to-definition', pos: symbol.pos }) });
    if (symbol?.canRename) items.push({ label: `Rinomina «${symbol.name}»…`, click: () => send('menu', { action: 'rename-symbol', pos: symbol.pos }) });
    if (items.length) items.push({ type: 'separator' });
    if (params.misspelledWord) {
      for (const s of params.dictionarySuggestions.slice(0, 6)) {
        items.push({ label: s, click: () => win.webContents.replaceMisspelling(s) });
      }
      if (!params.dictionarySuggestions.length) items.push({ label: 'Nessun suggerimento', enabled: false });
      items.push(
        { label: 'Aggiungi al dizionario', click: () => win.webContents.session.addWordToSpellCheckerDictionary(params.misspelledWord) },
        { type: 'separator' },
      );
    }
    const f = params.editFlags;
    if (params.isEditable) items.push({ label: 'Taglia', role: 'cut', enabled: f.canCut });
    if (params.isEditable || params.selectionText) items.push({ label: 'Copia', role: 'copy', enabled: f.canCopy });
    if (params.isEditable) items.push({ label: 'Incolla', role: 'paste', enabled: f.canPaste }, { label: 'Seleziona tutto', role: 'selectAll' });
    if (items.length) Menu.buildFromTemplate(items).popup({ window: win });
  });
  win.loadURL('app://bundle/src/renderer/index.html');
}

app.whenReady().then(() => {
  if (!isFirstInstance) return;
  loadSettings();
  protocol.handle('app', (req) => {
    const url = new URL(req.url);
    const rel = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    const abs = path.resolve(APP_ROOT, rel);
    if (!abs.startsWith(APP_ROOT + path.sep)) return new Response('Forbidden', { status: 403 });
    return net.fetch(pathToFileURL(abs).toString());
  });
  registerIpc();
  applySpellLangs();
  buildMenu();
  createWindow();
  updater.start();
});

app.on('window-all-closed', () => {
  tectonic.cancelCompile();
  app.quit();
});
