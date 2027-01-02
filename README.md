# LaTeX Editor

Editor LaTeX desktop (Electron) in stile Overleaf: sorgente a sinistra, PDF a destra,
compilazione con [Tectonic](https://tectonic-typesetting.github.io/).

![Schermata principale di LaTeX Editor con un documento di esempio: file del progetto a sinistra, sorgente al centro e PDF compilato a destra](docs/screenshot.png)

## Avvio

```powershell
npm install
npm start
```

Al primo avvio, se Tectonic non è installato, l'app propone di scaricarlo (~25 MB) nella
cartella dati dell'app. La **prima compilazione** di un documento scarica i pacchetti
LaTeX necessari e può richiedere uno o due minuti; le successive durano pochi secondi.

Altri comandi:

| Comando | Cosa fa |
|---|---|
| `npm test` | Test dei moduli (parser del log, SyncTeX, completamento, template, viewer) |
| `npm run test:e2e` | Prove nell'app vera (cambio progetto, salvataggi, chiusura, finestra, file esterni), con dati separati e senza Tectonic |
| `npm run test:documenti` | Documenti veri compilati con il Tectonic installato, senza rete (errori nel log, salto tra PDF e sorgente, compilazione incrementale) |
| `npm run schermate` | Fotografa l'app vera in `schermate/` (temi, finestra piccola, pannelli, menu, finestre di dialogo) e misura contrasto e testo tagliato; `-- --only editor,menu` per alcuni gruppi |
| `npm run testo` | Combina azioni nell'app vera (scrivere, sostituire, ripristinare, rinominare, chiudere) e controlla che nessuna parola scritta vada persa; `-- --prova "scrivi, rinomina-file, scrivi"` per una combinazione a scelta |
| `npm run build` | Rigenera soltanto il bundle del renderer in `dist/` |
| `npm run dist` | Crea l'installer Windows (.exe) con electron-builder in `release/` |

## Funzioni

- **Progetti multi-file**: apri una cartella, crea, rinomina (F2), sposta (trascina) ed
  elimina file e cartelle (nel Cestino), importa immagini o `.bib` trascinandoli nella
  finestra, scegli il file principale (clic destro → *Imposta come file principale*).
- **I file restano com'erano**: si conservano codifica (UTF-8, UTF-16, Windows-1252/Latin-1) e fine riga
  (CRLF o LF); le modifiche fatte da altri programmi compaiono da sole, anche nelle schede non attive.
- **Schede dei file aperti** sopra l'editor: clic per passare da un file all'altro,
  Ctrl+Tab / Ctrl+Maiusc+Tab per scorrerle, × o clic centrale o Ctrl+W per chiuderle,
  trascinamento per riordinarle. Seguono rinomine ed eliminazioni e vengono ricordate per
  ogni progetto.
- **Incolla immagini**: Ctrl+V di uno screenshot o di un'immagine copiata salva un `.png` (o
  `.jpg`) nella cartella delle immagini del progetto (`immagini/`, o una già esistente come
  `images/` o `figures/`) e inserisce la figura; dentro una `figure` già aperta inserisce
  solo `\includegraphics`.
- **Incolla tabelle**: Ctrl+V di celle copiate da Excel, da un altro foglio di calcolo o da una pagina web
  propone di trasformarle in una tabella LaTeX (o di incollare solo il testo); dentro una tabella inserisce le righe.
- **Template**: documento vuoto, articolo, relazione, presentazione beamer, lettera.
- **Compilazione**: Ctrl+S o Ctrl+Invio; con *Compila mentre scrivi* (menu ▾ accanto a
  *Compila*) compila da sola dopo una breve pausa nella scrittura. Dallo stesso menu,
  *Ricompila da zero*. I file si salvano automaticamente. Nei documenti lunghi il PDF si vede
  già dopo la prima passata; indice e riferimenti si aggiornano subito dopo, in secondo piano.
  Quando il PDF compare la prima volta, le lettere volano dall'editor alla pagina; alle
  compilazioni dopo c'è solo una dissolvenza (niente animazioni se il sistema chiede di ridurle).
- **Errori**: pannello *Log* (tasto in basso a sinistra) con errori e avvisi cliccabili, sottolineature nell'editor e
  output grezzo di Tectonic. Se manca una graffa di chiusura, l'errore porta alla riga in cui si apre.
  Sotto i messaggi più comuni c'è una spiegazione in italiano con cosa fare (per esempio il pacchetto da aggiungere).
- **Controllo prima della consegna** (menu *Progetto*, o scheda *Consegna* accanto al log): etichette doppie, riferimenti
  e citazioni che non esistono, immagini e file mancanti, `TODO` rimasti, righe che escono dal margine, voci mai
  citate. Ogni riga porta al punto giusto; non modifica niente.
- **SyncTeX**: doppio clic su una parola del PDF per andare alla riga (e alla parola) nel
  sorgente; doppio clic nell'editor, Ctrl+Alt+J o il pulsante ⇥ per evidenziare il punto
  nel PDF.
- **Autocompletamento**: comandi, ambienti (`\begin{` crea anche `\end{…}`), `\ref`
  dalle `\label` del progetto, `\cite` dalle voci dei `.bib` (con autore, anno e titolo, cercabili), `\input` e
  `\includegraphics` dai file del progetto. Ctrl+Spazio apre i suggerimenti.
- **Anteprima delle formule**: passando col mouse su `$…$`, `\[…\]`, `equation`, `align` e
  simili compare la formula impaginata (KaTeX), anche con le macro del progetto
  (`\newcommand`, `\DeclareMathOperator`). Senza compilare.
- **Compilazione incrementale**: tra una compilazione e l'altra vengono conservati i file
  ausiliari (riferimenti, bibliografia, indice), così di solito basta una sola passata di
  LaTeX invece di tre. Se qualcosa sembra strano: *Compila → Ricompila da zero*.
  I pacchetti già scaricati vengono usati senza controllare la rete; quelli mancanti
  vengono scaricati automaticamente.
- **Tema** chiaro/scuro (Ctrl+Maiusc+T); con il tema scuro la spunta «PDF scuro» scurisce anche il PDF, lasciando intatte le immagini.
- **Barra di formattazione** sopra l'editor: titoli, grassetto/corsivo, elenchi, formule,
  riferimenti e citazioni con ricerca, link, figure (scegliendo un'immagine del progetto) e
  tabelle (griglia righe × colonne).
- **Struttura** del documento (scheda *Struttura*), **conteggio parole** (in basso a sinistra)
  e **cerca e sostituisci in tutto il progetto** (scheda *Cerca*, Ctrl+Maiusc+F).
- **PDF**: testo selezionabile e copiabile (Ctrl+C o tasto destro, che offre anche *Mostra nel
  sorgente* e *Cerca nel progetto* per il testo selezionato), link cliccabili, pulsante **Scarica PDF** per salvarlo
  tutto, solo la pagina che stai guardando o solo alcune pagine (per esempio `1-3, 5, 8-`):
  un'anteprima mostra i fogli scelti, e con la ✕ se ne toglie uno. Un clic sull'avviso del
  salvataggio apre la cartella con il file; lo stesso vale per il progetto esportato in ZIP.
  Adattato alla larghezza, segue la finestra e il divisore; un ingrandimento scelto a mano resta.
- **Layout**: solo editor, affiancati o solo PDF (Ctrl+Alt+1/2/3). Finestra grande e piccola ricordano ognuna le
  proprie misure dei pannelli.
- **Cronologia delle versioni** (🕘, Ctrl+H): versioni automatiche mentre lavori e dopo ogni
  compilazione riuscita, versioni con etichetta, confronto riga per riga, ripristino di un
  file o di tutto il progetto (i file aggiunti dopo restano, e un avviso li elenca).
- **Citazioni da DOI**: incollando un DOI nel riquadro *Citazione* della barra (o con *Strumenti → Aggiungi una citazione
  da DOI*) la voce si scarica da doi.org, si aggiunge al `.bib` e viene citata.
- **Collegamenti**: Ctrl+clic (o F12) su un `\ref`, un `\cite` o un `\input` porta all'etichetta, alla voce o al file. F2
  nell'editor rinomina un'etichetta o una chiave in tutto il progetto; rinominando o spostando un file si possono
  aggiornare i punti che lo usano. Prima si vede l'elenco delle modifiche e si salva una versione nella cronologia.
- **Bibliografie con biblatex**: se il documento ha bisogno di biber, l'app usa quello installato sul computer. Se manca, il log
  dice quale versione serve e come farne a meno.
- **Zotero** (con il plugin Better BibTeX): *Strumenti → Zotero* o pulsante *Zotero* nella
  barra, per scegliere le citazioni e aggiungere le voci al `.bib`.
- **Progetti**: esporta/importa ZIP; dalla schermata iniziale (⋯) rinomina, duplica, rimuovi
  dall'elenco o sposta nel Cestino.
- **Aggiornamenti automatici**: l'app controlla le Release di GitHub all'avvio e ogni 6 ore
  (disattivabile nelle Impostazioni; a mano da *Progetto ▾ → Controlla aggiornamenti…*, dalle
  Impostazioni o dal menu *Aiuto*). Con
  l'installer Windows e l'AppImage scarica la nuova versione in background e chiede di
  riavviare (altrimenti la installa alla chiusura); su macOS e con il pacchetto `.deb`
  avvisa e apre la pagina di download.
- **Giro guidato**: all'avvio l'app propone un giro in nove tappe, con un riquadro che spiega ogni parte; la spunta
  *Non mostrare più all'avvio* lo toglie. Si rifà da *Progetto ▾ → Giro guidato* o dal menu *Aiuto*.
- **Barra dei menu** (File, Modifica, … Aiuto): su Windows e Linux è nascosta, premi **Alt** per
  mostrarla.
- **Impostazioni** (⚙, Ctrl+,): carattere, dimensione, interlinea, tasti Vim/Emacs, controllo
  ortografico, compilazione automatica, percorso di Tectonic, indirizzo di Zotero.

Il PDF compilato si trova nella cartella dati dell'app; usa il pulsante **Scarica PDF** o *File → Scarica PDF* (Ctrl+E)
per salvarlo dove vuoi.

## Struttura

- `src/main/` — processo principale Electron (finestra, menu, Tectonic, progetti, cronologia, Zotero, zip).
- `src/renderer/` — interfaccia (editor CodeMirror, anteprima PDF, pannelli); viene impacchettata in `dist/` da `build.mjs`.
- `test/` — test (`npm test`).
- `build/` — icona dell'app usata da electron-builder.
- `.github/workflows/build.yml` — build automatica per Windows, macOS e Linux; con un tag `v*` pubblica la Release,
  con i file `latest*.yml` e `.blockmap` che servono agli aggiornamenti automatici (le Release precedenti
  alla 0.3 non li hanno: chi ha una versione più vecchia installa a mano la prima volta).
