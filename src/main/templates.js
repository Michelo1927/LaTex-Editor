'use strict';
// Project templates. All compile with Tectonic (XeTeX-based, bundle includes mwe/example-image).

const REFERENCES_BIB = `@book{knuth1984,
  author    = {Donald E. Knuth},
  title     = {The {\\TeX}book},
  publisher = {Addison-Wesley},
  year      = {1984}
}

@article{einstein1905,
  author  = {Albert Einstein},
  title   = {Zur Elektrodynamik bewegter K{\\"o}rper},
  journal = {Annalen der Physik},
  volume  = {322},
  number  = {10},
  pages   = {891--921},
  year    = {1905}
}

@book{lamport1994,
  author    = {Leslie Lamport},
  title     = {{\\LaTeX}: A Document Preparation System},
  edition   = {2},
  publisher = {Addison-Wesley},
  year      = {1994}
}
`;

const vuoto = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage[T1]{fontenc}
\usepackage[italian]{babel}

\title{Titolo del documento}
\author{Autore}
\date{\today}

\begin{document}

\maketitle

Scrivi qui il tuo testo.

\end{document}
`;

const articolo = String.raw`\documentclass[11pt,a4paper]{article}
\usepackage[T1]{fontenc}
\usepackage[italian]{babel}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage[numbers]{natbib}
\usepackage[colorlinks=true,linkcolor=blue,citecolor=blue,urlcolor=blue]{hyperref}

\title{Titolo dell'articolo}
\author{Nome Cognome}
\date{\today}

\begin{document}

\maketitle

\begin{abstract}
Breve riassunto dell'articolo: obiettivo, metodo e risultati principali.
\end{abstract}

\section{Introduzione}
\label{sec:intro}
Questo documento mostra la struttura di un articolo scientifico. Come indicato
da \citet{knuth1984}, la tipografia digitale ha cambiato il modo di scrivere
testi tecnici \citep{lamport1994}. La sezione~\ref{sec:metodo} descrive il
metodo e la sezione~\ref{sec:risultati} i risultati.

\section{Metodo}
\label{sec:metodo}

\subsection{Un'equazione}
La relazione tra massa ed energia \`e data dall'equazione~\eqref{eq:einstein}
\citep{einstein1905}:
\begin{equation}
  E = mc^2
  \label{eq:einstein}
\end{equation}

\subsection{Elenchi}
\begin{itemize}
  \item primo elemento;
  \item secondo elemento;
  \item terzo elemento.
\end{itemize}

\section{Risultati}
\label{sec:risultati}
La figura~\ref{fig:esempio} mostra un'immagine di esempio.

\begin{figure}[htbp]
  \centering
  \includegraphics[width=0.5\textwidth]{example-image}
  \caption{Immagine di esempio.}
  \label{fig:esempio}
\end{figure}

\begin{table}[htbp]
  \centering
  \begin{tabular}{lcr}
    \hline
    Nome & Valore & Unit\`a \\
    \hline
    Alfa & 1,0 & m \\
    Beta & 2,5 & s \\
    \hline
  \end{tabular}
  \caption{Tabella di esempio.}
  \label{tab:esempio}
\end{table}

\section{Conclusioni}
Riassumi qui i risultati e i possibili sviluppi futuri.

\bibliographystyle{plainnat}
\bibliography{references}

\end{document}
`;

const relazione = String.raw`\documentclass[11pt,a4paper]{report}
\usepackage[T1]{fontenc}
\usepackage[italian]{babel}
\usepackage{amsmath,amssymb}
\usepackage{graphicx}
\usepackage[numbers]{natbib}
\usepackage[colorlinks=true,linkcolor=blue,citecolor=blue,urlcolor=blue]{hyperref}

\title{Titolo della relazione}
\author{Nome Cognome}
\date{\today}

\begin{document}

\hypersetup{pageanchor=false}
\maketitle
\hypersetup{pageanchor=true}
\tableofcontents

\chapter{Introduzione}
\label{cap:intro}
In questo capitolo si presenta il contesto del lavoro \citep{lamport1994}.
Il capitolo~\ref{cap:sviluppo} contiene lo sviluppo e il capitolo~\ref{cap:conclusioni}
le conclusioni.

\section{Obiettivi}
Descrivi gli obiettivi della relazione.

\section{Organizzazione}
Descrivi come \`e organizzato il documento.

\chapter{Sviluppo}
\label{cap:sviluppo}

\section{Analisi}
Un'equazione numerata:
\begin{equation}
  \int_0^1 x^2 \, dx = \frac{1}{3}
  \label{eq:integrale}
\end{equation}
Vedi l'equazione~\eqref{eq:integrale}.

\section{Risultati}
\begin{figure}[htbp]
  \centering
  \includegraphics[width=0.5\textwidth]{example-image}
  \caption{Immagine di esempio.}
  \label{fig:esempio}
\end{figure}

La figura~\ref{fig:esempio} \`e solo un segnaposto.

\chapter{Conclusioni}
\label{cap:conclusioni}
Riassumi qui le conclusioni \citep{knuth1984}.

\appendix
\chapter{Materiale aggiuntivo}
Contenuto dell'appendice.

\bibliographystyle{plainnat}
\bibliography{references}

\end{document}
`;

const beamer = String.raw`\documentclass[aspectratio=169]{beamer}
\usepackage[T1]{fontenc}
\usepackage[italian]{babel}
\usepackage{amsmath}
\usepackage{graphicx}

\usetheme{Madrid}
\usecolortheme{default}

\title{Titolo della presentazione}
\subtitle{Sottotitolo}
\author{Nome Cognome}
\institute{Universit\`a o azienda}
\date{\today}

\begin{document}

\begin{frame}
  \titlepage
\end{frame}

\begin{frame}{Indice}
  \tableofcontents
\end{frame}

\section{Introduzione}

\begin{frame}{Un elenco}
  \begin{itemize}
    \item<1-> Primo punto
    \item<2-> Secondo punto
    \item<3-> Terzo punto
  \end{itemize}
\end{frame}

\section{Contenuti}

\begin{frame}{Una formula}
  Il teorema di Pitagora:
  \begin{equation}
    a^2 + b^2 = c^2
  \end{equation}
\end{frame}

\begin{frame}{Un'immagine}
  \centering
  \includegraphics[width=0.4\textwidth]{example-image}
\end{frame}

\begin{frame}{Conclusioni}
  \begin{block}{Messaggio principale}
    Riassumi qui il messaggio che vuoi lasciare al pubblico.
  \end{block}
  Grazie per l'attenzione!
\end{frame}

\end{document}
`;

const lettera = String.raw`\documentclass[11pt,a4paper]{letter}
\usepackage[T1]{fontenc}
\usepackage[italian]{babel}
\usepackage[margin=2.5cm]{geometry}

\signature{Nome Cognome}
\address{Via Roma 1 \\ 00100 Roma}
\date{\today}

\begin{document}

\begin{letter}{Gentile Destinatario \\ Via Milano 2 \\ 20100 Milano}

\opening{Gentile Signore,}

con la presente desidero scriverle in merito all'oggetto della nostra
precedente conversazione. Questo \`e un modello di lettera: sostituisci il
testo con il contenuto del tuo messaggio.

Resto a disposizione per qualsiasi chiarimento e La ringrazio fin d'ora per
l'attenzione.

\closing{Cordiali saluti,}

\ps{P.S. Aggiungi qui eventuali note finali.}
\encl{Allegato 1}

\end{letter}

\end{document}
`;

const templates = [
  {
    id: 'vuoto',
    name: 'Documento vuoto',
    description: 'Un articolo minimale con titolo e un paragrafo, da cui partire.',
    mainFile: 'main.tex',
    files: { 'main.tex': vuoto },
  },
  {
    id: 'articolo',
    name: 'Articolo',
    description: 'Articolo scientifico con sezioni, equazione, figura, tabella e bibliografia (natbib/BibTeX).',
    mainFile: 'main.tex',
    files: { 'main.tex': articolo, 'references.bib': REFERENCES_BIB },
  },
  {
    id: 'relazione',
    name: 'Relazione',
    description: 'Relazione o tesina con capitoli, indice, appendice e bibliografia.',
    mainFile: 'main.tex',
    files: { 'main.tex': relazione, 'references.bib': REFERENCES_BIB },
  },
  {
    id: 'beamer',
    name: 'Presentazione (Beamer)',
    description: 'Presentazione di 5 diapositive con tema Madrid, elenco, formula e immagine.',
    mainFile: 'main.tex',
    files: { 'main.tex': beamer },
  },
  {
    id: 'lettera',
    name: 'Lettera',
    description: 'Lettera formale con mittente, destinatario, apertura e chiusura.',
    mainFile: 'main.tex',
    files: { 'main.tex': lettera },
  },
];

module.exports = { templates };
