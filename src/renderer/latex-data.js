// LaTeX completion data. Table format per line: label ::: snippet ::: info
// Placeholders are written as #{n:text} (also valid in CodeMirror snippets) and
// normalised to ${n:text}. An empty snippet means "same as label".
// In environment bodies, the pilcrow character marks a newline.

const fix = (s) => s.replace(/#\{/g, '${');

function rows(table) {
  return table
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('//'))
    .map((l) => l.split(/\s*:::\s*/));
}

function parseCommands(table) {
  return rows(table).map(([label, snippet, info]) => ({
    label,
    snippet: fix(snippet || label),
    info: info || '',
  }));
}

function parseEnvs(table) {
  return rows(table).map(([name, body, info]) => ({
    name,
    body: fix((body || '').split('¶').join('\n')),
    info: info || '',
  }));
}

const COMMANDS = String.raw`
// --- struttura del documento
\documentclass ::: \documentclass[#{1:11pt}]{#{2:article}} ::: Classe del documento
\usepackage ::: \usepackage{#{1:pacchetto}} ::: Carica un pacchetto
\begin ::: \begin{#{1:ambiente}}¶#{}¶\end{#{1:ambiente}} ::: Apre un ambiente
\end ::: \end{#{1:ambiente}} ::: Chiude un ambiente
\title ::: \title{#{1:titolo}} ::: Titolo del documento
\author ::: \author{#{1:autore}} ::: Autore del documento
\date ::: \date{#{1:\today}} ::: Data del documento
\maketitle ::: ::: Compone il frontespizio/titolo
\tableofcontents ::: ::: Indice generale
\listoffigures ::: ::: Elenco delle figure
\listoftables ::: ::: Elenco delle tabelle
\appendix ::: ::: Inizia le appendici
\input ::: \input{#{1:file}} ::: Include un file senza nuova pagina
\include ::: \include{#{1:file}} ::: Include un file su nuova pagina
\includeonly ::: \includeonly{#{1:file}} ::: Compila solo i file indicati
\newcommand ::: \newcommand{\#{1:nome}}[#{2:1}]{#{3:definizione}} ::: Definisce un nuovo comando
\renewcommand ::: \renewcommand{\#{1:nome}}[#{2:1}]{#{3:definizione}} ::: Ridefinisce un comando
\providecommand ::: \providecommand{\#{1:nome}}{#{2:definizione}} ::: Definisce un comando se non esiste
\newenvironment ::: \newenvironment{#{1:nome}}{#{2:inizio}}{#{3:fine}} ::: Definisce un nuovo ambiente
\renewenvironment ::: \renewenvironment{#{1:nome}}{#{2:inizio}}{#{3:fine}} ::: Ridefinisce un ambiente
\newtheorem ::: \newtheorem{#{1:teorema}}{#{2:Teorema}}[#{3:section}] ::: Definisce un ambiente tipo teorema
\newcounter ::: \newcounter{#{1:contatore}} ::: Crea un contatore
\setcounter ::: \setcounter{#{1:contatore}}{#{2:0}} ::: Imposta un contatore
\addtocounter ::: \addtocounter{#{1:contatore}}{#{2:1}} ::: Incrementa un contatore
\stepcounter ::: \stepcounter{#{1:contatore}} ::: Incrementa di uno un contatore
\DeclareMathOperator ::: \DeclareMathOperator{\#{1:nome}}{#{2:testo}} ::: Definisce un operatore matematico
\def ::: \def\#{1:nome}{#{2:definizione}} ::: Definizione TeX primitiva
\let ::: \let\#{1:nuovo}\#{2:vecchio} ::: Copia il significato di un comando
\newif ::: \newif\if#{1:nome} ::: Definisce un condizionale
\RequirePackage ::: \RequirePackage{#{1:pacchetto}} ::: Carica un pacchetto (per classi)
\geometry ::: \geometry{#{1:margin=2.5cm}} ::: Imposta i margini (geometry)
\pagestyle ::: \pagestyle{#{1:plain}} ::: Stile di pagina
\thispagestyle ::: \thispagestyle{#{1:empty}} ::: Stile della pagina corrente
\pagenumbering ::: \pagenumbering{#{1:arabic}} ::: Tipo di numerazione delle pagine
\setlength ::: \setlength{\#{1:lunghezza}}{#{2:1cm}} ::: Imposta una lunghezza
\addtolength ::: \addtolength{\#{1:lunghezza}}{#{2:1cm}} ::: Aggiunge a una lunghezza
\onecolumn ::: ::: Una colonna
\twocolumn ::: ::: Due colonne
\fancyhead ::: \fancyhead[#{1:C}]{#{2:testo}} ::: Intestazione (fancyhdr)
\fancyfoot ::: \fancyfoot[#{1:C}]{#{2:\thepage}} ::: Piè di pagina (fancyhdr)
\thepage ::: ::: Numero della pagina corrente
// --- sezioni
\part ::: \part{#{1:titolo}} ::: Parte
\chapter ::: \chapter{#{1:titolo}} ::: Capitolo
\chapter* ::: \chapter*{#{1:titolo}} ::: Capitolo senza numero
\section ::: \section{#{1:titolo}} ::: Sezione
\section* ::: \section*{#{1:titolo}} ::: Sezione senza numero
\subsection ::: \subsection{#{1:titolo}} ::: Sottosezione
\subsection* ::: \subsection*{#{1:titolo}} ::: Sottosezione senza numero
\subsubsection ::: \subsubsection{#{1:titolo}} ::: Sotto-sottosezione
\paragraph ::: \paragraph{#{1:titolo}} ::: Paragrafo con titolo
\subparagraph ::: \subparagraph{#{1:titolo}} ::: Sotto-paragrafo con titolo
\addcontentsline ::: \addcontentsline{toc}{#{1:section}}{#{2:titolo}} ::: Aggiunge una voce all'indice
\footnote ::: \footnote{#{1:nota}} ::: Nota a piè di pagina
\marginpar ::: \marginpar{#{1:nota}} ::: Nota a margine
// --- formattazione del testo
\textbf ::: \textbf{#{1:testo}} ::: Grassetto
\textit ::: \textit{#{1:testo}} ::: Corsivo
\textsl ::: \textsl{#{1:testo}} ::: Inclinato
\textsc ::: \textsc{#{1:testo}} ::: Maiuscoletto
\texttt ::: \texttt{#{1:testo}} ::: Monospazio (macchina da scrivere)
\textsf ::: \textsf{#{1:testo}} ::: Sans serif
\textrm ::: \textrm{#{1:testo}} ::: Romano
\textup ::: \textup{#{1:testo}} ::: Tondo (verticale)
\textmd ::: \textmd{#{1:testo}} ::: Peso medio
\textnormal ::: \textnormal{#{1:testo}} ::: Stile normale
\emph ::: \emph{#{1:testo}} ::: Enfasi
\underline ::: \underline{#{1:testo}} ::: Sottolineato
\textsuperscript ::: \textsuperscript{#{1:testo}} ::: Apice nel testo
\textsubscript ::: \textsubscript{#{1:testo}} ::: Pedice nel testo
\textcolor ::: \textcolor{#{1:red}}{#{2:testo}} ::: Testo colorato
\colorbox ::: \colorbox{#{1:yellow}}{#{2:testo}} ::: Testo su sfondo colorato
\color ::: \color{#{1:red}} ::: Cambia il colore
\definecolor ::: \definecolor{#{1:nome}}{rgb}{#{2:0,0,1}} ::: Definisce un colore
\bfseries ::: ::: Serie grassetto (dichiarazione)
\itshape ::: ::: Forma corsiva (dichiarazione)
\slshape ::: ::: Forma inclinata (dichiarazione)
\scshape ::: ::: Maiuscoletto (dichiarazione)
\ttfamily ::: ::: Famiglia monospazio (dichiarazione)
\sffamily ::: ::: Famiglia sans serif (dichiarazione)
\rmfamily ::: ::: Famiglia romana (dichiarazione)
\normalfont ::: ::: Font normale
\tiny ::: ::: Dimensione minuscola
\scriptsize ::: ::: Dimensione molto piccola
\footnotesize ::: ::: Dimensione piccola per note
\small ::: ::: Dimensione piccola
\normalsize ::: ::: Dimensione normale
\large ::: ::: Dimensione grande
\Large ::: ::: Dimensione più grande
\LARGE ::: ::: Dimensione molto grande
\huge ::: ::: Dimensione enorme
\Huge ::: ::: Dimensione gigantesca
\centering ::: ::: Centra il contenuto
\raggedright ::: ::: Allinea a sinistra
\raggedleft ::: ::: Allinea a destra
\noindent ::: ::: Nessun rientro del paragrafo
\indent ::: ::: Rientro del paragrafo
\verb ::: \verb|#{1:codice}| ::: Testo letterale in linea
\lstinline ::: \lstinline|#{1:codice}| ::: Codice in linea (listings)
\mbox ::: \mbox{#{1:testo}} ::: Scatola senza interruzione di riga
\fbox ::: \fbox{#{1:testo}} ::: Scatola con cornice
\framebox ::: \framebox[#{1:\width}][#{2:c}]{#{3:testo}} ::: Scatola con cornice e larghezza
\makebox ::: \makebox[#{1:\width}][#{2:c}]{#{3:testo}} ::: Scatola di larghezza data
\parbox ::: \parbox[#{1:t}]{#{2:5cm}}{#{3:testo}} ::: Scatola paragrafo
\raisebox ::: \raisebox{#{1:1ex}}{#{2:testo}} ::: Solleva il contenuto
\hphantom ::: \hphantom{#{1:testo}} ::: Spazio orizzontale invisibile
\vphantom ::: \vphantom{#{1:testo}} ::: Spazio verticale invisibile
\phantom ::: \phantom{#{1:testo}} ::: Spazio invisibile
\uppercase ::: \uppercase{#{1:testo}} ::: Converte in maiuscolo
\lowercase ::: \lowercase{#{1:testo}} ::: Converte in minuscolo
\textasciitilde ::: ::: Carattere tilde
\textbackslash ::: ::: Barra rovesciata
\textbar ::: ::: Barra verticale
\textquotedblleft ::: ::: Virgolette aperte
\textquotedblright ::: ::: Virgolette chiuse
\ldots ::: ::: Puntini di sospensione
\LaTeX ::: ::: Logo LaTeX
\TeX ::: ::: Logo TeX
\today ::: ::: Data odierna
\copyright ::: ::: Simbolo di copyright
\dag ::: ::: Croce (dagger)
\ddag ::: ::: Doppia croce
\S ::: ::: Simbolo di sezione
\P ::: ::: Simbolo di paragrafo
\textbullet ::: ::: Pallino nel testo
\textdegree ::: ::: Simbolo di grado
\texteuro ::: ::: Simbolo dell'euro
\euro ::: ::: Simbolo dell'euro (eurosym)
\hyphenation ::: \hyphenation{#{1:sil-la-ba}} ::: Regole di sillabazione
\sloppy ::: ::: Tolleranza maggiore nelle righe
\fussy ::: ::: Tolleranza standard nelle righe
// --- spaziatura
\\ ::: ::: A capo
\newline ::: ::: Nuova riga
\linebreak ::: \linebreak[#{1:4}] ::: Forza un'interruzione di riga
\nolinebreak ::: \nolinebreak[#{1:4}] ::: Impedisce l'interruzione di riga
\newpage ::: ::: Nuova pagina
\clearpage ::: ::: Nuova pagina ed emette i float
\cleardoublepage ::: ::: Nuova pagina dispari
\pagebreak ::: \pagebreak[#{1:4}] ::: Interruzione di pagina
\nopagebreak ::: ::: Impedisce l'interruzione di pagina
\vspace ::: \vspace{#{1:1em}} ::: Spazio verticale
\vspace* ::: \vspace*{#{1:1em}} ::: Spazio verticale non rimovibile
\hspace ::: \hspace{#{1:1em}} ::: Spazio orizzontale
\hspace* ::: \hspace*{#{1:1em}} ::: Spazio orizzontale non rimovibile
\hfill ::: ::: Spazio elastico orizzontale
\vfill ::: ::: Spazio elastico verticale
\hrulefill ::: ::: Riempie con una linea
\dotfill ::: ::: Riempie con puntini
\smallskip ::: ::: Piccolo spazio verticale
\medskip ::: ::: Medio spazio verticale
\bigskip ::: ::: Grande spazio verticale
\quad ::: ::: Spazio di un em
\qquad ::: ::: Spazio di due em
\, ::: ::: Spazio sottile
\; ::: ::: Spazio medio-largo (matematica)
\: ::: ::: Spazio medio (matematica)
\! ::: ::: Spazio negativo sottile
\enspace ::: ::: Spazio di mezzo em
\hline ::: ::: Linea orizzontale in tabella
\cline ::: \cline{#{1:1-2}} ::: Linea parziale in tabella
\vline ::: ::: Linea verticale in tabella
\multicolumn ::: \multicolumn{#{1:2}}{#{2:c}}{#{3:testo}} ::: Cella su più colonne
\multirow ::: \multirow{#{1:2}}{#{2:*}}{#{3:testo}} ::: Cella su più righe
\toprule ::: ::: Linea superiore (booktabs)
\midrule ::: ::: Linea intermedia (booktabs)
\bottomrule ::: ::: Linea inferiore (booktabs)
\cmidrule ::: \cmidrule{#{1:1-2}} ::: Linea parziale (booktabs)
\rule ::: \rule{#{1:\linewidth}}{#{2:0.4pt}} ::: Linea o rettangolo pieno
\linewidth ::: ::: Larghezza della riga corrente
\textwidth ::: ::: Larghezza del testo
\textheight ::: ::: Altezza del testo
\columnwidth ::: ::: Larghezza della colonna
\baselineskip ::: ::: Interlinea
\parindent ::: ::: Rientro del paragrafo
\parskip ::: ::: Spazio tra paragrafi
\arraystretch ::: ::: Fattore di altezza righe tabella
\setstretch ::: \setstretch{#{1:1.5}} ::: Interlinea (setspace)
\onehalfspacing ::: ::: Interlinea 1,5 (setspace)
\doublespacing ::: ::: Interlinea doppia (setspace)
\singlespacing ::: ::: Interlinea singola (setspace)
// --- riferimenti e bibliografia
\label ::: \label{#{1:chiave}} ::: Etichetta
\ref ::: \ref{#{1:chiave}} ::: Riferimento a un'etichetta
\eqref ::: \eqref{#{1:eq:chiave}} ::: Riferimento a un'equazione
\pageref ::: \pageref{#{1:chiave}} ::: Riferimento alla pagina
\autoref ::: \autoref{#{1:chiave}} ::: Riferimento con tipo (hyperref)
\nameref ::: \nameref{#{1:chiave}} ::: Riferimento col titolo (hyperref)
\cref ::: \cref{#{1:chiave}} ::: Riferimento intelligente (cleveref)
\Cref ::: \Cref{#{1:chiave}} ::: Riferimento intelligente maiuscolo (cleveref)
\vref ::: \vref{#{1:chiave}} ::: Riferimento con pagina (varioref)
\cite ::: \cite{#{1:chiave}} ::: Citazione bibliografica
\citep ::: \citep{#{1:chiave}} ::: Citazione tra parentesi (natbib)
\citet ::: \citet{#{1:chiave}} ::: Citazione nel testo (natbib)
\citeauthor ::: \citeauthor{#{1:chiave}} ::: Solo l'autore della citazione
\citeyear ::: \citeyear{#{1:chiave}} ::: Solo l'anno della citazione
\nocite ::: \nocite{#{1:*}} ::: Include in bibliografia senza citare
\bibliography ::: \bibliography{#{1:references}} ::: File BibTeX
\bibliographystyle ::: \bibliographystyle{#{1:plainnat}} ::: Stile bibliografico
\printbibliography ::: ::: Stampa la bibliografia (biblatex)
\addbibresource ::: \addbibresource{#{1:references.bib}} ::: File bibliografico (biblatex)
\bibitem ::: \bibitem{#{1:chiave}} #{2:riferimento} ::: Voce bibliografica manuale
\textcite ::: \textcite{#{1:chiave}} ::: Citazione nel testo (biblatex)
\parencite ::: \parencite{#{1:chiave}} ::: Citazione tra parentesi (biblatex)
\index ::: \index{#{1:voce}} ::: Voce d'indice analitico
\printindex ::: ::: Stampa l'indice analitico
\glossary ::: \glossary{#{1:voce}} ::: Voce del glossario
// --- float e figure
\caption ::: \caption{#{1:didascalia}} ::: Didascalia
\captionof ::: \captionof{#{1:figure}}{#{2:didascalia}} ::: Didascalia fuori da un float
\subcaption ::: \subcaption{#{1:didascalia}} ::: Didascalia di sottofigura
\includegraphics ::: \includegraphics[width=#{1:\linewidth}]{#{2:file}} ::: Inserisce un'immagine
\graphicspath ::: \graphicspath{{#{1:figure/}}} ::: Cartelle delle immagini
\resizebox ::: \resizebox{#{1:\linewidth}}{#{2:!}}{#{3:contenuto}} ::: Ridimensiona il contenuto
\scalebox ::: \scalebox{#{1:0.8}}{#{2:contenuto}} ::: Scala il contenuto
\rotatebox ::: \rotatebox{#{1:90}}{#{2:contenuto}} ::: Ruota il contenuto
\FloatBarrier ::: ::: Barriera per i float (placeins)
\listoflistings ::: ::: Elenco dei listati
\lstset ::: \lstset{#{1:language=Python}} ::: Opzioni di listings
\lstinputlisting ::: \lstinputlisting[language=#{1:Python}]{#{2:file}} ::: Include un file di codice
\includepdf ::: \includepdf[pages=#{1:-}]{#{2:file.pdf}} ::: Include pagine PDF (pdfpages)
\centerline ::: \centerline{#{1:testo}} ::: Riga centrata
\item ::: \item #{} ::: Voce di elenco
\setlist ::: \setlist{#{1:nosep}} ::: Opzioni elenchi (enumitem)
// --- collegamenti (hyperref)
\url ::: \url{#{1:https://}} ::: Indirizzo web
\href ::: \href{#{1:https://}}{#{2:testo}} ::: Collegamento ipertestuale
\hypersetup ::: \hypersetup{#{1:colorlinks=true}} ::: Opzioni di hyperref
\hyperref ::: \hyperref[#{1:chiave}]{#{2:testo}} ::: Collegamento interno
\hypertarget ::: \hypertarget{#{1:nome}}{#{2:testo}} ::: Destinazione di collegamento
\hyperlink ::: \hyperlink{#{1:nome}}{#{2:testo}} ::: Collegamento a destinazione
\texorpdfstring ::: \texorpdfstring{#{1:TeX}}{#{2:PDF}} ::: Testo alternativo per segnalibri PDF
// --- matematica: strutture
\frac ::: \frac{#{1:num}}{#{2:den}} ::: Frazione
\dfrac ::: \dfrac{#{1:num}}{#{2:den}} ::: Frazione grande
\tfrac ::: \tfrac{#{1:num}}{#{2:den}} ::: Frazione piccola
\cfrac ::: \cfrac{#{1:num}}{#{2:den}} ::: Frazione continua
\binom ::: \binom{#{1:n}}{#{2:k}} ::: Coefficiente binomiale
\sqrt ::: \sqrt{#{1:x}} ::: Radice quadrata
\sum ::: \sum_{#{1:i=1}}^{#{2:n}} #{} ::: Sommatoria
\prod ::: \prod_{#{1:i=1}}^{#{2:n}} #{} ::: Produttoria
\int ::: \int_{#{1:a}}^{#{2:b}} #{3:f(x)} \, d#{4:x} ::: Integrale
\iint ::: \iint_{#{1:D}} #{2:f} \, d#{3:A} ::: Integrale doppio
\iiint ::: \iiint_{#{1:V}} #{2:f} \, d#{3:V} ::: Integrale triplo
\oint ::: \oint_{#{1:C}} #{2:f} \, d#{3:s} ::: Integrale di linea chiuso
\lim ::: \lim_{#{1:x \to 0}} #{} ::: Limite
\limsup ::: \limsup_{#{1:n \to \infty}} #{} ::: Limite superiore
\liminf ::: \liminf_{#{1:n \to \infty}} #{} ::: Limite inferiore
\max ::: \max_{#{1:x}} #{} ::: Massimo
\min ::: \min_{#{1:x}} #{} ::: Minimo
\sup ::: \sup_{#{1:x}} #{} ::: Estremo superiore
\inf ::: \inf_{#{1:x}} #{} ::: Estremo inferiore
\bigcup ::: \bigcup_{#{1:i}} #{} ::: Unione grande
\bigcap ::: \bigcap_{#{1:i}} #{} ::: Intersezione grande
\overline ::: \overline{#{1:x}} ::: Linea sopra
\overbrace ::: \overbrace{#{1:x}}^{#{2:testo}} ::: Parentesi graffa sopra
\underbrace ::: \underbrace{#{1:x}}_{#{2:testo}} ::: Parentesi graffa sotto
\overset ::: \overset{#{1:sopra}}{#{2:base}} ::: Simbolo sopra
\underset ::: \underset{#{1:sotto}}{#{2:base}} ::: Simbolo sotto
\stackrel ::: \stackrel{#{1:sopra}}{#{2:base}} ::: Relazione con simbolo sopra
\xrightarrow ::: \xrightarrow{#{1:testo}} ::: Freccia estensibile destra
\xleftarrow ::: \xleftarrow{#{1:testo}} ::: Freccia estensibile sinistra
\left ::: \left#{1:(} #{2} \right#{3:)} ::: Delimitatore dinamico sinistro
\right ::: ::: Delimitatore dinamico destro
\big ::: ::: Delimitatore grande
\Big ::: ::: Delimitatore più grande
\bigg ::: ::: Delimitatore molto grande
\Bigg ::: ::: Delimitatore enorme
\mathbf ::: \mathbf{#{1:x}} ::: Grassetto matematico
\mathit ::: \mathit{#{1:x}} ::: Corsivo matematico
\mathrm ::: \mathrm{#{1:x}} ::: Romano matematico
\mathsf ::: \mathsf{#{1:x}} ::: Sans serif matematico
\mathtt ::: \mathtt{#{1:x}} ::: Monospazio matematico
\mathcal ::: \mathcal{#{1:L}} ::: Lettere calligrafiche
\mathbb ::: \mathbb{#{1:R}} ::: Lettere doppie (blackboard)
\mathfrak ::: \mathfrak{#{1:g}} ::: Lettere gotiche
\mathscr ::: \mathscr{#{1:L}} ::: Lettere corsive (mathrsfs)
\boldsymbol ::: \boldsymbol{#{1:\alpha}} ::: Simbolo matematico in grassetto
\bm ::: \bm{#{1:x}} ::: Grassetto matematico (bm)
\text ::: \text{#{1:testo}} ::: Testo in modalità matematica
\textstyle ::: ::: Stile testo in matematica
\displaystyle ::: ::: Stile display in matematica
\scriptstyle ::: ::: Stile apice/pedice
\operatorname ::: \operatorname{#{1:nome}} ::: Operatore con nome
\vec ::: \vec{#{1:v}} ::: Vettore (freccia)
\hat ::: \hat{#{1:x}} ::: Cappello
\widehat ::: \widehat{#{1:x}} ::: Cappello largo
\tilde ::: \tilde{#{1:x}} ::: Tilde
\widetilde ::: \widetilde{#{1:x}} ::: Tilde largo
\bar ::: \bar{#{1:x}} ::: Barra sopra
\dot ::: \dot{#{1:x}} ::: Punto sopra (derivata)
\ddot ::: \ddot{#{1:x}} ::: Due punti sopra (derivata seconda)
\overrightarrow ::: \overrightarrow{#{1:AB}} ::: Freccia sopra estesa
\partial ::: ::: Derivata parziale
\nabla ::: ::: Nabla
\infty ::: ::: Infinito
\tag ::: \tag{#{1:etichetta}} ::: Etichetta personalizzata dell'equazione
\nonumber ::: ::: Senza numero d'equazione
\notag ::: ::: Senza numero d'equazione
\intertext ::: \intertext{#{1:testo}} ::: Testo tra righe di allineamento
\shortintertext ::: \shortintertext{#{1:testo}} ::: Testo breve tra righe (mathtools)
\qedhere ::: ::: Posiziona il simbolo di dimostrazione
\qed ::: ::: Simbolo di fine dimostrazione
\SI ::: \SI{#{1:1}}{#{2:\meter}} ::: Numero con unità (siunitx)
\num ::: \num{#{1:1234.5}} ::: Numero formattato (siunitx)
\si ::: \si{#{1:\meter\per\second}} ::: Unità di misura (siunitx)
// --- lettere greche
\alpha ::: ::: alfa
\beta ::: ::: beta
\gamma ::: ::: gamma
\delta ::: ::: delta
\epsilon ::: ::: epsilon
\varepsilon ::: ::: epsilon (variante)
\zeta ::: ::: zeta
\eta ::: ::: eta
\theta ::: ::: theta
\vartheta ::: ::: theta (variante)
\iota ::: ::: iota
\kappa ::: ::: kappa
\lambda ::: ::: lambda
\mu ::: ::: mu
\nu ::: ::: nu
\xi ::: ::: xi
\pi ::: ::: pi greco
\varpi ::: ::: pi greco (variante)
\rho ::: ::: rho
\varrho ::: ::: rho (variante)
\sigma ::: ::: sigma
\varsigma ::: ::: sigma finale
\tau ::: ::: tau
\upsilon ::: ::: upsilon
\phi ::: ::: phi
\varphi ::: ::: phi (variante)
\chi ::: ::: chi
\psi ::: ::: psi
\omega ::: ::: omega
\Gamma ::: ::: Gamma maiuscola
\Delta ::: ::: Delta maiuscola
\Theta ::: ::: Theta maiuscola
\Lambda ::: ::: Lambda maiuscola
\Xi ::: ::: Xi maiuscola
\Pi ::: ::: Pi greco maiuscola
\Sigma ::: ::: Sigma maiuscola
\Upsilon ::: ::: Upsilon maiuscola
\Phi ::: ::: Phi maiuscola
\Psi ::: ::: Psi maiuscola
\Omega ::: ::: Omega maiuscola
// --- operatori e relazioni
\times ::: ::: Prodotto (croce)
\cdot ::: ::: Prodotto (punto)
\cdots ::: ::: Puntini centrati
\vdots ::: ::: Puntini verticali
\ddots ::: ::: Puntini diagonali
\dots ::: ::: Puntini di sospensione
\div ::: ::: Divisione
\pm ::: ::: Più o meno
\mp ::: ::: Meno o più
\ast ::: ::: Asterisco
\star ::: ::: Stella
\circ ::: ::: Composizione (cerchietto)
\bullet ::: ::: Pallino
\oplus ::: ::: Somma diretta
\otimes ::: ::: Prodotto tensoriale
\leq ::: ::: Minore o uguale
\geq ::: ::: Maggiore o uguale
\le ::: ::: Minore o uguale
\ge ::: ::: Maggiore o uguale
\neq ::: ::: Diverso
\ll ::: ::: Molto minore
\gg ::: ::: Molto maggiore
\approx ::: ::: Approssimativamente uguale
\equiv ::: ::: Equivalente
\sim ::: ::: Simile
\simeq ::: ::: Asintoticamente uguale
\cong ::: ::: Congruente
\propto ::: ::: Proporzionale
\perp ::: ::: Perpendicolare
\parallel ::: ::: Parallelo
\mid ::: ::: Divide
\in ::: ::: Appartiene
\notin ::: ::: Non appartiene
\ni ::: ::: Contiene come elemento
\subset ::: ::: Sottoinsieme
\subseteq ::: ::: Sottoinsieme o uguale
\supset ::: ::: Sovrainsieme
\supseteq ::: ::: Sovrainsieme o uguale
\cup ::: ::: Unione
\cap ::: ::: Intersezione
\setminus ::: ::: Differenza di insiemi
\emptyset ::: ::: Insieme vuoto
\varnothing ::: ::: Insieme vuoto (variante)
\forall ::: ::: Per ogni
\exists ::: ::: Esiste
\nexists ::: ::: Non esiste
\neg ::: ::: Negazione
\lnot ::: ::: Negazione logica
\land ::: ::: E logico
\lor ::: ::: O logico
\wedge ::: ::: Congiunzione
\vee ::: ::: Disgiunzione
\implies ::: ::: Implica
\impliedby ::: ::: È implicato da
\iff ::: ::: Se e solo se
\to ::: ::: Freccia a destra (funzione)
\mapsto ::: ::: Mappa a
\gets ::: ::: Freccia a sinistra
\rightarrow ::: ::: Freccia a destra
\leftarrow ::: ::: Freccia a sinistra
\leftrightarrow ::: ::: Freccia bidirezionale
\Rightarrow ::: ::: Freccia doppia a destra
\Leftarrow ::: ::: Freccia doppia a sinistra
\Leftrightarrow ::: ::: Freccia doppia bidirezionale
\uparrow ::: ::: Freccia in su
\downarrow ::: ::: Freccia in giù
\longrightarrow ::: ::: Freccia lunga a destra
\hookrightarrow ::: ::: Freccia con gancio
\langle ::: ::: Parentesi angolare sinistra
\rangle ::: ::: Parentesi angolare destra
\lfloor ::: ::: Parte intera inferiore sinistra
\rfloor ::: ::: Parte intera inferiore destra
\lceil ::: ::: Soffitto sinistro
\rceil ::: ::: Soffitto destro
\lvert ::: ::: Barra verticale sinistra
\rvert ::: ::: Barra verticale destra
\lVert ::: ::: Norma sinistra
\rVert ::: ::: Norma destra
\| ::: ::: Doppia barra (norma)
\sin ::: ::: Seno
\cos ::: ::: Coseno
\tan ::: ::: Tangente
\cot ::: ::: Cotangente
\sec ::: ::: Secante
\csc ::: ::: Cosecante
\arcsin ::: ::: Arcoseno
\arccos ::: ::: Arcocoseno
\arctan ::: ::: Arcotangente
\sinh ::: ::: Seno iperbolico
\cosh ::: ::: Coseno iperbolico
\tanh ::: ::: Tangente iperbolica
\log ::: ::: Logaritmo
\ln ::: ::: Logaritmo naturale
\lg ::: ::: Logaritmo decimale
\exp ::: ::: Esponenziale
\det ::: ::: Determinante
\dim ::: ::: Dimensione
\ker ::: ::: Nucleo
\gcd ::: ::: Massimo comun divisore
\deg ::: ::: Grado
\arg ::: ::: Argomento
\Pr ::: ::: Probabilità
\hom ::: ::: Omomorfismi
\mod ::: ::: Modulo
\bmod ::: ::: Modulo (operatore binario)
\pmod ::: \pmod{#{1:n}} ::: Modulo tra parentesi
\Re ::: ::: Parte reale
\Im ::: ::: Parte immaginaria
\aleph ::: ::: Aleph
\hbar ::: ::: h tagliata
\ell ::: ::: l corsiva
\angle ::: ::: Angolo
\triangle ::: ::: Triangolo
\prime ::: ::: Primo (apice)
\square ::: ::: Quadrato
\blacksquare ::: ::: Quadrato nero
\therefore ::: ::: Quindi
\because ::: ::: Poiché
\checkmark ::: ::: Segno di spunta
// --- beamer
\frametitle ::: \frametitle{#{1:titolo}} ::: Titolo della diapositiva
\framesubtitle ::: \framesubtitle{#{1:sottotitolo}} ::: Sottotitolo della diapositiva
\titlepage ::: ::: Pagina del titolo (beamer)
\usetheme ::: \usetheme{#{1:Madrid}} ::: Tema beamer
\usecolortheme ::: \usecolortheme{#{1:default}} ::: Tema colori beamer
\usefonttheme ::: \usefonttheme{#{1:default}} ::: Tema font beamer
\setbeamertemplate ::: \setbeamertemplate{#{1:navigation symbols}}{#{2:}} ::: Imposta un template beamer
\setbeamercolor ::: \setbeamercolor{#{1:structure}}{fg=#{2:blue}} ::: Imposta un colore beamer
\institute ::: \institute{#{1:istituto}} ::: Istituzione (beamer)
\subtitle ::: \subtitle{#{1:sottotitolo}} ::: Sottotitolo (beamer)
\pause ::: ::: Pausa (beamer)
\only ::: \only<#{1:2}>{#{2:contenuto}} ::: Mostra solo nelle slide indicate
\onslide ::: \onslide<#{1:2->}> ::: Controlla la visibilità dalla slide
\uncover ::: \uncover<#{1:2->}>{#{2:contenuto}} ::: Rivela il contenuto
\visible ::: \visible<#{1:2->}>{#{2:contenuto}} ::: Contenuto visibile
\invisible ::: \invisible<#{1:2->}>{#{2:contenuto}} ::: Contenuto invisibile
\alert ::: \alert{#{1:testo}} ::: Testo evidenziato (beamer)
\structure ::: \structure{#{1:testo}} ::: Testo con colore di struttura
\alt ::: \alt<#{1:2}>{#{2:sì}}{#{3:no}} ::: Contenuto alternativo
\note ::: \note{#{1:appunti}} ::: Appunti del relatore
\insertframenumber ::: ::: Numero della diapositiva
\inserttotalframenumber ::: ::: Numero totale di diapositive
\AtBeginSection ::: \AtBeginSection[]{¶  \begin{frame}¶    \frametitle{#{1:Indice}}¶    \tableofcontents[currentsection]¶  \end{frame}¶} ::: Azioni a inizio sezione
\column ::: \column{#{1:0.5\textwidth}} ::: Colonna (beamer)
`;

const ENVIRONMENTS = String.raw`
document ::: #{} ::: Corpo del documento
abstract ::: #{} ::: Riassunto
itemize ::: \item #{} ::: Elenco puntato
enumerate ::: \item #{} ::: Elenco numerato
description ::: \item[#{1:termine}] #{} ::: Elenco descrittivo
equation ::: #{}¶\label{eq:#{1}} ::: Equazione numerata
equation* ::: #{} ::: Equazione senza numero
align ::: #{1:a} &= #{2:b} \\¶#{3} ::: Equazioni allineate (amsmath)
align* ::: #{1:a} &= #{2:b} \\¶#{3} ::: Equazioni allineate senza numero
aligned ::: #{1:a} &= #{2:b} \\¶#{3} ::: Allineamento dentro un'equazione
alignat ::: #{} ::: Allineamento con spaziatura esplicita
gather ::: #{1:a} \\¶#{2:b} ::: Equazioni centrate
gather* ::: #{1:a} \\¶#{2:b} ::: Equazioni centrate senza numero
gathered ::: #{1:a} \\¶#{2:b} ::: Equazioni centrate in un blocco
multline ::: #{1:parte uno} \\¶#{2:parte due} ::: Equazione su più righe
multline* ::: #{1:parte uno} \\¶#{2:parte due} ::: Equazione su più righe senza numero
split ::: #{1:a} &= #{2:b} \\¶&= #{3:c} ::: Equazione spezzata
flalign ::: #{} ::: Allineamento a margini pieni
eqnarray ::: #{} ::: Sistema di equazioni (obsoleto)
displaymath ::: #{} ::: Formula in display
math ::: #{} ::: Formula in linea
cases ::: #{1:x} & \text{se } #{2:x > 0} \\¶#{3:0} & \text{altrimenti} ::: Definizione a casi
array ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice o tabella in matematica
matrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice senza delimitatori
pmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice con parentesi tonde
bmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice con parentesi quadre
Bmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice con graffe
vmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Determinante (barre)
Vmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice con doppie barre
smallmatrix ::: #{1:a} & #{2:b} \\¶#{3:c} & #{4:d} ::: Matrice piccola in linea
subequations ::: #{} ::: Gruppo di equazioni numerate a, b, c
figure ::: \centering¶\includegraphics[width=#{1:0.8\linewidth}]{#{2:file}}¶\caption{#{3:didascalia}}¶\label{fig:#{4}} ::: Figura mobile
figure* ::: \centering¶\includegraphics[width=#{1:0.8\textwidth}]{#{2:file}}¶\caption{#{3:didascalia}}¶\label{fig:#{4}} ::: Figura a larghezza piena (due colonne)
wrapfigure ::: \centering¶\includegraphics[width=\linewidth]{#{1:file}}¶\caption{#{2:didascalia}} ::: Figura con testo intorno (wrapfig)
subfigure ::: \centering¶\includegraphics[width=\linewidth]{#{1:file}}¶\caption{#{2:didascalia}} ::: Sottofigura (subcaption)
table ::: \centering¶\caption{#{1:didascalia}}¶\label{tab:#{2}}¶\begin{tabular}{#{3:ccc}}¶  \hline¶  #{4:A} & #{5:B} & #{6:C} \\¶  \hline¶\end{tabular} ::: Tabella mobile
table* ::: \centering¶\caption{#{1:didascalia}}¶\label{tab:#{2}}¶\begin{tabular}{#{3:ccc}}¶  \hline¶  #{4:A} & #{5:B} & #{6:C} \\¶  \hline¶\end{tabular} ::: Tabella a larghezza piena
tabular ::: \hline¶#{1:A} & #{2:B} & #{3:C} \\¶\hline ::: Tabella
tabular* ::: \hline¶#{1:A} & #{2:B} \\¶\hline ::: Tabella con larghezza fissa
tabularx ::: \hline¶#{1:A} & #{2:B} \\¶\hline ::: Tabella con colonne elastiche
longtable ::: \hline¶#{1:A} & #{2:B} \\¶\hline¶\endhead ::: Tabella su più pagine
center ::: #{} ::: Contenuto centrato
flushleft ::: #{} ::: Contenuto allineato a sinistra
flushright ::: #{} ::: Contenuto allineato a destra
quote ::: #{} ::: Citazione breve
quotation ::: #{} ::: Citazione lunga
verse ::: #{} ::: Versi
verbatim ::: #{} ::: Testo letterale
verbatim* ::: #{} ::: Testo letterale con spazi visibili
lstlisting ::: #{} ::: Listato di codice (listings)
minted ::: #{} ::: Codice evidenziato (minted)
minipage ::: #{} ::: Mini pagina
titlepage ::: #{} ::: Pagina del titolo personalizzata
thebibliography ::: \bibitem{#{1:chiave}} #{2:riferimento} ::: Bibliografia manuale
tikzpicture ::: \draw (0,0) -- (#{1:1},#{2:1}); ::: Disegno TikZ
picture ::: #{} ::: Ambiente picture
theorem ::: #{} ::: Teorema
lemma ::: #{} ::: Lemma
proposition ::: #{} ::: Proposizione
corollary ::: #{} ::: Corollario
definition ::: #{} ::: Definizione
example ::: #{} ::: Esempio
remark ::: #{} ::: Osservazione
proof ::: #{} ::: Dimostrazione
note ::: #{} ::: Nota
frame ::: \frametitle{#{1:titolo}}¶#{} ::: Diapositiva (beamer)
block ::: #{} ::: Blocco (beamer)
alertblock ::: #{} ::: Blocco di avviso (beamer)
exampleblock ::: #{} ::: Blocco di esempio (beamer)
columns ::: \column{#{1:0.5\textwidth}}¶#{2}¶\column{#{3:0.5\textwidth}}¶#{4} ::: Colonne (beamer)
column ::: #{} ::: Singola colonna (beamer)
overprint ::: #{} ::: Sovrappone contenuti (beamer)
letter ::: \opening{#{1:Gentile Signore,}}¶#{2}¶\closing{#{3:Cordiali saluti,}} ::: Lettera
filecontents ::: #{} ::: Crea un file dal documento
filecontents* ::: #{} ::: Crea un file (sovrascrive)
sloppypar ::: #{} ::: Paragrafo con tolleranza maggiore
multicols ::: #{} ::: Colonne multiple (multicol)
landscape ::: #{} ::: Pagina in orizzontale (pdflscape)
algorithm ::: \caption{#{1:titolo}}¶\label{alg:#{2}}¶#{3} ::: Algoritmo mobile
algorithmic ::: \State #{} ::: Pseudocodice (algorithmic)
tcolorbox ::: #{} ::: Riquadro colorato
`;

export const commands = parseCommands(COMMANDS);
export const environments = parseEnvs(ENVIRONMENTS);
