// Pannello «Controllo prima della consegna»: l'elenco di runChecks (checks.js) in gruppi richiudibili.

const STYLE_ID = 'checkspanel-style';
const MAX_ROWS = 200; // per gruppo, poi un pulsante mostra il resto
const LONG_INFO = 10; // un gruppo di sole informazioni più lungo di così parte chiuso
const CSS = `
.cp-root { height: 100%; overflow: auto; box-sizing: border-box; container-type: inline-size; background: var(--panel); color: var(--text); }
.cp-root button { font: inherit; color: inherit; text-align: left; border: 0; border-radius: 0; background: transparent; cursor: pointer; }
.cp-root button:focus-visible { outline: 2px solid var(--accent); outline-offset: -2px; }
.cp-root .cp-head { position: sticky; top: 0; z-index: 1; display: flex; align-items: center; gap: 8px; width: 100%; min-height: 28px;
  padding: 4px 12px 4px 9px; box-sizing: border-box; background: var(--panel-2); border-bottom: 1px solid var(--border);
  border-left: 3px solid transparent; font-weight: 600; font-size: 12px; }
.cp-root .cp-head:hover { background: var(--hover); }
.cp-toggle { flex: 0 0 12px; font-size: 9px; text-align: center; color: var(--text-dim); }
.cp-title { min-width: 0; overflow-wrap: anywhere; }
.cp-count { flex: 0 0 auto; font-variant-numeric: tabular-nums; }
.cp-error > .cp-head { border-left-color: var(--error); }
.cp-warning > .cp-head { border-left-color: var(--warning); }
.cp-info > .cp-head { border-left-color: var(--info); }
.cp-error .cp-count { color: var(--error-text); }
.cp-warning .cp-count { color: var(--warning-text); }
.cp-info .cp-count { color: var(--info-text); }
.cp-row, .cp-root .cp-row { display: flex; gap: 10px; width: 100%; box-sizing: border-box; padding: 6px 12px 6px 32px; border-bottom: 1px solid var(--border); }
.cp-row { scroll-margin-top: 30px; } /* non sotto il titolo fermo in alto */
.cp-root button.cp-row:hover { background: var(--hover); }
.cp-msg { flex: 1; min-width: 0; overflow-wrap: anywhere; }
.cp-loc { flex: 0 1 auto; max-width: 45%; overflow: hidden; text-overflow: ellipsis; white-space: nowrap; padding-top: 1px;
  font-family: var(--font-mono); font-size: 11px; color: var(--text-dim); }
.cp-root .cp-more { width: 100%; padding: 6px 12px 6px 32px; border-bottom: 1px solid var(--border); color: var(--accent-text); font-weight: 600; font-size: 12px; }
.cp-root .cp-more:hover { background: var(--hover); }
.cp-ok { padding: 14px 18px 4px; font-weight: 600; color: var(--accent-text); }
.cp-note { padding: 8px 18px; font-size: 12px; color: var(--text-dim); }
@container (max-width: 480px) {
  .cp-row, .cp-root .cp-row { flex-wrap: wrap; row-gap: 2px; }
  .cp-msg { flex-basis: 100%; }
  .cp-loc { max-width: 100%; }
}
`;

function injectStyle() {
  if (typeof document === 'undefined' || document.getElementById(STYLE_ID)) return;
  const s = document.createElement('style');
  s.id = STYLE_ID;
  s.textContent = CSS;
  document.head.appendChild(s);
}

function el(tag, className, text) {
  const e = document.createElement(tag);
  e.className = className;
  if (tag === 'button') e.type = 'button';
  if (text != null) e.textContent = text;
  return e;
}

export class ChecksPanel {
  constructor(container, { onOpen } = {}) {
    injectStyle();
    this.onOpen = onOpen || (() => {});
    this.open = new Map(); // id del gruppo -> aperto o chiuso, se l'ha deciso l'utente
    this.root = el('div', 'cp-root');
    this.root.addEventListener('keydown', (e) => this._arrows(e));
    container.appendChild(this.root);
  }

  /** groups: risultato di runChecks. compiled: c'è una compilazione di cui fidarsi; stale: il testo è cambiato dopo. */
  render(groups, { compiled = false, stale = false, noMain = false } = {}) {
    const top = this.root.scrollTop;
    const focus = this._buttons().indexOf(document.activeElement);
    const list = groups || [];
    const parts = list.map((g) => this._group(g));
    if (noMain) {
      parts.push(el('div', 'cp-note', 'Per fare il controllo serve il file principale: sceglilo con il tasto destro nell\'elenco dei file.'));
    } else if (!list.length) {
      parts.push(el('div', 'cp-ok', compiled && !stale ? '✓ Tutto a posto: non resta niente da sistemare.' : '✓ Nessun problema nei sorgenti.'));
    }
    if (compiled && stale) parts.push(el('div', 'cp-note', 'Il testo è cambiato dopo l\'ultima compilazione: ricompila per un controllo aggiornato.'));
    if (!compiled && !noMain) parts.push(el('div', 'cp-note', 'Le righe che escono dal margine si vedono solo dopo aver compilato.'));
    this.root.replaceChildren(...parts);
    this.root.scrollTop = top;
    if (focus >= 0) {
      const buttons = this._buttons();
      buttons[Math.min(focus, buttons.length - 1)]?.focus({ preventScroll: true });
    }
  }

  /** Svuota il pannello (per esempio quando si cambia progetto). */
  clear() {
    this.open.clear();
    this.root.replaceChildren();
  }

  _group(g) {
    const box = el('div', `cp-group cp-${g.severity}`);
    const head = el('button', 'cp-head');
    const toggle = el('span', 'cp-toggle');
    toggle.setAttribute('aria-hidden', 'true');
    head.append(toggle, el('span', 'cp-title', g.title), el('span', 'cp-count', String(g.items.length)));
    const body = el('div', 'cp-body');
    box.append(head, body);
    const show = (open) => {
      toggle.textContent = open ? '▼' : '▶';
      head.setAttribute('aria-expanded', String(open));
      body.hidden = !open;
      if (open && !body.firstChild) this._rows(body, g.items, MAX_ROWS); // righe create solo se servono
    };
    show(this.open.get(g.id) ?? !(g.severity === 'info' && g.items.length > LONG_INFO));
    head.addEventListener('click', () => {
      const open = body.hidden;
      this.open.set(g.id, open);
      show(open);
    });
    return box;
  }

  _rows(body, items, max) {
    for (const it of items.slice(0, max)) {
      const row = el(it.file ? 'button' : 'div', 'cp-row');
      row.append(el('span', 'cp-msg', it.message));
      if (it.file) {
        const where = `${it.file}${it.line ? ':' + it.line : ''}`;
        const loc = el('span', 'cp-loc', where);
        loc.title = where;
        row.append(loc);
        row.addEventListener('click', () => this.onOpen(it.file, it.line));
      }
      body.append(row);
    }
    const rest = items.slice(max);
    if (!rest.length) return;
    const more = el('button', 'cp-more', rest.length === 1 ? 'Mostra l\'ultima' : `Mostra le altre ${rest.length}`);
    more.addEventListener('click', () => {
      const before = more.previousSibling;
      more.remove();
      this._rows(body, rest, Infinity);
      const next = before.nextSibling;
      if (next.tagName === 'BUTTON') next.focus({ preventScroll: true });
    });
    body.append(more);
  }

  _buttons() {
    return [...this.root.querySelectorAll('button')].filter((b) => !b.closest('.cp-body[hidden]'));
  }

  /** Frecce su e giù per scorrere le righe, Invio o Spazio per aprirle. */
  _arrows(e) {
    if ((e.key !== 'ArrowDown' && e.key !== 'ArrowUp') || e.ctrlKey || e.altKey || e.metaKey || e.shiftKey) return;
    const buttons = this._buttons();
    const i = buttons.indexOf(document.activeElement);
    if (i < 0) return;
    e.preventDefault();
    buttons[i + (e.key === 'ArrowDown' ? 1 : -1)]?.focus();
  }
}
