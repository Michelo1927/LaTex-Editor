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

function normMsg(m) {
  return String(m).toLowerCase().replace(/\s+/g, ' ').replace(/[.:\s]+$/, '').trim();
}

// TeX wraps log lines at 79 columns: re-join them.
function unwrap(text) {
  const raw = String(text || '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < raw.length; i++) {
    let line = raw[i];
    while (line.length === MAX_PRINT_LINE && i + 1 < raw.length && raw[i + 1] !== '') {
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

function updateStack(line, stack) {
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '(') {
      const m = /^\((?:"([^"]+)"|([^\s()]+))/.exec(line.slice(i));
      const tok = m ? (m[1] || m[2]) : null;
      if (tok && looksLikeFile(tok)) {
        stack.push(tok);
        i += m[0].length - 1;
      } else {
        stack.push(null);
      }
    } else if (ch === ')') {
      if (stack.length) stack.pop();
    }
  }
}

function currentFile(stack) {
  for (let i = stack.length - 1; i >= 0; i--) if (stack[i]) return stack[i];
  return null;
}

function parseLog(logText, projectDir) {
  const lines = unwrap(logText);
  const stack = [];
  const res = [];
  const file = () => normalizeFile(currentFile(stack), projectDir);

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    let m;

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
      res.push({ severity: 'error', file: f, line: ln, message, raw: block.join('\n') });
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
    if (/^(Overfull|Underfull) \\[hv]box/.test(line)) {
      const lm = /(?:at lines? |detected at line )(\d+)/.exec(line);
      res.push({
        severity: 'info',
        file: file(),
        line: lm ? parseInt(lm[1], 10) : null,
        message: line.trim(),
        raw: line,
      });
      continue;
    }

    if (!skipsStack(line)) updateStack(line, stack);
  }
  return res;
}

// -------------------------------------------------------- merge/order

function sameDiag(a, b) {
  if (a.severity !== b.severity) return false;
  const ma = normMsg(a.message);
  const mb = normMsg(b.message);
  const msgMatch = ma === mb || ma.includes(mb) || mb.includes(ma);
  if (!msgMatch) return false;
  if (a.line != null && b.line != null && a.line !== b.line) return false;
  if (a.file && b.file && a.file !== b.file) return false;
  return true;
}

function parseDiagnostics({ log, stderr, projectDir } = {}) {
  const all = [];
  const add = (d) => {
    const dup = all.find((x) => sameDiag(x, d));
    if (dup) {
      if (dup.file == null && d.file != null) dup.file = d.file;
      if (dup.line == null && d.line != null) dup.line = d.line;
      return;
    }
    all.push(d);
  };
  for (const d of parseLog(log, projectDir)) add(d);
  for (const d of parseStderr(stderr, projectDir)) add(d);

  const rank = { error: 0, warning: 1, info: 2 };
  return all
    .map((d, i) => ({ d, i }))
    .sort((x, y) => rank[x.d.severity] - rank[y.d.severity] || x.i - y.i)
    .map((x) => x.d);
}

module.exports = { parseDiagnostics };
