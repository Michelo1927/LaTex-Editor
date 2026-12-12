# Prompt di build — "LaTeX Editor" (desktop, stile Overleaf)

> Questo file è il prompt usato per costruire l'applicazione. Puoi riusarlo (anche
> a pezzi) in una nuova sessione di Claude Code per rigenerare o estendere il
> progetto. L'agente principale (orchestratore) scrive lo "scheletro" e
> l'integrazione; i moduli indipendenti vengono delegati a **sottoagenti che usano
> il modello Sonnet** per consumare meno token.

---

## 1. Obiettivo

Costruisci un editor LaTeX desktop per Windows in stile Overleaf:

- **Electron** (app desktop, finestra nativa, pacchettizzabile in .exe con electron-builder).
- **Compilatore: Tectonic.** Se non è nel PATH né già scaricato, l'app offre di
  scaricarlo da sola dalle release GitHub ufficiali (`tectonic-typesetting/tectonic`)
  nella cartella dati utente. Tectonic scarica in automatico i pacchetti LaTeX mancanti.
- **Interfaccia in italiano**, con **tema chiaro e scuro** commutabile (preferenza salvata).
- Funzioni richieste:
  1. **Progetti multi-file**: apri una cartella come progetto, albero dei file, crea,
     rinomina ed elimina file e cartelle (nel Cestino), importa immagini o .bib (dialog e
     drag&drop), scegli il file principale, crea un nuovo progetto da un template.
  2. **SyncTeX**: doppio clic sul PDF porta alla riga del sorgente; un pulsante o
     Ctrl+Alt+J dal sorgente evidenzia il punto nel PDF.
  3. **Errori cliccabili + auto-compilazione**: pannello log con errori e warning
     analizzati, clic per saltare a file e riga, sottolineature nell'editor;
     compilazione automatica dopo N ms di inattività (attivabile), Ctrl+S salva e compila.
  4. **Autocompletamento e snippet**: comandi, ambienti (`\begin{…}` con chiusura
     automatica), `\ref`/`\eqref` dalle `\label` del progetto, `\cite` dalle chiavi dei
     `.bib`, `\input`/`\include`/`\includegraphics` dai file del progetto.

Layout (come Overleaf): barra superiore (menu progetto, Compila ▶, toggle
auto-compila, toggle tema), a sinistra l'albero dei file, al centro l'editor, a destra
il PDF; pannelli ridimensionabili; pannello log a scomparsa sotto l'editor.

## 2. Stack e struttura

- Electron (processo main in CommonJS), `contextIsolation: true`, `nodeIntegration: false`,
  tutta la comunicazione passa da `preload.js` → `window.api`.
- Renderer in ES module, impacchettato con **esbuild** in `dist/`.
- Editor: **CodeMirror 6** (`stex` da `@codemirror/legacy-modes`, autocomplete, search,
  lint, `@codemirror/theme-one-dark` per il tema scuro).
- PDF: **pdfjs-dist** (worker copiato in `dist/`).
- I file dell'app sono serviti tramite il protocollo personalizzato `app://`
  (standard e secure), così moduli ES e worker funzionano senza problemi di file://.
- Nessuna dipendenza nativa. L'estrazione dello zip di Tectonic usa `tar.exe` di
  Windows (bsdtar legge anche gli zip).

```
package.json, build.mjs, PROMPT.md, README.md
src/main/main.js        finestra, protocollo app://, menu, IPC          (orchestratore)
src/main/preload.js     contextBridge → window.api                       (orchestratore)
src/main/project.js     operazioni sul filesystem del progetto           (orchestratore)
src/main/tectonic.js    trova, scarica ed esegue Tectonic                (sottoagente A)
src/main/logparser.js   analizza log e stderr → diagnostiche             (sottoagente A)
src/main/synctex.js     parser .synctex(.gz), ricerca avanti e inversa   (sottoagente B)
src/main/templates.js   template dei nuovi progetti                      (sottoagente C)
src/renderer/latex-data.js  comandi, ambienti, snippet                   (sottoagente C)
src/renderer/completion.js  sorgente di completamento CodeMirror         (sottoagente C)
src/renderer/pdfviewer.js   visualizzatore PDF con pdf.js                (sottoagente D)
src/renderer/index.html, styles.css, app.js, editor.js, filetree.js      (orchestratore)
test/*.test.js          test con node:test (ogni sottoagente scrive i propri)
```

## 3. Strategia dei sottoagenti (risparmio di token)

- L'orchestratore (modello principale) definisce **prima** i contratti (sezione 4),
  installa le dipendenze e poi lancia **in parallelo, in background** quattro sottoagenti
  con `model: "sonnet"`. Ogni sottoagente riceve solo la propria sezione di contratto
  più le regole comuni: non legge il resto del progetto e non tocca file fuori dalla
  propria lista.
- Mentre i sottoagenti lavorano, l'orchestratore scrive main, preload, project e UI.
- Ogni sottoagente consegna codice e un test `node --test`, e risponde con un
  **riassunto di massimo 10 righe** (file creati, API esportate, limiti noti). Niente dump
  di codice nella risposta, per risparmiare token di contesto.
- L'orchestratore integra, esegue `npm run build` e i test, avvia l'app e la prova con
  un progetto reale. Corregge di persona i problemi piccoli; per quelli grandi
  riprende lo stesso sottoagente con SendMessage invece di crearne uno nuovo.

Regole comuni per tutti i sottoagenti:
- Node 24, Electron recente. Moduli main in **CommonJS**, moduli renderer in **ESM**.
- Stringhe visibili all'utente in **italiano**. Identificatori e commenti brevi in inglese.
- Nessuna nuova dipendenza npm senza motivo (quelle già installate: electron, esbuild,
  pdfjs-dist, codemirror e @codemirror/*).
- Percorsi relativi al progetto sempre con `/`, anche su Windows.
- Non avviare Electron e non modificare file che non sono tuoi.

## 4. Contratti dei moduli

### A — `src/main/tectonic.js` e `src/main/logparser.js`
```js
// tectonic.js (CommonJS)
async function findTectonic({ userDataDir, customPath }) // -> string|null
//   order: customPath (if exists) → PATH (where/which) → <userDataDir>/bin/tectonic(.exe)
async function downloadTectonic({ userDataDir, onProgress }) // -> exePath
//   GET https://api.github.com/repos/tectonic-typesetting/tectonic/releases/latest
//   (User-Agent: "latex-editor"), pick the asset for the platform
//   (x86_64-pc-windows-msvc.zip | x86_64-apple-darwin.tar.gz | aarch64-apple-darwin.tar.gz |
//    x86_64-unknown-linux-gnu.tar.gz), follow redirects, onProgress({phase:'download'|'extract',
//    received, total}), extract with `tar -xf` into <userDataDir>/bin, return exe path.
function compile({ tectonicPath, projectDir, mainFile, outDir, onOutput }) // -> Promise<Result>
//   spawn tectonic with cwd=projectDir, args:
//   [mainFile, '--synctex', '--keep-logs', '--outdir', outDir, '--chatter', 'default']
//   onOutput(textChunk) streams stdout+stderr. A new compile kills any previous running one.
//   Result: { ok, exitCode, pdfPath|null, synctexPath|null, logPath|null, stdout, stderr,
//             durationMs, cancelled }
//   pdfPath = outDir/<basename>.pdf if it exists AND was modified during this run.
function cancelCompile() // -> boolean
module.exports = { findTectonic, downloadTectonic, compile, cancelCompile };

// logparser.js (CommonJS)
function parseDiagnostics({ log, stderr, projectDir }) // -> Diagnostic[]
// Diagnostic: { severity:'error'|'warning'|'info', file: string|null (relative to projectDir,
//   '/' separators), line: number|null, message: string, raw: string }
// Sources: Tectonic stderr ("error: ./main.tex:12: Undefined control sequence",
//   "warning: main.tex:3: ...") and the TeX .log ("! Undefined control sequence." + "l.12 ...",
//   "LaTeX Warning: ... on input line 7.", "Package xyz Warning: ...", "Overfull \hbox ...
//   at lines 10--12" → info). Track the current file via the ( ) file stack in the .log.
//   Deduplicate errors that appear in both sources. Order: errors, warnings, info.
module.exports = { parseDiagnostics };
```

### B — `src/main/synctex.js`
```js
async function loadSynctex(synctexPath, { baseDir }) // -> SyncData (handles .gz via zlib)
function forwardSearch(data, { file, line })  // file: absolute path -> {page, x, y, width, height}|null
function inverseSearch(data, { page, x, y })  // -> { file: absolute path, line }|null
module.exports = { loadSynctex, forwardSearch, inverseSearch };
```
- Coordinates in **PDF points (1/72 in)**, origin at the **top-left** of the page, y downward.
- Convert from sp: `val * Unit * (Magnification/1000) / 65536` gives TeX pt, `* 72/72.27`
  gives bp; add `X Offset`/`Y Offset` (in sp, often 0) as the format requires.
  Default origin is 1in = 72bp from the edge, so do not add it twice.
- Inputs: `Input:<tag>:<path>`. Relative paths are resolved against `baseDir`. Compare paths
  case-insensitively on Windows and normalize `./` and `\`.
- Forward: records (`h`,`v`,`x`,`k`,`g`,`$`, and box `[`/`(`) for the file and line; if the
  line has none, use the closest following line. Return the bounding box of the first
  page that has records for it.
- Inverse: on the page, the smallest hbox/record containing (x,y), otherwise the nearest one.

### C — `src/main/templates.js`, `src/renderer/latex-data.js`, `src/renderer/completion.js`
```js
// templates.js (CommonJS)
module.exports = { templates: [ { id, name, description, mainFile, files: { 'main.tex': '...', ... } } ] };
// At least: 'vuoto' (minimal article), 'articolo' (article + italian babel, amsmath,
// graphicx, hyperref, sections, a figure, an equation with \label/\ref, a bibliography
// with references.bib and \cite), 'relazione' (report with chapters), 'beamer'
// (presentation), 'lettera'. Text in Italian. They must compile with Tectonic
// (biblatex is fine with bibtex backend? → use plain \bibliography + natbib/bibtex,
// since Tectonic runs bibtex automatically).

// latex-data.js (ESM)
export const commands;      // [{ label:'\\section', snippet:'\\section{${1:titolo}}', info:'Sezione' }, ...] ≥ 200
export const environments;  // [{ name:'itemize', body:'\\item ${}' , info:'Elenco puntato' }, ...] ≥ 50

// completion.js (ESM, CodeMirror 6)
export function latexCompletionSource(getProjectIndex)
// getProjectIndex() -> { labels:string[], citeKeys:string[], files:string[] }
// Returns a CompletionSource that suggests: commands after '\'; environments after
// '\begin{' (inserts \begin{x}…\end{x} with snippet and cursor inside); after '\end{'
// suggests the last open environment; labels in \ref{ \eqref{ \autoref{ \cref{ \pageref{;
// keys in \cite{ \citep{ \citet{ (also after a comma); files in \input{ \include{ (without
// .tex) and \includegraphics{ (images only). Use snippetCompletion from @codemirror/autocomplete.
export function buildProjectIndex(files /* {path, content}[] */) // -> {labels, citeKeys, files}
```

### D — `src/renderer/pdfviewer.js`
```js
export class PdfViewer {
  constructor(container, { workerSrc })
  async load(data /* Uint8Array */, { keepPosition = true } = {})
  zoomIn(); zoomOut(); fitWidth(); fitPage(); setScale(s); get scale()
  get pageCount(); get currentPage(); goToPage(n)
  onDoubleClick(cb)   // cb({ page, x, y }) in PDF points, origin top-left
  highlight({ page, x, y, width, height }) // scroll into view + flashing box (~1.5s)
  setDarkMode(bool)   // optional inversion of pages (CSS filter)
  onStatus(cb)        // cb({ page, pageCount, scale }) on scroll/zoom changes
  destroy()
}
```
- Lazy rendering: draw only visible pages (IntersectionObserver), placeholders sized
  from the viewport, re-render on zoom, HiDPI (devicePixelRatio).
- `keepPosition`: on reload after a compile, keep the page and relative scroll offset.
- Ctrl+wheel = zoom. No text layer needed.

## 5. Contratto IPC (preload → `window.api`)
```
api.project: openDialog(), createFromTemplate(templateId) /*asks for folder*/, open(dir),
             recent(), templates(), setMainFile(rel), current()
api.fs:      tree(), read(rel), readBinary(rel), write(rel, text), createFile(rel, text?),
             createFolder(rel), rename(rel, newRel), remove(rel), importDialog(targetDir),
             importPaths(absPaths, targetDir), pathForFile(File)
api.compile: run() -> { ok, pdf: Uint8Array|null, diagnostics, log, durationMs, error? },
             cancel(), onOutput(cb)
api.tectonic: status() -> { path|null }, download(), onProgress(cb)
api.synctex: forward({ file: rel, line }), inverse({ page, x, y }) -> { file: rel, line }
api.settings: get(), set(partial)   // theme, autoCompile, autoCompileDelay, fontSize, tectonicPath
api.onMenu(cb)                       // application menu actions
```

## 6. Criteri di completamento
- `npm start` compila il bundle e apre l'app; "Nuovo progetto → Articolo" crea un
  progetto che compila e mostra il PDF.
- Un errore voluto compare nel log, è sottolineato nell'editor e il clic porta alla riga.
- Il doppio clic sul PDF porta alla riga del sorgente; Ctrl+Alt+J evidenzia il punto nel PDF.
- L'autocompletamento di `\begin{`, `\ref{` e `\cite{` funziona con i dati del progetto.
- Il cambio di tema aggiorna anche l'editor e la preferenza resta dopo il riavvio.
- `npm test` passa.

---

# Fase 2 — funzioni in stile Overleaf

Richieste: download del PDF dalla barra, ZIP del progetto (1), struttura/outline (3),
conteggio parole (4), cerca e sostituisci nel progetto (5), barra di formattazione (6),
testo selezionabile e link nel PDF (8), impostazioni (9), layout editor/PDF (10),
cronologia delle versioni (16), Zotero (18), gestione progetti (19).
Prima di tutto è stato corretto SyncTeX (vedi §7.0).

Stessa strategia della fase 1: l'orchestratore scrive i contratti, lancia i sottoagenti
Sonnet in background (uno per modulo, file disgiunti), integra e testa nell'app reale.
UI: le stringhe sono in italiano; i componenti iniettano il proprio CSS una volta sola
(`<style id="…">`) e usano le variabili del tema: `--panel --panel-2 --border --text
--text-dim --hover --selected --accent --accent-soft --error --warning --info --font-mono
--radius --shadow`.

## 7.0 SyncTeX (fatto dall'orchestratore)
- Con XeTeX/Tectonic le hbox di riga portano il numero di riga di FINE paragrafo e i record
  interni "ritardano" di una parola ai confini tra righe: l'inversa usa i record sulla stessa
  linea di base (preferendo lo spazio a destra), restituisce `alternatives`, e
  `refineWithWord(lines, line, word)` cerca la parola cliccata nel PDF nelle righe vicine
  (→ riga e colonna esatte). Verifica con verità di riferimento da pdf.js: 35/35.
- Doppio clic nell'editor → evidenzia nel PDF.

## 7.B — Struttura e conteggio parole (sottoagente B)
`src/renderer/texanalysis.js` (ESM, puro, niente DOM):
```js
export function resolveDocumentFiles(files /* Map<path,string> */, mainFile) // -> string[] ordine di lettura seguendo \input \include \subfile \import (ricorsivo, senza cicli; .tex implicito)
export function buildOutline(files, mainFile) // -> [{ level, kind, title, file, line, children: [...] }]
//   kind: part|chapter|section|subsection|subsubsection|paragraph (anche forme *); level 0..5;
//   ignora i commenti; titoli: rimuovi comandi semplici (\emph{x} -> x), mantieni testo; \label ignorate
export function wordCount(files, mainFile) // -> { words, headers, captions, inlineMath, displayMath, figures, tables, perFile: {path: words} }
//   conta solo il testo tra \begin{document} e \end{document} (+ file inclusi); esclude comandi,
//   argomenti di \label \ref \cite \usepackage \includegraphics …, ambienti matematici, commenti
```
`src/renderer/outlinepanel.js` (ESM): `export class OutlinePanel { constructor(container, { onSelect(file, line) }); render(outline); setActive(file, line) /* evidenzia la sezione che contiene il cursore */ }`
— albero comprimibile, indentazione per livello, clic → onSelect. Messaggio vuoto: "Nessuna sezione".
Test: `test/texanalysis.test.mjs`.

## 7.C — Cerca e sostituisci nel progetto (sottoagente C)
`src/main/search.js` (CommonJS):
```js
function buildRegex({ query, regex, caseSensitive, wholeWord }) // -> RegExp (flag g, u) | throws Error in italiano
async function searchProject(projectDir, relFiles, opts) // -> { results: [{ file, line, column, length, preview, before, match, after }], truncated }
//   max 2000 risultati; solo file di testo; preview = riga tagliata a ~160 caratteri attorno al match
async function replaceInProject(projectDir, relFiles, { ...opts, replacement }) // -> { files: [rel], count }
//   con regex abilitata supporta $1..$9 nella sostituzione; scrive solo i file cambiati
module.exports = { buildRegex, searchProject, replaceInProject };
```
`src/renderer/searchpanel.js` (ESM): `export class SearchPanel { constructor(container, { search(opts), replaceAll(opts), onOpen(file, line, column, length) }); focus(); setQuery(text) }`
— campo cerca (Invio), pulsanti attivabili Aa / .* / \b, campo sostituisci + "Sostituisci tutto"
(con conferma), risultati raggruppati per file con conteggio e match evidenziato, stato
"N risultati in M file". Test: `test/search.test.js`.

## 7.D — Barra di formattazione (sottoagente D)
`src/renderer/formatbar.js` (ESM):
```js
export function createFormatBar(container, {
  getView,          // () => EditorView | null (CodeMirror 6)
  getImages,        // () => string[] percorsi immagini del progetto
  getIndex,         // () => { labels: string[], citeKeys: string[] }
  onZoteroCite,     // opzionale: () => void, mostra il pulsante "Zotero"
}) // -> { setEnabled(bool) }
```
Pulsanti (icone testuali/SVG inline + tooltip con scorciatoia): Annulla/Ripeti, menu Sezione
(part, chapter, section, subsection, subsubsection, paragraph), Grassetto, Corsivo, Monospazio,
Elenco puntato, Elenco numerato, Formula in linea `$…$`, Formula display (equation),
Riferimento (popover con le label filtrabili → `\ref{}`), Citazione (popover con le chiavi
→ `\cite{}`), Link (`\href{url}{testo}`), Figura (popover: immagine del progetto, larghezza,
didascalia, label → ambiente figure), Tabella (griglia righe×colonne fino a 8×8 + didascalia →
table/tabular con \hline), Commenta. Le azioni operano sulla selezione (avvolgono) o inseriscono
snippet con il cursore al posto giusto; poi rimettono il focus all'editor.
Test: `test/formatbar.test.mjs` sulle funzioni pure (es. `export function tableSnippet(rows, cols, caption)`, `figureSnippet(...)`).

## 7.E — Testo selezionabile e link nel PDF (sottoagente D della fase 1, ripreso)
In `src/renderer/pdfviewer.js`: TextLayer di pdf.js per ogni pagina renderizzata (testo
selezionabile e copiabile, trasparente, sopra il canvas), link: annotazioni Link con URL →
callback `onExternalLink(url)`; con destinazione interna → scorri alla pagina/posizione.
Mantieni `wordAt`, il doppio clic (SyncTeX) e l'evidenziazione sopra il testo; in modalità
scura il testo resta selezionabile. Nuovo: `onExternalLink(cb)`.

## 7.F — Cronologia delle versioni (sottoagente F)
`src/main/history.js` (CommonJS):
```js
function createHistory({ storeDir }) // storeDir = <userData>/history/<hash progetto>
// -> {
//   async snapshot(projectDir, relFiles, { label = null, auto = true }) -> Version | null (null se nulla è cambiato e senza label)
//   async list() -> Version[] (più recente prima): { id, time, label, auto, files: {rel: sha1}, changed: {added:[], modified:[], removed:[]} }
//   async readFile(id, rel) -> string (utf8) | null
//   async setLabel(id, label|null)
//   async restoreFile(projectDir, id, rel)
//   async restoreAll(projectDir, id) -> rel[] ripristinati (non cancella i file nati dopo)
// }
// blob content-addressed (sha1) compressi gzip in storeDir/blobs; indice in storeDir/index.json;
// file > 5 MB esclusi; conserva tutte le versioni con label e le ultime 300 automatiche.
```
`src/renderer/diff.js` (ESM, puro): `export function diffLines(a, b) // -> [{ type: 'same'|'add'|'del', text, aLine, bLine }]` (Myers o LCS, ok fino a ~20k righe).
`src/renderer/historypanel.js` (ESM): `export class HistoryPanel { constructor(container, { list(), readFile(id, rel), readCurrent(rel), onRestoreFile(id, rel), onRestoreAll(id), onLabel(id, label), onClose() }); async refresh() }`
— a sinistra elenco versioni (data relativa in italiano, etichetta, file cambiati, "Aggiungi
etichetta"); selezionata una versione: elenco dei file cambiati; selezionato un file: diff
con la versione precedente (righe aggiunte verdi, rimosse rosse, numeri di riga, contesto
compresso), pulsanti "Confronta con l'attuale", "Ripristina questo file", "Ripristina tutto".
Test: `test/history.test.js`, `test/diff.test.mjs`.

## 7.G — Zotero (sottoagente G)
`src/main/zotero.js` (CommonJS), base URL configurabile (default `http://127.0.0.1:23119`):
```js
async function status({ baseUrl }) // -> { running, betterBibtex }  (GET /connector/ping, GET /better-bibtex/cayw?probe=true → "ready")
async function exportLibrary({ baseUrl, format = 'bibtex' }) // -> string .bib (BBT: /better-bibtex/export/library?/1/library.bibtex | .biblatex;
//   fallback API locale di Zotero 7: /api/users/0/items?format=bibtex&limit=100 con paginazione)
async function pickCitation({ baseUrl }) // -> { keys: string[], bib: string } (CAYW: /better-bibtex/cayw?format=json,
//   poi JSON-RPC POST /better-bibtex/json-rpc { method: 'item.export', params: [keys, 'Better BibTeX'] })
function mergeBib(existing, incoming) // -> { text, added: string[] } aggiunge solo le chiavi assenti
module.exports = { status, exportLibrary, pickCitation, mergeBib };
```
Errori in italiano e chiari ("Zotero non è aperto", "Installa Better BibTeX…"). Timeout 5 s
(CAYW senza timeout: aspetta la scelta dell'utente). Test con server HTTP finto: `test/zotero.test.js`.

## 7.H — Orchestratore
Download PDF nella barra del PDF; `src/main/archive.js` (ZIP con `tar -a -c` / estrazione `tar -xf`
di Windows); impostazioni (font, dimensione, interlinea, ritardo auto-compilazione, percorso
Tectonic, tasti Vim/Emacs, controllo ortografico); layout (solo editor / affiancati / solo PDF);
gestione progetti nella schermata iniziale (rinomina, duplica, rimuovi dall'elenco, elimina,
apri cartella); integrazione di tutti i moduli; test nell'app; installer.
