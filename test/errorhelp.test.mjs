import test from 'node:test';
import assert from 'node:assert';
import { explainDiagnostic } from '../src/renderer/errorhelp.js';

const err = (line, lines) => ({ severity: 'error', file: 'main.tex', line, message: lines[0].replace(/^!\s*/, '').trim(), raw: lines.join('\n') });
const warn = (message) => ({ severity: 'warning', file: 'main.tex', line: 4, message, raw: message });
const doc = (preamble = '', cls = 'article') => `\\documentclass{${cls}}\n${preamble}\n\\begin{document}\nx\n\\end{document}\n`;

// Blocchi presi da log veri di Tectonic 0.17, come li produce logparser.js.
const LOG = {
  ucs1: err(4, [
    '! Undefined control sequence.',
    String.raw`l.4 Ciao \textbd`,
    '                {prova} fine.',
  ]),
  ucs2: err(4, [
    '! Undefined control sequence.',
    String.raw`l.4 ... la lunghezza massima, qui \includegraphics`,
    '                                                  [width=3cm]{img} e poi alt...No pages of output.',
  ]),
  ucs_macro: err(4, [
    '! Undefined control sequence.',
    String.raw`\mia #1->prima \SI `,
    '                   {3}{m} dopo #1',
    String.raw`l.4 Uso \mia{x}`,
    '                qui.',
  ]),
  ucs_caption: err(null, [
    '! Undefined control sequence.',
    String.raw`<argument> ...ndcsname }{\ignorespaces Vedi \cref `,
    String.raw`                                                  {a}}}{\thepage }{}\protect...l.5 \caption{Vedi \cref{a}}`,
    '                           ',
    'No pages of output.',
  ]),
  ucs_tab2: err(6, [
    '! Undefined control sequence.',
    String.raw`<recently read> \midrule `,
    '                         ',
    String.raw`l.6 \midrule`,
  ]),
  ucs_align: err(7, [
    '! Undefined control sequence.',
    String.raw`<argument>  a &= \foo `,
    String.raw`                      b\\ c &= d `,
    String.raw`l.7 \end{align}`,
  ]),
  ucs_mathbb: err(4, [
    '! Undefined control sequence.',
    String.raw`l.4 $a \in \mathbb`,
    '                  {R}$',
  ]),
  longcs: err(4, [
    '! Undefined control sequence.',
    'l.4 ...aDavveroLaLunghezzaMassimaDellaRigaMostrata',
    '                                                  {a} b',
  ]),
  mprep2: err(4, [
    '! Undefined control sequence.',
    String.raw`l.4 \makeatletter\@pippo`,
    '                         a',
  ]),
  order: err(2, [
    '! Undefined control sequence.',
    String.raw`<recently read> \hypersetup `,
    '                            ',
    String.raw`l.2 \hypersetup`,
    '               {a=b}',
  ]),
  itm: err(4, [
    '! Undefined control sequence.',
    String.raw`l.4 \begin{itemize}\itemciao`,
    String.raw`                            \end{itemize}`,
  ]),
  env1: err(4, [
    '! LaTeX Error: Environment align undefined.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{align}`,
  ]),
  env3: err(4, [
    '! LaTeX Error: Environment itemze undefined.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{itemze}`,
  ]),
  theorem: err(4, [
    '! LaTeX Error: Environment teorema undefined.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{teorema}`,
    String.raw`                   a\end{teorema}`,
  ]),
  dollar_us: err(4, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    'l.4 Il file nome_',
    '                 file si apre.',
  ]),
  dollar_alpha: err(4, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.4 Ciao \alpha`,
    '                bene.',
  ]),
  dollar_pct: err(4, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.4 \section{nome_file}`,
  ]),
  dollar_blank: err(5, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    'l.5',
  ]),
  dollars: err(5, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.5 \end{document}`,
  ]),
  eqtext: err(6, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.6 \end{align}`,
  ]),
  cases: err(4, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.4 \begin{pmatrix}`,
    String.raw`                   a\end{pmatrix}`,
  ]),
  leq: err(4, [
    '! Missing $ inserted.',
    '<inserted text> ',
    '                $',
    String.raw`l.4 a \leq`,
    '           b',
  ]),
  extra: err(4, [
    String.raw`! Too many }'s.`,
    'l.4 Ciao }',
    '           bene',
  ]),
  missbr2: err(4, [
    '! Missing } inserted.',
    '<inserted text> ',
    '                }',
    'l.4 $x^{2$',
    '           e poi',
  ]),
  eof: err(null, [
    String.raw`! File ended while scanning use of \textbf .`,
    '<inserted text> ',
    String.raw`                \par `,
    '<*> ',
    '    ',
    'No pages of output.',
  ]),
  eofsec: err(null, [
    String.raw`! File ended while scanning use of \@xdblarg.`,
    '<inserted text> ',
    String.raw`                \par `,
    '<*> ',
    '    ',
    'No pages of output.',
  ]),
  par: err(6, [
    String.raw`! Paragraph ended before \text@command was complete.`,
    '<to be read again> ',
    String.raw`                   \par `,
    'l.6 mondo}',
  ]),
  eqblank: err(6, [
    String.raw`! Paragraph ended before \align was complete.`,
    '<to be read again> ',
    String.raw`                   \par `,
    'l.6',
  ]),
  envmis: err(6, [
    String.raw`! LaTeX Error: \begin{itemize} on input line 4 ended by \end{enumerate}.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.6 \end{enumerate}`,
  ]),
  envmis2: err(6, [
    String.raw`! LaTeX Error: \begin{itemize} on input line 4 ended by \end{document}.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.6 \end{document}`,
  ]),
  envmis3: err(5, [
    String.raw`! LaTeX Error: \begin{document} ended by \end{itemize}.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.5 \end{itemize}`,
  ]),
  amp: err(4, [
    '! Misplaced alignment tab character &.',
    'l.4 Rossi &',
    '            Figli',
  ]),
  tab: err(5, [
    String.raw`! Extra alignment tab has been changed to \cr.`,
    String.raw`<recently read> \endtemplate `,
    '                             ',
    'l.5 a & b &',
    String.raw`            c\\`,
  ]),
  mat: err(4, [
    String.raw`! Extra alignment tab has been changed to \cr.`,
    String.raw`<recently read> \endtemplate `,
    '                             ',
    String.raw`l.4 $\begin{matrix}1&2&3&4&5&6&7&8&9&10&`,
    String.raw`                                        11\end{matrix}$`,
  ]),
  noalign: err(null, [
    String.raw`! Misplaced \noalign.`,
    String.raw`\hline ->\noalign `,
    "                  {\\ifnum 0=`}\\fi \\hrule \\@height \\arrayrulewidth \\futurelet...l.5 a \\hline",
    '            ',
    'No pages of output.',
  ]),
  omit: err(5, [
    String.raw`! Misplaced \omit.`,
    String.raw`\multispan ->\omit `,
    String.raw`                   \@multispan `,
    String.raw`l.5 a \multicolumn{2}{l}{b}`,
    String.raw`                           \\`,
  ]),
  xcol: err(4, [
    '! LaTeX Error: Illegal character in array arg.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{tabular}{X}`,
    String.raw`                      a\end{tabular}`,
  ]),
  nobegin: err(2, [
    String.raw`! LaTeX Error: Missing \begin{document}.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    'l.2 c',
    '     iao',
  ]),
  noend: err(null, [
    '! Emergency stop',
    String.raw`*** (job aborted, no legal \end found)`,
    'No pages of output.',
  ]),
  preamble: err(4, [
    '! LaTeX Error: Can be used only in preamble.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \usepackage`,
    '               {amsmath}',
  ]),
  twodoc: err(4, [
    '! LaTeX Error: Can be used only in preamble.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{document}`,
    '                    a',
  ]),
  noline: err(4, [
    String.raw`! LaTeX Error: There's no line here to end.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \\ c`,
    '        iao',
  ]),
  prime: err(4, [
    '! Double superscript.',
    '<recently read> ^',
    '                 ',
    String.raw`l.4 $a^2'`,
    '         $',
  ]),
  dsup: err(4, [
    '! Double superscript.',
    'l.4 $a^2^',
    '         3$',
  ]),
  cmdmath: err(4, [
    '! Missing delimiter (. inserted).',
    '<to be read again> ',
    '                   }',
    String.raw`l.4 $\left\{ a \right}`,
    '                      $',
  ]),
  nosty: err(3, [
    "! ! LaTeX Error: File `pacchettofinto.sty' not found..",
    "\\@missingfileerror ...or: File `#1.#2' not found.}",
    '                                                  ',
    String.raw`l.3 \begin`,
    '          {document}',
  ]),
  nocls: err(2, [
    "! ! LaTeX Error: File `classefinta.cls' not found..",
    "\\@missingfileerror ...or: File `#1.#2' not found.}",
    '                                                  ',
    'l.2',
  ]),
  notex: err(4, [
    "! ! LaTeX Error: File `cap/uno.tex' not found..",
    "\\@missingfileerror ...or: File `#1.#2' not found.}",
    '                                                  ',
    String.raw`l.4 \input{cap/uno}`,
  ]),
  noimg: err(4, [
    "! LaTeX Error: File `foto' not found.",
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \includegraphics{foto}`,
  ]),
  badext: err(4, [
    '! LaTeX Error: Cannot determine size of graphic in foto.gif (no BoundingBox).',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \includegraphics{foto.gif}`,
  ]),
  clash: err(4, [
    '! LaTeX Error: Option clash for package xcolor.',
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin`,
    '          {document}',
  ]),
  already: err(2, [
    String.raw`! LaTeX Error: Command \section already defined.`,
    String.raw`               Or name \end... illegal, see p.192 of the manual.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.2 \newcommand{\section}{x}`,
  ]),
  already3: err(3, [
    String.raw`! LaTeX Error: Command \proof already defined.`,
    String.raw`               Or name \end... illegal, see p.192 of the manual.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.3 \begin`,
    '          {document}',
  ]),
  illpar: err(2, [
    String.raw`! Illegal parameter number in definition of \pippo.`,
    '<to be read again> ',
    '                   1',
    String.raw`l.2 \newcommand{\pippo}{x #1}`,
  ]),
  num5: err(4, [
    '! Missing number, treated as zero.',
    '<to be read again> ',
    '                   b',
    String.raw`l.4 a \\ [b]`,
    '             c',
  ]),
  unit: err(4, [
    '! Illegal unit of measure (pt inserted).',
    '<to be read again> ',
    String.raw`                   \relax `,
    String.raw`l.4 \hspace{3}`,
  ]),
  capa2: err(4, [
    '! TeX capacity exceeded, sorry [input stack size=5000].',
    String.raw`\pippo ->\pippo `,
    '                a',
    String.raw`l.4 \pippo`,
  ]),
  item: err(6, [
    String.raw`! LaTeX Error: Something's wrong--perhaps a missing \item.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.6 \end{itemize}`,
  ]),
  enumopt: err(4, [
    String.raw`! LaTeX Error: Something's wrong--perhaps a missing \item.`,
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{enumerate}[label=(a)]\item a`,
    String.raw`                                       \end{enumerate}`,
  ]),
  floatH: err(4, [
    "! LaTeX Error: Unknown float option `H'.",
    '',
    'See the LaTeX manual or LaTeX Companion for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \begin{figure}[H]`,
  ]),
  babel2: err(4260, [
    String.raw`! Package babel Error: Unknown option 'italain'. Either you misspelled it`,
    '(babel)                or the language definition file italain.ldf was not found.',
    '',
    'See the babel package documentation for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4260 \ProcessOptions*`,
  ]),
  key: err(4, [
    '! Package keyval Error: widht undefined.',
    '',
    'See the keyval package documentation for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \includegraphics[widht=3cm]{finta}`,
  ]),
  color: err(4, [
    "! Package xcolor Error: Undefined color `pippo'.",
    '',
    'See the xcolor package documentation for explanation.',
    'Type  H <return>  for immediate help.',
    ' ...                                              ',
    '                                                  ',
    String.raw`l.4 \textcolor{pippo}{a}`,
  ]),
  mprep: err(4, [
    "! You can't use `\\spacefactor' in vertical mode.",
    String.raw`\@->\spacefactor `,
    String.raw`                 \@m {}`,
    String.raw`l.4 \@`,
    '      ifnextchar a',
  ]),
};

/** Controlla che testo e consiglio contengano le parti attese. */
function says(d, text, fix, preamble = doc()) {
  const e = explainDiagnostic(d, { preamble });
  assert.ok(e, 'nessuna spiegazione per: ' + d.message);
  assert.ok(e.text.includes(text), `«${e.text}» non contiene «${text}»`);
  assert.ok(e.fix.includes(fix), `«${e.fix}» non contiene «${fix}»`);
}
const silent = (d, preamble = doc()) => assert.strictEqual(explainDiagnostic(d, { preamble }), null);
const R = String.raw;

test('comando sconosciuto: dice quale pacchetto aggiungere', () => {
  says(LOG.ucs2, R`\includegraphics fa parte del pacchetto graphicx`, R`\usepackage{graphicx}`);
  says(LOG.ucs_mathbb, R`\mathbb`, R`\usepackage{amssymb}`);
  says(LOG.ucs_tab2, R`\midrule`, R`\usepackage{booktabs}`);
});

test('comando sconosciuto dentro un argomento o un altro comando', () => {
  says(LOG.ucs_caption, R`\cref`, R`\usepackage{cleveref}`);
  says(LOG.ucs_macro, R`\SI`, R`\usepackage{siunitx}`);
  says(LOG.ucs_macro, R`Si trova nella definizione di \mia`, 'siunitx', doc(R`\newcommand{\mia}[1]{prima \SI{3}{m} dopo #1}`));
  says(LOG.ucs_align, R`non conosce il comando \foo.`, 'scritto male');
});

test('comando sconosciuto: suggerisce quello simile', () => {
  says(LOG.ucs1, R`\textbd`, R`Forse volevi scrivere \textbf.`);
  const typed = (cmd) => err(4, ['! Undefined control sequence.', `l.4 Ciao \\${cmd}`, '      x']);
  says(typed('mathbbm'), R`\mathbbm`, R`\mathbb. Serve anche \usepackage{amssymb}`);
  says(typed('inculdegraphics'), 'inculdegraphics', R`\includegraphics.`, doc(R`\usepackage{graphicx}`));
  says(typed('Reali'), R`\Reali`, R`\reali.`, doc(R`\newcommand{\reali}{x}`));
  says(LOG.itm, R`\itemciao`, R`\item ciao`);
  for (const c of ['foo', 'xy', 'bar1']) assert.doesNotMatch(explainDiagnostic(typed(c), { preamble: doc() })?.fix || '', /Forse/);
});

test('comando sconosciuto: non indovina quando non si può sapere', () => {
  says(LOG.longcs, 'un comando che LaTeX non conosce', 'Controlla'); // nome tagliato da TeX
  says({ severity: 'error', file: 'main.tex', line: 4, message: 'Undefined control sequence', raw: 'error: main.tex:4: Undefined control sequence' }, 'un comando', 'Controlla');
  silent(LOG.mprep2); // interno, con @
  silent(LOG.ucs_mathbb, doc(R`\usepackage{amssymb}`)); // il pacchetto c'è: il motivo è un altro
});

test('comando sconosciuto: pacchetto caricato dopo, incompatibile, classe sbagliata', () => {
  says(LOG.order, R`\hypersetup`, R`Sposta \usepackage{hyperref} sopra`, '\\documentclass{article}\n\\hypersetup{a=b}\n\\usepackage{hyperref}\n');
  const at = (cmd) => err(9, ['! Undefined control sequence.', `l.9 \\${cmd}`, '      {x}']);
  says(at('citep'), 'biblatex', R`\parencite`, doc(R`\usepackage{biblatex}`));
  says(at('textcite'), 'natbib', R`\citet`, doc(R`\usepackage{natbib}`));
  silent(at('subfloat'), doc(R`\usepackage{subcaption}`));
  says(at('draw'), 'solo dentro', R`\begin{tikzpicture}`, doc(R`\usepackage{pgfplots}`));
  says(at('chapter'), 'libri', R`\documentclass{report}`);
  says(at('pause'), 'presentazioni', 'beamer');
  says(at('section'), R`non ha \documentclass`, 'file principale', R`\section{a}`);
  // un pacchetto commentato non è caricato
  says(LOG.ucs2, 'graphicx', R`\usepackage{graphicx}`, doc(R`% \usepackage{graphicx}`));
});

test('ambienti sconosciuti', () => {
  says(LOG.env1, 'align', R`\usepackage{amsmath}`);
  says(LOG.env3, 'itemze', 'itemize');
  says(LOG.theorem, 'teorema', R`\newtheorem{teorema}{Teorema}`);
  says(err(4, ['! LaTeX Error: Environment lema undefined.']), 'lema', 'lemma', doc(R`\newtheorem{lemma}{Lemma}`));
  silent(LOG.env1, doc(R`\usepackage{mathtools}`));
});

test('Missing $: carattere, comando, riga vuota, formula mai chiusa', () => {
  says(LOG.dollar_us, 'Il carattere _', R`\_`);
  says(LOG.dollar_pct, 'Il carattere _', R`\_`); // \section{nome_file}
  says(LOG.dollar_alpha, R`\alpha`, R`$\alpha$`);
  says(LOG.leq, R`\leq`, R`$a \leq b$`);
  says(LOG.cases, 'pmatrix', R`\[ \begin{pmatrix}`);
  says(LOG.dollar_blank, 'riga vuota', 'Chiudi la formula');
  says(LOG.dollars, 'mai stata chiusa', '$');
  says(LOG.eqtext, 'oppure', '$x^2$'); // \text{b_c} dentro align: non si può sapere
  // _ in una chiave non c'entra
  const e = explainDiagnostic(err(4, ['! Missing $ inserted.', '<inserted text> ', '                $', R`l.4 \cite{a_b}`]));
  assert.doesNotMatch(e.text, /carattere _/);
});

test('graffe e ambienti', () => {
  says(LOG.extra, 'in più', 'Toglila');
  says(LOG.missbr2, 'Manca una graffa', '}');
  says(LOG.eof, R`con \textbf`, '{');
  assert.doesNotMatch(explainDiagnostic(LOG.eofsec).text, /@/);
  says(LOG.par, 'riga vuota', 'paragrafo');
  says(LOG.eqblank, "dentro l'ambiente align", 'Togli la riga vuota');
  says(LOG.envmis, 'Alla riga 4 si apre itemize, ma qui si chiude enumerate', R`\end{itemize}`);
  says(LOG.envmis2, 'non viene mai chiuso', R`\end{itemize}`);
  says(LOG.envmis3, 'non è aperto', R`\begin{itemize}`);
});

test('tabelle', () => {
  says(LOG.amp, '&', R`\&`);
  says(LOG.tab, 'più colonne', R`\begin{tabular}{lll}`);
  says(LOG.mat, 'matrice', 'MaxMatrixCols');
  says(LOG.noalign, R`\hline`, R`\\`);
  says(LOG.omit, R`\multicolumn`, '&');
  says(LOG.xcol, 'tabularx', R`\usepackage{tabularx}`);
});

test('struttura del documento', () => {
  says(LOG.nobegin, 'prima di', 'Sposta');
  says(LOG.nobegin, R`manca \begin{document}`, R`\end{document}`, '\\documentclass{article}\nciao\n');
  says(LOG.noend, R`Manca \end{document}`, 'ultima riga', '\\documentclass{article}\n\\begin{document}\nciao\n');
  says(LOG.noend, 'senza mai incontrare', 'verbatim');
  silent({ severity: 'error', file: null, line: null, message: 'Emergency stop', raw: 'error: Emergency stop' });
  says(LOG.preamble, R`\usepackage`, 'Spostalo');
  says(LOG.twodoc, 'secondo', R`\input`);
  says(LOG.noline, 'va a capo', 'riga vuota');
});

test('formule', () => {
  says(LOG.dsup, 'due esponenti', 'a^{2^3}');
  says(LOG.prime, 'apice', "f'^2");
  says(LOG.cmdmath, 'barra', R`\right\}`);
});

test('file: pacchetto, classe, testo, immagine', () => {
  says(LOG.nosty, 'pacchettofinto', 'internet');
  const sty = (n) => err(3, [`! ! LaTeX Error: File \`${n}.sty' not found..`]);
  says(sty('graphixc'), 'graphixc', R`\usepackage{graphicx}`);
  says(sty('siunitx'), 'non è ancora su questo computer', 'internet');
  says(LOG.nocls, 'classe classefinta', 'article');
  says(LOG.notex, 'cap/uno.tex', R`\input`);
  says(LOG.noimg, "l'immagine foto", R`\includegraphics`);
  says(LOG.badext, '.gif', 'PNG');
  silent(err(3, ["! LaTeX Error: File `strano.def' not found."]));
});

test('pacchetti, definizioni e misure', () => {
  says(LOG.clash, 'due volte', R`\usepackage[…]{xcolor}`, doc('\\usepackage{xcolor}\n\\usepackage[table]{xcolor}'));
  says(LOG.clash, "lo ha già caricato", R`\PassOptionsToPackage{opzioni}{xcolor}`, doc(R`\usepackage[table]{xcolor}`));
  says(LOG.already, 'section', R`\renewcommand`);
  assert.doesNotMatch(explainDiagnostic(LOG.already3).fix, /renewcommand/); // \newtheorem ripetuto
  says(LOG.illpar, R`\pippo`, R`\newcommand{\pippo}[1]`);
  says(LOG.num5, 'parentesi quadra', '{[}');
  says(LOG.unit, 'unità', '3cm');
  says(LOG.capa2, R`\pippo richiama sé stesso`, 'definizione');
  says(LOG.item, R`senza \item`, R`\item`);
  says(LOG.enumopt, 'enumitem', R`\usepackage{enumitem}`);
  says(LOG.floatH, '[H]', R`\usepackage{float}`);
  says(LOG.babel2, 'italain', 'italian');
  says(LOG.key, 'widht', 'width');
  says(LOG.color, 'pippo', R`\definecolor{pippo}`);
  says(LOG.mprep, '@', R`\makeatletter`);
});

test('caratteri che mancano nel font', () => {
  const missing = (hex) => warn(`Missing character: There is no \ufffd (U+${hex}) in font [lmroman10-regular]:mapping=tex-text;!`);
  says(missing('03B1'), 'α', R`$\alpha$`);
  says(missing('65E5'), '日', 'fontspec');
  says(missing('1F600'), '😀', 'immagine');
  says(missing('200B'), 'invisibile', 'riscrivi');
  says(missing('0301'), 'accento', 'tastiera');
  says(warn('could not represent character "日" (0x65e5) in font "[lmroman10-regular]:mapping=tex-text;"'), '日', 'font');
  silent(warn('Missing character: There is no a (U+0061) in font nullfont!'));
});

test('avvisi: righe e pagine che sporgono', () => {
  says(warn(R`Overfull \hbox (185.95001pt too wide) in paragraph at lines 6--7`), '186 pt (circa 65 mm)', R`\-`);
  says(warn(R`Overfull \hbox (0.8pt too wide) in paragraph at lines 6--7`), 'meno di 1 mm', 'ignorarlo');
  says(warn(R`Overfull \hbox (30.5pt too wide) in alignment at lines 6--7`), '30,5 pt', 'colonne');
  says(warn(R`Overfull \vbox (303.58267pt too high) has occurred while \output is active`), 'pagina', 'height');
  says(warn(R`Underfull \hbox (badness 10000) in paragraph at lines 8--9`), 'poco testo', R`\\`);
  says(warn(R`Underfull \vbox (badness 10000) has occurred while \output is active`), 'pagina', 'ignoralo');
});

test('avvisi: riferimenti, bibliografia, font, pacchetti', () => {
  says(warn("Reference `b' on page 1 undefined on input line 4."), R`\label{b}`, 'uguale');
  says(warn("[natbib] Citation `c' on page 1 undefined on input line 4."), '«c»', '.bib');
  says(warn("Citation 'x' on page 1 undefined on input line 5."), '«x»', '.bib');
  says(warn("Label `a' multiply defined."), '«a»', R`\label{a}`);
  says(warn('Label(s) may have changed. Rerun to get cross-references right.'), 'cambiati', 'Ricompila da zero');
  says(warn('[biblatex] Please (re)run Biber on the file: main and rerun LaTeX afterwards.'), 'bibliografia', 'Ricompila da zero');
  says(warn("Font shape `TU/lmr/bx/sc' undefined using `TU/lmr/bx/n' instead on input line 4."), 'grassetto maiuscoletto', 'ignoralo');
  says(warn("Font shape `TU/pippo/m/n' undefined using `TU/lmr/m/n' instead on input line 4."), '«pippo»', 'nome');
  says(warn("`h' float specifier changed to `ht'."), 'figura', '[htbp]');
  says(warn("[hyperref] Token not allowed in a PDF string (Unicode): removing `\\alpha' on input line 4."), R`\alpha`, R`\texorpdfstring`);
  says(warn('Marginpar on page 1 moved.'), 'pagina 1', 'ignoralo');
  says(warn('[inputenc] inputenc package ignored with utf8 based engines.'), 'UTF-8', 'togliere');
});

test('Biber: assente o fermo; niente consigli se si usa già BibTeX', () => {
  const pre = doc(R`\usepackage{biblatex}`);
  const missing = { severity: 'error', file: null, line: null, message: 'program not found', raw: 'error: program not found' };
  says(missing, 'Biber', 'backend=bibtex', pre);
  silent(missing, doc(R`\usepackage[backend=bibtex]{biblatex}`));
  const failed = { ...missing, message: 'the external tool exited with error code 1' };
  says(failed, 'Biber', '.bib', pre);
  silent(failed);
});

test('niente spiegazione per quello che non si conosce', () => {
  for (const message of ['', 'Qualcosa di strano', 'something bad happened inside XeTeX; its output follows:', 'the XeTeX engine had an unrecoverable error', 'Extra \\fi.', 'Missing \\endcsname inserted.']) {
    silent({ severity: 'error', file: null, line: null, message, raw: message });
  }
  assert.strictEqual(explainDiagnostic(null), null);
  assert.strictEqual(explainDiagnostic({ message: 'x' }), null);
});

test('dopo un errore i riferimenti mancanti non si danno per certi', () => {
  const d = { severity: 'warning', message: "Citation `rossi' on page 1 undefined on input line 4." };
  assert.match(explainDiagnostic(d).text, /rossi/);
  assert.match(explainDiagnostic(d, { stopped: true }).text, /può essere falso/);
});
