// Anteprima delle formule: trova la formula sotto il cursore e prepara il testo per KaTeX.
// Niente DOM né CodeMirror: si può importare dai test di node.

// Ambienti matematici "display" e come renderli con KaTeX (che non numera e non ha \label):
// il contenuto va dentro un ambiente equivalente senza numerazione.
const DISPLAY_ENVS = {
  equation: null, 'equation*': null, displaymath: null, math: null,
  align: 'aligned', 'align*': 'aligned', flalign: 'aligned', 'flalign*': 'aligned',
  eqnarray: 'aligned', 'eqnarray*': 'aligned', alignat: 'alignedat', 'alignat*': 'alignedat',
  gather: 'gathered', 'gather*': 'gathered', multline: 'gathered', 'multline*': 'gathered',
};

/**
 * Formula che contiene la posizione pos (estremi compresi), o null.
 * Riconosce $…$, $$…$$, \(…\), \[…\] e gli ambienti di DISPLAY_ENVS; ignora commenti e \$.
 * @returns {{ from: number, to: number, tex: string, display: boolean } | null}
 *   tex è già pronto per KaTeX (senza delimitatori, \label e \nonumber).
 */
export function findMathAt(text, pos) {
  const n = text.length;
  let i = 0;
  while (i < n && i <= pos) {
    const c = text[i];
    if (c === '%') {
      const e = text.indexOf('\n', i);
      i = e < 0 ? n : e + 1;
      continue;
    }
    let seg = null;
    if (c === '\\') {
      const nx = text[i + 1];
      if (nx === '(' || nx === '[') {
        const close = nx === '(' ? '\\)' : '\\]';
        const end = text.indexOf(close, i + 2);
        if (end >= 0) seg = { from: i, to: end + 2, body: text.slice(i + 2, end), display: nx === '[' };
      } else if (text.startsWith('\\begin', i)) {
        const m = /^\\begin\s*\{([a-zA-Z*]+)\}/.exec(text.slice(i, i + 40));
        if (m && Object.hasOwn(DISPLAY_ENVS, m[1])) {
          const endTag = `\\end{${m[1]}}`;
          const end = text.indexOf(endTag, i + m[0].length);
          if (end >= 0) {
            seg = { from: i, to: end + endTag.length, body: text.slice(i + m[0].length, end), display: m[1] !== 'math', env: m[1] };
          }
        }
      }
      if (!seg) {
        i += 2; // comando o carattere protetto (\$, \%, \\)
        continue;
      }
    } else if (c === '$') {
      const dbl = text[i + 1] === '$';
      const end = findDollar(text, i + (dbl ? 2 : 1), dbl);
      if (end < 0) {
        i += dbl ? 2 : 1;
        continue;
      }
      seg = { from: i, to: end + (dbl ? 2 : 1), body: text.slice(i + (dbl ? 2 : 1), end), display: dbl };
    } else {
      i++;
      continue;
    }
    if (pos >= seg.from && pos <= seg.to) {
      return { from: seg.from, to: seg.to, tex: katexSource(seg.body, seg.env), display: seg.display };
    }
    i = seg.to;
  }
  return null;
}

// Chiusura di $ (o $$) a partire da i, rispettando \$; una formula in linea non attraversa
// una riga vuota (fine del paragrafo), come in LaTeX.
function findDollar(text, i, dbl) {
  for (let j = i; j < text.length; j++) {
    const c = text[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '\n' && !dbl && /^\n[ \t]*\n/.test(text.slice(j, j + 40))) return -1;
    if (c === '$') {
      if (!dbl) return j;
      if (text[j + 1] === '$') return j;
    }
  }
  return -1;
}

function katexSource(body, env) {
  let tex = body
    .replace(/(?<!\\)%[^\n]*/g, '')
    .replace(/\\label\s*\{[^{}]*\}/g, '')
    .replace(/\\(?:nonumber|notag)\b/g, '')
    .trim();
  const wrap = env ? DISPLAY_ENVS[env] : null;
  if (wrap) tex = `\\begin{${wrap}}${tex}\\end{${wrap}}`;
  return tex;
}

/**
 * Macro matematiche definite nel testo, nel formato delle opzioni `macros` di KaTeX:
 * \newcommand/\renewcommand/\providecommand (senza argomento opzionale), \def senza
 * parametri e \DeclareMathOperator.
 */
export function extractMacros(text, into = {}) {
  const src = text.replace(/(?<!\\)%[^\n]*/g, '');
  const re = /\\(?:(?:re|provide)?newcommand\*?|DeclareRobustCommand\*?|def|(DeclareMathOperator)(\*?))\s*\{?\s*(\\[a-zA-Z@]+)\s*\}?\s*(\[\d\])?\s*(\[)?/g;
  let m;
  while ((m = re.exec(src))) {
    if (m[5]) continue; // argomento opzionale con valore predefinito: KaTeX non lo gestisce
    const open = src.indexOf('{', re.lastIndex - 1);
    if (open < 0 || src.slice(re.lastIndex, open).trim()) continue;
    const body = bracedBody(src, open);
    if (body == null) continue;
    into[m[3]] = m[1] ? `\\operatorname${m[2]}{${body}}` : body;
    re.lastIndex = open + body.length + 2;
  }
  return into;
}

// Contenuto della graffa che si apre in open (bilanciata, con \{ e \} protetti), o null.
function bracedBody(text, open) {
  let depth = 0;
  for (let j = open; j < text.length; j++) {
    const c = text[j];
    if (c === '\\') {
      j++;
      continue;
    }
    if (c === '{') depth++;
    else if (c === '}' && --depth === 0) return text.slice(open + 1, j);
  }
  return null;
}
