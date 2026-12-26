'use strict';
// Tectonic discovery, download and compilation (Node built-ins only).
const https = require('https');
const fs = require('fs');
const path = require('path');
const { spawn, execFile } = require('child_process');
const { needsBiber } = require('./biber');

const IS_WIN = process.platform === 'win32';
const EXE_NAME = IS_WIN ? 'tectonic.exe' : 'tectonic';
const UA = 'latex-editor';

function exists(p) {
  try { return !!p && fs.statSync(p).isFile(); } catch { return false; }
}

// ---------------------------------------------------------------- find

function lookupInPath() {
  return new Promise((resolve) => {
    const cmd = IS_WIN ? 'where.exe' : 'which';
    execFile(cmd, ['tectonic'], { windowsHide: true }, (err, stdout) => {
      if (err) return resolve(null);
      const first = String(stdout).split(/\r?\n/).map((s) => s.trim()).find((s) => s && exists(s));
      resolve(first || null);
    });
  });
}

async function findTectonic({ userDataDir, customPath } = {}) {
  if (customPath && exists(customPath)) return customPath;
  const fromPath = await lookupInPath();
  if (fromPath) return fromPath;
  if (userDataDir) {
    const local = path.join(userDataDir, 'bin', EXE_NAME);
    if (exists(local)) return local;
  }
  return null;
}

// ------------------------------------------------------------ download

// Release asset name suffix for the given platform/arch.
function _assetSuffix(platform = process.platform, arch = process.arch) {
  if (platform === 'win32') return 'x86_64-pc-windows-msvc.zip';
  if (platform === 'darwin') {
    return arch === 'arm64' ? 'aarch64-apple-darwin.tar.gz' : 'x86_64-apple-darwin.tar.gz';
  }
  if (platform === 'linux') {
    return arch === 'arm64' ? 'aarch64-unknown-linux-musl.tar.gz' : 'x86_64-unknown-linux-gnu.tar.gz';
  }
  throw new Error('Piattaforma non supportata: ' + platform + '/' + arch);
}

function httpsGet(url, headers, redirectsLeft = 8) {
  return new Promise((resolve, reject) => {
    const req = https.get(url, { headers: Object.assign({ 'User-Agent': UA }, headers) }, (res) => {
      const code = res.statusCode || 0;
      if (code >= 300 && code < 400 && res.headers.location) {
        res.resume();
        if (redirectsLeft <= 0) return reject(new Error('Troppi reindirizzamenti'));
        const next = new URL(res.headers.location, url).toString();
        return resolve(httpsGet(next, headers, redirectsLeft - 1));
      }
      if (code !== 200) {
        res.resume();
        return reject(new Error('Richiesta HTTP fallita (' + code + ') per ' + url));
      }
      resolve(res);
    });
    req.on('error', reject);
    req.setTimeout(30000, () => req.destroy(new Error('Timeout di rete')));
  });
}

async function httpsJson(url) {
  const res = await httpsGet(url, { Accept: 'application/vnd.github+json' });
  const chunks = [];
  for await (const c of res) chunks.push(c);
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

function downloadToFile(url, dest, onProgress) {
  return new Promise((resolve, reject) => {
    httpsGet(url, { Accept: 'application/octet-stream' }).then((res) => {
      const total = parseInt(res.headers['content-length'] || '0', 10) || 0;
      let received = 0;
      const out = fs.createWriteStream(dest);
      res.on('data', (chunk) => {
        received += chunk.length;
        if (onProgress) onProgress({ phase: 'download', received, total });
      });
      res.on('error', reject);
      out.on('error', reject);
      out.on('finish', () => resolve());
      res.pipe(out);
    }, reject);
  });
}

function tarCommand() {
  if (IS_WIN) {
    // Use the Windows bsdtar (handles .zip); a GNU tar from PATH would not.
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (exists(sys)) return sys;
  }
  return 'tar';
}

function extractArchive(archive, destDir) {
  return new Promise((resolve, reject) => {
    execFile(tarCommand(), ['-xf', archive, '-C', destDir], { windowsHide: true }, (err, _o, stderr) => {
      if (err) reject(new Error('Estrazione fallita: ' + (String(stderr).trim() || err.message)));
      else resolve();
    });
  });
}

function findFileRecursive(dir, name, depth = 3) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { return null; }
  for (const e of entries) {
    if (e.isFile() && e.name === name) return path.join(dir, e.name);
  }
  if (depth > 0) {
    for (const e of entries) {
      if (e.isDirectory()) {
        const r = findFileRecursive(path.join(dir, e.name), name, depth - 1);
        if (r) return r;
      }
    }
  }
  return null;
}

async function downloadTectonic({ userDataDir, onProgress } = {}) {
  if (!userDataDir) throw new Error('userDataDir mancante');
  const binDir = path.join(userDataDir, 'bin');
  fs.mkdirSync(binDir, { recursive: true });

  const suffix = _assetSuffix();
  const release = await httpsJson('https://api.github.com/repos/tectonic-typesetting/tectonic/releases/latest');
  const assets = Array.isArray(release.assets) ? release.assets : [];
  const asset = assets.find((a) => a.name && a.name.endsWith(suffix));
  if (!asset) throw new Error('Nessun pacchetto Tectonic disponibile per questa piattaforma (' + suffix + ')');

  const archive = path.join(binDir, asset.name);
  try {
    await downloadToFile(asset.browser_download_url, archive, onProgress);
    if (onProgress) onProgress({ phase: 'extract', received: 0, total: 1 });
    await extractArchive(archive, binDir);
    if (onProgress) onProgress({ phase: 'extract', received: 1, total: 1 });
  } finally {
    try { fs.unlinkSync(archive); } catch { /* ignore */ }
  }

  let exe = path.join(binDir, EXE_NAME);
  if (!exists(exe)) {
    const found = findFileRecursive(binDir, EXE_NAME);
    if (!found) throw new Error('Eseguibile Tectonic non trovato dopo l\'estrazione');
    exe = found;
  }
  if (!IS_WIN) { try { fs.chmodSync(exe, 0o755); } catch { /* ignore */ } }
  return exe;
}

// ------------------------------------------------------------- compile

let current = null; // { child, cancelled }

function killTree(child) {
  if (!child || child.exitCode !== null) return;
  try {
    if (IS_WIN && child.pid) {
      spawn('taskkill', ['/pid', String(child.pid), '/T', '/F'], { windowsHide: true, stdio: 'ignore' });
    } else {
      child.kill('SIGKILL');
    }
  } catch { /* ignore */ }
}

function cancelCompile() {
  if (!current) return false;
  current.cancelled = true;
  killTree(current.child);
  return true;
}

function freshFile(p, startMs) {
  try {
    const st = fs.statSync(p);
    return st.isFile() && st.mtimeMs >= startMs - 500;
  } catch { return false; }
}

// ------------------------------------------------------------- compilazione incrementale
//
// Tectonic riparte da zero a ogni compilazione: senza i file ausiliari (.aux, .bbl, .toc…)
// della volta precedente servono 3 passate per risolvere riferimenti e citazioni.
// Qui conserviamo gli ausiliari (--keep-intermediates), li copiamo in PREV_DIR e li
// rendiamo visibili a Tectonic con `-Z search-path`: basta allora 1 passata
// (--reruns 0). Se dopo la passata gli ausiliari sono cambiati (nuovo \label o \cite)
// si ripete, come fa latexmk, finché non si stabilizzano.
// Con --only-cached Tectonic non controlla la rete; se manca un pacchetto si riprova online.
//
// Con biblatex Tectonic lancia biber dopo la prima passata: con --reruns 0 il .bbl nuovo si legge
// solo alla passata dopo, che parte perché è cambiato. Una citazione nuova ne chiede 3 (il .bbl,
// poi l'.aux che lo descrive, poi la conferma); una modifica al testo sempre 1.

const PREV_DIR = '.prev';
const MAX_INCREMENTAL_RUNS = 4;
// Se la prima passata dura meno, tanto vale aspettare le altre invece di mostrare il PDF due volte.
const PARTIAL_MIN_MS = 3000;
const OUTPUT_EXTS = new Set(['.pdf', '.log', '.blg', '.xdv']);

/** File di servizio di biblatex che LaTeX scrive e non rilegge: .bcf per biber, .run.xml per chi compila.
 *  Il secondo cambia ancora quando il PDF è già giusto: confrontarlo costerebbe una passata in più. */
const WRITE_ONLY = /\.(?:bcf|run\.xml)$/i;

/** Elenca (relativi) gli ausiliari presenti in dir, escluse le uscite e PREV_DIR. */
function listAux(dir) {
  const out = [];
  const walk = (d, rel) => {
    let entries;
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of entries) {
      const r = rel ? rel + '/' + e.name : e.name;
      if (e.isDirectory()) { if (r !== PREV_DIR) walk(path.join(d, e.name), r); continue; }
      if (!e.isFile()) continue;
      if (r.endsWith('.synctex.gz') || OUTPUT_EXTS.has(path.extname(r).toLowerCase())) continue;
      out.push(r);
    }
  };
  walk(dir, '');
  // Con biber Tectonic copia fra gli ausiliari anche i .bib del progetto: tenerli in PREV_DIR
  // farebbe trovare la copia vecchia di un .bib rinominato o cancellato.
  const biber = out.some((f) => /\.bcf$/i.test(f));
  return out.filter((f) => !WRITE_ONLY.test(f) && !(biber && /\.bib$/i.test(f))).sort();
}

function readOrNull(p) { try { return fs.readFileSync(p); } catch { return null; } }

/** true se gli ausiliari in absOut differiscono da quelli in PREV_DIR. */
function auxChanged(absOut) {
  const prev = path.join(absOut, PREV_DIR);
  const a = listAux(absOut);
  const b = listAux(prev);
  if (a.length !== b.length || a.some((f, i) => f !== b[i])) return true;
  return a.some((f) => {
    const x = readOrNull(path.join(absOut, f));
    const y = readOrNull(path.join(prev, f));
    return !x || !y || !x.equals(y);
  });
}

/** Copia gli ausiliari di absOut in PREV_DIR (sostituendo il contenuto precedente). */
function savePrev(absOut) {
  const prev = path.join(absOut, PREV_DIR);
  fs.rmSync(prev, { recursive: true, force: true });
  for (const f of listAux(absOut)) {
    const dst = path.join(prev, f);
    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(path.join(absOut, f), dst);
  }
}

function clearPrev(absOut) {
  fs.rmSync(path.join(absOut, PREV_DIR), { recursive: true, force: true });
}

function hasPrev(absOut, base) {
  return fs.existsSync(path.join(absOut, PREV_DIR, base + '.aux'));
}

/** Pacchetto/file non presente nella cache locale (solo con --only-cached).
 *  Se manca un font PostScript se ne accorge solo xdvipdfmx: 'Cannot proceed without .vf or "physical" font'.
 *  Con la cache vuota (primo avvio) manca persino il formato: "failed to open input file "tectonic-format-latex.tex"". */
function missingFile(text) {
  return /File `[^']+' not found|not loadable: Metric \(TFM\) file|font not found|not found in (?:the )?(?:local )?cache|cannot be found in the bundle|couldn't find|could not find|no such file|failed to open input file|without \.vf or "physical" font/i.test(text);
}

/** Solo le righe d'errore: il primo "! …" del log (con la riga successiva, che TeX va a capo a 79) e gli "error:"/"caused by:" di Tectonic. */
function errorLines(log, stderr) {
  const m = /^! .*(?:\n.*)?/m.exec(log || '');
  const errs = String(stderr || '').split(/\r?\n/).filter((l) => /^(?:error|caused by):/.test(l));
  return [m ? m[0] : '', ...errs].join('\n');
}

/** L'errore nasce leggendo un ausiliario vecchio? (contesto l.N su \begin{document}, \tableofcontents…) */
function auxSuspect(log) {
  const m = /^! [\s\S]*?^l\.\d+ (.*)\n(.*)/m.exec(log || '');
  if (!m) return false;
  const ctx = m[1] + m[2];
  return /\\(?:begin\s*\{document\}|end\s*\{document\}|tableofcontents|listof\w+|bibliography\b|printbibliography|maketitle|include\s*\{|@writefile|newlabel|bibcite|bibstyle|bibdata|citation|@input|gdef|providecommand|abx@)/.test(ctx);
}

/** Una singola esecuzione di Tectonic. */
function runTectonic({ tectonicPath, projectDir, args, state, onOutput }) {
  return new Promise((resolve) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const done = (exitCode, spawnError) => {
      if (settled) return;
      settled = true;
      if (spawnError) stderr += (stderr ? '\n' : '') + spawnError.message;
      resolve({ exitCode: exitCode === undefined ? null : exitCode, stdout, stderr });
    };
    let child;
    try {
      child = spawn(tectonicPath, args, { cwd: projectDir, windowsHide: true });
    } catch (e) {
      return done(null, e);
    }
    state.child = child;
    child.stdout.setEncoding('utf8');
    child.stderr.setEncoding('utf8');
    child.stdout.on('data', (d) => { stdout += d; if (onOutput) onOutput(d); });
    child.stderr.on('data', (d) => { stderr += d; if (onOutput) onOutput(d); });
    child.on('error', (e) => done(null, e));
    child.on('close', (code) => done(code));
  });
}

/**
 * @param {(r: object) => Promise<void>} [o.onPartial] chiamata dopo la prima passata, se ne servono
 *   altre e quella è durata almeno partialMinMs: il PDF è già leggibile, ma indice e riferimenti
 *   possono avere numeri vecchi. La passata dopo parte solo quando ha finito (riscrive gli stessi file).
 * Se la compilazione fallisce perché biber manca o è della versione sbagliata, il risultato ha
 *   needsBiber: { reason: 'missing' | 'mismatch', version }.
 */
async function compile({ tectonicPath, projectDir, mainFile, outDir, onOutput, onPartial, partialMinMs = PARTIAL_MIN_MS, incremental = true, offline = true }) {
  if (current) cancelCompile();
  const state = { child: null, cancelled: false };
  current = state;

  const absOut = path.resolve(projectDir, outDir);
  try { fs.mkdirSync(absOut, { recursive: true }); } catch { /* segnalato da tectonic */ }

  const base = path.basename(mainFile, path.extname(mainFile));
  const pdf = path.join(absOut, base + '.pdf');
  const syn = path.join(absOut, base + '.synctex.gz');
  const log = path.join(absOut, base + '.log');
  const prevDir = path.join(absOut, PREV_DIR);
  const startMs = Date.now();

  let stdout = '';
  let stderr = '';
  let runs = 0;
  let mode = 'full';
  let useCache = offline;
  let last = { exitCode: null };

  const once = async (incr) => {
    const args = [mainFile, '--synctex', '--keep-logs', '--keep-intermediates', '--outdir', absOut, '--chatter', 'default'];
    if (incr) args.push('--reruns', '0', '-Z', 'search-path=' + prevDir);
    if (useCache) args.push('--only-cached');
    const runStart = Date.now();
    const r = await runTectonic({ tectonicPath, projectDir, args, state, onOutput });
    runs++;
    stdout += r.stdout;
    stderr += (stderr && r.stderr ? '\n' : '') + r.stderr;
    const logText = freshFile(log, runStart) ? fs.readFileSync(log, 'utf8') : '';
    r.ok = r.exitCode === 0 && freshFile(pdf, runStart);
    r.logText = logText;
    r.needsBiber = r.ok ? null : needsBiber({ stderr: r.stderr, log: logText });
    return r;
  };

  const result = () => {
    const pdfPath = last.ok && freshFile(pdf, startMs) ? pdf : null;
    return {
      ok: !!last.ok && !state.cancelled && !!pdfPath,
      exitCode: last.exitCode,
      pdfPath,
      synctexPath: pdfPath && freshFile(syn, startMs) ? syn : null,
      logPath: fs.existsSync(log) ? log : null,
      stdout,
      stderr,
      durationMs: Date.now() - startMs,
      cancelled: state.cancelled,
      runs,
      mode,
      needsBiber: last.needsBiber || null,
    };
  };

  try {
    let incr = incremental && hasPrev(absOut, base);
    mode = incr ? 'incremental' : 'full';
    for (;;) {
      last = await once(incr);
      if (state.cancelled) break;
      if (last.ok || last.needsBiber) break;
      // pacchetto non ancora scaricato: riprova online (lo scarica)
      if (useCache && missingFile(errorLines(last.logText, last.stderr))) { useCache = false; continue; }
      // ausiliari vecchi incompatibili: riprova da zero
      if (incr && auxSuspect(last.logText)) { clearPrev(absOut); incr = false; mode = 'full'; continue; }
      break;
    }
    if (last.ok && !state.cancelled) {
      // ripeti finché gli ausiliari non si stabilizzano (solo in modalità incrementale)
      while (incr && runs < MAX_INCREMENTAL_RUNS && auxChanged(absOut)) {
        savePrev(absOut);
        if (onPartial && runs === 1 && Date.now() - startMs >= partialMinMs) {
          try { await onPartial(result()); } catch (e) { console.error('PDF provvisorio:', e); }
          if (state.cancelled) break;
        }
        const r = await once(true);
        if (state.cancelled || !r.ok) { last = r.ok ? last : r; break; }
        last = r;
      }
      if (last.ok && incremental) savePrev(absOut);
    }
  } finally {
    if (current === state) current = null;
  }

  return result();
}

module.exports = { findTectonic, downloadTectonic, compile, cancelCompile, _assetSuffix, _auxSuspect: auxSuspect, _missingFile: missingFile, _errorLines: errorLines };
