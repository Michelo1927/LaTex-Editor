'use strict';
// Che fine fa il testo di chi scrive (npm run testo): combina azioni qualsiasi nell'app vera e alla
// fine controlla che ogni parola scritta sia sul disco, nel file giusto, e che le versioni con
// un'etichetta ci siano ancora. Una combinazione è un elenco di azioni separate da virgole:
//   npm run testo -- --prova "etichetta, scrivi, ripristina-file+scrivi"
// "+scrivi" dopo un'azione scrive mentre è in corso, una volta prima e una dopo che ha toccato il
// disco. Per riuscirci l'azione viene rallentata, come in un progetto grande o su un disco lento:
// poco (+scrivi) oppure più del salvataggio automatico (+scrivi-a-lungo).
// Non c'è l'eliminazione: userebbe il Cestino vero.
const fs = require('fs');
const path = require('path');
const zlib = require('zlib');

const LENTEZZA = { scrivi: 300, 'scrivi-a-lungo': 1100 };
const LF = '\\documentclass{article}\n\\begin{document}\nIl gatto nero.\n\nUn altro gatto.\n\\end{document}\n% FINE\n';
const FILE = {
  'main.tex': Buffer.from(LF),
  'capitolo.tex': Buffer.from('Il gatto è qui.\r\nPerché no?\r\n% FINE\r\n', 'latin1'), // codifica e fine riga da conservare
  'fonti.bib': Buffer.from('@book{uno,\n  title = {Uno}\n}\n% FINE\n'),
};

// ---------------------------------------------------------------- azioni
// canale: la richiesta al processo principale da rallentare con "+scrivi".
// fai: avvia l'azione. finito: aspetta che si veda conclusa.
const AZIONI = {
  scrivi: { cosa: 'scrive una parola nel file aperto', fai: (H, S) => S.scrivi() },
  aspetta: { cosa: 'aspetta il salvataggio automatico', fai: (H) => H.sleep(1300) },
  scheda: {
    cosa: 'passa all\'altro file .tex',
    async fai(H, S) {
      const altro = S.tex.find((f) => f !== S.aperto) || S.tex[0];
      await S.apri(altro);
    },
  },
  etichetta: {
    cosa: 'salva una versione con un\'etichetta',
    async fai(H, S) {
      const nome = `Versione ${S.etichette.length + 1}`;
      await H.js('window.__saveAll()');
      await H.js(`api.history.snapshot(${JSON.stringify(nome)})`);
      S.etichette.push(nome);
      S.fileAllora = { ...S.file };
    },
  },
  sostituisci: {
    cosa: 'Cerca, «Sostituisci tutto»: gatto diventa cane',
    canale: 'search:replace',
    async fai(H, S) {
      await H.js(`document.querySelector('[data-side="search"]').click()`);
      await H.js(`(() => { const [q, r] = document.querySelectorAll('#side-search .sp-input');
        for (const [e, v] of [[q, 'gatto'], [r, 'cane']]) { e.value = v; e.dispatchEvent(new Event('input', { bubbles: true })); } })()`);
      await H.attendi(`!document.querySelector('#side-search .sp-btn').disabled`, 'risultati da sostituire');
      await H.js(`document.querySelector('#side-search .sp-btn').click()`);
      S.sostituito = true;
    },
    finito: (H) => H.attendi(`/sostituzion/.test(document.querySelector('#side-search .sp-status').textContent)`, 'fine della sostituzione'),
  },
  'ripristina-file': {
    cosa: 'riporta il file aperto all\'ultima etichetta',
    canale: 'history:restoreFile',
    dopo: 'etichetta',
    fai: (H, S) => ripristina(H, S, 'Ripristina questo file', [S.aperto]),
    finito: (H) => fineRipristino(H),
  },
  'ripristina-tutto': {
    cosa: 'riporta tutto il progetto all\'ultima etichetta',
    canale: 'history:restoreAll',
    dopo: 'etichetta',
    async fai(H, S) {
      // I file rinominati dopo l'etichetta ricompaiono con il nome di allora; quelli di adesso restano.
      for (const p of S.parole) {
        const allora = Object.keys(S.fileAllora).find((f) => S.fileAllora[f] === S.file[p.file]);
        if (allora !== p.file && p.versioni < S.etichette.length) p.anche = allora;
      }
      S.file = { ...S.file, ...S.fileAllora };
      await ripristina(H, S, 'Ripristina tutto', Object.keys(S.fileAllora));
    },
    finito: (H) => fineRipristino(H),
  },
  zotero: {
    cosa: 'apre fonti.bib e importa la libreria di Zotero (finta)',
    canale: 'zotero:merge',
    async fai(H, S) {
      await S.apri('fonti.bib');
      H.menu('zotero-library');
      await S.dialogo('Importa');
      S.importato = true;
    },
    finito: (H) => H.attendi(`/nuove voci/.test(document.getElementById('status-msg').textContent) || [...document.querySelectorAll('.toast')].some(t => /nuove voci/.test(t.textContent))`, 'fine dell\'importazione'),
  },
  esterno: {
    cosa: 'un altro programma aggiunge una riga al file aperto',
    canale: 'fs:read',
    async fai(H, S, durante) {
      await H.sleep(1300); // un file con modifiche in sospeso vince sempre su quello di fuori
      const f = path.join(S.cartella, S.aperto);
      const parola = S.nuova(durante ? null : 'aggiunta da un altro programma');
      fs.appendFileSync(f, parola + (fs.readFileSync(f, 'latin1').includes('\r\n') ? '\r\n' : '\n'));
    },
    finito: (H) => H.sleep(1000),
  },
  'rinomina-file': {
    cosa: 'rinomina il file aperto',
    canale: 'fs:rename',
    async fai(H, S) {
      const [vecchio, nuovo] = [S.aperto, S.aperto.replace(/(-\d+)?(\.\w+)$/, (_, n, est) => `${(Number(n) || -1) - 1}${est}`)];
      const riga = `document.querySelector('.tree-item[data-path="${vecchio}"]')`;
      await H.js(`document.querySelector('[data-side="files"]').click()`);
      await H.js(`${riga}.dispatchEvent(new MouseEvent('contextmenu', { bubbles: true, cancelable: true }))`);
      await H.js(`[...document.querySelectorAll('#context-menu button')].find(b => b.textContent === 'Rinomina').click()`);
      await H.js(`(() => { const i = document.querySelector('.tree-rename'); i.value = '${nuovo}';
        i.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true })); })()`);
      S.rinomina(vecchio, nuovo);
    },
    finito: (H, S) => H.attendi(`document.querySelector('.file-tab.active')?.dataset.path === '${S.aperto}'`, 'file rinominato'),
  },
  'cambia-progetto': {
    cosa: 'apre un altro progetto e poi torna',
    canale: 'project:open',
    fai: (H) => H.apri(H.dir('Q')),
    async finito(H, S) {
      await H.pronto('Q', 'ALTRO PROGETTO');
      await S.riapri();
    },
  },
  'riapri-progetto': {
    cosa: 'chiude il progetto e lo riapre',
    canale: 'project:close',
    fai: (H) => H.menu('close-project'),
    async finito(H, S) {
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      await S.riapri();
    },
  },
  'rinomina-progetto': {
    cosa: 'chiude il progetto, lo rinomina dalla schermata iniziale e lo riapre',
    async fai(H, S) {
      H.menu('close-project');
      await H.attendi(`!document.getElementById('welcome').hidden`, 'schermata iniziale');
      const nuovo = path.basename(S.cartella) + ' nuovo';
      const voce = `[...document.querySelectorAll('.recent-item')].find(b => b.querySelector('strong').textContent === ${JSON.stringify(path.basename(S.cartella))})`;
      await H.attendi(`!!${voce}`, 'progetto fra i recenti');
      await H.js(`${voce}.querySelector('.recent-more').click()`);
      await H.js(`[...document.querySelectorAll('#context-menu button')].find(b => b.textContent.startsWith('Rinomina')).click()`);
      await H.sleep(100);
      await H.js(`document.getElementById('modal-input').value = ${JSON.stringify(nuovo)}`);
      await S.dialogo('Rinomina');
      S.cartella = path.join(path.dirname(S.cartella), nuovo);
      if (!await H.aspetta(() => fs.existsSync(S.cartella))) throw new Error('progetto non rinominato');
      await H.sleep(200);
      await S.riapri();
    },
  },
  chiudi: { cosa: 'chiude l\'app (solo per ultima)', canale: 'fs:write', ultima: true },
};

async function ripristina(H, S, pulsante, file) {
  S.ripristinate(file);
  H.menu('history');
  const versione = `[...document.querySelectorAll('.hp-item')].find(v => v.querySelector('.hp-chip')?.textContent === ${JSON.stringify(S.etichette.at(-1))})`;
  if (!await H.aspetta(() => H.js(`!!${versione}`))) throw new Error(`«${S.etichette.at(-1)}» non è più nella cronologia, quindi non si può ripristinare`);
  await H.js(`${versione}.click()`);
  if (file.length === 1) {
    const f = `[...document.querySelectorAll('.hp-file')].find(b => b.textContent.includes(${JSON.stringify(file[0])}))`;
    await H.attendi(`!!${f}`, `${file[0]} nella versione`);
    await H.js(`${f}.click()`);
  }
  await H.sleep(200);
  await H.js(`[...document.querySelectorAll('.hp-top button')].find(b => b.textContent === '${pulsante}').click()`);
  // La cronologia copre l'editor: per scrivere intanto bisogna chiuderla.
  await H.js(`[...document.querySelectorAll('.hp-top button')].find(b => b.textContent === 'Chiudi').click()`);
}
const fineRipristino = (H) => H.attendi(`[...document.querySelectorAll('.toast')].some(t => /ripristinat/i.test(t.textContent))`, 'fine del ripristino');

// ---------------------------------------------------------------- registro di ciò che è stato scritto
function creaStato(H) {
  let quante = 0;
  const S = {
    cartella: H.dir('P'),
    file: Object.fromEntries(Object.keys(FILE).map((f) => [f, f])), // nome di adesso -> nome iniziale
    aperto: 'main.tex',
    parole: [], // { parola, file, quando, versioni, superata, tolta }, con le etichette di allora; vedi ripristinate()
    etichette: [],
    fileAllora: {}, // S.file all'ultima etichetta
    sostituito: false,
    importato: false,
    azione: '',
    get tex() { return Object.keys(S.file).filter((f) => f.endsWith('.tex')); },
    /** Registra una parola; quando = null se può anche andare persa. */
    nuova(quando) {
      const parola = `parola${String(++quante).padStart(2, '0')}`;
      if (quando) S.parole.push({ parola, file: S.aperto, quando, versioni: S.etichette.length, superata: false, tolta: false });
      return parola;
    },
    async scrivi(quando = S.azione) {
      const parola = S.nuova(quando);
      await H.scrivi(parola + ' ');
      return S.parole.at(-1);
    },
    async apri(file) {
      await H.js(`document.querySelector('[data-side="files"]').click()`);
      await H.js(`document.querySelector('.tree-item[data-path="${file}"]').click()`);
      S.aperto = file;
      await H.attendi(`document.getElementById('current-file').textContent === '${file}' && document.querySelector('.cm-content').textContent.includes('FINE')`, file + ' aperto');
      await H.sleep(150);
    },
    async riapri() {
      H.apri(S.cartella);
      await H.pronto(path.basename(S.cartella), 'FINE');
    },
    async dialogo(pulsante) {
      const b = `[...document.querySelectorAll('#modal-buttons button')].find(b => b.textContent === '${pulsante}')`;
      await H.attendi(`!document.getElementById('modal-backdrop').hidden && !!${b}`, `finestra con «${pulsante}»`);
      await H.js(`${b}.click()`);
    },
    rinomina(vecchio, nuovo) {
      S.file[nuovo] = S.file[vecchio];
      delete S.file[vecchio];
      for (const p of S.parole) if (p.file === vecchio) p.file = nuovo;
      S.aperto = nuovo;
    },
    ripristinate(file) {
      for (const p of S.parole.filter((x) => file.includes(x.file))) {
        p.superata = true; // basta che sia nella cronologia
        p.tolta = p.versioni === S.etichette.length; // scritta dopo l'etichetta: nel file non deve più esserci
      }
      if (file.includes('fonti.bib')) S.importato = false;
      if (file.length > 1) S.sostituito = false;
      else S.sostituito &&= 'solo in parte';
    },
  };
  return S;
}

/** Quello che si vede sul disco a fine prova. cronologia: testo di tutte le versioni raggiungibili. */
function controllaDisco(S, cronologia) {
  const problemi = [];
  const trovati = fs.readdirSync(S.cartella).filter((f) => !f.startsWith('.')).sort();
  const testo = Object.fromEntries(trovati.map((f) => [f, fs.readFileSync(path.join(S.cartella, f), 'latin1')]));
  const attesi = Object.keys(S.file).sort();
  for (const f of attesi) if (!testo[f]) problemi.push(`manca il file ${f}`);
  for (const f of trovati) if (!attesi.includes(f)) problemi.push(`file di troppo: ${f}`);
  for (const { parola, file, quando, superata, tolta, anche } of S.parole) {
    const volte = (testo[file] || '').split(parola).length - 1;
    const altrove = trovati.filter((f) => f !== file && f !== anche && testo[f].includes(parola));
    const scritta = `«${parola}» (${quando})`;
    if (volte && tolta) problemi.push(`${scritta} è ancora in ${file}: il ripristino non ha avuto effetto`);
    if (volte > 1) problemi.push(`${scritta} compare ${volte} volte in ${file}`);
    if (altrove.length) problemi.push(`${scritta} è finita in ${altrove.join(', ')} invece che in ${file}`);
    if (volte || altrove.length) continue;
    if (cronologia.includes(parola)) {
      if (!superata) problemi.push(`${scritta} non è più in ${file}: resta solo nella cronologia`);
    } else problemi.push(`TESTO PERSO: ${scritta} non è né in ${file} né nella cronologia`);
  }
  for (const f of attesi) {
    if (!testo[f]) continue;
    const inizio = FILE[S.file[f]].toString('latin1');
    if (!testo[f].includes('% FINE')) problemi.push(`${f} è troncato`);
    if (inizio.includes('\r\n') !== testo[f].includes('\r\n') || /\r\n/.test(testo[f]) && /[^\r]\n/.test(testo[f])) problemi.push(`${f}: fine riga cambiati`);
    const accenti = (t) => (t.match(/[\x80-\xff]+/g) || []).join();
    if (accenti(inizio) !== accenti(testo[f])) problemi.push(`${f}: codifica o lettere accentate cambiate`);
    if (S.importato && S.file[f] === 'fonti.bib' && !testo[f].includes('@article{nuova')) problemi.push(`${f}: le voci importate da Zotero non ci sono più`);
    if (S.sostituito === true && testo[f].includes('gatto')) problemi.push(`${f}: la sostituzione non c'è più, eppure l'app l'ha data per fatta`);
  }
  const altro = fs.readFileSync(path.join(path.dirname(S.cartella), 'Q', 'main.tex'), 'utf8');
  if (altro !== ALTRO) problemi.push('il testo è finito in un altro progetto');
  return problemi;
}
const ALTRO = LF.replace('Il gatto nero.', 'ALTRO PROGETTO');

// ---------------------------------------------------------------- da parole a scenario
const elenco = () => Object.entries(AZIONI).map(([n, a]) => `  ${n.padEnd(18)}${a.cosa}${a.canale && !a.ultima ? ' (+scrivi, +scrivi-a-lungo)' : ''}`).join('\n');

function combina(testo) {
  const errore = (m) => { throw new Error(`${m}\nAzioni:\n${elenco()}`); };
  const passi = String(testo).split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
    const [nome, durante, ...resto] = p.split('+').map((x) => x.trim());
    const azione = Object.hasOwn(AZIONI, nome) ? AZIONI[nome] : errore(`Azione sconosciuta: «${nome}»`);
    if (resto.length || (durante !== undefined && (!Object.hasOwn(LENTEZZA, durante) || !azione.canale || azione.ultima))) errore(`Combinazione non valida: «${p}»`);
    return { p, nome, azione, durante };
  });
  if (!passi.length) errore('Nessuna azione');
  passi.forEach(({ nome, azione }, i) => {
    if (azione.ultima && i < passi.length - 1) errore(`«${nome}» va per ultima`);
    if (azione.dopo && !passi.slice(0, i).some((x) => x.nome === azione.dopo)) errore(`Prima di «${nome}» serve «${azione.dopo}»`);
  });
  const chiude = passi.at(-1).azione.ultima;
  return {
    nome: passi.map(({ p }) => p).join(', '),
    chiudeDaSola: chiude,
    prepara(H) {
      const [P, Q] = [H.dir('P'), H.dir('Q')];
      for (const d of [P, Q]) fs.mkdirSync(d);
      for (const [f, byte] of Object.entries(FILE)) fs.writeFileSync(path.join(P, f), byte);
      fs.writeFileSync(path.join(Q, 'main.tex'), ALTRO);
      H.impostazioni({
        lastProject: P,
        recent: [P, Q],
        projects: { [P]: { mainFile: 'main.tex', lastFile: 'main.tex', openTabs: Object.keys(FILE) }, [Q]: { mainFile: 'main.tex' } },
        zoteroUrl: 'http://127.0.0.1:9',
      });
      require(path.join(H.appDir, 'src', 'main', 'zotero.js')).exportLibrary = async () => '@article{nuova,\n  title = {Nuova}\n}\n';
      // Le richieste dell'interfaccia passano di qui: H.lento ne rallenta una, una volta sola.
      const { ipcMain } = require('electron');
      const { handle } = ipcMain;
      ipcMain.handle = (canale, fn) => handle.call(ipcMain, canale, async (...a) => {
        const l = H.lento;
        if (l?.canale !== canale) return fn(...a);
        H.lento = null;
        l.fase = 'prima';
        await H.sleep(l.ms);
        try {
          return await fn(...a);
        } finally {
          l.fase = 'dopo';
          await H.sleep(l.ms);
          l.fase = 'fine';
        }
      });
    },
    async esegui(H) {
      const S = creaStato(H);
      await H.pronto('P', 'FINE');
      await H.js('window.confirm = () => true; window.alert = () => {}; window.erroriVisti = []');
      await H.js(`new MutationObserver((l) => { for (const m of l) for (const n of m.addedNodes) if (n.classList?.contains('error')) erroriVisti.push(n.textContent); })
        .observe(document.getElementById('toasts'), { childList: true })`);
      for (const [i, { p, azione, durante }] of passi.entries()) {
        S.azione = `scritta al passo ${i + 1}`;
        if (azione.ultima) {
          // Da qui in poi l'app non risponde più: il controllo lo fa verifica(), sul disco.
          H.scrivifile('registro.json', JSON.stringify(S));
          H.win().close();
          return;
        }
        await H.js(`document.querySelectorAll('.toast').forEach(t => t.remove())`);
        if (!durante) {
          await azione.fai(H, S, false);
        } else {
          const l = { canale: azione.canale, ms: LENTEZZA[durante] };
          H.lento = l;
          await azione.fai(H, S, true);
          if (!await H.aspetta(() => l.fase, 5000)) throw new Error(`«${p}» non è mai partita`);
          await S.scrivi(`scritta durante il passo ${i + 1}, ${p}`);
          await H.aspetta(() => l.fase !== 'prima', 8000);
          await S.scrivi(`scritta alla fine del passo ${i + 1}, ${p}`);
          await H.aspetta(() => l.fase === 'fine', 8000);
        }
        await azione.finito?.(H, S);
      }
      await H.sleep(1500); // salvataggio automatico e rilettura dei file
      const problemi = [];
      const versioni = await H.js('api.history.list()');
      const cronologia = (await H.js(`Promise.all(${JSON.stringify(versioni.flatMap((v) => Object.keys(v.files).map((f) => [v.id, f])))}.map(([id, f]) => api.history.read(id, f)))`)).join('\n');
      const rimaste = versioni.map((v) => v.label).filter(Boolean);
      for (const e of S.etichette) if (!rimaste.includes(e)) problemi.push(`CRONOLOGIA PERSA: «${e}» non è più nell'elenco delle versioni`);
      problemi.push(...controllaDisco(S, cronologia));
      const nellEditor = await H.testo();
      const sulDisco = new TextDecoder(S.file[S.aperto] === 'capitolo.tex' ? 'latin1' : 'utf-8').decode(fs.readFileSync(path.join(S.cartella, S.aperto))).replace(/\r\n/g, '\n');
      if (nellEditor !== sulDisco) problemi.push(`l'editor mostra un testo diverso da quello di ${S.aperto} sul disco`);
      for (const e of await H.js('erroriVisti')) problemi.push(`messaggio di errore: ${e}`);
      if (problemi.length) throw Object.assign(new Error(problemi.join('\n')), { code: 'ERR_ASSERTION' });
    },
    verifica(c) {
      if (!chiude) return;
      const S = JSON.parse(c.leggi('registro.json'));
      const blob = fs.readdirSync(c.dir('ud', 'history'), { recursive: true }).map((f) => c.dir('ud', 'history', f)).filter((f) => /blobs[\\/]/.test(f));
      const problemi = controllaDisco(S, blob.map((f) => zlib.gunzipSync(fs.readFileSync(f)).toString('latin1')).join('\n'));
      if (problemi.length) throw new Error(problemi.join('\n'));
    },
  };
}

// Ogni operazione che riscrive un file aperto, con chi scrive prima, durante e dopo.
const PROVE = [
  'scrivi, sostituisci, scrivi',
  'sostituisci+scrivi',
  'sostituisci+scrivi-a-lungo',
  'etichetta, scrivi, ripristina-file, scrivi',
  'etichetta, scrivi, ripristina-file+scrivi',
  'etichetta, scrivi, ripristina-file+scrivi-a-lungo, scrivi',
  'etichetta, scrivi, scheda, scrivi, ripristina-tutto+scrivi-a-lungo',
  'scrivi, etichetta, scrivi, rinomina-file, ripristina-tutto+scrivi, scheda, scrivi',
  'zotero+scrivi',
  'zotero+scrivi-a-lungo',
  'esterno, scrivi, esterno',
  'scheda, esterno+scrivi',
  'scheda, scrivi, rinomina-file, scrivi',
  'rinomina-file+scrivi',
  'scrivi, rinomina-file+scrivi-a-lungo, scrivi',
  'scrivi, cambia-progetto+scrivi, scrivi',
  'etichetta, riapri-progetto+scrivi, scrivi',
  'etichetta, scrivi, rinomina-progetto, scrivi',
  'scrivi, scheda, scrivi, chiudi',
];

module.exports = { combina, PROVE };
