// Formatting toolbar for the LaTeX editor (CodeMirror 6).
import { snippet } from '@codemirror/autocomplete';
import { undo, redo } from '@codemirror/commands';
import { citeByline, citesOf, extractDoi, filterCites } from './bibtex.js';

/* ------------------------------------------------------------------ */
/* Pure helpers (exported for tests)                                  */
/* ------------------------------------------------------------------ */

export const SECTION_COMMANDS = ['part', 'chapter', 'section', 'subsection', 'subsubsection', 'paragraph'];
const SECTION_RE = new RegExp('^(\\s*)\\\\(?:' + SECTION_COMMANDS.join('|') + ')(\\*?)\\{(.*)\\}\\s*$');

/** Lowercase ASCII slug for labels: "Il mio Grafico!" -> "il-mio-grafico". */
export function slugify(text) {
  return String(text ?? '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
}

/** wrapText('\\textbf{', 'x') -> '\\textbf{x}'. */
export function wrapText(open, text, close = '}') {
  return `${open}${text ?? ''}${close}`;
}

/** Make user text safe inside a CodeMirror snippet template. */
function esc(text) {
  return String(text ?? '').replace(/([#$])\{/g, '$1 {');
}

/** Plain text of a snippet template (fields replaced by their default text). */
export function renderSnippet(template) {
  return template.replace(/[#$]\{(?:\d+(?::([^{}]*))?|([^{}]*))\}/g, (_m, a, b) => a ?? b ?? '');
}

function labelPart(prefix, caption, fallbackName, fieldNo) {
  const slug = slugify(caption) || slugify(fallbackName);
  return slug ? `${prefix}:${slug}` : `${prefix}:\${${fieldNo}:nome}`;
}

/** Snippet template of a figure environment. */
export function figureSnippet({ path = '', width = 0.8, caption = '', label = '' } = {}) {
  const w = Number.isFinite(+width) && +width > 0 ? +width : 0.8;
  const base = String(path).split('/').pop().replace(/\.[A-Za-z0-9]+$/, '');
  const lab = label ? esc(label) : labelPart('fig', caption, base, 2);
  const cap = caption ? esc(caption) : '${1}';
  return [
    '\\begin{figure}[htbp]',
    '  \\centering',
    `  \\includegraphics[width=${w}\\textwidth]{${esc(path)}}`,
    `  \\caption{${cap}}`,
    `  \\label{${lab}}`,
    '\\end{figure}',
  ].join('\n');
}

/** Snippet template of a table with `rows` x `cols` placeholder cells. */
export function tableSnippet(rows, cols, caption = '', label = '') {
  const r = Math.max(1, Math.min(20, Math.floor(+rows) || 1));
  const c = Math.max(1, Math.min(20, Math.floor(+cols) || 1));
  let n = 0;
  const lines = [
    '\\begin{table}[htbp]',
    '  \\centering',
    `  \\begin{tabular}{${'l'.repeat(c)}}`,
    '    \\hline',
  ];
  for (let i = 0; i < r; i++) {
    const cells = [];
    for (let j = 0; j < c; j++) cells.push(`\${${++n}:${i === 0 ? 'titolo' : 'testo'}}`);
    lines.push(`    ${cells.join(' & ')} \\\\`, '    \\hline');
  }
  lines.push('  \\end{tabular}');
  const cap = caption ? esc(caption) : `\${${++n}}`;
  lines.push(`  \\caption{${cap}}`);
  lines.push(`  \\label{${label ? esc(label) : labelPart('tab', caption, '', ++n)}}`);
  lines.push('\\end{table}');
  return lines.join('\n');
}

/** Wrap text lines in itemize/enumerate, one \item per non-empty line. */
export function listText(env, text) {
  const lines = String(text ?? '').split('\n').map((l) => l.trim().replace(/^\\item\s*/, '')).filter(Boolean);
  if (!lines.length) lines.push('');
  return `\\begin{${env}}\n${lines.map((l) => `  \\item ${l}`.trimEnd()).join('\n')}\n\\end{${env}}`;
}

/** Replace the sectioning command of a line; null if the line has none. */
export function changeSectionLine(line, cmd) {
  const m = SECTION_RE.exec(line);
  return m ? `${m[1]}\\${cmd}${m[2]}{${m[3]}}` : null;
}

/** Toggle `%` comments on all lines of a block. */
export function toggleCommentText(text) {
  const lines = String(text).split('\n');
  const body = lines.filter((l) => l.trim());
  const allCommented = body.length > 0 && body.every((l) => /^\s*%/.test(l));
  return lines
    .map((l) => {
      if (!l.trim()) return l;
      return allCommented ? l.replace(/^(\s*)% ?/, '$1') : l.replace(/^(\s*)/, '$1% ');
    })
    .join('\n');
}

/** Case-insensitive filter, prefix matches first. */
export function filterItems(items, query) {
  const q = String(query ?? '').trim().toLowerCase();
  if (!q) return items.slice();
  const pre = [];
  const inc = [];
  for (const it of items) {
    const s = String(it).toLowerCase();
    if (s.startsWith(q)) pre.push(it);
    else if (s.includes(q)) inc.push(it);
  }
  return pre.concat(inc);
}

/** Righe del popover «Citazione»: l'aggiunta dal DOI, se se n'è scritto uno, poi le voci trovate. */
export function citeRows(cites, query, withDoi) {
  const doi = withDoi ? extractDoi(query) : null;
  return doi ? [{ doi }, ...filterCites(cites, doi)] : filterCites(cites, query);
}

/* ------------------------------------------------------------------ */
/* CSS                                                                 */
/* ------------------------------------------------------------------ */

const CSS = `
.fb-bar{position:relative;display:flex;flex-wrap:wrap;align-items:center;gap:2px 2px;box-sizing:border-box;min-height:34px;padding:3px 6px;background:var(--panel-2);border-bottom:1px solid var(--border);color:var(--text);font-size:13px;flex:none;user-select:none}
.fb-groups{display:flex;flex-wrap:wrap;align-items:center;gap:2px 0;flex:1;min-width:0;margin-left:-13px;clip-path:inset(-4px -4px -4px 9px)}
/* Ogni gruppo porta con sé la sua riga verticale: a inizio riga finisce nella parte tagliata da .fb-groups. */
.fb-group{display:flex;align-items:center;gap:1px;padding-left:13px;background:linear-gradient(var(--border),var(--border)) 6px center/1px 18px no-repeat}
.fb-btn{display:inline-flex;align-items:center;justify-content:center;gap:3px;height:28px;min-width:28px;padding:0 6px;box-sizing:border-box;border:0;border-radius:var(--radius);background:transparent;color:var(--text);font:inherit;font-size:13px;line-height:1;cursor:pointer}
.fb-btn:hover{background:var(--hover)}
.fb-btn:active,.fb-btn.fb-open{background:var(--selected)}
.fb-btn:disabled{opacity:.4;cursor:default;background:transparent}
.fb-btn svg{width:16px;height:16px;fill:none;stroke:currentColor;stroke-width:1.6;stroke-linecap:round;stroke-linejoin:round}
.fb-btn .fb-mono{font-family:var(--font-mono);font-weight:600}
.fb-pop{position:absolute;z-index:60;min-width:200px;max-width:calc(100% - 8px);box-sizing:border-box;padding:6px;background:var(--panel);border:1px solid var(--border);border-radius:var(--radius);box-shadow:var(--shadow);color:var(--text)}
.fb-pop input[type=text],.fb-pop input[type=number]{width:100%;box-sizing:border-box;height:26px;padding:0 6px;border:1px solid var(--border);border-radius:calc(var(--radius) - 2px);background:var(--panel-2);color:var(--text);font:inherit;font-size:13px;outline:none}
.fb-pop input:focus{border-color:var(--accent)}
.fb-list{list-style:none;margin:6px 0 0;padding:0;max-height:220px;overflow:auto}
.fb-list li,.fb-menu-item{padding:4px 8px;border-radius:calc(var(--radius) - 2px);cursor:pointer;font-size:13px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.fb-list li.fb-active,.fb-list li:hover,.fb-menu-item:hover{background:var(--selected)}
.fb-cite{width:420px}
.fb-cite .fb-list{max-height:min(300px,max(96px,var(--fb-room,300px)))}
.fb-cite .fb-list li>div{display:flex;align-items:baseline;gap:12px;min-width:0}
.fb-cite .fb-list span{overflow:hidden;text-overflow:ellipsis}
.fb-by{flex:1 1 auto;min-width:0}
.fb-key{flex:0 1 auto;max-width:60%;font-family:var(--font-mono);font-size:12px}
.fb-key:first-child{max-width:100%;color:var(--text)}
.fb-by+.fb-key,.fb-title{color:var(--text-dim)}
.fb-title{font-size:12px;line-height:1.4}
.fb-list .fb-active span,.fb-list li:hover span{color:var(--text)}
.fb-add{font-weight:600}
.fb-empty{padding:6px 8px;color:var(--text-dim);font-size:12px;white-space:normal}
.fb-menu-item{display:block;width:100%;border:0;background:transparent;color:var(--text);text-align:left;font:inherit;font-size:13px}
.fb-menu-item:focus{outline:none}
.fb-menu-item:focus-visible{background:var(--selected)}
.fb-form{display:grid;grid-template-columns:auto 1fr;gap:6px 8px;align-items:center;width:300px;max-width:100%}
.fb-form label{color:var(--text-dim);font-size:12px}
.fb-measure{display:flex;align-items:center;gap:8px}
.fb-measure input{flex:0 1 80px;min-width:0}
.fb-hint{color:var(--text-dim);font-size:12px}
.fb-actions{grid-column:1/3;display:flex;justify-content:flex-end;gap:6px;margin-top:2px}
.fb-primary{height:26px;padding:0 12px;border:0;border-radius:calc(var(--radius) - 2px);background:var(--accent);color:#fff;font:inherit;font-size:13px;cursor:pointer}
.fb-primary:hover{background:var(--accent-hover,var(--accent))}
.fb-grid{display:grid;grid-template-columns:repeat(8,20px);gap:2px;margin:2px 0 6px}
.fb-cell{width:20px;height:20px;box-sizing:border-box;border:1px solid var(--border);border-radius:3px;background:var(--panel-2);cursor:pointer}
.fb-cell.fb-on{background:var(--accent-soft);border-color:var(--accent)}
.fb-grid-info{margin-bottom:6px;color:var(--text-dim);font-size:12px;text-align:center}
`;

function injectStyle() {
  if (document.getElementById('formatbar-style')) return;
  const s = document.createElement('style');
  s.id = 'formatbar-style';
  s.textContent = CSS;
  document.head.appendChild(s);
}

/* ------------------------------------------------------------------ */
/* Icons                                                               */
/* ------------------------------------------------------------------ */

const svg = (inner) => `<svg viewBox="0 0 16 16" aria-hidden="true">${inner}</svg>`;
const ICONS = {
  undo: svg('<path d="M3 6h6.5a3.5 3.5 0 0 1 0 7H6"/><path d="M5.5 3.5 3 6l2.5 2.5"/>'),
  redo: svg('<path d="M13 6H6.5a3.5 3.5 0 0 0 0 7H10"/><path d="M10.5 3.5 13 6l-2.5 2.5"/>'),
  ul: svg('<circle cx="3" cy="4" r=".8"/><circle cx="3" cy="8" r=".8"/><circle cx="3" cy="12" r=".8"/><path d="M6 4h8M6 8h8M6 12h8"/>'),
  ol: svg('<path d="M6 4h8M6 8h8M6 12h8"/><path d="M2 3.2l1-.5v3M2 9.5h2l-2 2.3h2" stroke-width="1.1"/>'),
  link: svg('<path d="M6.5 9.5a3 3 0 0 0 4.2 0l2.3-2.3a3 3 0 0 0-4.2-4.2l-.8.8"/><path d="M9.5 6.5a3 3 0 0 0-4.2 0L3 8.8a3 3 0 0 0 4.2 4.2l.8-.8"/>'),
  figure: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><circle cx="6" cy="7" r="1.2"/><path d="M2.5 12l3.5-3 2.5 2 2-1.5 3 2.5"/>'),
  table: svg('<rect x="2" y="3" width="12" height="10" rx="1.5"/><path d="M2 7h12M2 10h12M6.7 3v10M10.3 3v10"/>'),
};

/* ------------------------------------------------------------------ */
/* Toolbar                                                             */
/* ------------------------------------------------------------------ */

let uid = 0;

export function createFormatBar(container, { getView, getImages, getIndex, onZoteroCite, onAddDoi } = {}) {
  injectStyle();
  const id = ++uid;
  const root = document.createElement('div');
  root.className = 'fb-bar';
  root.setAttribute('role', 'toolbar');
  root.setAttribute('aria-label', 'Formattazione');
  const groups = document.createElement('div');
  groups.className = 'fb-groups';
  root.appendChild(groups);
  container.appendChild(root);

  const buttons = [];
  let enabled = true;
  let pop = null; // { el, anchor, off }

  const view = () => (getView ? getView() : null) || null;
  const done = (v) => v && v.focus();

  /* ---------- editor actions ---------- */

  function selection(v) {
    const { from, to } = v.state.selection.main;
    return { from, to, text: v.state.sliceDoc(from, to) };
  }

  function insertSnippet(v, template, range) {
    const { from, to } = range || selection(v);
    snippet(template)(v, null, from, to);
    done(v);
  }

  /** Wrap the selection, or insert open+close with the cursor between. */
  function wrapSel(open, close = '}') {
    const v = view();
    if (!v) return;
    const s = selection(v);
    if (s.from === s.to) {
      insertSnippet(v, `${esc(open)}\${}${esc(close)}`, s);
      return;
    }
    v.dispatch({
      changes: { from: s.from, to: s.to, insert: wrapText(open, s.text, close) },
      selection: { anchor: s.from + open.length, head: s.from + open.length + s.text.length },
      scrollIntoView: true,
    });
    done(v);
  }

  function linesRange(v) {
    const s = selection(v);
    const a = v.state.doc.lineAt(s.from);
    const b = v.state.doc.lineAt(s.to);
    return { from: a.from, to: b.to, empty: s.from === s.to };
  }

  function makeList(env) {
    const v = view();
    if (!v) return;
    const s = selection(v);
    if (s.from === s.to) {
      insertSnippet(v, `\\begin{${env}}\n  \\item \${}\n\\end{${env}}`, s);
      return;
    }
    const r = linesRange(v);
    v.dispatch({
      changes: { from: r.from, to: r.to, insert: listText(env, v.state.sliceDoc(r.from, r.to)) },
      scrollIntoView: true,
    });
    done(v);
  }

  function applySection(cmd) {
    const v = view();
    if (!v) return;
    const s = selection(v);
    const line = v.state.doc.lineAt(s.from);
    const changed = changeSectionLine(line.text, cmd);
    if (changed !== null) {
      v.dispatch({ changes: { from: line.from, to: line.to, insert: changed } });
      done(v);
    } else {
      wrapSel(`\\${cmd}{`, '}');
    }
  }

  function toggleComment() {
    const v = view();
    if (!v) return;
    const r = linesRange(v);
    v.dispatch({
      changes: { from: r.from, to: r.to, insert: toggleCommentText(v.state.sliceDoc(r.from, r.to)) },
    });
    done(v);
  }

  function insertRef(cmd, value) {
    const v = view();
    if (!v) return;
    const s = selection(v);
    const text = `\\${cmd}{${value}}`;
    v.dispatch({
      changes: { from: s.from, to: s.to, insert: text },
      selection: { anchor: s.from + text.length },
      scrollIntoView: true,
    });
    done(v);
  }

  function insertLink() {
    const v = view();
    if (!v) return;
    const s = selection(v);
    const url = 'https://';
    const text = s.from === s.to ? 'testo' : s.text;
    const out = `\\href{${url}}{${text}}`;
    const start = s.from + '\\href{'.length;
    v.dispatch({
      changes: { from: s.from, to: s.to, insert: out },
      selection: { anchor: start, head: start + url.length },
      scrollIntoView: true,
    });
    done(v);
  }

  function undoRedo(fn) {
    const v = view();
    if (!v) return;
    fn(v);
    done(v);
  }

  /* ---------- popovers ---------- */

  function closePopover() {
    if (!pop) return;
    pop.off();
    pop.el.remove();
    pop.anchor.classList.remove('fb-open');
    pop = null;
  }

  function cancelPopover() {
    closePopover();
    done(view());
  }

  function openPopover(anchor, build) {
    if (!enabled) return;
    if (pop && pop.anchor === anchor) {
      closePopover();
      return;
    }
    closePopover();
    const el = document.createElement('div');
    el.className = 'fb-pop';
    root.appendChild(el);
    build(el);
    const maxLeft = Math.max(0, root.clientWidth - el.offsetWidth - 4);
    el.style.left = `${Math.max(0, Math.min(anchor.offsetLeft, maxLeft))}px`;
    el.style.top = `${anchor.offsetTop + anchor.offsetHeight + 2}px`;
    anchor.classList.add('fb-open');
    const onDown = (e) => {
      if (!el.contains(e.target) && !anchor.contains(e.target)) closePopover();
    };
    const onKey = (e) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        cancelPopover();
      }
    };
    document.addEventListener('mousedown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    pop = {
      el,
      anchor,
      off() {
        document.removeEventListener('mousedown', onDown, true);
        document.removeEventListener('keydown', onKey, true);
      },
    };
    const first = el.querySelector('input,button');
    if (first) first.focus();
  }

  function mk(tag, cls, text) {
    const e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text != null) e.textContent = text;
    return e;
  }

  function sectionMenu(el) {
    const labels = {
      part: 'Parte', chapter: 'Capitolo', section: 'Sezione',
      subsection: 'Sottosezione', subsubsection: 'Sotto-sottosezione', paragraph: 'Paragrafo',
    };
    for (const cmd of SECTION_COMMANDS) {
      const b = mk('button', 'fb-menu-item', `${labels[cmd]}  \\${cmd}`);
      b.type = 'button';
      b.addEventListener('click', () => {
        closePopover();
        applySection(cmd);
      });
      b.addEventListener('keydown', (e) => {
        const sib = e.key === 'ArrowDown' ? b.nextElementSibling : e.key === 'ArrowUp' ? b.previousElementSibling : null;
        if (sib) {
          e.preventDefault();
          sib.focus();
        }
      });
      el.appendChild(b);
    }
  }

  /**
   * Campo con elenco filtrato. `find(testo)` dà le voci da mostrare, `paint(li, voce)` le disegna,
   * `allowTyped(testo)` dice se Invio può inserire il testo digitato quando non c'è nulla.
   */
  function picker(el, items, placeholder, emptyText, onPick, {
    find = (q) => filterItems(items, q),
    paint = (li, it) => { li.textContent = it; },
    allowTyped = () => true,
  } = {}) {
    const input = mk('input');
    input.type = 'text';
    input.placeholder = placeholder;
    const list = mk('ul', 'fb-list');
    el.append(input, list);
    let shown = [];
    let active = 0;
    const pick = (value) => {
      closePopover();
      onPick(value);
    };
    function render() {
      shown = find(input.value).slice(0, 200);
      active = Math.min(active, Math.max(0, shown.length - 1));
      list.textContent = '';
      if (!shown.length) {
        const typed = input.value.trim();
        const none = allowTyped(typed) ? 'Nessun risultato: Invio inserisce il testo digitato.' : 'Nessun risultato.';
        list.appendChild(mk('li', 'fb-empty', typed ? none : emptyText));
        return;
      }
      shown.forEach((it, i) => {
        const li = mk('li', i === active ? 'fb-active' : '');
        paint(li, it);
        li.addEventListener('mousedown', (e) => {
          e.preventDefault();
          pick(it);
        });
        list.appendChild(li);
      });
      const cur = list.children[active];
      if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'nearest' });
    }
    input.addEventListener('input', () => {
      active = 0;
      render();
    });
    input.addEventListener('keydown', (e) => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault();
        if (shown.length) active = (active + (e.key === 'ArrowDown' ? 1 : shown.length - 1)) % shown.length;
        render();
      } else if (e.key === 'Enter') {
        e.preventDefault();
        const typed = input.value.trim();
        const v = shown.length ? shown[active] : allowTyped(typed) && typed;
        if (v) pick(v);
      }
    });
    render();
  }

  function paintCite(li, it) {
    if (it.doi) {
      li.classList.add('fb-add');
      li.textContent = `Aggiungi dal DOI ${it.doi}`;
      li.title = it.doi;
      return;
    }
    const by = citeByline(it);
    const top = mk('div');
    if (by) top.appendChild(mk('span', 'fb-by', by));
    top.appendChild(mk('span', 'fb-key', it.key));
    li.appendChild(top);
    if (it.title) {
      const bottom = mk('div');
      bottom.appendChild(mk('span', 'fb-title', it.title));
      li.appendChild(bottom);
    }
    li.title = [it.key, by, it.title].filter(Boolean).join('\n');
  }

  function citePicker(el, anchor) {
    const withDoi = typeof onAddDoi === 'function';
    const cites = citesOf(idx());
    el.classList.add('fb-cite');
    // L'elenco non scende sotto il bordo della finestra: 52 = campo, margini e bordi.
    const room = window.innerHeight - anchor.getBoundingClientRect().bottom - 52;
    el.style.setProperty('--fb-room', `${Math.floor(room)}px`);
    picker(
      el,
      cites,
      withDoi ? 'Autore, titolo, chiave o DOI…' : 'Autore, titolo o chiave…',
      withDoi ? 'Nessuna citazione nel progetto. Incolla un DOI per aggiungerne una.' : 'Nessuna citazione nel progetto.',
      (it) => {
        if (it.doi) {
          done(view());
          onAddDoi(it.doi);
        } else insertRef('cite', it.key ?? it);
      },
      {
        find: (q) => citeRows(cites, q, withDoi),
        paint: paintCite,
        // Più parole sono una ricerca, non una chiave (ma «uno, due» sono due chiavi).
        allowTyped: (q) => !/[^\s,]\s+[^\s,]/.test(q),
      },
    );
  }

  function figureForm(el) {
    const images = (getImages && getImages()) || [];
    const form = mk('div', 'fb-form');
    const field = (label, input) => {
      const l = mk('label', '', label);
      input.id = `fb-fig-${id}-${form.childElementCount}`;
      l.htmlFor = input.id;
      form.append(l, input);
      return input;
    };
    const path = mk('input');
    path.type = 'text';
    path.placeholder = 'immagini/figura';
    const dl = mk('datalist');
    dl.id = `fb-img-${id}`;
    for (const p of images) dl.appendChild(Object.assign(document.createElement('option'), { value: p }));
    path.setAttribute('list', dl.id);
    field('Immagine', path);
    form.appendChild(dl);
    const width = mk('input');
    width.type = 'number';
    width.min = '0.1';
    width.max = '1';
    width.step = '0.05';
    width.value = '0.8';
    field('Larghezza', width);
    const hint = mk('span', 'fb-hint', '1 = tutta la riga');
    hint.id = `${width.id}-nota`;
    width.setAttribute('aria-describedby', hint.id);
    const cell = mk('div', 'fb-measure');
    width.replaceWith(cell);
    cell.append(width, hint);
    const caption = field('Didascalia', Object.assign(mk('input'), { type: 'text' }));
    const label = field('Etichetta', Object.assign(mk('input'), { type: 'text', placeholder: 'fig:nome' }));
    let labelTouched = false;
    const suggest = () => {
      if (labelTouched) return;
      const base = path.value.split('/').pop().replace(/\.[A-Za-z0-9]+$/, '');
      const slug = slugify(caption.value) || slugify(base);
      label.value = slug ? `fig:${slug}` : '';
    };
    label.addEventListener('input', () => { labelTouched = true; });
    path.addEventListener('input', suggest);
    caption.addEventListener('input', suggest);
    const actions = mk('div', 'fb-actions');
    const ok = mk('button', 'fb-primary', 'Inserisci');
    ok.type = 'button';
    actions.appendChild(ok);
    form.appendChild(actions);
    const submit = () => {
      const v = view();
      closePopover();
      if (!v) return;
      const tpl = figureSnippet({
        path: path.value.trim() || 'immagine',
        width: parseFloat(width.value) || 0.8,
        caption: caption.value.trim(),
        label: label.value.trim(),
      });
      insertSnippet(v, tpl);
    };
    ok.addEventListener('click', submit);
    form.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        submit();
      }
    });
    el.appendChild(form);
  }

  function tableGrid(el) {
    const info = mk('div', 'fb-grid-info', 'Scegli righe × colonne');
    const grid = mk('div', 'fb-grid');
    const cells = [];
    let sel = [0, 0];
    const paint = (r, c) => {
      sel = [r, c];
      cells.forEach((cell, i) => {
        cell.classList.toggle('fb-on', Math.floor(i / 8) < r && (i % 8) < c);
      });
      info.textContent = r && c ? `${r} × ${c}` : 'Scegli righe × colonne';
    };
    const caption = Object.assign(mk('input'), { type: 'text', placeholder: 'Didascalia (facoltativa)' });
    const insert = (r, c) => {
      const v = view();
      const cap = caption.value.trim();
      closePopover();
      if (v) insertSnippet(v, tableSnippet(r, c, cap));
    };
    for (let i = 0; i < 64; i++) {
      const cell = mk('div', 'fb-cell');
      const r = Math.floor(i / 8) + 1;
      const c = (i % 8) + 1;
      cell.addEventListener('mouseenter', () => paint(r, c));
      cell.addEventListener('click', () => insert(r, c));
      cells.push(cell);
      grid.appendChild(cell);
    }
    caption.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        if (sel[0] && sel[1]) insert(sel[0], sel[1]);
      }
    });
    el.append(grid, info, caption);
  }

  /* ---------- buttons ---------- */

  function addGroup(defs) {
    const g = mk('div', 'fb-group');
    g.setAttribute('role', 'group');
    for (const d of defs) {
      const b = mk('button', 'fb-btn');
      b.type = 'button';
      b.title = d.title;
      b.setAttribute('aria-label', d.title.replace(/\s*\(.*\)$/, ''));
      if (d.icon) b.innerHTML = d.icon;
      else if (d.html) b.innerHTML = d.html;
      else b.textContent = d.text;
      // keep editor focus/selection while clicking
      b.addEventListener('mousedown', (e) => e.preventDefault());
      b.addEventListener('click', () => {
        if (!enabled) return;
        if (d.popover) openPopover(b, (el) => d.popover(el, b));
        else {
          closePopover();
          d.run();
        }
      });
      d.el = b;
      buttons.push(b);
      g.appendChild(b);
    }
    groups.appendChild(g);
  }

  const idx = () => (getIndex && getIndex()) || { labels: [], citeKeys: [] };
  const actions = {};
  const def = (name, d) => {
    actions[name] = d;
    return d;
  };

  addGroup([
    def('undo', { title: 'Annulla (Ctrl+Z)', icon: ICONS.undo, run: () => undoRedo(undo) }),
    def('redo', { title: 'Ripeti (Ctrl+Y)', icon: ICONS.redo, run: () => undoRedo(redo) }),
  ]);
  addGroup([
    def('section', {
      title: 'Sezione: part, chapter, section, …',
      html: 'Sezione <span aria-hidden="true">▾</span>',
      popover: sectionMenu,
    }),
  ]);
  addGroup([
    def('bold', { title: 'Grassetto (Ctrl+B)', html: '<b>B</b>', run: () => wrapSel('\\textbf{') }),
    def('italic', { title: 'Corsivo (Ctrl+I)', html: '<i style="font-family:serif">I</i>', run: () => wrapSel('\\textit{') }),
    def('mono', { title: 'Monospazio (\\texttt)', html: '<span class="fb-mono">T</span>', run: () => wrapSel('\\texttt{') }),
  ]);
  addGroup([
    def('ul', { title: 'Elenco puntato (itemize)', icon: ICONS.ul, run: () => makeList('itemize') }),
    def('ol', { title: 'Elenco numerato (enumerate)', icon: ICONS.ol, run: () => makeList('enumerate') }),
  ]);
  addGroup([
    def('math', { title: 'Formula in linea ($…$)', text: '$', run: () => wrapSel('$', '$') }),
    def('display', {
      title: 'Formula display (equation)',
      text: 'Σ',
      run: () => {
        const v = view();
        if (!v) return;
        const s = selection(v);
        if (s.from === s.to) insertSnippet(v, '\\begin{equation}\n  ${}\n\\end{equation}', s);
        else wrapSel('\\begin{equation}\n  ', '\n\\end{equation}');
      },
    }),
  ]);
  const citeDefs = [
    def('ref', {
      title: 'Riferimento a una label (\\ref)',
      text: '§',
      popover: (el) => picker(el, idx().labels || [], 'Filtra le label…', 'Nessuna label nel progetto.', (v) => insertRef('ref', v)),
    }),
    def('cite', {
      title: 'Citazione (\\cite)',
      text: '❝',
      popover: citePicker,
    }),
  ];
  if (typeof onZoteroCite === 'function') {
    citeDefs.push(def('zotero', {
      title: 'Cita da Zotero',
      text: 'Zotero',
      run: () => onZoteroCite(),
    }));
  }
  citeDefs.push(def('link', { title: 'Link (\\href)', icon: ICONS.link, run: insertLink }));
  addGroup(citeDefs);
  addGroup([
    def('figure', { title: 'Figura', icon: ICONS.figure, popover: figureForm }),
    def('table', { title: 'Tabella', icon: ICONS.table, popover: tableGrid }),
  ]);
  addGroup([
    def('comment', { title: 'Commenta / decommenta (Ctrl+/)', text: '%', run: toggleComment }),
  ]);

  return {
    /** Enable or disable every button (closes any open popover). */
    setEnabled(on) {
      enabled = !!on;
      if (!enabled) closePopover();
      for (const b of buttons) b.disabled = !enabled;
    },
    /** Run an action by name (e.g. 'bold'), for keyboard shortcuts. */
    run(name) {
      const d = actions[name];
      if (enabled && d && d.run) d.run();
    },
    destroy() {
      closePopover();
      root.remove();
    },
  };
}
