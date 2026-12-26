'use strict';
// Voce bibliografica a partire da un DOI, chiesta a doi.org in formato BibTeX.

const MAX_CHARS = 200000; // gli articoli con migliaia di autori arrivano a qualche decina di KB
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const FIRST_FIELDS = ['author', 'editor', 'title', 'booktitle', 'journal', 'year', 'month', 'volume', 'number', 'pages'];
const VERBATIM_FIELDS = new Set(['url', 'doi', 'eprint', 'file', 'pdf']);

const MSG_INVALID = 'Questo non sembra un DOI valido. Un DOI è fatto così: 10.1038/171737a0';
const MSG_NOT_FOUND = 'DOI non trovato. Controlla di averlo scritto per intero.';
const MSG_NETWORK = 'Impossibile collegarsi a doi.org. Controlla la connessione a Internet e riprova.';
const MSG_TIMEOUT = 'doi.org non ha risposto in tempo. Riprova tra poco.';
const MSG_NO_ENTRY = 'Per questo DOI non è disponibile una voce bibliografica.';

function cleanDoi(input) {
  const doi = String(input ?? '').trim()
    .replace(/^(?:https?:\/\/)?(?:dx\.|www\.)?doi\.org\//i, '')
    .replace(/^doi:\s*/i, '');
  const ok = doi.length <= 500 && /^10\.\d{4,9}(?:\.\d+)*\/[^\s\u0000-\u001f\u007f]+$/.test(doi)
    && !doi.split('/').some((p) => p === '.' || p === '..');
  if (!ok) throw new Error(MSG_INVALID);
  return doi;
}

/* ---------- lettura della risposta ---------- */

async function readBody(res) {
  const reader = res.body && typeof res.body.getReader === 'function' ? res.body.getReader() : null;
  if (!reader) {
    const text = await res.text();
    if (text.length > MAX_CHARS) throw new Error(MSG_NO_ENTRY);
    return text;
  }
  const decoder = new TextDecoder();
  let text = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) return text + decoder.decode();
    text += decoder.decode(value, { stream: true });
    if (text.length > MAX_CHARS) {
      reader.cancel().catch(() => {});
      throw new Error(MSG_NO_ENTRY);
    }
  }
}

function valueEnd(text, pos) {
  const quoted = text[pos] === '"';
  let depth = 0;
  for (let i = quoted ? pos + 1 : pos; i < text.length; i++) {
    if (text[i] === '{') depth++;
    else if (text[i] === '}') {
      depth--;
      if (depth < 0) return -1;
      if (!quoted && depth === 0) return i;
    } else if (quoted && depth === 0 && text[i] === '"') return i;
  }
  return -1;
}

// Legge esattamente una voce, e nient'altro: { type, fields: Map(nome -> valore) } oppure null.
function parseSingle(source) {
  const text = source.replace(/^\uFEFF/, '').trim();
  const head = /^@([a-zA-Z]+)\s*\{[^,{}"=]*,/.exec(text);
  if (!head || /^(comment|string|preamble)$/i.test(head[1])) return null;
  const fields = new Map();
  let pos = head[0].length;
  for (;;) {
    pos += /^[\s,]*/.exec(text.slice(pos, pos + 1000))[0].length;
    if (text[pos] === '}') break;
    const name = /^([a-zA-Z][\w:.+-]*)\s*=\s*/.exec(text.slice(pos, pos + 200));
    if (!name) return null;
    pos += name[0].length;
    let value;
    if (text[pos] === '{' || text[pos] === '"') {
      const end = valueEnd(text, pos);
      if (end < 0) return null;
      value = text.slice(pos + 1, end);
      pos = end + 1;
    } else {
      const bare = /^[^\s,#{}"=]+/.exec(text.slice(pos, pos + 200));
      if (!bare) return null;
      value = bare[0];
      pos += value.length;
    }
    if (!/^\s*[,}]/.test(text.slice(pos, pos + 1000))) return null;
    const key = name[1].toLowerCase();
    value = value.replace(/\s+/g, ' ').trim();
    if (value && !fields.has(key)) fields.set(key, value);
  }
  if (text.slice(pos + 1).trim() || !fields.size) return null;
  return { type: head[1].toLowerCase(), fields };
}

/* ---------- riscrittura ---------- */

// I titoli arrivano a volte con pezzi di HTML: &amp;, <i>…</i>, formule MathML.
function fromHtml(s) {
  return s
    .replace(/<(i|em)>(.*?)<\/\1>/gi, '\\emph{$2}')
    .replace(/<sub>(.*?)<\/sub>/gi, '\\textsubscript{$1}')
    .replace(/<sup>(.*?)<\/sup>/gi, '\\textsuperscript{$1}')
    .replace(/<\/?(?:(?:mml|jats):\w+|i|em|b|strong|sub|sup|scp|u|span|p|br)(?:\s[^<>]*)?\/?>/gi, '')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '\'\'')
    .replace(/&(?:#39|apos);/gi, '\'')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&');
}

// Mette \ davanti a % & # _ (e a un $ spaiato) che ne sono privi; nelle formule _ e & restano.
function protect(s) {
  const dollars = (s.match(/\\.|\$/gs) || []).filter((x) => x === '$').length;
  let math = false;
  return s.replace(/\\.|[%&#_$]/gs, (x) => {
    if (x.length > 1) return x;
    if (x === '$') {
      if (dollars % 2) return '\\$';
      math = !math;
      return x;
    }
    return math && (x === '_' || x === '&') ? x : `\\${x}`;
  });
}

// Con [T1]{fontenc}, usato dai modelli dell'app, XeTeX salta o sbaglia questi caratteri se restano
// in Unicode («737–738» diventa «737738»): i comandi vanno bene con ogni codifica.
const TEX = {
  '–': '--', '—': '---', '‐': '-', '‑': '-', '−': '-', '‘': '`', '’': "'", '“': '``', '”': "''", '„': '\\quotedblbase{}',
  '«': '\\guillemotleft{}', '»': '\\guillemotright{}', '…': '\\dots{}', '\u00a0': ' ', '\u2009': ' ', '\u202f': ' ',
  '×': '\\texttimes{}', '÷': '\\textdiv{}', '±': '\\textpm{}', '°': '\\textdegree{}', '·': '\\textperiodcentered{}',
  '®': '\\textregistered{}', '™': '\\texttrademark{}', '©': '\\textcopyright{}',
  ß: '{\\ss}', ÿ: '{\\"y}', ł: '{\\l}', Ł: '{\\L}', œ: '{\\oe}', Œ: '{\\OE}', đ: '{\\dj}', Đ: '{\\DJ}', ı: '{\\i}',
};
const MARKS = {
  '\u0300': '`', '\u0301': "'", '\u0302': '^', '\u0303': '~', '\u0304': '=', '\u0307': '.', '\u0308': '"',
  '\u0306': 'u', '\u030a': 'r', '\u030b': 'H', '\u030c': 'v', '\u0323': 'd', '\u0326': 'c', '\u0327': 'c', '\u0328': 'k', '\u0331': 'b',
};
const GREEK = {
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'varepsilon', ζ: 'zeta', η: 'eta', θ: 'theta', ι: 'iota', κ: 'kappa',
  λ: 'lambda', μ: 'mu', µ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', ς: 'varsigma', τ: 'tau', υ: 'upsilon',
  φ: 'varphi', χ: 'chi', ψ: 'psi', ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma',
  Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega', '≤': 'leq', '≥': 'geq', '≈': 'approx', '→': 'rightarrow', '∞': 'infty',
};

/** Caratteri da scrivere come comandi. greek: anche le lettere greche isolate, come formule. */
function toTex(s, greek) {
  return s.normalize('NFC').replace(/[^\x00-\x7f]/gu, (ch) => {
    if (Object.hasOwn(TEX, ch)) return TEX[ch];
    if (greek && Object.hasOwn(GREEK, ch)) return `{$\\${GREEK[ch]}$}`;
    const [base, mark, more] = ch.normalize('NFD');
    // À … þ stanno allo stesso posto anche in T1
    if (ch <= 'ÿ' || !mark || more || !/[a-z]/i.test(base) || !MARKS[mark]) return ch;
    return /[a-z]/i.test(MARKS[mark]) ? `{\\${MARKS[mark]}{${base}}}` : `{\\${MARKS[mark]}${base}}`;
  });
}

function splitNames(value) {
  const names = [];
  let depth = 0;
  let name = '';
  for (const word of value.split(' ')) {
    if (depth === 0 && /^and$/i.test(word)) {
      names.push(name);
      name = '';
      continue;
    }
    for (const c of word) depth += c === '{' ? 1 : c === '}' ? -1 : 0;
    name += (name ? ' ' : '') + word;
  }
  return [...names, name].map((n) => n.trim()).filter((n) => /[^\s,]/.test(n));
}

// Via i nomi vuoti; un ente («The pandas team, ») va tra graffe, o si legge come nome e cognome.
function cleanNames(value) {
  return splitNames(value).map((n) => {
    const group = /^([^,{}]+?)\s*,$/.exec(n);
    return group ? (group[1].includes(' ') ? `{${group[1]}}` : group[1]) : n;
  }).join(' and ');
}

function monthMacro(value) {
  const v = value.toLowerCase().replace(/\.$/, '');
  if (/^(0?[1-9]|1[0-2])$/.test(v)) return MONTHS[+v - 1];
  const m = MONTHS.find((x) => v.startsWith(x));
  return m && /^[a-z]+$/.test(v) ? m : null;
}

const ASCII = { ß: 'ss', ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', đ: 'd', ð: 'd', þ: 'th', ı: 'i' };

function ascii(s) {
  return s
    .replace(/\\(ss|ae|oe|aa|o|l|i|j|dh|dj|th)(?![a-zA-Z])/gi, '$1')
    .replace(/\\(?:[urHvdckb](?=\s*\{|\s)|[^a-zA-Z]|[a-zA-Z]+)\s*/g, '')
    .toLowerCase()
    .replace(/[ßøłæœđðþı]/g, (c) => ASCII[c])
    .normalize('NFD')
    .replace(/[^a-z0-9\s-]/g, '');
}

function firstSurname(names) {
  const name = splitNames(names)[0] || '';
  if (/^\{[^{}\\]+\}$/.test(name)) { // un ente: la prima parola che dice qualcosa
    return ascii(name).split(/\s+/).find((w) => w && !/^(the|an?|il|lo|la|le|gli|i)$/.test(w)) || '';
  }
  const family = name.includes(',') ? name.slice(0, name.indexOf(',')) : name.split(' ').pop();
  return ascii(family);
}

function makeKey(fields, existingKeys) {
  let name = firstSurname(fields.get('author') || fields.get('editor') || '').replace(/[^a-z0-9]/g, '');
  if (!name) name = ascii(fields.get('title') || '').split(/[^a-z0-9]+/).find((w) => w.length > 3) || 'voce';
  const year = (/\d{4}/.exec(fields.get('year') || fields.get('date') || '') || [''])[0];
  const base = name.slice(0, 30) + year;
  const used = new Set([...(existingKeys || [])].map((k) => String(k).toLowerCase()));
  let key = base;
  // a … z, poi aa, ab, …
  for (let n = 1; used.has(key); n++) {
    let suffix = '';
    for (let k = n; k > 0; k = Math.floor((k - 1) / 26)) suffix = String.fromCharCode(97 + ((k - 1) % 26)) + suffix;
    key = base + suffix;
  }
  return key;
}

function formatEntry({ type, fields }, existingKeys) {
  for (const [name, value] of fields) {
    if (VERBATIM_FIELDS.has(name)) continue;
    const plain = fromHtml(value);
    const people = name === 'author' || name === 'editor';
    fields.set(name, toTex(protect(people ? cleanNames(plain) : plain), !people && !plain.includes('$')));
  }
  const key = makeKey(fields, existingKeys);
  const names = [...FIRST_FIELDS.filter((n) => fields.has(n)), ...[...fields.keys()].filter((n) => !FIRST_FIELDS.includes(n))];
  const lines = names.filter((n) => fields.get(n)).map((name) => {
    const value = fields.get(name);
    const month = name === 'month' ? monthMacro(value) : null;
    return `  ${name} = ${month || `{${value}}`},`;
  });
  return { key, bib: `@${type}{${key},\n${lines.join('\n')}\n}` };
}

/* ---------- richiesta ---------- */

/**
 * Chiede a doi.org la voce BibTeX di un DOI e la riscrive ordinata, con una chiave leggibile
 * non ancora usata. -> { key, bib }; gli errori hanno un messaggio da mostrare così com'è.
 */
async function fetchDoi(input, { existingKeys = [], fetchImpl = fetch, timeoutMs = 30000 } = {}) {
  const doi = cleanDoi(input);
  const url = 'https://doi.org/' + doi.split('/').map(encodeURIComponent).join('/');
  const ctrl = new AbortController();
  let timer;
  const expired = new Promise((_resolve, reject) => {
    timer = setTimeout(() => {
      reject(new Error(MSG_TIMEOUT));
      ctrl.abort();
    }, timeoutMs);
  });
  const load = async () => {
    let res;
    let text;
    try {
      res = await fetchImpl(url, {
        headers: { Accept: 'application/x-bibtex', 'User-Agent': 'latex-editor' },
        redirect: 'follow',
        signal: ctrl.signal,
      });
      if (res.ok) text = await readBody(res);
    } catch (err) {
      throw err && err.message === MSG_NO_ENTRY ? err : new Error(MSG_NETWORK);
    }
    if (res.status === 404 || res.status === 410) throw new Error(MSG_NOT_FOUND);
    if (res.status === 429 || res.status >= 500) throw new Error('Il servizio dei DOI in questo momento non è disponibile. Riprova tra poco.');
    const entry = res.ok ? parseSingle(text) : null;
    if (!entry) throw new Error(MSG_NO_ENTRY);
    return formatEntry(entry, existingKeys);
  };
  try {
    return await Promise.race([load(), expired]);
  } finally {
    clearTimeout(timer);
    ctrl.abort(); // chiude anche il corpo di una risposta che non serve
  }
}

module.exports = { fetchDoi };
