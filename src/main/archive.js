// Esportazione/importazione ZIP dei progetti con strumenti di sistema, senza dipendenze npm.
// - Windows e macOS: il tar di sistema è bsdtar, che legge e scrive anche gli zip.
// - Linux: il tar di sistema è GNU tar, che gli zip non li gestisce; si usa bsdtar se
//   installato (pacchetto libarchive-tools), altrimenti i comandi zip/unzip.
const { execFile, execFileSync } = require('child_process');
const fs = require('fs');
const path = require('path');

function tarExe() {
  if (process.platform === 'win32') {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(sys)) return sys;
  }
  return 'tar';
}

function hasCommand(cmd) {
  try {
    execFileSync(process.platform === 'win32' ? 'where.exe' : 'which', [cmd], { stdio: 'ignore', windowsHide: true });
    return true;
  } catch {
    return false;
  }
}

let cachedTool = null;
/** 'tar' (bsdtar, gestisce gli zip) oppure 'zip' (comandi zip/unzip). */
function zipTool() {
  if (cachedTool) return cachedTool;
  if (process.platform !== 'linux') cachedTool = { kind: 'tar', exe: tarExe() };
  else if (hasCommand('bsdtar')) cachedTool = { kind: 'tar', exe: 'bsdtar' };
  else if (hasCommand('zip') && hasCommand('unzip')) cachedTool = { kind: 'zip' };
  else throw new Error('Per importare/esportare zip installa bsdtar (pacchetto libarchive-tools) oppure zip e unzip');
  return cachedTool;
}

function run(exe, args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(exe, args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
      if (err) reject(new Error((stderr || err.message).trim()));
      else resolve();
    });
  });
}

/** Crea uno zip con il contenuto del progetto (esclusi .git e node_modules). */
async function exportZip(projectDir, zipPath) {
  if (fs.existsSync(zipPath)) fs.unlinkSync(zipPath);
  const entries = fs.readdirSync(projectDir).filter((n) => n !== '.git' && n !== 'node_modules');
  if (!entries.length) throw new Error('Il progetto è vuoto');
  const tool = zipTool();
  if (tool.kind === 'tar') {
    // --format zip esplicito: -a sceglierebbe il formato dall'estensione, ma così è certo.
    await run(tool.exe, ['--format', 'zip', '-c', '-f', zipPath, ...entries], projectDir);
  } else {
    await run('zip', ['-r', '-q', zipPath, ...entries], projectDir);
  }
  return zipPath;
}

/**
 * Estrae uno zip in una nuova cartella. Se lo zip contiene una sola cartella radice,
 * restituisce quella come cartella del progetto (caso tipico degli zip di Overleaf/GitHub).
 */
async function importZip(zipPath, destDir) {
  if (fs.existsSync(destDir) && fs.readdirSync(destDir).length) {
    throw new Error('La cartella di destinazione esiste già e non è vuota');
  }
  fs.mkdirSync(destDir, { recursive: true });
  const tool = zipTool();
  if (tool.kind === 'tar') await run(tool.exe, ['-x', '-f', zipPath, '-C', destDir], destDir);
  else await run('unzip', ['-q', zipPath, '-d', destDir], destDir);
  const visible = fs.readdirSync(destDir).filter((n) => !n.startsWith('.') && n !== '__MACOSX');
  if (visible.length === 1 && fs.statSync(path.join(destDir, visible[0])).isDirectory()) {
    return path.join(destDir, visible[0]);
  }
  return destDir;
}

module.exports = { exportZip, importZip, tarExe };
