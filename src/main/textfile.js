'use strict';
// Lettura e scrittura dei file di testo senza rovinarli: si conservano codifica
// (UTF-8, UTF-16, Windows-1252/Latin-1), BOM e fine riga (CRLF o LF) del file su disco.
const fs = require('fs');
const path = require('path');

const fsp = fs.promises;
const BOM = '\uFEFF';

const utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true });
const cp1252 = new TextDecoder('windows-1252');

// Carattere → byte di Windows-1252 (la tabella inversa del decoder).
const CP1252_BYTES = new Map();
for (let b = 0; b < 256; b++) CP1252_BYTES.set(cp1252.decode(Uint8Array.of(b)), b);

/** Buffer → { text, encoding, bom }; text è senza BOM e con i fine riga originali. */
function decode(buf) {
  let encoding = 'utf8';
  let text;
  if (buf.length >= 2 && buf.length % 2 === 0 && buf[0] === 0xff && buf[1] === 0xfe) {
    encoding = 'utf16le';
    text = buf.toString('utf16le');
  } else if (buf.length >= 2 && buf.length % 2 === 0 && buf[0] === 0xfe && buf[1] === 0xff) {
    encoding = 'utf16be';
    text = Buffer.from(buf).swap16().toString('utf16le');
  } else {
    try {
      text = utf8.decode(buf);
    } catch {
      encoding = 'windows-1252';
      text = cp1252.decode(buf);
    }
  }
  const bom = encoding !== 'windows-1252' && text.startsWith(BOM);
  return { text: bom ? text.slice(1) : text, encoding, bom };
}

/** Testo → Buffer nella codifica indicata. Se un carattere non ci sta (es. → in Windows-1252) si passa a UTF-8. */
function encode(text, { encoding = 'utf8', bom = false } = {}) {
  if (encoding === 'windows-1252') {
    const out = Buffer.alloc(text.length);
    for (let i = 0; i < text.length; i++) {
      const b = CP1252_BYTES.get(text[i]);
      if (b === undefined) return Buffer.from(text, 'utf8');
      out[i] = b;
    }
    return out;
  }
  const full = bom ? BOM + text : text;
  if (encoding === 'utf16le') return Buffer.from(full, 'utf16le');
  if (encoding === 'utf16be') return Buffer.from(full, 'utf16le').swap16();
  return Buffer.from(full, 'utf8');
}

const toLF = (text) => text.replace(/\r\n?/g, '\n');

/** Il fine riga più usato nel testo. */
function dominantEol(text) {
  const crlf = (text.match(/\r\n/g) || []).length;
  const lf = (text.match(/\n/g) || []).length - crlf;
  return crlf > lf ? '\r\n' : '\n';
}

let tmpCount = 0;

/**
 * Scrive il file intero o niente: prima un file temporaneo nella stessa cartella, poi lo scambio.
 * Il nome inizia con un punto, così l'albero e il controllo delle modifiche lo ignorano.
 */
async function writeAtomic(abs, data) {
  // Un collegamento simbolico va seguito, non sostituito con un file.
  const target = await fsp.realpath(abs).catch(() => abs);
  const tmp = path.join(path.dirname(target), `.${path.basename(target)}.${process.pid}.${++tmpCount}.tmp`);
  try {
    const st = await fsp.stat(target).catch(() => null);
    await fsp.writeFile(tmp, data, st ? { mode: st.mode } : undefined);
    await fsp.rename(tmp, target);
  } catch (e) {
    await fsp.rm(tmp, { force: true }).catch(() => {});
    // Scambio impossibile (file tenuto aperto da un altro programma, permessi…): scrittura diretta.
    // Con altri errori (es. disco pieno) no: troncherebbe il file che c'è già.
    if (!['EPERM', 'EACCES', 'EBUSY', 'EEXIST', 'ENAMETOOLONG'].includes(e.code)) throw e;
    await fsp.writeFile(target, data);
  }
}

/** Legge un file di testo: { text, encoding }, con i fine riga sempre \n (come nell'editor). */
async function readTextFile(abs) {
  const { text, encoding } = decode(await fsp.readFile(abs));
  return { text: toLF(text), encoding };
}

/** Scrive text (con \n) conservando codifica, BOM e fine riga del file che c'è già. */
async function writeTextFile(abs, text) {
  let format = {};
  let eol = '\n';
  try {
    const old = decode(await fsp.readFile(abs));
    format = old;
    eol = dominantEol(old.text);
  } catch (e) {
    if (e.code !== 'ENOENT') throw e;
  }
  const lf = toLF(text);
  await writeAtomic(abs, encode(eol === '\n' ? lf : lf.replace(/\n/g, eol), format));
}

module.exports = { decode, encode, readTextFile, writeTextFile, writeAtomic };
