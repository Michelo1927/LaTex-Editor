// Esportazione/importazione ZIP dei progetti con il tar.exe di sistema (bsdtar, che su
// Windows legge e scrive anche gli zip). Nessuna dipendenza npm.
const { execFile } = require('child_process');
const fs = require('fs');
const path = require('path');

function tarExe() {
  if (process.platform === 'win32') {
    const sys = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'tar.exe');
    if (fs.existsSync(sys)) return sys;
  }
  return 'tar';
}

function run(args, cwd) {
  return new Promise((resolve, reject) => {
    execFile(tarExe(), args, { cwd, windowsHide: true, maxBuffer: 16 * 1024 * 1024 }, (err, _out, stderr) => {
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
  // --format zip esplicito: -a sceglierebbe il formato dall'estensione, ma così è certo.
  await run(['--format', 'zip', '-c', '-f', zipPath, ...entries], projectDir);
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
  await run(['-x', '-f', zipPath, '-C', destDir], destDir);
  const visible = fs.readdirSync(destDir).filter((n) => !n.startsWith('.') && n !== '__MACOSX');
  if (visible.length === 1 && fs.statSync(path.join(destDir, visible[0])).isDirectory()) {
    return path.join(destDir, visible[0]);
  }
  return destDir;
}

module.exports = { exportZip, importZip, tarExe };
