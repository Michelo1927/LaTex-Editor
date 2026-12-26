'use strict';
// Parses Tectonic stderr and TeX .log output into diagnostics.
const path = require('path');

const MAX_PRINT_LINE = 79;
const FILE_EXT = /\.(?:tex|sty|cls|bbl|aux|def|cfg|clo|fd|ltx|bst|bib|dtx|ldf|cnf|out|toc|lof|lot|lol|map|ist|tikz|code|ini|mkii|lbx|cbx|bbx|dbx|bcf|xml|enc|cmap|pgf|md|txt|run\.xml|nav|snm|vrb|glo|gls|idx|ind|ilg|blg)$/i;

// ----------------------------------------------------------- helpers

function normalizeFile(f, projectDir) {
  if (f == null) return null;
  let s = String(f).trim().replace(/^"(.*)"$/, '$1');
  if (!s) return null;
  s = s.replace(/\\/g, '/');
  const isAbs = /^[A-Za-z]:\//.test(s) || s.startsWith('/');
  if (isAbs) {
    if (projectDir) {
      const proj = String(projectDir).replace(/\\/g, '/');
      const fileWin = /^[A-Za-z]:\//.test(s);
      const projWin = /^[A-Za-z]:\//.test(proj);
      // Stili diversi (es. /usr/... con progetto su D:\) → di sicuro fuori dal progetto.
      // Con lo stesso stile, relative() non dipende dalla cartella corrente del processo.
      if (fileWin === projWin) {
        const rel = fileWin ? path.win32.relative(proj, s) : path.posix.relative(proj, s);
        const relNorm = rel.replace(/\\/g, '/');
        if (relNorm && !relNorm.startsWith('..') && !/^[A-Za-z]:/.test(relNorm) && !relNorm.startsWith('/')) return relNorm;
      }
    }
    return path.posix.basename(s);
  }
  s = path.posix.normalize(s);
  if (s.startsWith('../')) return path.posix.basename(s);
  return s.replace(/^\.\//, '');
}

/**
 * Riconosce i file del progetto dai nomi scritti da Tectonic, che sono quelli del sorgente:
 * con \input{cap/uno} nel log c'è "cap/uno", senza estensione e senza virgolette per gli spazi.
 *   resolve(nome)  percorso vero (relativo al progetto) oppure null
 *   spaced(testo)  nome con spazi con cui inizia il testo, oppure null
 */
function fileResolver(files, mainFile) {
  const byKey = new Map();
  for (const f of files || []) byKey.set(f.toLowerCase(), f);
  const exact = new Set(files || []);
  const mainDir = path.posix.dirname(String(mainFile || '').replace(/\\/g, '/'));
  const resolve = (name) => {
    if (!name) return null;
    const bases = mainDir && mainDir !== '.' ? [name, mainDir + '/' + name] : [name];
    for (const b of bases) {
      for (const cand of [b, b + '.tex']) {
        if (exact.has(cand)) return cand;
        const f = byKey.get(cand.toLowerCase());
        if (f) return f;
      }
    }
    return null;
  };
  const names = (files || [])
    .flatMap((f) => (f.startsWith(mainDir + '/') ? [f, f.slice(mainDir.length + 1)] : [f]))
    .flatMap((f) => (/\.tex$/i.test(f) ? [f, f.slice(0, -4)] : [f]))
    .filter((f) => f.includes(' '))
    .sort((a, b) => b.length - a.length);
  const spaced = (text) => {
    const t = text.replace(/^\.\//, '').toLowerCase();
    const n = names.find((f) => t.startsWith(f.toLowerCase()) && /^(?:$|[\s()])/.test(t.slice(f.length)));
    return n ? text.slice(0, n.length + text.length - t.length) : null;
  };
  return { resolve, spaced };
}

const UNCLOSED_RE = /^File ended while scanning/; // graffa o ambiente mai chiusi
const BOX_RE = /^(Overfull|Underfull) \\[hv]box/;

/**
 * Paragrafo cominciato in un file incluso e finito nel file che lo include (manca la riga vuota
 * in fondo): "at lines 900--30". Si riconosce solo se la prima riga è maggiore della seconda.
 */
function startsInIncluded(message) {
  const m = /in paragraph at lines (\d+)--(\d+)/.exec(message);
  return !!m && Number(m[1]) > Number(m[2]);
}

function normMsg(m) {
  return String(m).toLowerCase().replace(/\s+/g, ' ').replace(/[.:\s]+$/, '').trim();
}

// TeX wraps log lines at 79 columns: re-join them.
function unwrap(text) {
  const raw = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    // Il testo di un argomento rimasto aperto può essere lungo giusto così: sotto comincia l'errore.
    const complete = /^Runaway /.test(raw[i - 1] || '') && /^! /.test(raw[i + 1] || '');
    while (!complete && line.length === MAX_PRINT_LINE && i + 1 < raw.length && raw[i + 1] !== '') {
      line += raw[++i];
    }
    out.push(line);
  }
  return out;
}

// ------------------------------------------------------------ stderr

function parseStderr(stderr, projectDir) {
  const res = [];
  for (const line of String(stderr || '').split(/\r?\n/)) {
    const m = /^(error|warning):\s+(.*)$/.exec(line.trimEnd());
    if (!m) continue;
    const severity = m[1];
    let rest = m[2];
    let file = null;
    let ln = null;
    const loc = /^(.+?):(\d+):\s*(.*)$/.exec(rest);
    if (loc) {
      file = normalizeFile(loc[1], projectDir);
      ln = parseInt(loc[2], 10);
      rest = loc[3];
    }
    if (severity === 'warning' && /^warnings were issued by the TeX engine/.test(rest)) continue;
    res.push({ severity, file, line: ln, message: rest.trim(), raw: line });
  }
  return res;
}

// --------------------------------------------------------------- log

// Lines whose parentheses are message text, not file-stack events.
function skipsStack(line) {
  return /^!/.test(line)
    || /^l\.\d+/.test(line)
    || /^(Overfull|Underfull) /.test(line)
    || /^(LaTeX|Package|Class)\b.*(Warning|Info|Error):/.test(line)
    || /^\([\w.-]+\)\s{2,}/.test(line)
    || /^<(argument|recently read|inserted text|to be read again|template|output|write|\*)>/.test(line)
    || /^Missing character:/.test(line);
}

function looksLikeFile(tok) {
  if (/^(\.{1,2}\/|\/|[A-Za-z]:[\\/])/.test(tok)) return true;
  return FILE_EXT.test(tok);
}

function updateStack(line, stack, isKnown, spaced, onClose) {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '(') {
      const m = /^\((?:"([^"]+)"|([^\s()]+))/.exec(line.slice(i));
      const long = spaced(line.slice(i + 1));
      const tok = long || (m ? (m[1] || m[2]) : null);
      if (tok && (long || looksLikeFile(tok) || isKnown(tok))) {
        stack.push(tok);
        i += long ? long.length : m[0].length - 1;
      } else {
        stack.push(null);
      }
    } else if (ch === ')') {
      const closed = stack.pop();
      if (closed) onClose(closed);
    }
  }
}

function currentFile(stack) {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i];
  return null;
}

function parseLog(logText, projectDir, { resolve, spaced }) {
  const lines = unwrap(logText);
  const stack = [];
  const res = [];
  const isKnown = (tok) => !!resolve(normalizeFile(tok, projectDir));
  const named = (tok) => {
    const f = normalizeFile(tok, projectDir);
    return resolve(f) || f;
  };
  const file = () => named(currentFile(stack));
  let lastClosed = null; // ultimo file del progetto chiuso
  let lastText = ''; // ultima riga non vuota
  let ended = null; // ultimo file chiuso, se è del progetto
  let runaway = null; // testo di un argomento rimasto aperto alla fine di quel file
  const onClose = (tok) => {
    ended = isKnown(tok) ? named(tok) : null;
    if (ended) lastClosed = ended;
  };

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;

    // Il testo rimasto aperto sta sopra l'errore: le sue parentesi non sono file aperti o chiusi.
    // Vale solo se il file si è chiuso proprio lì sopra (con \\scantokens il testo non viene da un file).
    const justClosed = lastText.endsWith(')');
    if (line.trim()) lastText = line.trimEnd();
    if (/^Runaway (?:argument|definition|text|preamble)\?/.test(line)) {
      let text = '';
      for (let n = 0; n < 5 && i + 1 < lines.length && !lines[i + 1].startsWith('!'); n++) text += lines[++i];
      runaway = justClosed ? text : null;
      continue;
    }

    // --- errors
    if (line.startsWith('!') && !/^!\s*==>/.test(line)) {
      const message = line.replace(/^!\s*/, '').trim();
      const f = file();
      const block = [line];
      let ln = null;
      for (let j = i + 1; j < lines.length && j <= i + 25; j++) {
        if (lines[j].startsWith('! ')) break;
        block.push(lines[j]);
        const lm = /^l\.(\d+)/.exec(lines[j]);
        if (lm) {
          ln = parseInt(lm[1], 10);
          if (j + 1 < lines.length && lines[j + 1].trim()) block.push(lines[j + 1]);
          break;
        }
      }
      // TeX se ne accorge a file finito, quando è già tornato in quello che lo include (o non è più in
      // nessuno): la riga che scrive, se c'è, è quella dell'\input. Quella giusta la trova locateRunaway.
      if (ended && runaway != null && UNCLOSED_RE.test(message)) res.push({ severity: 'error', file: ended, line: null, message, raw: block.join('\n'), runaway });
      else res.push({ severity: 'error', file: f, line: ln, message, raw: block.join('\n') });
      runaway = null;
      continue;
    }

    // --- LaTeX / package / class warnings (may span lines until a blank line)
    if ((m = /^(LaTeX(?: \w+)?|Package (\S+)|Class (\S+)) Warning:\s*(.*)$/.exec(line))) {
      const origin = m[2] || m[3] || null;
      const block = [line];
      let text = m[4];
      let j = i + 1;
      while (j < lines.length && lines[j].trim() !== '') {
        const cont = lines[j].replace(/^\([^)\s]+\)\s*/, '');
        // stop if the next line is clearly something else
        if (/^(!|l\.\d+|Overfull|Underfull|(LaTeX|Package|Class)\b.*:)/.test(lines[j])) break;
        text += ' ' + cont.trim();
        block.push(lines[j]);
        j++;
      }
      text = text.replace(/\s+/g, ' ').trim();
      const lm = /on input line (\d+)/.exec(text);
      res.push({
        severity: 'warning',
        file: file(),
        line: lm ? parseInt(lm[1], 10) : null,
        message: origin ? '[' + origin + '] ' + text : text,
        raw: block.join('\n'),
      });
      i = j - 1;
      continue;
    }

    // --- Over/underfull boxes -> info
    if (BOX_RE.test(line)) {
      const lm = /(?:at lines? |detected at line )(\d+)/.exec(line);
      res.push({
        severity: 'info',
        file: (startsInIncluded(line) && lastClosed) || file(),
        line: lm ? parseInt(lm[1], 10) : null,
        message: line.trim(),
        raw: line,
      });
      // Sotto c'è il testo della riga, fino a " []": le sue parentesi non sono file aperti o chiusi.
      if (/\\hbox/.test(line)) {
        for (let j = i + 1; j < lines.length && j <= i + 25 && lines[j].trim() !== ''; j++) {
          i = j;
          if (lines[j] === ' []') break;
        }
      }
      continue;
    }

    if (!skipsStack(line)) updateStack(line, stack, isKnown, spaced, onClose);
  }
  return res;
}

// -------------------------------------------------------- merge/order

function sameDiag(a, b) {
  // Stesso avviso su una riga troppo piena o vuota: per il log è un'informazione e vale la prima
  // riga del paragrafo, per stderr è un avviso e vale l'ultima. Il messaggio le contiene entrambe.
  if (BOX_RE.test(a.message) && BOX_RE.test(b.message)) {
    return normMsg(a.message) === normMsg(b.message)
      && (!a.file || !b.file || a.file === b.file || startsInIncluded(a.message));
  }
  if (a.severity !== b.severity) return false;
  const ma = normMsg(a.message);
  const mb = normMsg(b.message);
  const msgMatch = ma === mb || ma.includes(mb) || mb.includes(ma);
  if (!msgMatch) return false;
  if (a.runaway != null) return true; // stderr indica la riga dell'\input
  if (a.line != null && b.line != null && a.line !== b.line) return false;
  if (a.file && b.file && a.file !== b.file) return false;
  return true;
}

/**
 * @param {object} o
 * @param {string[]} [o.files] file del progetto (percorsi relativi con /), per completare i nomi
 * @param {string} [o.mainFile] file principale: i nomi negli \\input sono relativi alla sua cartella
 */
function parseDiagnostics({ log, stderr, projectDir, files, mainFile } = {}) {
  const known = fileResolver(files, mainFile);
  const all = [];
  const add = (d) => {
    const dup = all.find((x) => sameDiag(x, d));
    if (dup) {
      if (dup.runaway != null) return;
      if (dup.file == null && d.file != null) dup.file = d.file;
      if (dup.line == null && d.line != null) dup.line = d.line;
      if (dup.severity === 'info') dup.severity = d.severity;
      return;
    }
    all.push(d);
  };
  for (const d of parseLog(log, projectDir, known)) add(d);
  for (const d of parseStderr(stderr, projectDir)) add({ ...d, file: known.resolve(d.file) || d.file });

  const rank = { error: 0, warning: 1, info: 2 };
  return all
    .map((d, i) => ({ d, i }))
    .sort((x, y) => rank[x.d.severity] - rank[y.d.severity] || x.i - y.i)
    .map((x) => x.d);
}

/**
 * Un avviso di un pacchetto (inputenc.sty) non ha una riga nel progetto: indica in d.source dove
 * il file principale carica quel pacchetto, se lo carica direttamente.
 */
function locatePackages(diagnostics, { files, mainFile, mainText }) {
  const loaded = new Map(); // nome -> riga
  const text = String(mainText || '').replace(/(^|[^\\])%.*$/gm, '$1');
  for (const m of text.matchAll(/\\(?:usepackage|RequirePackage|documentclass)\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g)) {
    const line = text.slice(0, m.index).split('\n').length;
    for (const name of m[1].split(',')) if (!loaded.has(name.trim())) loaded.set(name.trim(), line);
  }
  const own = new Set(files || []);
  return diagnostics.map((d) => {
    const pkg = !own.has(d.file) && /^([^/]+)\.(?:sty|cls)$/.exec(d.file || '');
    const line = pkg && loaded.get(pkg[1]);
    return line ? { ...d, source: { file: mainFile, line } } : d;
  });
}

/** Testo senza commenti, spazi e \\par (così TeX scrive le righe vuote); at[i]: posizione nell'originale. */
function squeeze(text) {
  let s = '';
  const at = [];
  for (const m of text.matchAll(/\\par(?![A-Za-z])|\\[^]|%.*|\s+|[^]/g)) {
    const t = m[0];
    if (t === '\\par' || t[0] === '%' || /\s$/.test(t)) continue;
    for (let k = 0; k < t.length; k++) {
      s += t[k];
      at.push(m.index + k);
    }
  }
  return { s, at };
}

/** Riga di text in cui comincia l'argomento rimasto aperto, o null. */
function runawayLine(text, runaway) {
  const { s, at } = squeeze(text);
  const start = squeeze(runaway.replace(/\\ETC\.\s*$/, '').replace(/\^\^M/g, '')).s.slice(0, 60);
  const open = []; // graffe mai chiuse
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\') i++;
    else if (s[i] === '{') open.push(i);
    else if (s[i] === '}') open.pop();
  }
  const found = [];
  for (let i = start ? s.indexOf(start) : -1; i >= 0; i = s.indexOf(start, i + 1)) found.push(i);
  // Lo stesso testo può esserci più volte: conta quello con la graffa mai chiusa.
  const i = found.find((k) => open.includes(k)) ?? found.at(-1) ?? open[0];
  return i == null ? null : text.slice(0, at[i]).split('\n').length;
}

/** Trova nel sorgente la riga degli errori «File ended while scanning». readText(file) può fallire. */
async function locateRunaway(diagnostics, readText) {
  return Promise.all(diagnostics.map(async ({ runaway, ...d }) => {
    if (runaway == null) return d;
    const text = await Promise.resolve(d.file).then(readText).catch(() => null);
    return text == null ? d : { ...d, line: runawayLine(text, runaway) };
  }));
}

module.exports = { parseDiagnostics, locatePackages, locateRunaway };
