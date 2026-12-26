// Lettura dei file .bib per i suggerimenti delle citazioni. Puro: niente DOM.

/* ------------------------------------------------------------------ */
/* Lettura delle voci                                                  */
/* ------------------------------------------------------------------ */

const HEAD_RE = /@\s*([a-zA-Z]+)\s*([{(])/y;
const LINE_HEAD_RE = /^[ \t\uFEFF]*@[ \t]*[a-zA-Z]+\s*[{(]/gm;
const KEY_RE = { '{': /\s*([^,\s{}]+)\s*([,}])/y, '(': /\s*([^,\s{}()]+)\s*([,)])/y };
const NAME_RE = /[\s,]*([a-zA-Z_][\w:.+-]*)\s*=\s*/y;
const BARE_RE = /[^\s,#{}()"=]+/y;
const LINE_FIELD_RE = /^[ \t]*([a-zA-Z_][\w:.+-]*)[ \t]*=[ \t]*(.*)$/gm;

const squash = (s) => s.replace(/\s+/g, ' ').trim();

function matchAt(re, text, pos) {
  re.lastIndex = pos;
  return re.exec(text);
}

function skipSpaces(text, pos, limit) {
  while (pos < limit && /\s/.test(text[pos])) pos++;
  return pos;
}

// Posizione della graffa che chiude quella in `pos`, o -1. Come BibTeX, conta anche \{ e \}.
function closingBrace(text, pos, limit) {
  let depth = 0;
  for (let i = pos; i < limit; i++) {
    const c = text.charCodeAt(i);
    if (c === 123) depth++;
    else if (c === 125 && --depth === 0) return i;
  }
  return -1;
}

function closingQuote(text, pos, limit) {
  let depth = 0;
  for (let i = pos + 1; i < limit; i++) {
    const c = text[i];
    if (c === '{') depth++;
    else if (c === '}') depth--;
    // \"o fuori dalle graffe è un errore frequente: vale come accento, non come chiusura.
    else if (c === '"' && depth <= 0 && !(text[i - 1] === '\\' && /[a-zA-Z{]/.test(text[i + 1] || ''))) return i;
  }
  return -1;
}

// Valore di un campo (pezzi uniti da #): { value, end }, o null se non si chiude entro `limit`.
function readValue(text, pos, limit, strings) {
  let value = '';
  for (;;) {
    pos = skipSpaces(text, pos, limit);
    const c = text[pos];
    if (pos < limit && (c === '{' || c === '"')) {
      const end = c === '{' ? closingBrace(text, pos, limit) : closingQuote(text, pos, limit);
      if (end < 0) return null;
      value += text.slice(pos + 1, end);
      pos = end + 1;
    } else {
      const m = matchAt(BARE_RE, text, pos);
      if (m && m.index < limit) {
        value += strings.get(m[0].toLowerCase()) ?? m[0];
        pos += m[0].length;
      }
    }
    const next = skipSpaces(text, pos, limit);
    if (text[next] !== '#' || next >= limit) return { value: squash(value), end: pos };
    pos = next + 1;
  }
}

// Campi da `pos` alla chiusura della voce; end = -1 se la voce non si chiude entro `limit`.
function readFields(text, pos, limit, close, strings) {
  const fields = {};
  while (pos < limit) {
    const m = matchAt(NAME_RE, text, pos);
    if (m && NAME_RE.lastIndex <= limit) {
      const v = readValue(text, NAME_RE.lastIndex, limit, strings);
      if (!v) return { fields, end: -1 };
      const name = m[1].toLowerCase();
      if (!Object.hasOwn(fields, name)) fields[name] = v.value;
      pos = v.end;
      continue;
    }
    const c = text[pos];
    if (c === close) return { fields, end: pos + 1 };
    if (c === '{') {
      const end = closingBrace(text, pos, limit);
      if (end < 0) return { fields, end: -1 };
      pos = end + 1;
    } else pos++;
  }
  return { fields, end: -1 };
}

// Voce rotta (una graffa o una virgoletta di troppo o di meno): si salva un campo per riga.
function readBrokenFields(body, strings) {
  const fields = {};
  for (const m of body.matchAll(LINE_FIELD_RE)) {
    const name = m[1].toLowerCase();
    let v = m[2].trim().replace(/,$/, '').trim();
    if (/^["{]/.test(v)) v = v.slice(1).replace(/["}]$/, '');
    else v = strings.get(v.toLowerCase()) ?? v.replace(/[})]+$/, '');
    if (!Object.hasOwn(fields, name)) fields[name] = squash(v);
  }
  return fields;
}

// Per ogni graffa aperta, dove si chiude: una sola passata, serve a saltare i @comment.
function bracePairs(text) {
  const pairs = new Map();
  const stack = [];
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    if (c === 123) stack.push(i);
    else if (c === 125 && stack.length) pairs.set(stack.pop(), i);
  }
  return pairs;
}

/**
 * Voci di un file .bib: [{ key, type, fields, line }] (line da 1).
 * Una voce arriva al più fino alla prossima riga che comincia con «@tipo{»: così una
 * voce rotta non si porta via le altre e il tempo resta proporzionale al file.
 */
export function parseBib(source) {
  const text = String(source ?? '');
  const entries = [];
  const strings = new Map();
  const heads = [];
  for (const m of text.matchAll(LINE_HEAD_RE)) heads.push(m.index + m[0].indexOf('@'));
  let nextHead = 0;
  let pairs = null;
  let line = 1;
  let counted = 0;
  let pos = 0;
  while ((pos = text.indexOf('@', pos)) >= 0) {
    const at = pos;
    const head = matchAt(HEAD_RE, text, at);
    if (!head) {
      pos = at + 1;
      continue;
    }
    const start = HEAD_RE.lastIndex;
    while (nextHead < heads.length && heads[nextHead] <= at) nextHead++;
    const limit = nextHead < heads.length ? heads[nextHead] : text.length;
    const type = head[1].toLowerCase();
    const close = head[2] === '{' ? '}' : ')';
    pos = start;

    if (type === 'comment') {
      if (!pairs) pairs = bracePairs(text);
      pos = (pairs.get(start - 1) ?? start - 1) + 1;
      continue;
    }
    if (type === 'preamble') {
      const v = readValue(text, start, limit, strings);
      if (v) pos = Math.max(start, v.end);
      continue;
    }
    if (type === 'string') {
      const r = readFields(text, start, limit, close, strings);
      for (const [name, value] of Object.entries(r.fields)) strings.set(name, value);
      pos = r.end < 0 ? limit : r.end;
      continue;
    }

    const key = matchAt(KEY_RE[head[2]], text, start);
    if (!key || key.index >= limit) continue;
    const bodyStart = start + key[0].length;
    let fields = {};
    if (key[2] === ',') {
      const r = readFields(text, bodyStart, limit, close, strings);
      fields = r.end < 0 ? readBrokenFields(text.slice(bodyStart, limit), strings) : r.fields;
      pos = r.end < 0 ? limit : r.end;
    } else pos = bodyStart;

    line += (text.slice(counted, at).match(/\r\n?|\n/g) || []).length;
    counted = at;
    entries.push({ key: key[1], type, fields, line });
  }
  return entries;
}

/* ------------------------------------------------------------------ */
/* Testo leggibile                                                     */
/* ------------------------------------------------------------------ */

const ACCENTS = {
  '`': '\u0300', "'": '\u0301', '^': '\u0302', '~': '\u0303', '=': '\u0304', '.': '\u0307', '"': '\u0308',
  u: '\u0306', r: '\u030a', H: '\u030b', v: '\u030c', d: '\u0323', c: '\u0327', k: '\u0328', b: '\u0331',
};
const SYMBOLS = {
  ss: 'ß', o: 'ø', O: 'Ø', l: 'ł', L: 'Ł', ae: 'æ', AE: 'Æ', oe: 'œ', OE: 'Œ', aa: 'å', AA: 'Å',
  i: 'ı', j: 'ȷ', dh: 'ð', DH: 'Ð', dj: 'đ', DJ: 'Đ', th: 'þ', TH: 'Þ', ng: 'ŋ', NG: 'Ŋ',
  textendash: '–', textemdash: '—', textquoteright: '’', textquoteleft: '‘', textasciitilde: '~',
  ldots: '…', dots: '…', textbackslash: '\\', LaTeX: 'LaTeX', TeX: 'TeX',
};
const SYMBOL_RE = new RegExp(`\\\\(${Object.keys(SYMBOLS).join('|')})(?![a-zA-Z])(?:\\{\\}|\\s+)?`, 'g');
// Caratteri protetti con \ messi da parte finché graffe e dollari non sono stati tolti.
const KEEP = '{}$\\';
const PARK = '\ue000\ue001\ue002\ue003';

function accent(_m, mark, braced, bare) {
  const letter = (braced ?? bare).replace(/^\\/, '');
  return letter + ACCENTS[mark];
}

/** Da LaTeX a testo semplice: accenti in Unicode, niente graffe né comandi. */
export function latexToText(value) {
  let s = String(value ?? '');
  if (/[\\${}~`'-]/.test(s)) {
    s = s
      .replace(/\\([{}$])/g, (_m, c) => PARK[KEEP.indexOf(c)])
      .replace(/\\([`'^"~=.])\s*(?:\{\s*(\\[ij]|\p{L})\s*\}|(\\[ij](?![a-zA-Z])|\p{L}))/gu, accent)
      .replace(/\\([urHvdckb])(?:\s*\{\s*(\\[ij]|\p{L})\s*\}|\s+(\\[ij](?![a-zA-Z])|\p{L}))/gu, accent)
      .replace(SYMBOL_RE, (_m, name) => (name === 'textbackslash' ? PARK[3] : SYMBOLS[name]))
      .replace(/\$([^$]*)\$/g, (_m, f) => f.replace(/\\([a-zA-Z]+)/g, '$1'))
      .replace(/\\-/g, '')
      .replace(/\\[a-zA-Z]+\*?\s*/g, '')
      .replace(/\\(.)/g, (_m, c) => (/[\s,;:!]/.test(c) ? ' ' : c))
      .replace(/~/g, ' ')
      .replace(/---/g, '—')
      .replace(/--/g, '–')
      .replace(/``/g, '“')
      .replace(/''/g, '”')
      .replace(/[{}]/g, '')
      .replace(/[\ue000-\ue003]/g, (c) => KEEP[PARK.indexOf(c)]);
  }
  return squash(s).normalize('NFC');
}

// Divide `s` dove `re` trova un separatore fuori dalle graffe.
function splitOutside(s, re) {
  const parts = [];
  let depth = 0;
  let from = 0;
  let last = 0;
  for (const m of s.matchAll(re)) {
    for (; last < m.index; last++) {
      if (s[last] === '{') depth++;
      else if (s[last] === '}') depth--;
    }
    if (depth > 0) continue;
    parts.push(s.slice(from, m.index));
    from = m.index + m[0].length;
  }
  parts.push(s.slice(from));
  return parts;
}

function surname(name) {
  const family = /(?:^|,)\s*family\s*=\s*([^,]+)/i.exec(name); // forma estesa di biblatex
  if (family) return latexToText(family[1]);
  const parts = splitOutside(name, /,/g);
  if (parts.length > 1 && parts[0].trim()) return latexToText(parts[0]);
  const words = splitOutside(name.trim(), /[\s~]+/g);
  // «Ludwig van Beethoven»: il cognome parte dalla prima parola minuscola.
  const von = words.findIndex((w, i) => i < words.length - 1 && /^\p{Ll}/u.test(w.startsWith('{') && w[1] !== '\\' ? '' : latexToText(w)));
  return latexToText(words.slice(von >= 0 ? von : -1).join(' '));
}

const people = (fields) => fields.author || fields.editor || '';

function shortAuthors(value) {
  const names = splitOutside(squash(value), /(?:^|\s+)and(?:\s+|$)/gi).map((n) => n.trim()).filter(Boolean);
  const others = names.length > 0 && /^others$/i.test(names[names.length - 1]);
  if (others) names.pop();
  if (!names.length) return '';
  const first = surname(names[0]);
  if (others || names.length > 2) return `${first} et al.`;
  return names.length === 2 ? `${first} e ${surname(names[1])}` : first;
}

/** Autori abbreviati, anno e titolo leggibili di una voce di parseBib. */
export function citeInfo(entry) {
  const f = (entry && entry.fields) || {};
  const year = latexToText(f.year) || (/\d{4}/.exec(f.date || '') || [''])[0];
  return { authors: shortAuthors(people(f)), year, title: latexToText(f.title) };
}

/* ------------------------------------------------------------------ */
/* Elenco e ricerca delle citazioni                                    */
/* ------------------------------------------------------------------ */

const FOLD = { ß: 'ss', ø: 'o', ł: 'l', æ: 'ae', œ: 'oe', đ: 'd', ð: 'd', þ: 'th', ı: 'i', '’': "'" };

/** Testo per i confronti: minuscolo e senza accenti. */
export function foldText(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[ßøłæœđðþı’]/g, (c) => FOLD[c]);
}

// Testo in cui cercare ogni citazione: tutti gli autori e il DOI, non solo quello che si vede.
const searchTexts = new WeakMap();

function searchText(cite) {
  let s = searchTexts.get(cite);
  if (s === undefined) {
    s = foldText([cite.key, cite.authors, cite.year, cite.title].filter(Boolean).join(' '));
    searchTexts.set(cite, s);
  }
  return s;
}

/** Citazioni di un file .bib: [{ key, authors, year, title, file, line }]. */
export function bibCites(text, file) {
  return parseBib(text).map((entry) => {
    const cite = { key: entry.key, ...citeInfo(entry), file, line: entry.line };
    const { fields } = entry;
    searchTexts.set(cite, foldText([cite.key, latexToText(people(fields)), cite.year, cite.title, fields.doi].filter(Boolean).join(' ')));
    return cite;
  });
}

/** Citazioni di un indice; senza `cites` si ricade sulle sole chiavi. */
export function citesOf(index) {
  if (index && index.cites && index.cites.length) return index.cites;
  return ((index && index.citeKeys) || []).map((key) => ({ key, authors: '', year: '', title: '' }));
}

/** «Rossi e Verdi 2020». */
export const citeByline = (cite) => [cite.authors, cite.year].filter(Boolean).join(' ');

export const searchWords = (query) => foldText(query).split(/[\s,;]+/).filter(Boolean);

function atWordStart(text, word) {
  for (let i = text.indexOf(word); i >= 0; i = text.indexOf(word, i + 1)) {
    if (i === 0 || !/[\p{L}\d]/u.test(text[i - 1])) return true;
  }
  return false;
}

/**
 * Citazioni che contengono tutte le parole cercate, in chiave, autori, anno o titolo.
 * Prima la chiave uguale o che comincia così, poi le parole intere dall'inizio, poi il resto.
 */
export function filterCites(cites, query) {
  const words = searchWords(query);
  if (!words.length) return cites.slice();
  const whole = foldText(query).trim();
  const ranks = [[], [], [], []];
  for (const cite of cites) {
    const text = searchText(cite);
    if (!words.every((w) => text.includes(w))) continue;
    const key = foldText(cite.key);
    ranks[key === whole ? 0 : key.startsWith(whole) ? 1 : words.every((w) => atWordStart(text, w)) ? 2 : 3].push(cite);
  }
  return ranks.flat();
}

/* ------------------------------------------------------------------ */
/* DOI                                                                 */
/* ------------------------------------------------------------------ */

/** DOI contenuto in un testo (nudo, «doi:…» o indirizzo web), ripulito; null se non c'è. */
export function extractDoi(text) {
  const s = String(text ?? '').replace(/[\u200b-\u200d\u2060\ufeff]/g, '');
  const m = /(?:^|[^\d.])(10\.\d{4,9}(?:\.\d+)*(?:\/|%2F)\S+)/i.exec(s);
  if (!m) return null;
  let doi = m[1];
  const before = s.slice(0, m.index + m[0].length - doi.length);
  const url = /https?:\/\/\S*$|\bdoi\.org\/$/i.exec(before);
  if (url) {
    doi = doi.replace(/[?#].*$/, '');
    try {
      doi = decodeURIComponent(doi);
    } catch { /* un % che non è una codifica: si tiene com'è */ }
    if (!/doi\.org\/$/i.test(before)) doi = doi.replace(/(?:\/(?:full|pdf|epdf|abstract|html|meta))+$|\.pdf$/i, '');
  }
  doi = doi.replace(/\\([_%&#])/g, '$1');
  const pairs = { ')': '(', ']': '[', '}': '{', '>': '<' };
  for (;;) {
    const end = doi[doi.length - 1];
    const open = pairs[end];
    const extra = open && doi.split(end).length > doi.split(open).length;
    if (!extra && !/[.,;:!?'"»”’]$/.test(doi)) break;
    doi = doi.slice(0, -1);
  }
  return /^10\.[\d.]+\/\S+$/.test(doi) ? doi : null;
}
