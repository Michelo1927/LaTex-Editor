'use strict';
// Zotero integration: Better BibTeX (CAYW, JSON-RPC, export) with Zotero 7 local API fallback.

const DEFAULT_BASE = 'http://127.0.0.1:23119';
const TIMEOUT_MS = 5000;
const PAGE_SIZE = 100;
const MAX_PAGES = 500;

const MSG_NOT_RUNNING = 'Zotero non è aperto. Avvialo e riprova.';
const MSG_NO_BBT = 'Installa Better BibTeX in Zotero (https://retorque.re/zotero-better-bibtex/) per usare questa funzione.';
const MSG_LOCAL_API = 'L\'API locale di Zotero non è abilitata. In Zotero apri Impostazioni → Avanzate e attiva '
  + '"Consenti ad altre applicazioni sul computer di comunicare con Zotero".';

function norm(baseUrl) {
  return String(baseUrl || DEFAULT_BASE).replace(/\/+$/, '');
}

function isConnRefused(err) {
  const c = err && (err.cause || err);
  const code = c && c.code;
  return code === 'ECONNREFUSED' || code === 'ECONNRESET' || code === 'EHOSTUNREACH'
    || code === 'ENOTFOUND' || code === 'EADDRNOTAVAIL' || code === 'UND_ERR_SOCKET'
    || (err instanceof TypeError && /fetch failed/i.test(err.message));
}

// fetch wrapper; timeoutMs = 0 disables the timeout. Returns { status, ok, text, headers }.
async function request(url, { method = 'GET', body, headers, timeoutMs = TIMEOUT_MS } = {}) {
  const ctrl = new AbortController();
  const timer = timeoutMs > 0 ? setTimeout(() => ctrl.abort(), timeoutMs) : null;
  try {
    const res = await fetch(url, { method, body, headers, signal: ctrl.signal });
    const text = await res.text();
    return { status: res.status, ok: res.ok, text, headers: res.headers };
  } catch (err) {
    if (err && err.name === 'AbortError') {
      throw new Error('Zotero non risponde (timeout). Controlla che sia aperto e riprova.');
    }
    if (isConnRefused(err)) throw new Error(MSG_NOT_RUNNING);
    throw new Error('Errore di comunicazione con Zotero: ' + (err && err.message ? err.message : err));
  } finally {
    if (timer) clearTimeout(timer);
  }
}

async function status({ baseUrl, timeoutMs } = {}) {
  const base = norm(baseUrl);
  const out = { running: false, betterBibtex: false };
  try {
    const ping = await request(base + '/connector/ping', { timeoutMs });
    out.running = ping.ok;
  } catch (_) {
    return out;
  }
  if (!out.running) return out;
  try {
    const probe = await request(base + '/better-bibtex/cayw?probe=true', { timeoutMs });
    out.betterBibtex = probe.ok && probe.text.trim().toLowerCase() === 'ready';
  } catch (_) {
    out.betterBibtex = false;
  }
  return out;
}

async function exportViaLocalApi(base, timeoutMs) {
  const parts = [];
  for (let page = 0, start = 0; page < MAX_PAGES; page++) {
    const url = `${base}/api/users/0/items?format=bibtex&limit=${PAGE_SIZE}&start=${start}`;
    const res = await request(url, { timeoutMs });
    if (res.status === 403 || res.status === 404) throw new Error(MSG_LOCAL_API);
    if (!res.ok) throw new Error(`Zotero ha risposto con errore ${res.status} durante l'esportazione.`);
    const chunk = res.text.trim();
    if (!chunk) break;
    parts.push(chunk);
    const total = parseInt(res.headers.get('total-results'), 10);
    const got = (chunk.match(/^[ \t]*@\w+\s*[{(]/gm) || []).length;
    start += got > 0 ? got : PAGE_SIZE;
    if (Number.isFinite(total) && start >= total) break;
    if (got === 0) break;
  }
  return parts.length ? parts.join('\n\n') + '\n' : '';
}

async function exportLibrary({ baseUrl, format = 'bibtex', timeoutMs } = {}) {
  const base = norm(baseUrl);
  const fmt = format === 'biblatex' ? 'biblatex' : 'bibtex';
  const st = await status({ baseUrl: base, timeoutMs });
  if (!st.running) throw new Error(MSG_NOT_RUNNING);
  if (st.betterBibtex) {
    const res = await request(`${base}/better-bibtex/export/library?/1/library.${fmt}`, { timeoutMs: 0 });
    if (res.ok) return res.text;
    // fall through to the local API if BBT export failed
  }
  return exportViaLocalApi(base, timeoutMs);
}

// Extract bib text from a BBT JSON-RPC "result" in any plausible shape.
function resultToBib(result) {
  if (typeof result === 'string') return result;
  if (Array.isArray(result)) {
    const strs = result.map(resultToBib).filter((s) => typeof s === 'string' && s);
    const withEntries = strs.filter((s) => /@\w+\s*[{(]/.test(s));
    if (withEntries.length) return withEntries.join('\n\n');
    return strs.length ? strs[strs.length - 1] : '';
  }
  if (result && typeof result === 'object') {
    for (const k of ['text', 'body', 'bib', 'result', 'data']) {
      if (k in result) return resultToBib(result[k]);
    }
  }
  return '';
}

function keysFromCayw(text) {
  const t = text.trim();
  if (!t) return [];
  let data;
  try { data = JSON.parse(t); } catch (_) { throw new Error('Risposta di Zotero non valida durante la scelta della citazione.'); }
  const arr = Array.isArray(data) ? data : [data];
  const keys = [];
  for (const it of arr) {
    const k = it && typeof it === 'object' ? (it.citekey || it.citationKey || it.key) : (typeof it === 'string' ? it : '');
    if (k && !keys.includes(k)) keys.push(k);
  }
  return keys;
}

async function pickCitation({ baseUrl, timeoutMs } = {}) {
  const base = norm(baseUrl);
  const st = await status({ baseUrl: base, timeoutMs });
  if (!st.running) throw new Error(MSG_NOT_RUNNING);
  if (!st.betterBibtex) throw new Error(MSG_NO_BBT);

  // No timeout: waits for the user to choose in the Zotero picker.
  const cayw = await request(base + '/better-bibtex/cayw?format=json', { timeoutMs: 0 });
  if (!cayw.ok) throw new Error(`Zotero ha risposto con errore ${cayw.status} aprendo il selettore di citazioni.`);
  const keys = keysFromCayw(cayw.text);
  if (!keys.length) return { keys: [], bib: '' };

  const rpc = await request(base + '/better-bibtex/json-rpc', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', method: 'item.export', params: [keys, 'Better BibTeX'], id: 1 }),
    timeoutMs,
  });
  if (!rpc.ok) throw new Error(`Zotero ha risposto con errore ${rpc.status} esportando le voci.`);
  let msg;
  try { msg = JSON.parse(rpc.text); } catch (_) { throw new Error('Risposta di Better BibTeX non valida durante l\'esportazione.'); }
  if (msg && msg.error) {
    const m = msg.error.message || JSON.stringify(msg.error);
    throw new Error('Better BibTeX ha restituito un errore: ' + m);
  }
  return { keys, bib: resultToBib(msg && msg.result).trim() };
}

// Split a .bib text into entries { key, type, text }, ignoring @comment/@string/@preamble.
function parseEntries(text) {
  const re = /^[ \t]*@([A-Za-z]+)[ \t]*[{(]/gm;
  const starts = [];
  let m;
  while ((m = re.exec(text))) starts.push({ index: m.index, type: m[1].toLowerCase(), headEnd: re.lastIndex });
  const entries = [];
  for (let i = 0; i < starts.length; i++) {
    const s = starts[i];
    if (s.type === 'comment' || s.type === 'string' || s.type === 'preamble') continue;
    const end = i + 1 < starts.length ? starts[i + 1].index : text.length;
    const km = /^\s*([^,\s{}()]+)\s*,/.exec(text.slice(s.headEnd, end));
    if (!km) continue;
    entries.push({ key: km[1], type: s.type, text: text.slice(s.index, end).trim() });
  }
  return entries;
}

function mergeBib(existing, incoming) {
  const base = typeof existing === 'string' ? existing : '';
  const have = new Set(parseEntries(base).map((e) => e.key));
  const added = [];
  const chunks = [];
  for (const e of parseEntries(typeof incoming === 'string' ? incoming : '')) {
    if (have.has(e.key)) continue;
    have.add(e.key);
    added.push(e.key);
    chunks.push(e.text);
  }
  if (!added.length) return { text: base, added };
  let sep = '';
  if (base.trim()) {
    if (base.endsWith('\n\n') || base.endsWith('\r\n\r\n')) sep = '';
    else if (base.endsWith('\n')) sep = '\n';
    else sep = '\n\n';
  }
  return { text: base + sep + chunks.join('\n\n') + '\n', added };
}

module.exports = { status, exportLibrary, pickCitation, mergeBib };
