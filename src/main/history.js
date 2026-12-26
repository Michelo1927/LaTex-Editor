'use strict';
// Project version history: content-addressed gzip blobs + index.json.
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const zlib = require('zlib');
const { decode, writeAtomic } = require('./textfile');

const MAX_FILE_SIZE = 5 * 1024 * 1024;
const MAX_AUTO = 300;

function sha1(buf) {
  return crypto.createHash('sha1').update(buf).digest('hex');
}

function sameFiles(a, b) {
  const ka = Object.keys(a);
  if (ka.length !== Object.keys(b).length) return false;
  return ka.every((k) => b[k] === a[k]);
}

function computeChanged(files, prevFiles) {
  const changed = { added: [], modified: [], removed: [] };
  const prev = prevFiles || {};
  for (const rel of Object.keys(files).sort()) {
    if (!(rel in prev)) changed.added.push(rel);
    else if (prev[rel] !== files[rel]) changed.modified.push(rel);
  }
  for (const rel of Object.keys(prev).sort()) {
    if (!(rel in files)) changed.removed.push(rel);
  }
  return changed;
}

// Resolve rel inside projectDir; throws if it escapes.
function safeJoin(projectDir, rel) {
  const root = path.resolve(projectDir);
  const full = path.resolve(root, rel);
  if (full !== root && !full.startsWith(root + path.sep)) {
    throw new Error('Percorso non valido: ' + rel);
  }
  if (full === root) throw new Error('Percorso non valido: ' + rel);
  return full;
}

function createHistory({ storeDir }) {
  const blobDir = path.join(storeDir, 'blobs');
  const indexPath = path.join(storeDir, 'index.json');
  const prevPath = path.join(storeDir, 'index.prec.json'); // l'indice di prima, se quello attuale si rovina
  const DAMAGED = /^index\.rovinato-\d+\.json$/;
  let queue = Promise.resolve();

  function serialize(fn) {
    const run = queue.then(fn, fn);
    queue = run.catch(() => {});
    return run;
  }

  // Parsed index (oldest version first), null if missing, undefined if damaged. A file that is there but can't be
  // read throws: treating it as empty would then overwrite every version it lists.
  async function parseIndex(file) {
    let text;
    try {
      text = await fs.promises.readFile(file, 'utf8');
    } catch (e) {
      if (e.code === 'ENOENT') return null;
      throw e;
    }
    try {
      const data = JSON.parse(text);
      if (Array.isArray(data?.versions)) return data;
    } catch (e) { /* damaged */ }
    return undefined;
  }

  async function loadIndex() {
    const index = await parseIndex(indexPath);
    if (index) return index;
    // Damaged: keep it aside (prune then leaves the contents alone) and go on from the previous one.
    if (index === undefined) await fs.promises.rename(indexPath, path.join(storeDir, `index.rovinato-${Date.now()}.json`));
    return (await parseIndex(prevPath)) || { versions: [] };
  }

  async function saveIndex(index) {
    await fs.promises.mkdir(storeDir, { recursive: true });
    await fs.promises.copyFile(indexPath, prevPath).catch(() => {}); // the first time there is none
    const tmp = indexPath + '.' + process.pid + '.' + Date.now() + '.tmp';
    await fs.promises.writeFile(tmp, JSON.stringify(index));
    await fs.promises.rename(tmp, indexPath);
  }

  async function readBlob(hash) {
    try {
      return zlib.gunzipSync(await fs.promises.readFile(path.join(blobDir, hash)));
    } catch (e) {
      return null;
    }
  }

  async function storeBlob(hash, buf) {
    const p = path.join(blobDir, hash);
    try {
      await fs.promises.access(p);
      return;
    } catch (e) { /* not stored yet */ }
    await fs.promises.mkdir(blobDir, { recursive: true });
    const tmp = p + '.' + process.pid + '.tmp';
    await fs.promises.writeFile(tmp, zlib.gzipSync(buf));
    await fs.promises.rename(tmp, p);
  }

  async function prune(index) {
    const autos = index.versions.filter((v) => v.auto && !v.label);
    if (autos.length > MAX_AUTO) {
      const drop = new Set(autos.slice(0, autos.length - MAX_AUTO).map((v) => v.id));
      index.versions = index.versions.filter((v) => !drop.has(v.id));
      await saveIndex(index);
      await gc(index);
    }
  }

  async function gc(index) {
    if ((await fs.promises.readdir(storeDir)).some((n) => DAMAGED.test(n))) return; // it may list other contents
    const used = new Set();
    for (const v of index.versions) for (const h of Object.values(v.files)) used.add(h);
    let names = [];
    try { names = await fs.promises.readdir(blobDir); } catch (e) { return; }
    for (const n of names) {
      if (/^[0-9a-f]{40}$/.test(n) && !used.has(n)) {
        await fs.promises.unlink(path.join(blobDir, n)).catch(() => {});
      }
    }
  }

  function makeId(index) {
    let id;
    do {
      id = Date.now().toString(36) + crypto.randomBytes(3).toString('hex');
    } while (index.versions.some((v) => v.id === id));
    return id;
  }

  // required: files about to be overwritten. If one can't be stored the snapshot fails instead of skipping it.
  // The other ones are skipped and listed in skipped: { tooBig, unreadable }.
  function snapshot(projectDir, relFiles, { label = null, auto = true, required = [] } = {}) {
    return serialize(async () => {
      const index = await loadIndex();
      const files = {};
      const blobs = new Map();
      const needed = new Set(required);
      const skipped = { tooBig: [], unreadable: [] };
      for (const rel of new Set([...(relFiles || []), ...needed])) {
        let buf;
        try {
          const full = safeJoin(projectDir, rel);
          const st = await fs.promises.stat(full);
          if (st.size > MAX_FILE_SIZE && needed.has(rel)) throw new Error(`${rel} è troppo grande`);
          if (!st.isFile()) continue;
          if (st.size > MAX_FILE_SIZE) { skipped.tooBig.push(rel); continue; }
          buf = await fs.promises.readFile(full);
        } catch (e) {
          if (e.code === 'ENOENT') continue;
          if (needed.has(rel)) throw e;
          skipped.unreadable.push(rel);
          continue;
        }
        const hash = sha1(buf);
        files[rel.replace(/\\/g, '/')] = hash;
        blobs.set(hash, buf);
      }
      const last = index.versions[index.versions.length - 1];
      if (last && sameFiles(last.files, files) && !label) return null;
      for (const [hash, buf] of blobs) await storeBlob(hash, buf);
      const version = { id: makeId(index), time: Date.now(), label: label || null, auto: !!auto, files };
      index.versions.push(version);
      await saveIndex(index);
      await prune(index);
      return { ...version, changed: computeChanged(files, last && last.files), skipped };
    });
  }

  function list() {
    return serialize(async () => {
      const index = await loadIndex();
      const out = index.versions.map((v, i) => ({
        ...v,
        changed: computeChanged(v.files, i > 0 ? index.versions[i - 1].files : null),
      }));
      return out.reverse();
    });
  }

  async function findVersion(id) {
    const index = await loadIndex();
    return { index, version: index.versions.find((v) => v.id === id) || null };
  }

  /** Files of a version. */
  function fileNames(id) {
    return serialize(async () => Object.keys((await findVersion(id)).version?.files || {}));
  }

  function readFile(id, rel) {
    return serialize(async () => {
      const { version } = await findVersion(id);
      if (!version || !(rel in version.files)) return null;
      const buf = await readBlob(version.files[rel]);
      if (!buf) return null;
      const { text } = decode(buf);
      return text.includes('\0') ? null : text;
    });
  }

  function setLabel(id, label) {
    return serialize(async () => {
      const { index, version } = await findVersion(id);
      if (!version) return;
      version.label = label ? String(label) : null;
      await saveIndex(index);
    });
  }

  async function writeOut(projectDir, version, rel) {
    const hash = version.files[rel];
    if (!hash) throw new Error('File non presente nella versione: ' + rel);
    const full = safeJoin(projectDir, rel);
    const buf = await readBlob(hash);
    if (!buf) throw new Error('Contenuto della versione non disponibile: ' + rel);
    await fs.promises.mkdir(path.dirname(full), { recursive: true });
    await writeAtomic(full, buf);
  }

  function restoreFile(projectDir, id, rel) {
    return serialize(async () => {
      const { version } = await findVersion(id);
      if (!version) throw new Error('Versione non trovata');
      await writeOut(projectDir, version, rel);
    });
  }

  function restoreAll(projectDir, id) {
    return serialize(async () => {
      const { version } = await findVersion(id);
      if (!version) throw new Error('Versione non trovata');
      const rels = Object.keys(version.files);
      for (const rel of rels) safeJoin(projectDir, rel); // validate all first
      for (const rel of rels) {
        await fs.promises.access(path.join(blobDir, version.files[rel])).catch(() => {
          throw new Error(`Non ho ripristinato niente: manca il contenuto di ${rel}`);
        });
      }
      for (const [i, rel] of rels.entries()) {
        try {
          await writeOut(projectDir, version, rel);
        } catch (e) {
          if (!i) throw new Error(`Non ho ripristinato niente: ${rel} non si può scrivere (${e.message})`);
          const done = rels.slice(0, Math.min(i, 5)).join(', ') + (i > 5 ? ` e altri ${i - 5}` : '');
          throw new Error(`Ripristino a metà: ${rel} non si può scrivere (${e.message}). `
            + `Già ripristinati ${i} file su ${rels.length}: ${done}. Gli altri sono rimasti com'erano.`);
        }
      }
      return rels;
    });
  }

  return { snapshot, list, fileNames, readFile, setLabel, restoreFile, restoreAll };
}

module.exports = { createHistory };
