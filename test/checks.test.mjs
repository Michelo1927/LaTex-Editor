import test from 'node:test';
import assert from 'node:assert/strict';
import { runChecks } from '../src/renderer/checks.js';

const R = String.raw;

/** Documento con solo il corpo, o con preambolo e altri file. */
function run(body, { pre = '', files = {}, paths = [], bib, ...rest } = {}) {
  const sources = new Map([['main.tex', `\\documentclass{article}\n${pre}\n\\begin{document}\n${body}\n\\end{document}\n`]]);
  for (const [p, t] of Object.entries(files)) sources.set(p, t);
  const groups = runChecks({ sources, paths: [...sources.keys(), ...paths], mainFile: 'main.tex', bib, ...rest });
  return Object.fromEntries(groups.map((g) => [g.id, g]));
}
const messages = (g) => (g ? g.items.map((i) => i.message) : []);
const at = (g) => (g ? g.items.map((i) => `${i.file}:${i.line}`) : []);
const entry = (key, line = 1, file = 'refs.bib', type = 'article') => ({ key, type, file, line });
const BIB = { files: { 'refs.bib': '' }, pre: R`\bibliography{refs}` };
/** Nessuna segnalazione di quel tipo. */
const quiet = (id, body, opts) => assert.deepEqual(messages(run(body, opts)[id]), [], body);

test('documento a posto: nessun gruppo', () => {
  assert.deepEqual(run(R`\section{A}\label{sec:a} Vedi \ref{sec:a}.`), {});
  assert.deepEqual(runChecks({ sources: new Map(), paths: [], mainFile: null }), []);
  assert.deepEqual(runChecks(), []);
});

test('etichette doppie: tutte le posizioni, anche in file diversi', () => {
  const g = run('\\label{a}\n\\label{b}\n\\input{due}\n', { files: { 'due.tex': 'x\n\\label{a}' } })['duplicate-labels'];
  assert.equal(g.severity, 'warning');
  assert.deepEqual(at(g), ['main.tex:4', 'due.tex:2']);
  assert.match(g.items[0].message, /«a» definita 2 volte \(anche in due\.tex:2\)/);
});

test('etichette doppie: non nei due rami di una condizione, in un commento o in \\iffalse', () => {
  quiet('duplicate-labels', R`\ifpdf\label{a}\else\label{a}\fi`);
  quiet('duplicate-labels', '\\label{a}\n% \\label{a}');
  quiet('duplicate-labels', '\\label{a}\n\\iffalse \\ifx a b \\fi \\label{a} \\fi');
  quiet('duplicate-labels', R`\begin{enumerate}[label=(\alph*)]\end{enumerate}\begin{enumerate}[label=(\alph*)]\end{enumerate}`);
});

test('riferimenti inesistenti: tutte le famiglie di comandi', () => {
  for (const c of ['ref', 'eqref', 'autoref', 'cref', 'Cref', 'vref', 'pageref', 'nameref', 'ref*', 'labelcref']) {
    const g = run(`\n\\${c}{manca}`)['missing-refs'];
    assert.deepEqual(messages(g), ['Nessuna etichetta «manca»'], c);
    assert.deepEqual(at(g), ['main.tex:5'], c);
    assert.equal(g.severity, 'error');
    quiet('missing-refs', `\\label{c}\\${c}{c}`);
  }
  assert.equal(run(R`\label{a}\cref{a, b,c}`)['missing-refs'].items.length, 2);
  assert.equal(run(R`\label{a}\crefrange{a}{b}`)['missing-refs'].items.length, 1);
  assert.deepEqual(messages(run(R`\hyperref[x]{testo}`)['missing-refs']), ['Nessuna etichetta «x»']);
  quiet('missing-refs', R`\hyperref{http://a.it}{cat}{nome}{testo}`);
  assert.deepEqual(messages(run(R`\ref{}`)['missing-refs']), [R`Riferimento vuoto: \ref{}`]);
  assert.match(messages(run(R`\label{Fig:a}\ref{fig:a}`)['missing-refs'])[0], /c'è «Fig:a»/);
});

test('etichette date con label= o da ambienti con argomenti', () => {
  quiet('missing-refs', '\\begin{lstlisting}[caption={x}, % nota\n label=lst:a]\ncodice\n\\end{lstlisting}\\ref{lst:a}');
  quiet('missing-refs', R`\lstinputlisting[label={lst:b}]{a.py}\ref{lst:b}`, { paths: ['a.py'] });
  quiet('missing-refs', R`\begin{tcolorbox}[title=A,label=box:a]x\end{tcolorbox}\ref{box:a}`);
  quiet('missing-refs', R`\begin{frame}[label=dia]x\end{frame}\againframe{dia}`);
  quiet('missing-refs', R`\begin{teo}{Titolo}{pit}x\end{teo}\ref{th:pit}`, { pre: R`\newtcbtheorem[number within=section]{teo}{Teorema}{colback=red}{th}` });
  quiet('missing-refs', R`\begin{riquadro}{box:z}x\end{riquadro}\ref{box:z}`, { pre: R`\newtcolorbox{riquadro}[1]{label=#1}` });
  quiet('missing-refs', '\\begin{py}[label=lst:c]\nx\n\\end{py}\\ref{lst:c}', { pre: R`\lstnewenvironment{py}[1][]{\lstset{#1}}{}` });
  quiet('missing-refs', '\\begin{lstlisting}\na (*\\label{riga}*)\n\\end{lstlisting}\\ref{riga}', { pre: R`\lstset{escapeinside={(*}{*)}}` });
  assert.equal(run('\\begin{lstlisting}[label=l]\n\\end{lstlisting}\n\\begin{lstlisting}[label=l]\n\\end{lstlisting}')['duplicate-labels'].items.length, 2);
  // Un elenco con label=\arabic* non rende incerti i riferimenti.
  assert.equal(run(R`\begin{enumerate}[label=\arabic*.]\end{enumerate}\ref{manca}`)['missing-refs'].severity, 'error');
});

test('codice: verbatim, lstlisting, minted, comment e \\verb non contano', () => {
  const bad = R`\ref{no}\cite{no}\includegraphics{no}\input{no}\label{x}\todo{no} % TODO no`;
  for (const e of ['verbatim', 'verbatim*', 'Verbatim', 'lstlisting', 'comment']) {
    assert.deepEqual(run(`\\label{x}\n\\begin{${e}}\n${bad}\n\\end{${e}}`, { bib: [] }), {}, e);
  }
  assert.deepEqual(run(`\\begin{minted}[linenos]{latex}\n${bad}\n\\end{minted}`), {});
  assert.deepEqual(run(`\\begin{nota}\n${bad}\n\\end{nota}`, { pre: R`\excludecomment{nota}` }), {});
  assert.deepEqual(run(R`\verb|\ref{no} % TODO| \verb*+\label{x}+ \lstinline[language=TeX]!\ref{no}! \lstinline{\ref{no}} \mintinline{tex}|\cite{a}|`), {});
  assert.deepEqual(run(R`|\ref{no}|`, { pre: R`\MakeShortVerb{\|}` }), {});
  // Quello che sta dentro verbatim non definisce etichette; dopo, si riprende a leggere.
  assert.deepEqual(at(run('\\begin{verbatim}\n\\label{v}\n\\end{verbatim}\n\\ref{v}')['missing-refs']), ['main.tex:7']);
});

test('un % in un indirizzo o dopo \\ non è un commento', () => {
  quiet('missing-refs', R`\url{http://a.it/x%20y} \label{a}
\ref{a}`);
  quiet('missing-refs', R`\href{http://a.it/x%20y}{testo} 5\% \label{b}
\ref{b}`);
});

test('testo dopo \\end{document} e dopo \\endinput', () => {
  const sources = new Map([['main.tex', '\\begin{document}\n\\input{a}\n\\end{document}\n\\ref{no} % TODO no\n\\input{manca}'],
    ['a.tex', 'ciao\n\\endinput\n\\ref{no}']]);
  assert.deepEqual(runChecks({ sources, paths: [], mainFile: 'main.tex' }), []);
});

test('solo i file del documento', () => {
  assert.deepEqual(run('ciao\n% \\input{vecchio}', { files: { 'vecchio.tex': '\\ref{no} % TODO x' } }), {});
});

test('xr: i riferimenti possono stare in un altro documento', () => {
  quiet('missing-refs', R`\ref{S-a}`, { pre: R`\usepackage{xr}\externaldocument[S-]{suppl}` });
});

test('macro personali che generano riferimenti ed etichette', () => {
  const pre = R`\newcommand{\fig}[1]{Fig.~\ref{fig:#1}}\newcommand{\Fig}[1]{\fig{#1}}`;
  quiet('missing-refs', R`\label{fig:a}\fig{a}\Fig{a}`, { pre });
  quiet('unused-floats', R`\begin{figure}\label{fig:a}\end{figure}\Fig{a}`, { pre });
  const g = run('\n\\Fig{b}', { pre })['missing-refs'];
  assert.deepEqual([messages(g), at(g)], [['Nessuna etichetta «fig:b»'], ['main.tex:5']]);
  const img = R`\newcommand{\img}[3][h]{\begin{figure}[#1]\includegraphics{img/#2}\caption{#3}\label{fig:#2}\end{figure}}`;
  quiet('missing-refs', R`\img{gatto}{Un \emph{gatto}}\ref{fig:gatto}`, { pre: img, paths: ['img/gatto.png'] });
  const r = run(R`\img[t]{gatto}{Un gatto}`, { pre: img });
  assert.deepEqual(messages(r['missing-images']), ['Immagine non trovata: «img/gatto»']);
  assert.deepEqual(messages(r['unused-floats']), ['Figura «fig:gatto» mai richiamata nel testo']);
  quiet('missing-refs', R`\begin{eq}{uno}x\end{eq}\eqref{eq:uno}`, { pre: R`\newenvironment{eq}[1]{\begin{equation}\label{eq:#1}}{\end{equation}}` });
  quiet('missing-refs', R`\tab{x}{uno}\ref{tab:uno}`, { pre: R`\NewDocumentCommand{\tab}{O{h} m m}{\label{tab:#3}}` });
  quiet('missing-refs', R`\eti{uno}\ref{sec:uno}`, { pre: R`\def\eti#1{\label{sec:#1}}` });
  quiet('missing-refs', R`\ref{\pre:a}\label{sec:a}\ref{sec:a}`, { pre: R`\newcommand{\pre}{sec}` });
  // Un comando ridefinito a partire dall'originale.
  quiet('missing-images', R`\includegraphics{a}`, { pre: R`\let\vecchio\includegraphics\renewcommand{\includegraphics}[2][]{\vecchio[#1]{foto/#2}}`, paths: ['foto/a.png'] });
  quiet('missing-refs', R`\label{a}\ref{a}`, { pre: R`\let\oldref\ref\renewcommand{\ref}[1]{\textbf{\oldref{#1}}}` });
});

test('le definizioni non si controllano: #1 e macro negli argomenti', () => {
  const pre = R`\newcommand{\x}[2]{\ref{#1}\cite{#2}\includegraphics{img/#1}\input{#2}\label{#1}\todo{#1}}
\newenvironment{y}[1]{\label{#1}}{\ref{#1}}\tikzset{z/.code={\ref{#1}\includegraphics{#1}}}`;
  assert.deepEqual(run(R`\foreach \i in {1,2} {\includegraphics{f\i}\ref{f\i}\cite{\i}\input{c\i}}`, { ...BIB, pre: pre + BIB.pre, bib: [] }), {});
});

test('macro troppo complicate: si abbassa a info, a meno che LaTeX confermi', () => {
  const pre = R`\makeatletter\newcommand{\eti}{\@ifstar\@etis\@eti}\def\@eti#1{\label{#1}}\def\@etis#1{\label{#1}}`;
  const g = run(R`\eti{a}\ref{b}`, { pre })['missing-refs'];
  assert.equal(g.severity, 'info');
  assert.match(g.title, /da verificare/);
  quiet('missing-refs', R`\eti{a}\ref{a}`, { pre });
  const diagnostics = [{ severity: 'warning', file: 'main.tex', line: 4, message: "Reference `b' on page 1 undefined on input line 4." }];
  assert.equal(run(R`\eti{a}\ref{b}`, { pre, diagnostics, compiled: true })['missing-refs'].severity, 'error');
  // Un .cls del progetto può definire comandi che non vediamo.
  const cls = { pre: R`\usepackage{tesi}`, paths: ['tesi.sty'] };
  assert.equal(run(R`\ref{b}`, cls)['missing-refs'].severity, 'info');
  quiet('missing-refs', R`\figura{a.png}{Una \emph{x}}{fig:a}\ref{fig:a}`, cls);
});

test('citazioni: famiglie di comandi, liste e argomenti facoltativi', () => {
  const o = { ...BIB, bib: [entry('ok')] };
  for (const c of ['cite', 'citep', 'citet*', 'citealp', 'citeauthor', 'parencite', 'textcite', 'autocite', 'footcite', 'supercite', 'fullcite', 'Textcite']) {
    assert.deepEqual(messages(run(`\\${c}[vedi][p.~3]{ok, manca}`, o)['missing-cites']), ['Nessuna voce «manca»'], c);
  }
  assert.deepEqual(messages(run(R`\cites(vedi)()[1]{ok}[p. 2][]{a}{b}`, o)['missing-cites']), ['Nessuna voce «a»', 'Nessuna voce «b»']);
  assert.deepEqual(messages(run(R`\volcite{2}[3]{v}`, o)['missing-cites']), ['Nessuna voce «v»']);
  quiet('missing-cites', R`\cite{ok,%
  ok}\citetext{vedi \citealp{ok}}\citestyle{authoryear}\nocite{*}`, o);
  assert.deepEqual(messages(run(R`\miacit{no}`, { ...o, pre: o.pre + R`\newcommand{\miacit}[1]{(\cite{#1})}` })['missing-cites']), ['Nessuna voce «no»']);
});

test('citazioni: quando non si può sapere non si accusa', () => {
  const bib = [entry('ok')];
  quiet('missing-cites', R`\cite{x}`, { bib }); // nessuna bibliografia dichiarata
  quiet('missing-cites', R`\cite{x}`, { ...BIB, bib: null });
  quiet('missing-cites', R`\cite{x}`, { pre: R`\bibliography{\cartella/refs}`, bib });
  quiet('missing-cites', R`\cite{x}`, { pre: R`\addbibresource[location=remote]{http://a.it/x.bib}`, bib });
  quiet('missing-cites', R`\cite{x}`, { ...BIB, pre: R`\bibliography{refs,altra}`, bib });
  quiet('missing-cites', R`\cite{OK}`, { ...BIB, bib }); // BibTeX non distingue le maiuscole
  assert.match(messages(run(R`\cite{OK}`, { ...BIB, pre: R`\addbibresource{refs.bib}`, bib })['missing-cites'])[0], /c'è «ok»/);
  quiet('missing-cites', R`\cite{vecchio}`, { ...BIB, files: { 'refs.bib': '@article{ok, ids = {vecchio, altro}}' }, bib });
  quiet('missing-files', R`\cite{x}`, { ...BIB, pre: R`\bibliography{IEEEabrv,refs}`, bib });
  assert.match(messages(run(R`\cite{z}`, { files: { 'refs.bib': '', 'b.bib': '' }, pre: BIB.pre, bib: [entry('z', 1, 'b.bib')] })['missing-cites'])[0], /b\.bib, che il documento non carica/);
});

test('thebibliography, amsrefs e filecontents', () => {
  const list = R`\begin{thebibliography}{9}\bibitem{a} A \bibitem[Rossi {[1]}]{b} B\end{thebibliography}`;
  assert.deepEqual(messages(run(R`\cite{a,b,c}` + list, { bib: [] })['missing-cites']), ['Nessuna voce «c»']);
  quiet('missing-cites', R`\cite{k}`, { pre: '\\begin{filecontents}{r.bib}\n@book{k, title={x}}\n\\end{filecontents}\n\\bibliography{r}', bib: [] });
});

test('immagini: estensioni, \\graphicspath, pacchetti, maiuscole', () => {
  const paths = ['img/a.png', 'foto/b.PDF', 'c.v2.jpg', 'con spazio.png'];
  quiet('missing-images', R`\includegraphics[width=3cm]{img/a}\includegraphics*{./img/a.png}\includegraphics{foto/B}
\includegraphics{{c.v2}.jpg}\includegraphics{c.v2}\includegraphics{"con spazio"}\includegraphics{example-image-a}
\includegraphics{example-image}\includegraphics{/usr/x.png}\includegraphics{../fuori.png}`, { paths });
  quiet('missing-images', R`\includegraphics{a}\includegraphics{b}`, { pre: R`\graphicspath{{img/}{./foto/}}`, paths });
  quiet('missing-images', R`\includegraphics{a}`, { pre: R`\newcommand{\d}{img}\graphicspath{{\d/}}`, paths });
  quiet('missing-images', R`\includegraphics{a}`, { pre: R`\graphicspath{{\ignota/}}`, paths });
  quiet('missing-images', R`\includegraphics{z}`, { pre: R`\usepackage[demo]{graphicx}` });
  quiet('missing-images', R`\IfFileExists{z.png}{\includegraphics{z.png}}{}`);
  const g = run('\n\\includegraphics{a}', { paths })['missing-images'];
  assert.deepEqual([messages(g), at(g)], [["Immagine non trovata: «a» (c'è img/a.png: il percorso parte dalla cartella del file principale)"], ['main.tex:5']]);
});

test('percorsi relativi al file principale in una sottocartella', () => {
  const sources = new Map([
    ['tesi/main.tex', '\\begin{document}\\input{cap/uno}\\end{document}'],
    ['tesi/cap/uno.tex', '\\input{cap/due}\\includegraphics{img/a}'],
    ['tesi/cap/due.tex', '\n\\ref{manca}'],
  ]);
  const g = runChecks({ sources, paths: ['tesi/img/a.png'], mainFile: 'tesi/main.tex' });
  assert.deepEqual(g.map((x) => [x.id, at(x)]), [['missing-refs', ['tesi/cap/due.tex:2']]]);
});

test('file inclusi mancanti', () => {
  const g = run('\\input{uno}\n\\include{cap/due}\n\\input tre\n\\lstinputlisting{x.py}', { pre: R`\bibliography{refs}` })['missing-files'];
  assert.deepEqual(messages(g), ['refs', 'uno', 'cap/due', 'tre', 'x.py'].map((n) => `File non trovato: «${n}»`));
  quiet('missing-files', R`\input{glyphtounicode}\InputIfFileExists{x}{}{}\IfFileExists{y}{\input{y}}{}\input{a.pdf_tex}\input{t1.def}\ifbozza\input{z}\fi\input{../w}`,
    { paths: ['a.pdf_tex'], pre: R`\newif\ifbozza` });
  quiet('missing-files', R`\import{cap/}{uno}`, { files: { 'cap/uno.tex': R`\input{due}\includegraphics{f}`, 'cap/due.tex': '' }, paths: ['cap/f.png'] });
  quiet('missing-images', R`\import{cap/}{uno}`, { files: { 'cap/uno.tex': R`\includegraphics{f}` }, paths: ['cap/f.png'] });
});

test('chiavi doppie nei .bib usati dal documento', () => {
  const g = run(R`\cite{a}`, { ...BIB, bib: [entry('a', 1), entry('a', 9), entry('b', 20), entry('b', 1, 'altro.bib')] })['duplicate-bib'];
  assert.deepEqual(at(g), ['refs.bib:1', 'refs.bib:9']);
});

test('promemoria: \\todo, \\missingfigure e commenti', () => {
  const g = run(['\\todo[inline]{Rivedi \\textbf{qui}}', '\\missingfigure{Schema}', 'x % TODO: citare', '% FIXME', '%% XXX numeri',
    '% il metodo TODOS e todo in minuscolo', '% da qui TODO sistemare', '% \\todo{vecchio}', '% XXXXX'].join('\n')).todos;
  assert.deepEqual(messages(g), ['TODO: Rivedi qui', 'Figura da fare: Schema', 'TODO: citare', 'FIXME', 'XXX numeri', 'TODO sistemare']);
  assert.deepEqual(at(g).map((s) => Number(s.split(':')[1])), [4, 5, 6, 7, 8, 10]);
  assert.deepEqual(messages(run(R`\marco{Controlla \cite{a}}`, { pre: R`\newcommand{\marco}[1]{\todo[color=red]{Marco: #1}}` }).todos), ['TODO: Marco: Controlla a']);
  quiet('todos', R`\listoftodos`, { pre: R`\usepackage{todonotes}\newcommand{\todo}[1]{#1}` });
});

test('righe fuori margine: in italiano, solo quelle che si vedono e solo se compilato', () => {
  const d = (message, file = 'main.tex', line = 10) => ({ severity: 'info', message, file, line });
  const diagnostics = [
    d('Overfull \\hbox (12.5pt too wide) in paragraph at lines 10--12'),
    d('Overfull \\hbox (12.5pt too wide) in paragraph at lines 10--12'),
    d('Overfull \\hbox (4.2pt too wide) in paragraph at lines 3--4'),
    d('Overfull \\hbox (30.0pt too wide) in alignment at lines 20--22', 'main.tex', 20),
    d('Overfull \\hbox (8.0pt too wide) in paragraph at lines 5--6', 'main.bbl', 5),
    d('Overfull \\vbox (90.0pt too high) has occurred while \\output is active'),
    d('Underfull \\hbox (badness 10000) in paragraph at lines 1--2'),
  ];
  const g = run('x', { diagnostics, compiled: true }).overfull;
  assert.deepEqual(messages(g), ['Riga fuori dal margine di 12,5 pt (4,4 mm)', 'Tabella o formula allineata fuori dal margine di 30 pt (10,5 mm)',
    'Riga fuori dal margine nella bibliografia di 8 pt (2,8 mm)']);
  assert.deepEqual(at(g), ['main.tex:10', 'main.tex:20', 'null:null']);
  assert.equal(run('x', { diagnostics, compiled: false }).overfull, undefined);
});

test('voci mai citate', () => {
  const bib = [entry('a'), entry('b', 5), entry('madre', 9), entry('x', 12, 'refs.bib', 'xdata')];
  const o = { files: { 'refs.bib': '@article{a, crossref = {madre}}' }, pre: BIB.pre, bib };
  const g = run(R`\cite{a}`, o)['unused-bib'];
  assert.deepEqual([g.severity, messages(g), at(g)], ['info', ['Voce «b» mai citata'], ['refs.bib:5']]);
  quiet('unused-bib', R`\cite{a}\nocite{*}`, o);
  quiet('unused-bib', R`\cite{a}\textcquote[3]{b}{testo}`, o);
  quiet('unused-bib', 'x', { ...o, pre: '' });
});

test('figure e tabelle mai richiamate', () => {
  const g = run('\\begin{figure}\\caption{x}\\label{fig:a}\\end{figure}\n\\begin{table*}\\label{tab:b}\\end{table*}\n\\begin{equation}\\label{eq:c}\\end{equation}')['unused-floats'];
  assert.deepEqual([g.severity, messages(g), at(g)], ['info', ['Figura «fig:a» mai richiamata nel testo', 'Tabella «tab:b» mai richiamata nel testo'], ['main.tex:4', 'main.tex:5']]);
  const fig = R`\begin{figure}\begin{subfigure}{3cm}\label{fig:s1}\end{subfigure}\begin{subfigure}{3cm}\label{fig:s2}\end{subfigure}\caption{x}\label{fig:m}\end{figure}`;
  assert.deepEqual(messages(run(fig)['unused-floats']), ['Figura «fig:m» mai richiamata nel testo']);
  quiet('unused-floats', fig + R`\ref{fig:s1}`);
  quiet('unused-floats', fig + R`\figref{m}`); // refstyle: aggiunge da solo «fig:»
  quiet('unused-floats', fig + R`\foreach \i in {m} {\ref{fig:\i}}`);
  quiet('unused-floats', fig + R`\hyperlink{fig:m}{qui}`);
  quiet('unused-floats', R`\begin{figure}\caption{senza etichetta}\end{figure}`);
});

test('errori di compilazione: una riga sola, primo gruppo', () => {
  const e = (line) => ({ severity: 'error', message: 'Undefined control sequence', file: 'main.tex', line });
  const groups = runChecks({ sources: new Map([['main.tex', '\\ref{x} % TODO y']]), paths: ['main.tex'], mainFile: 'main.tex', diagnostics: [e(3), e(8)], compiled: false });
  assert.deepEqual(groups.map((g) => g.id), ['compile-errors', 'missing-refs', 'todos']);
  assert.match(groups[0].items[0].message, /^Restano 2 errori/);
  assert.deepEqual(groups[0].items.length, 1);
  assert.equal(groups[0].items[0].line, 3);
});

test('numeri di riga giusti con CRLF', () => {
  const sources = new Map([['main.tex', ['a', '\\begin{verbatim}', '\\ref{no}', '\\end{verbatim}', '% TODO x', '\\ref{b}'].join('\r\n')]]);
  const g = runChecks({ sources, paths: ['main.tex'], mainFile: 'main.tex' });
  assert.deepEqual(g.map((x) => at(x)), [['main.tex:6'], ['main.tex:5']]);
});

test('un documento vero, con un po\' di tutto: nessuna segnalazione', () => {
  const pre = R`\usepackage[utf8]{inputenc}
\usepackage{graphicx,subcaption,cleveref,tikz}
\graphicspath{{figure/}}
\newtheorem{teorema}{Teorema}
\newcommand{\R}{\mathbb{R}}
\newcommand*{\norm}[1]{\left\lVert#1\right\rVert}
\def\beq{\begin{equation}}\def\eeq{\end{equation}}
\crefname{figure}{fig.}{figg.}
\DeclareMathOperator{\tr}{tr}
\addbibresource{refs.bib}`;
  const body = R`\section[Breve]{Introduzione \texorpdfstring{$x$}{x}}\label{sec:intro}
Come in \cite[vedi][]{a} e~\cite{b}, \cref{sec:intro,fig:uno,%
  tab:uno}, al 50\% di \eqref{eq:1}\\[2pt]\ref{it:1}.
\beq a = b \\\label{eq:1}\eeq
\begin{teorema}[Rossi]\label{thm:1} $\norm{x}\in\R$ \end{teorema} \Cref{thm:1}
\begin{figure}[ht]\centering
\subfloat[Prima\label{fig:s}]{\includegraphics[width=.4\textwidth]{uno}}
\begin{tikzpicture}\node (a) at (0,0) {\includegraphics{uno.pdf}};\end{tikzpicture}
\caption[c]{Testo \cite{a}}\label{fig:uno}\end{figure}
\begin{table}\begin{tabular}{c|c}a & b\end{tabular}\label{tab:uno}\end{table}
\begin{enumerate}[label=(\roman*), ref=\roman*]\item\label{it:1} x\end{enumerate}
\printbibliography`;
  assert.deepEqual(run(body, { pre, files: { 'refs.bib': '' }, paths: ['figure/uno.pdf'], bib: [entry('a', 1), entry('b', 5)], compiled: true }), {});
});

test('graffe mai chiuse: nessuna eccezione', () => {
  for (const s of ['\\ref{', '\\newcommand{\\a}[1]{\\ref{#1}', '\\begin{figure}\\label{', '\\newcommand', '\\def', '\\let\\a', '\\verb', '\\begin{verbatim}', '\\iffalse', '\\cites{a}[', '\\newenvironment{a}{\\label{x}', '\\newtcbtheorem{']) {
    assert.doesNotThrow(() => runChecks({ sources: new Map([['main.tex', s]]), paths: [], mainFile: 'main.tex' }), s);
  }
  // Macro che si richiamano a vicenda.
  assert.doesNotThrow(() => run(R`\a{x}`, { pre: R`\newcommand{\a}[1]{\b{#1}\b{#1}\ref{#1}}\newcommand{\b}[1]{\a{#1}\a{#1}}` }));
});

test('veloce su un documento da 200 pagine', () => {
  const page = (n) => `\\section{Titolo ${n}}\\label{sec:${n}}\n` + `${R`Testo \emph{di prova} con $x_1^2$ e \textbf{altro}, vedi \cref{sec:1,fig:${n}} e \parencite[p.~3]{k${n}}. % nota`}\n`.repeat(8).replaceAll('${n}', n)
    + `\\begin{figure}\\includegraphics{img/f${n}}\\caption{Una \\emph{figura}}\\label{fig:${n}}\\end{figure}\n` + 'Parole parole parole parole parole parole.\n'.repeat(40);
  const files = {};
  const paths = [];
  const bib = [];
  for (let c = 0; c < 10; c++) files[`c${c}.tex`] = Array.from({ length: 20 }, (_, k) => page(c * 20 + k)).join('');
  for (let n = 0; n < 200; n++) { paths.push(`img/f${n}.png`); bib.push(entry(`k${n}`, n)); }
  const body = Object.keys(files).map((f) => `\\input{${f}}`).join('\n');
  const opts = { ...BIB, files: { ...files, ...BIB.files }, paths, bib };
  assert.deepEqual(run(body, opts), {});
  let best = Infinity;
  for (let k = 0; k < 5; k++) {
    const t = performance.now();
    run(body, opts);
    best = Math.min(best, performance.now() - t);
  }
  assert.ok(best < 250, `${best.toFixed(0)} ms`); // da solo circa 40: il margine è per un computer occupato
});
