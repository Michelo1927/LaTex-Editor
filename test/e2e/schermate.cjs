'use strict';
// Schermate dell'app vera da guardare (npm run schermate): temi, finestra piccola, pannelli, menu,
// finestre di dialogo. Non sono prove: nessuno decide qui se una schermata è bella, ma lo script
// dice cosa si può misurare (testo tagliato, pulsanti senza nome, contrasto basso).
// Immagini in schermate/ (fuori da git), con nome gruppo-cosa-misura-tema.png.
// Non si vedono: barra del titolo, barra dei menu di Windows, finestre «Apri» e «Salva».
const fs = require('fs');
const path = require('path');
const { dialog, nativeImage } = require('electron');

// Misure della finestra intera: la minima consentita, un portatile piccolo e uno schermo grande
// (senza la barra di Windows).
const MISURE = { minima: [900, 560], portatile: [1366, 728], grande: [1920, 1040] };
const TEMI = ['chiaro', 'scuro'];

// ---------------------------------------------------------------- un progetto credibile
const TESI = {
  'main.tex': `\\documentclass[11pt]{report}
\\usepackage{amsmath,graphicx}
\\title{Il volo notturno dei gufi}
\\author{Una studentessa}
\\date{}
\\begin{document}
\\maketitle
\\tableofcontents
\\input{capitoli/introduzione}
\\input{capitoli/metodo}
\\input{capitoli/risultati-delle-osservazioni-sul-campo}
\\begin{thebibliography}{9} % non BibTeX: senza rete gli stili possono mancare
\\bibitem{rossi} Anna Rossi. Ali silenziose. 2019.
\\end{thebibliography}
\\end{document}
`,
  'capitoli/introduzione.tex': `\\chapter{Introduzione}\\label{cap:intro}

I gufi cacciano di notte, quasi in silenzio. Questa tesi misura \\textbf{quanto} silenzio serve
davvero, confrontando il volo di tre specie~\\cite{rossi}. % da rivedere con il relatore

\\section{Perché di notte}
Di notte le prede sentono meglio di quanto vedano. Il rumore delle ali conta più del colore
delle penne, come si vede nella figura~\\ref{fig:rumore}.

\\begin{itemize}
  \\item il bordo delle penne è sfrangiato;
  \\item le ali sono grandi rispetto al peso;
  \\item il battito è lento e regolare.
\\end{itemize}

\\section{Un modello semplice}
L'energia del rumore prodotto in un passaggio è
\\begin{equation}\\label{eq:energia}
  E = \\int_0^T p(t)^2 \\, dt \\approx \\frac{\\rho v^5 S}{c^2}
\\end{equation}
dove $v$ è la velocità e $S$ la superficie delle ali.

\\begin{figure}[ht]
  \\centering
  \\includegraphics[width=.45\\textwidth]{immagini/rumore}
  \\caption{Rumore misurato durante il volo.}\\label{fig:rumore}
\\end{figure}
`,
  'capitoli/metodo.tex': `\\chapter{Metodo}
\\section{Strumenti}
Quattro microfoni, un prato e molta pazienza.
\\section{Misure}
\\subsection{In volo}
Ogni volo è stato registrato tre volte.
\\subsection{Da fermi}
Il fondo è stato sottratto usando l'equazione~\\ref{eq:energia}.
`,
  'capitoli/risultati-delle-osservazioni-sul-campo.tex': `\\chapter{Risultati}
\\begin{table}[ht]
  \\centering
  \\begin{tabular}{lrr}
    specie & voli & rumore (dB) \\\\ \\hline
    allocco & 42 & 31 \\\\
    civetta & 57 & 36 \\\\
    barbagianni & 23 & 28 \\\\
  \\end{tabular}
  \\caption{Rumore medio per specie.}
\\end{table}
`,
  'bibliografia.bib': '@article{rossi,\n  title = {Ali silenziose},\n  author = {Rossi, Anna},\n  journal = {Rivista di ornitologia},\n  year = {2019}\n}\n@book{verdi,\n  title = {La notte},\n  author = {Verdi, Luca},\n  publisher = {Edizioni del bosco},\n  year = {2008}\n}\n',
  'note.txt': 'Chiedere i dati di marzo.\n',
};

/** Un grafico a barre colorate, per vedere come il PDF scuro tratta le immagini. */
function grafico() {
  const [w, h] = [480, 240];
  const px = Buffer.alloc(w * h * 4, 255);
  [[60, 90, [60, 120, 230]], [180, 150, [230, 140, 40]], [300, 60, [60, 160, 90]]].forEach(([x0, alto, [r, g, b]]) => {
    for (let y = h - 20 - alto; y < h - 20; y++) for (let x = x0; x < x0 + 90; x++) px.set([b, g, r, 255], (y * w + x) * 4);
  });
  return nativeImage.createFromBitmap(px, { width: w, height: h }).toPNG();
}

const NOME = 'Tesi magistrale';
const prepara = (cambi = {}, impostazioni = {}) => (H) => {
  const P = H.dir(NOME);
  for (const [f, testo] of Object.entries({ ...TESI, ...cambi })) {
    fs.mkdirSync(path.dirname(path.join(P, f)), { recursive: true });
    fs.writeFileSync(path.join(P, f), testo);
  }
  fs.mkdirSync(path.join(P, 'immagini'));
  fs.writeFileSync(path.join(P, 'immagini', 'rumore.png'), grafico());
  const intro = 'capitoli/introduzione.tex';
  H.impostazioni({
    lastProject: P,
    recent: [P],
    projects: { [P]: { mainFile: 'main.tex', lastFile: intro, openTabs: ['main.tex', intro, 'capitoli/risultati-delle-osservazioni-sul-campo.tex'] } },
    zoteroUrl: 'http://127.0.0.1:9', // mai lo Zotero di chi lancia lo script
    ...impostazioni,
  });
};

// ---------------------------------------------------------------- misure, valutate nella pagina
const misura = () => {
  const vis = (e) => {
    const r = e.getBoundingClientRect();
    return r.width > 1 && r.height > 1 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight
      && e.checkVisibility({ opacityProperty: true, visibilityProperty: true });
  };
  // Con una finestra di dialogo o una vista a tutto schermo si misura solo quella.
  const sopra = ['#modal-backdrop', '#tour', '#welcome', '#history-view'].map((s) => document.querySelector(s)).find((e) => e && !e.hidden);
  const menu = [...document.querySelectorAll('.dropdown:not([hidden]), .fb-pop, #toasts > *')];
  const radici = [...new Set([sopra || document.body, ...menu])];
  const tutti = [...new Set(radici.flatMap((r) => [...r.querySelectorAll('*')]))]
    .filter((e) => !e.closest('.cm-content, .cm-gutters, .pdf-page, svg') && vis(e));
  const nome = (e) => (e.id ? '#' + e.id : e.tagName.toLowerCase() + [...e.classList].slice(0, 2).map((c) => '.' + c).join(''));
  const testo = (e) => [...e.childNodes].filter((n) => n.nodeType === 3).map((n) => n.data).join(' ').replace(/\s+/g, ' ').trim();
  const colore = (s) => { const m = s.match(/[\d.]+/g)?.map(Number) || [0, 0, 0, 0]; return s.startsWith('color(') ? [m[0] * 255, m[1] * 255, m[2] * 255, m[3] ?? 1] : [m[0], m[1], m[2], m[3] ?? 1]; };
  const sopraA = (a, b) => [0, 1, 2].map((i) => a[i] * a[3] + b[i] * (1 - a[3])).concat(1);
  const sfondo = (e) => {
    const strati = [];
    for (let n = e; n; n = n.parentElement) {
      const c = getComputedStyle(n);
      if (c.backgroundImage !== 'none') return null; // sfumature e immagini: si guardano a occhio
      const b = colore(c.backgroundColor);
      strati.push(b);
      if (b[3] === 1) break;
    }
    return strati.reverse().reduce((sotto, b) => sopraA(b, sotto), [255, 255, 255, 1]);
  };
  const lum = (c) => c.slice(0, 3).map((v) => { v /= 255; return v <= .04045 ? v / 12.92 : ((v + .055) / 1.055) ** 2.4; }).reduce((s, v, i) => s + v * [.2126, .7152, .0722][i], 0);
  const hex = (c) => '#' + c.slice(0, 3).map((v) => Math.round(v).toString(16).padStart(2, '0')).join('');
  const esito = []; // [cosa, dove]
  for (const e of tutti) {
    const c = getComputedStyle(e);
    const t = testo(e);
    const campo = e.matches('input:not([type=checkbox]), select, textarea');
    if (t && e.scrollWidth > e.clientWidth + 1 && ['hidden', 'clip'].includes(c.overflowX)) {
      esito.push([`testo tagliato, ${e.closest('[title]') ? 'con' : 'SENZA'} suggerimento`, `${nome(e)} «${t.slice(0, 40)}»`]);
    }
    if (e.matches('button, input, select, a') && !e.title && !e.ariaLabel && !e.ariaLabelledByElements?.length && !e.labels?.length && !/[\p{L}\d]/u.test(e.textContent + (e.placeholder || ''))) {
      esito.push(['pulsante o campo senza nome', nome(e)]);
    }
    if (e.matches('button, input, select')) {
      const r = e.getBoundingClientRect();
      let scorre = false;
      for (let n = e.parentElement; n; n = n.parentElement) if (/auto|scroll/.test(getComputedStyle(n).overflow)) scorre = true;
      if (!scorre && (r.right > innerWidth + 1 || r.bottom > innerHeight + 1)) esito.push(['fuori dalla finestra', `${nome(e)} «${(t || e.title).slice(0, 40)}»`]);
    }
    const scritto = (t || (campo && e.value) || '').replace(/\p{Extended_Pictographic}/gu, '').trim(); // le emoji hanno colori loro
    if (scritto && !e.closest(':disabled')) {
      const f = sfondo(e);
      if (f) {
        const davanti = sopraA(colore(c.color), f);
        const [a, b] = [lum(davanti), lum(f)].sort((x, y) => y - x);
        const rapporto = (a + .05) / (b + .05);
        const grande = parseFloat(c.fontSize) >= 24 || (parseFloat(c.fontSize) >= 18.66 && c.fontWeight >= 700);
        if (rapporto < (grande ? 3 : 4.5)) esito.push([`contrasto ${(Math.floor(rapporto * 10) / 10).toFixed(1)} (${hex(davanti)} su ${hex(f)}, ne serve ${grande ? 3 : 4.5})`, nome(e)]);
      }
    }
  }
  return esito;
};

// ---------------------------------------------------------------- scatto
/** Strumenti di un gruppo: finestra, tema, scatto. */
function fotografo(H, gruppo) {
  let misuraOra = 'portatile';
  let temaOra = 'chiaro';
  const f = {
    async finestra(misura) {
      misuraOra = misura;
      H.win().setSize(...MISURE[misura]);
      await H.sleep(500); // il PDF si ridisegna
    },
    async tema(tema) {
      temaOra = tema;
      const voluto = tema === 'scuro' ? 'dark' : 'light';
      if (await H.js('document.documentElement.dataset.theme') !== voluto) H.menu('toggle-theme');
      await H.attendi(`document.documentElement.dataset.theme === '${voluto}'`, 'tema ' + tema);
    },
    async scatta(cosa) {
      await H.attendi(`!document.getElementById('letter-dust')`, 'fine dell\'animazione del PDF', 20000);
      await H.sleep(400);
      // Con il computer occupato la prima immagine può essere quella di prima: si aspetta un disegno nuovo e si tiene la seconda.
      await H.js('new Promise((ok) => requestAnimationFrame(() => requestAnimationFrame(() => ok(true))))');
      await H.win().webContents.capturePage();
      const img = await H.win().webContents.capturePage();
      const { width, height } = img.getSize();
      const [w, h] = H.win().getContentSize();
      const [lw, lh] = H.win().getSize();
      const nome = `${gruppo}-${cosa}-${misuraOra}-${temaOra}`;
      if (Math.abs(lw - MISURE[misuraOra][0]) > 2 || Math.abs(lh - MISURE[misuraOra][1]) > 2) throw new Error(`${nome}: la finestra è ${lw} × ${lh}`);
      if (Math.abs(width - w) > 1 || Math.abs(height - h) > 1) throw new Error(`${nome}: immagine ${width} × ${height}, finestra ${w} × ${h}`);
      const px = img.toBitmap();
      const colori = new Set();
      for (let i = 0; i < px.length; i += 4 * 997) colori.add(px.readUInt32LE(i));
      if (colori.size < 4) throw new Error(`${nome}: immagine vuota`);
      fs.writeFileSync(path.join(process.env.E2E_FOTO, nome + '.png'), img.toPNG());
      H.rapporto.push({ nome, misure: await H.js(`(${misura})()`) });
    },
    /** La stessa cosa nei due temi: apri() prima di ogni scatto, chiudi() dopo. */
    async neiDueTemi(cosa, apri, chiudi = async () => {}) {
      for (const tema of TEMI) {
        await f.tema(tema);
        await apri();
        await f.scatta(cosa);
        await chiudi();
      }
    },
  };
  return f;
}

const clic = (H, sel) => H.js(`document.querySelector(${JSON.stringify(sel)}).click()`);
/** Tasto destro su un elemento. */
const destro = (H, sel) => H.js(`(() => { const e = document.querySelector(${JSON.stringify(sel)}); const r = e.getBoundingClientRect();
  e.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: r.left + 30, clientY: r.top + 8 })); })()`);
/** Compilazione finita e PDF disegnato (se c'è). */
async function aperta(H) {
  await H.attendi(`document.getElementById('project-name').textContent === ${JSON.stringify(NOME)}
    && /^(Compilato in|Compilazione (con|non))/.test(document.getElementById('status-msg').textContent)`, 'prima compilazione', 60000);
  await H.sleep(1200);
}
const chiudiDialogo = (H) => H.js(`document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }))`);

const gruppo = (nome, preparazione, esegui) => ({
  nome, vero: true, foto: true, prepara: preparazione, esegui: (H) => esegui(H, fotografo(H, nome)),
});

module.exports = [
  // ---- la finestra principale: misure, temi, PDF scuro, solo editor e solo PDF
  gruppo('editor', prepara(), async (H, f) => {
    await aperta(H);
    for (const m of ['portatile', 'grande', 'minima']) {
      await f.finestra(m);
      await f.neiDueTemi('intera', async () => {});
    }
    await f.finestra('portatile');
    await clic(H, '#pdf-dark');
    await H.sleep(500);
    await f.scatta('pdf-scuro');
    // La pagina con la figura la decide LaTeX: si scorre finché compare la didascalia.
    let pagina = 0;
    if (!await H.aspetta(async () => {
      await H.js(`document.querySelectorAll('.pdf-page')[${pagina++}].scrollIntoView()`);
      await H.sleep(300);
      return H.js(`document.querySelectorAll('.pdf-page')[${pagina - 1}].textContent.includes('Rumore misurato')`);
    }, 8000)) throw new Error('figura non trovata nel PDF');
    await H.sleep(500);
    await f.scatta('pdf-scuro-figura');
    await clic(H, '#layout-seg [data-layout="pdf"]');
    await H.sleep(500);
    await f.scatta('solo-pdf');
    await clic(H, '#layout-seg [data-layout="editor"]');
    await f.scatta('solo-testo');
  }),

  // ---- quando qualcosa non va: elenco dei problemi e output grezzo
  gruppo('problemi', prepara({
    'capitoli/metodo.tex': TESI['capitoli/metodo.tex'].replace('Ogni volo', '\\volo è \\ref{tab:manca}. Ogni volo'),
  }), async (H, f) => {
    await aperta(H);
    if (await H.js(`document.getElementById('log-panel').hidden`)) await clic(H, '#btn-log');
    for (const m of ['portatile', 'minima']) {
      await f.finestra(m);
      await f.neiDueTemi('elenco', async () => {});
    }
    await f.finestra('portatile');
    await clic(H, '.log-tabs [data-tab="raw"]');
    await f.scatta('output-grezzo');
  }),

  // ---- file che non si apre, avviso dopo «Ripristina tutto»
  gruppo('avvisi', prepara(), async (H, f) => {
    await aperta(H);
    await f.finestra('portatile');
    const { readFile } = fs.promises;
    fs.promises.readFile = async (p, ...a) => { if (/note\.txt$/.test(p)) throw new Error('EBUSY: resource busy or locked'); return readFile(p, ...a); };
    await clic(H, '.tree-item[data-path="note.txt"]');
    await H.attendi(`!!document.querySelector('#image-preview button')`, 'riquadro del file che non si apre');
    await f.neiDueTemi('file-non-aperto', async () => {});
    fs.promises.readFile = readFile;
    await H.js(`api.history.snapshot('Consegna').then(() => api.fs.createFile('capitoli/' + 'appendice-con-un-nome-molto-lungo'.repeat(2) + '.tex', 'x'))`);
    H.menu('history');
    await H.attendi(`!!document.querySelector('.hp-item .hp-chip')`, 'cronologia');
    await H.js(`window.confirm = () => true; document.querySelector('.hp-item .hp-chip').closest('.hp-item').click()`);
    await H.sleep(300);
    await H.js(`[...document.querySelectorAll('.hp-top button')].find(b => b.textContent === 'Ripristina tutto').click()`);
    await H.attendi(`/Ripristinati/.test(document.getElementById('toasts').textContent)`, 'avviso del ripristino');
    H.menu('history');
    await f.neiDueTemi('ripristina-tutto', async () => {});
  }),

  // ---- struttura, ricerca, cronologia
  gruppo('pannelli', prepara(), async (H, f) => {
    await aperta(H);
    await f.finestra('portatile');
    await clic(H, '#sidebar [data-side="outline"]');
    await f.neiDueTemi('struttura', async () => {});
    await f.finestra('minima');
    await f.scatta('struttura');
    await f.finestra('portatile');
    await clic(H, '#sidebar [data-side="search"]');
    await H.js(`(() => { const i = document.querySelector('#side-search .sp-input'); i.value = 'volo'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
    await H.attendi(`!!document.querySelector('#side-search .sp-results').textContent`, 'risultati della ricerca');
    await f.neiDueTemi('cerca', async () => {});
    await f.finestra('minima');
    await f.scatta('cerca');
    await f.finestra('portatile');
    // Tre versioni, di cui una con etichetta.
    const file = path.join(NOME, 'capitoli', 'metodo.tex');
    await H.js(`api.history.snapshot('Inviata al relatore')`);
    for (const frase of ['Il prato è lontano dalla strada.', 'I microfoni sono a due metri da terra.']) {
      H.scrivifile(file, H.leggi(file).replace('molta pazienza.', `molta pazienza. ${frase}`));
      await H.js(`api.history.snapshot(null)`);
    }
    await H.sleep(600);
    await clic(H, '#btn-history');
    await H.attendi(`!document.getElementById('history-view').hidden`, 'cronologia');
    await H.sleep(500);
    await f.neiDueTemi('cronologia', async () => {});
    await f.finestra('minima');
    await f.scatta('cronologia');
  }),

  // ---- menu a tendina, menu del tasto destro, barra di formattazione, suggerimenti
  gruppo('menu', prepara(), async (H, f) => {
    await aperta(H);
    await f.finestra('portatile');
    await H.fuoco();
    const chiudi = () => H.js(`document.querySelectorAll('.dropdown').forEach(d => { d.hidden = true; }); document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    await f.neiDueTemi('progetto', () => clic(H, '#btn-project-menu'), chiudi);
    await f.neiDueTemi('compilazione', () => clic(H, '#btn-compile-menu'), chiudi);
    await f.neiDueTemi('file', () => destro(H, '#filetree .tree-item:last-child'), chiudi);
    await f.neiDueTemi('pdf', () => destro(H, '.pdf-page .textLayer span'), chiudi);
    for (const [cosa, titolo] of [['sezione', 'Sezione'], ['citazione', 'Citazione'], ['figura', 'Figura'], ['tabella', 'Tabella']]) {
      const b = `#formatbar [title^="${titolo}"]`;
      await f.neiDueTemi(cosa, async () => {
        await clic(H, b);
        await H.attendi(`!!document.querySelector('.fb-pop')`, 'riquadro ' + cosa);
      }, chiudi);
    }
    await f.neiDueTemi('suggerimenti', async () => {
      await H.scrivi('\\sec');
      await H.attendi(`!!document.querySelector('.cm-tooltip-autocomplete:not(.cm-tooltip-autocomplete-disabled) li[aria-selected]')
        && document.querySelector('.cm-content').textContent.includes('\\\\sec\\\\chapter')`, 'suggerimenti');
    }, async () => {
      H.tasto('Escape');
      await H.sleep(100);
      await clic(H, '#formatbar [title^="Annulla"]');
    });
  }),

  // ---- citazioni, controllo prima della consegna, spiegazioni, rinomina, tabelle incollate
  gruppo('funzioni', prepara({
    'capitoli/metodo.tex': TESI['capitoli/metodo.tex'] + 'Come in~\\cite{bianchi} e nella figura~\\ref{fig:che-non-esiste}, \\comandosbagliato.\n% TODO: aggiungere i dati di marzo\n\\label{eq:energia}\n',
  }), async (H, f) => {
    await aperta(H);
    await H.fuoco();
    const finestra = () => H.attendi(`!document.getElementById('modal-backdrop').hidden`, 'finestra di dialogo');
    const chiudi = () => chiudiDialogo(H);
    const via = () => H.js(`document.body.dispatchEvent(new MouseEvent('mousedown', { bubbles: true }))`);
    for (const m of ['portatile', 'minima']) {
      await f.finestra(m);
      H.menu('delivery-check');
      await H.attendi(`/fig:che-non-esiste/.test(document.getElementById('log-checks').textContent)`, 'controllo prima della consegna');
      await f.neiDueTemi('consegna', async () => {});
      await clic(H, '.log-tabs [data-tab="problems"]');
      await f.neiDueTemi('spiegazioni', async () => {});
      await f.neiDueTemi('cita-doi', async () => {
        await clic(H, '#formatbar [title^="Citazione"]');
        await H.attendi(`!!document.querySelector('.fb-pop input')`, 'riquadro delle citazioni');
        await H.js(`(() => { const i = document.querySelector('.fb-pop input'); i.value = '10.1038/171737a0'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      }, via);
      await f.neiDueTemi('rinomina', async () => {
        await destro(H, '#filetree .tree-item[data-path="capitoli"]');
        await H.js(`[...document.querySelectorAll('#context-menu button')].find(b => b.textContent === 'Rinomina').click()`);
        await H.js(`document.querySelector('.tree-rename').value = 'parti'`);
        H.tasto('Return');
        await finestra();
      }, chiudi);
    }
    await f.finestra('portatile');
    await f.neiDueTemi('incolla-tabella', async () => {
      await H.js(`(() => { const dt = new DataTransfer(); dt.setData('text/plain', 'a\\tb\\n1\\t2\\n'); dt.setData('text/html', '<table><tr><td>a</td><td>b</td></tr><tr><td>1</td><td>2</td></tr></table>');
        const el = document.querySelector('.cm-content'); el.focus(); el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true })); })()`);
      await finestra();
    }, chiudi);
    await f.neiDueTemi('cita', async () => {
      await H.scrivi('\\cite{ali');
      await H.attendi(`/Rossi/.test(document.querySelector('.cm-tooltip-autocomplete')?.textContent)`, 'suggerimenti di citazione');
    }, async () => {
      H.tasto('Escape');
      await H.sleep(100);
      await clic(H, '#formatbar [title^="Annulla"]');
    });
  }),

  // ---- schermata iniziale e finestre di dialogo
  gruppo('finestre', prepara(), async (H, f) => {
    await aperta(H);
    const chiudi = () => chiudiDialogo(H);
    const aperto = () => H.attendi(`!document.getElementById('modal-backdrop').hidden`, 'finestra di dialogo');
    // Dall'inizio: riaprendo una finestra di dialogo resta lo scorrimento di quella di prima.
    const dialogo = (azione) => async () => { H.menu(azione); await aperto(); await scorri(0); };
    const scorri = (y) => H.js(`[...document.querySelectorAll('#modal-backdrop, #modal-backdrop *')].forEach(e => { if (/auto|scroll/.test(getComputedStyle(e).overflowY)) e.scrollTop = ${y}; })`);
    // Avvisi di un file salvato: niente finestra «Salva» vera, un percorso corto e uno lungo.
    const corta = H.dir('Consegna');
    const lunga = path.join(H.dir('Università'), 'Tesi di laurea magistrale in biologia', 'Capitoli consegnati alla relatrice', 'Versione definitiva');
    for (const d of [corta, lunga]) fs.mkdirSync(d, { recursive: true });
    const salvato = (azione, file) => async () => {
      dialog.showSaveDialog = async () => ({ canceled: false, filePath: file });
      H.menu(azione);
      if (azione === 'export-pdf') { await aperto(); await clic(H, '#modal-backdrop .modal-buttons .primary'); }
      await H.attendi(`!!document.querySelector('.toast.action')`, 'avviso del file salvato');
    };
    const chiudiAvviso = () => clic(H, '.toast-close');
    for (const m of ['portatile', 'minima']) {
      await f.finestra(m);
      await f.neiDueTemi('avviso-pdf', salvato('export-pdf', path.join(m === 'minima' ? lunga : corta, 'main.pdf')), chiudiAvviso);
      await f.neiDueTemi('avviso-zip', salvato('export-zip', path.join(corta, 'Tesi magistrale.zip')), chiudiAvviso);
      await f.neiDueTemi('impostazioni', dialogo('settings'), async () => {});
      await scorri(1e6);
      await f.scatta('impostazioni-in-fondo');
      await chiudi();
      await dialogo('shortcuts')();
      await f.scatta('scorciatoie');
      await chiudi();
      await f.neiDueTemi('scarica-pdf', dialogo('export-pdf'), chiudi);
      const scriviPagine = (t) => H.js(`(() => { const i = document.getElementById('pages-list'); i.focus(); i.value = '${t}'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      for (const [cosa, t] of [['alcune', '1-2, 4-'], ['una', '3'], ['nessuna', '']]) {
        await dialogo('export-pdf')();
        await scriviPagine(t);
        await f.scatta('scarica-pagine-' + cosa);
        await chiudi();
      }
      await f.neiDueTemi('scarica-pagine-sbagliate', async () => {
        await dialogo('export-pdf')();
        await H.js(`(() => { const i = document.getElementById('pages-list'); i.focus(); i.value = '1-3, 99'; i.dispatchEvent(new Event('input', { bubbles: true })); })()`);
      }, chiudi);
    }
    await f.finestra('portatile');
    await f.neiDueTemi('parole', dialogo('word-count'), chiudi);
    await f.neiDueTemi('nuovo-file', dialogo('new-file'), chiudi);
    await f.neiDueTemi('elimina', async () => {
      await destro(H, '#filetree .tree-item:last-child');
      await clic(H, '#context-menu .danger');
      await aperto();
    }, chiudi);
    require(path.join(H.appDir, 'src', 'main', 'tectonic.js')).findTectonic = async () => null;
    await f.neiDueTemi('tectonic-mancante', dialogo('compile'), chiudi);
    H.menu('close-project');
    await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
    for (const m of ['portatile', 'minima']) {
      await f.finestra(m);
      await f.neiDueTemi('iniziale', async () => {});
    }
    await clic(H, '#btn-project-menu');
    await f.scatta('menu-senza-progetto');
  }),

  // ---- giro guidato: tutte le tappe al primo avvio, qualcuna con un progetto aperto
  gruppo('giro', (H) => H.impostazioni({ showTour: true }), async (H, f) => {
    await H.attendi(`!!document.getElementById('tour')`, 'domanda iniziale');
    for (const m of ['portatile', 'minima']) {
      await f.finestra(m);
      for (const tema of TEMI) {
        await f.tema(tema); // il comando del tema chiude il giro
        await H.js(`window.api.settings.set({ showTour: true })`);
        H.win().webContents.reload();
        await H.sleep(500);
        await H.attendi(`!!document.getElementById('tour')`, 'domanda iniziale');
        await f.scatta('0-domanda');
        for (let i = 1; i <= 9; i++) {
          await clic(H, '.tour-next');
          if (m === 'portatile' ? tema === 'chiaro' || i % 3 === 0 : tema === 'scuro' || i === 1) await f.scatta(`${i}-tappa`);
        }
        await clic(H, '.tour-next');
      }
    }
  }),
  gruppo('giro-progetto', prepara(), async (H, f) => {
    await aperta(H);
    await f.finestra('portatile');
    await f.neiDueTemi('1-tappa', async () => H.menu('tour'), async () => {});
    for (const i of [2, 3, 4, 5, 6]) {
      await clic(H, '.tour-next');
      if (i % 2 === 0) await f.scatta(`${i}-tappa`);
    }
  }),
];
