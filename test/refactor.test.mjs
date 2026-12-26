import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import applyedits from '../src/main/applyedits.js';
import textfile from '../src/main/textfile.js';
import { symbolAt, findDefinition, renameSymbolEdits, renameFileEdits, validName } from '../src/renderer/refactor.js';

const R = String.raw;
const map = (o) => new Map(Object.entries(o));

/** Applica le modifiche in memoria, controllando che oldText sia proprio lì. */
function apply(sources, edits, moved = (p) => p) {
  const out = new Map([...sources].map(([f, t]) => [moved(f), t.split('\n')]));
  for (const e of [...edits].sort((a, b) => b.line - a.line || b.column - a.column)) {
    const lines = out.get(e.file);
    assert.ok(lines, 'file sconosciuto: ' + e.file);
    const l = lines[e.line - 1];
    assert.equal(l.slice(e.column - 1, e.column - 1 + e.oldText.length), e.oldText);
    lines[e.line - 1] = l.slice(0, e.column - 1) + e.newText + l.slice(e.column - 1 + e.oldText.length);
  }
  return new Map([...out].map(([f, l]) => [f, l.join('\n')]));
}

const mover = (a, b) => (p) => (p === a ? b : p.startsWith(a + '/') ? b + p.slice(a.length) : p);

/** Sposta, controlla che lo spostamento inverso riporti ai testi di partenza e restituisce i testi nuovi. */
function move(files, from, to, { mainFile = 'main.tex', others = [], unsure = [], back = true } = {}) {
  const sources = map(files);
  const paths = [...sources.keys(), ...others];
  const go = mover(from, to);
  const r = renameFileEdits(from, to, { sources, paths, mainFile });
  assert.deepEqual(r.unsure.map((u) => `${u.file}:${u.line}`), unsure);
  const after = apply(sources, r.edits, go);
  if (back) {
    const inv = renameFileEdits(to, from, { sources: after, paths: paths.map(go), mainFile: go(mainFile) });
    assert.deepEqual(apply(after, inv.edits, mover(to, from)), sources);
  }
  return { ...r, out: Object.fromEntries(after) };
}

function rename(files, symbol, newName) {
  const sources = map(files);
  const r = renameSymbolEdits(symbol, newName, { sources });
  const after = apply(sources, r.edits);
  if (r.edits.length) {
    const inv = renameSymbolEdits({ ...symbol, name: newName }, symbol.name, { sources: after });
    assert.deepEqual(apply(after, inv.edits), sources);
  }
  return { ...r, out: Object.fromEntries(after) };
}

/** Il punto | nel testo è il cursore. */
function at(marked, file = 'a.tex', sources) {
  const pos = marked.indexOf('|');
  const text = marked.replace('|', '');
  const s = symbolAt(text, pos, file, sources);
  if (s) assert.ok(text.slice(s.from, s.to).length > 0);
  return s && `${s.kind}:${s.name}`;
}

// ------------------------------------------------------------------ symbolAt

test('symbolAt: riferimenti, citazioni ed elenchi', () => {
  assert.equal(at(R`\ref{fig:|a}`), 'ref:fig:a');
  assert.equal(at(R`\ref{|a}`), 'ref:a');
  assert.equal(at(R`\ref{a|}`), 'ref:a');
  assert.equal(at(R`\label{e|q:1}`), 'label:eq:1');
  assert.equal(at(R`\cite[p.~3][]{a, b|b ,c}`), 'cite:bb');
  assert.equal(at(R`\parencites[1]{a}[2]{b|b}`), 'cite:bb');
  assert.equal(at(R`\volcite{2}{b|b}`), 'cite:bb');
  assert.equal(at(R`\cref{a,b|}`), 'ref:b');
  assert.equal(at(R`\crefrange{a}{b|}`), 'ref:b');
  assert.equal(at(R`\hyperref[se|c:a]{testo}`), 'ref:sec:a');
  assert.equal(at(R`\ref*{a|}`), 'ref:a');
  assert.equal(at(R`\bibitem[Knuth]{k|n}`), 'bibkey:kn');
  assert.equal(at(R`\figref{x|}`), 'ref:x');
  assert.equal(at('\\cite{a,% nota, con virgola\n b|b}'), 'cite:bb');
  assert.equal(symbolAt(R`\cref{aa, bb}`, 11, 'a.tex').from, 10);
});

test('symbolAt: file', () => {
  assert.equal(at(R`\input{cap/|uno}`), 'input:cap/uno');
  assert.equal(at(R`\input cap|1 `), 'input:cap1');
  assert.equal(at(R`\import{ca|p/}{uno}`), 'input:cap/uno');
  assert.equal(at(R`\includegraphics<1>[width=.5\textwidth]{im|g}`), 'image:img');
  assert.equal(at(R`\bibliography{a,b|}`), 'bibfile:b');
  assert.equal(at(R`\addbibresource[x]{r|.bib}`), 'bibfile:r.bib');
  assert.equal(at(R`\lstinputlisting[language=C]{x|.c}`), 'input:x.c');
});

test('symbolAt: niente fuori dai collegamenti, in verbatim o con macro', () => {
  assert.equal(at(R`testo|`), null);
  assert.equal(at(R`\r|ef{a}`), null);
  assert.equal(at(R`\\ref{a|}`), null);
  assert.equal(at(R`\verb+\ref{a|}+`), null);
  assert.equal(at('\\begin{lstlisting}\n\\ref{a|}\n\\end{lstlisting}'), null);
  assert.equal(at(R`\ref{#|1}`), null);
  assert.equal(at(R`\input{\dir|/a}`), null);
  assert.equal(at(R`\usepackage{amsma|th}`), null);
  assert.equal(at(R`\href{ht|tp}{x}`), null);
  assert.equal(at(R`\ref{a|`), null);
  assert.equal(at(R`% \ref{a|}`), 'ref:a');
});

test('symbolAt: label=… solo dove è un\'etichetta', () => {
  assert.equal(at('\\begin{lstlisting}[caption={A, b}, label=lst:|a]\nx\n\\end{lstlisting}'), 'label:lst:a');
  assert.equal(at(R`\begin{frame}<1>[label=fr|a]{Titolo}`), 'label:fra');
  assert.equal(at(R`\begin{tcolorbox}[label={box:|a}]`), 'label:box:a');
  assert.equal(at(R`\lstinputlisting[label=lst|b]{x.c}`), 'label:lstb');
  assert.equal(at(R`\begin{enumerate}[label=a|b]`), null);
  assert.equal(at(R`\begin{tikzpicture}[label=a|b]`), null);
});

test('symbolAt: .bib', () => {
  assert.equal(at('@book{kn|uth,\n title={A}}', 'r.bib'), 'bibkey:knuth');
  assert.equal(at('@inbook{a, crossref = {kn|uth}}', 'r.bib'), 'cite:knuth');
  assert.equal(at('@misc{a, related = {x,y|}}', 'r.bib'), 'cite:y');
  assert.equal(at('@book{a, title={kn|uth}}', 'r.bib'), null);
  assert.equal(at('@string{kn|uth = "x"}', 'r.bib'), null);
});

// ------------------------------------------------------------ findDefinition

test('findDefinition: etichette, chiavi e bibitem', () => {
  const sources = map({
    'main.tex': '% \\label{fig:a}\n\\ref{fig:a}\n\\cite{kn}\n\\cite{old}\n\\bibitem{old} X',
    'cap/a.tex': 'x\n  \\label{fig:a}',
    'r.bib': '@book{kn,\n title = {T}\n}\n',
  });
  const p = { sources, paths: [...sources.keys()], mainFile: 'main.tex', file: 'main.tex' };
  assert.deepEqual(findDefinition({ kind: 'ref', name: 'fig:a' }, p), { file: 'cap/a.tex', line: 2, column: 10, length: 5 });
  assert.deepEqual(findDefinition({ kind: 'cite', name: 'kn' }, p), { file: 'r.bib', line: 1, column: 7, length: 2 });
  assert.deepEqual(findDefinition({ kind: 'cite', name: 'old' }, p), { file: 'main.tex', line: 5, column: 10, length: 3 });
  assert.equal(findDefinition({ kind: 'ref', name: 'fig' }, p), null);
  assert.equal(findDefinition(null, p), null);
});

test('findDefinition: file, con estensione omessa, \\graphicspath e principale in una cartella', () => {
  const sources = map({ 'tesi/main.tex': R`\graphicspath{{img/}}`, 'tesi/cap/a.tex': '', 'tesi/cap/b.tex': '', 'tesi/r.bib': '' });
  const paths = [...sources.keys(), 'tesi/img/foto.png', 'tesi/x.c'];
  const go = (kind, name, command, file = 'tesi/cap/a.tex') => findDefinition({ kind, name, command }, { sources, paths, mainFile: 'tesi/main.tex', file })?.file;
  assert.equal(go('input', 'cap/b'), 'tesi/cap/b.tex');
  assert.equal(go('input', 'b.tex'), 'tesi/cap/b.tex');
  assert.equal(go('image', 'foto'), 'tesi/img/foto.png');
  assert.equal(go('bibfile', 'r', 'bibliography'), 'tesi/r.bib');
  assert.equal(go('input', 'x.c', 'lstinputlisting'), 'tesi/x.c');
  assert.equal(go('input', '../main', 'root'), 'tesi/main.tex');
  assert.equal(go('input', 'manca'), undefined);
  assert.equal(go('input', '../../../fuori'), undefined);
});

// --------------------------------------------------------- etichette e chiavi

test('etichetta: tutti i riferimenti, non i nomi simili né il verbatim', () => {
  const r = rename({
    'main.tex': [
      R`\label{fig:a}\label{fig:ab}`,
      R`\ref{fig:a} \ref{fig:ab} \cref{fig:ab, fig:a,x} \hyperref[fig:a]{fig:a}`,
      R`% \ref{fig:a}`,
      R`\verb|\ref{fig:a}| \cite{fig:a}`,
      R`\begin{verbatim}`, R`\ref{fig:a}`, R`\end{verbatim}`,
      R`\crefrange{fig:a}{fig:ab}`,
    ].join('\n'),
    'b.tex': R`\eqref{fig:a}`,
  }, { kind: 'ref', name: 'fig:a' }, 'fig:z');
  assert.equal(r.out['main.tex'], [
    R`\label{fig:z}\label{fig:ab}`,
    R`\ref{fig:z} \ref{fig:ab} \cref{fig:ab, fig:z,x} \hyperref[fig:z]{fig:a}`,
    R`% \ref{fig:z}`,
    R`\verb|\ref{fig:a}| \cite{fig:a}`,
    R`\begin{verbatim}`, R`\ref{fig:a}`, R`\end{verbatim}`,
    R`\crefrange{fig:z}{fig:ab}`,
  ].join('\n'));
  assert.equal(r.out['b.tex'], R`\eqref{fig:z}`);
  assert.deepEqual(r.unsure, []);
});

test('etichetta con caratteri da espressione regolare', () => {
  const r = rename({ 'a.tex': R`\label{eq:a+b(c).*}\ref{eq:a+b(c).*}\ref{eq:aab(c)xx}` }, { kind: 'label', name: 'eq:a+b(c).*' }, 'eq:$1'.replace('$1', 'n|1'));
  assert.equal(r.out['a.tex'], R`\label{eq:n|1}\ref{eq:n|1}\ref{eq:aab(c)xx}`);
});

test('etichetta in label=… di lstlisting', () => {
  const r = rename({ 'a.tex': '\\begin{lstlisting}[label={lst:a},caption=x]\n\\ref{lst:a} 50%\n\\end{lstlisting}\n\\ref{lst:a}' }, { kind: 'ref', name: 'lst:a' }, 'lst:b');
  assert.equal(r.out['a.tex'], '\\begin{lstlisting}[label={lst:b},caption=x]\n\\ref{lst:a} 50%\n\\end{lstlisting}\n\\ref{lst:b}');
});

test('conflitto, definizione mancante e nome non valido: nessuna modifica', () => {
  const files = { 'a.tex': R`\label{a}\label{b}\ref{a}\ref{c}` };
  const go = (name, to) => renameSymbolEdits({ kind: 'ref', name }, to, { sources: map(files) });
  assert.deepEqual([go('a', 'b').conflict, go('a', 'b').edits], [true, []]);
  assert.deepEqual([go('c', 'd').missing, go('c', 'd').edits], [true, []]);
  assert.match(go('a', 'x}').error, /carattere/);
  assert.deepEqual(go('a', 'a').edits, []);
  // Solo in un commento non è un conflitto.
  assert.equal(renameSymbolEdits({ kind: 'ref', name: 'a' }, 'b', { sources: map({ 'a.tex': '\\label{a}\n% \\label{b}' }) }).conflict, false);
});

test('macro che avvolgono \\ref: aggiornate se è certo, altrimenti segnalate', () => {
  const r = rename({
    'main.tex': '\\newcommand{\\vedi}[1]{(vedi \\ref{#1})}\n\\newcommand{\\stampa}[1]{#1: \\ref{#1}}\n\\newcommand\\fig[1]{\\ref{fig:#1}}',
    'a.tex': '\\label{fig:a}\n\\vedi{fig:a}\n\\stampa{fig:a}\n\\fig{a}\n\\textbf{fig:a}',
  }, { kind: 'label', name: 'fig:a' }, 'fig:b');
  assert.equal(r.out['a.tex'], '\\label{fig:b}\n\\vedi{fig:b}\n\\stampa{fig:a}\n\\fig{a}\n\\textbf{fig:a}');
  assert.deepEqual(r.unsure, [
    { file: 'a.tex', line: 3, text: R`\stampa{fig:a}` },
    { file: 'main.tex', line: 3, text: R`\newcommand\fig[1]{\ref{fig:#1}}` },
  ]);
});

test('chiave: .tex, crossref, xdata, related e ids', () => {
  const r = rename({
    'a.tex': R`\cite{kn, kn2}\textcite[p. 3]{kn}\nocite{*}\cites{x}{kn}\ref{kn}`,
    'r.bib': '@book{kn,\n  title = {kn, crossref = {kn}},\n}\n@inbook{b, crossref = "kn", xdata={x, kn}, note = {vedi \\cite{kn}}}\n@book( kn2 , related={kn})\n@comment{kn, crossref={kn}}',
  }, { kind: 'cite', name: 'kn' }, 'Knuth1984');
  assert.equal(r.out['a.tex'], R`\cite{Knuth1984, kn2}\textcite[p. 3]{Knuth1984}\nocite{*}\cites{x}{Knuth1984}\ref{kn}`);
  assert.equal(r.out['r.bib'], '@book{Knuth1984,\n  title = {kn, crossref = {kn}},\n}\n@inbook{b, crossref = "Knuth1984", xdata={x, Knuth1984}, note = {vedi \\cite{Knuth1984}}}\n@book( kn2 , related={Knuth1984})\n@comment{kn, crossref={kn}}');
  assert.deepEqual(r.unsure, []);
});

test('chiave: conflitto senza badare alle maiuscole, graffa mancante, bibitem', () => {
  const bib = { 'r.bib': '@book{a,\n title={x\n}\n@book{Bb, title={y}}\n' };
  const go = (to) => renameSymbolEdits({ kind: 'bibkey', name: 'a' }, to, { sources: map(bib) });
  assert.equal(go('bb').conflict, true);
  assert.equal(go('A').edits.length, 1);
  const r = rename({ 'a.tex': R`\bibitem[X]{k}\citep{k}` }, { kind: 'cite', name: 'k' }, 'j');
  assert.equal(r.out['a.tex'], R`\bibitem[X]{j}\citep{j}`);
});

test('validName', () => {
  for (const [k, n] of [['label', 'fig:a_b-1'], ['ref', 'sec: due parole'], ['cite', 'Knuth:1984_a'], ['input', 'capitolo 1.tex'], ['image', 'città.png']]) assert.equal(validName(k, n), null, n);
  for (const [k, n] of [['label', ''], ['label', ' a'], ['label', 'a,b'], ['ref', 'a%'], ['cite', 'a b'], ['bibkey', 'a}'], ['input', 'a#.tex'], ['image', 'a/b'], ['input', 'a\nb'], ['input', undefined]]) {
    assert.equal(typeof validName(k, n), 'string', String(n));
  }
});

// ------------------------------------------------------------ file e cartelle

test('file con nomi simili: cap1, cap10, parti/cap1', () => {
  const files = {
    'main.tex': '\\input{cap1}\n\\input{cap10}\n\\include{parti/cap1}\n\\input{./cap1.tex}\n% \\input{cap1}\n\\input cap1\n\\includeonly{cap1, parti/cap1}\n\\verb|\\input{cap1}|\n\\begin{verbatim}\n\\input{cap1}\n\\end{verbatim}',
    'cap1.tex': '', 'cap10.tex': '', 'parti/cap1.tex': '',
  };
  let r = move(files, 'cap1.tex', 'intro.tex');
  assert.equal(r.out['main.tex'], '\\input{intro}\n\\input{cap10}\n\\include{parti/cap1}\n\\input{./intro.tex}\n% \\input{intro}\n\\input intro\n\\includeonly{intro, parti/cap1}\n\\verb|\\input{cap1}|\n\\begin{verbatim}\n\\input{cap1}\n\\end{verbatim}');
  r = move(files, 'parti/cap1.tex', 'parti/due.tex');
  assert.deepEqual(r.edits.map((e) => [e.line, e.newText]), [[3, 'parti/due'], [7, 'parti/due']]);
});

test('cartella rinominata: riferimenti da fuori e file al suo interno', () => {
  const r = move({
    'main.tex': '\\input{cap/a}\n\\includegraphics[width=1cm]{cap/img/x}\n\\input{capo/a}\n\\import{cap/}{b}\n\\import{./cap/}{sub/c}',
    'cap/a.tex': '\\input{cap/b}\n\\input{b}', 'cap/b.tex': '', 'cap/sub/c.tex': '', 'capo/a.tex': '',
  }, 'cap', 'capitoli/uno', { others: ['cap/img/x.png'] });
  assert.equal(r.out['main.tex'], '\\input{capitoli/uno/a}\n\\includegraphics[width=1cm]{capitoli/uno/img/x}\n\\input{capo/a}\n\\import{capitoli/uno/}{b}\n\\import{./capitoli/uno/}{sub/c}');
  assert.equal(r.out['capitoli/uno/a.tex'], '\\input{capitoli/uno/b}\n\\input{b}');
  assert.equal(r.edits.find((e) => e.oldText === 'cap/b').file, 'capitoli/uno/a.tex');
});

test('\\import e \\subimport: file spostato fuori o rinominato', () => {
  const files = {
    'main.tex': '\\import{cap/}{a}\n\\subimport{cap}{a.tex}', 'cap/a.tex': '\\subimport{sub/}{c}\n\\input{b}', 'cap/b.tex': '', 'cap/sub/c.tex': '',
  };
  let r = move(files, 'cap/a.tex', 'cap/z.tex');
  assert.equal(r.out['main.tex'], '\\import{cap/}{z}\n\\subimport{cap}{z.tex}');
  r = move(files, 'cap/a.tex', 'parti/a.tex', { back: false });
  assert.equal(r.out['main.tex'], '\\import{parti/}{a}\n\\subimport{parti}{a.tex}');
  assert.equal(r.out['parti/a.tex'], '\\subimport{../cap/sub/}{c}\n\\input{../cap/b}');
});

test('stesso nome in due cartelle dentro un file aperto con \\import: si segnala', () => {
  const files = { 'main.tex': '\\import{cap/}{a}', 'cap/a.tex': '\\input{b}', 'cap/b.tex': '', 'b.tex': '' };
  assert.deepEqual(move(files, 'b.tex', 'c.tex', { unsure: ['cap/a.tex:1'], back: false }).edits, []);
  // Senza \import vale la cartella del file principale.
  const plain = { ...files, 'main.tex': '\\input{cap/a}' };
  assert.equal(move(plain, 'b.tex', 'c.tex').out['cap/a.tex'], '\\input{c}');
  assert.deepEqual(move(plain, 'cap/b.tex', 'cap/c.tex').edits, []);
});

test('\\graphicspath: cartella rinominata, file spostato, estensioni', () => {
  const files = { 'main.tex': '\\graphicspath{{img/}{./figure/}}\n\\includegraphics{a}\n\\includegraphics{b.png}\n\\includegraphics{img/a}' };
  const others = ['img/a.png', 'figure/b.png'];
  let r = move(files, 'img', 'immagini', { others });
  assert.equal(r.out['main.tex'], '\\graphicspath{{immagini/}{./figure/}}\n\\includegraphics{a}\n\\includegraphics{b.png}\n\\includegraphics{immagini/a}');
  r = move(files, 'figure/b.png', 'figure/c.png', { others });
  assert.equal(r.out['main.tex'].split('\n')[2], '\\includegraphics{c.png}');
  r = move(files, 'img/a.png', 'altro/a.png', { others, back: false });
  assert.deepEqual(r.edits.map((e) => e.newText), ['altro/a', 'altro/a']);
  r = move(files, 'img/a.png', 'a.png', { others, back: false });
  assert.deepEqual(r.edits.map((e) => [e.line, e.newText]), [[4, 'a']]);
});

test('estensione omessa: più file, estensione cambiata, punti nel nome', () => {
  const main = { 'main.tex': '\\includegraphics{logo}' };
  assert.deepEqual(move(main, 'logo.png', 'marchio.png', { others: ['logo.png', 'logo.pdf'], unsure: ['main.tex:1'], back: false }).edits, []);
  assert.equal(move({ 'main.tex': '\\includegraphics{img/logo}' }, 'img', 'f', { others: ['img/logo.png', 'img/logo.pdf'] }).out['main.tex'], '\\includegraphics{f/logo}');
  assert.equal(move(main, 'logo.png', 'marchio.png', { others: ['logo.png', 'marchio.pdf'], back: false }).out['main.tex'], '\\includegraphics{marchio.png}');
  assert.equal(move(main, 'logo.png', 'logo.v2.png', { others: ['logo.png'], back: false }).out['main.tex'], '\\includegraphics{logo.v2.png}');
  assert.deepEqual(move(main, 'logo.png', 'logo.jpg', { others: ['logo.png'] }).edits, []);
  const tikz = { 'main.tex': '\\input{a}\n\\include{a}', 'a.tex': '' };
  assert.equal(move(tikz, 'a.tex', 'a.tikz', { unsure: ['main.tex:2'], back: false }).out['main.tex'], '\\input{a.tikz}\n\\include{a}');
});

test('bibliografia, listati, pacchetti e PDF', () => {
  const files = { 'main.tex': '\\usepackage{amsmath,stile}\n\\bibliography{x, refs}\n\\addbibresource{refs.bib}\n\\lstinputlisting[label=l]{src/a.py}\n\\inputminted{python}{src/a.py}\n\\includepdf[pages=-]{doc}', 'refs.bib': '', 'x.bib': '' };
  const others = ['src/a.py', 'doc.pdf', 'stile.sty'];
  const line = (r, n) => r.out['main.tex'].split('\n')[n - 1];
  let r = move(files, 'refs.bib', 'bib/fonti.bib', { others });
  assert.deepEqual([line(r, 2), line(r, 3)], ['\\bibliography{x, bib/fonti}', '\\addbibresource{bib/fonti.bib}']);
  r = move(files, 'src', 'codice', { others });
  assert.deepEqual([line(r, 4), line(r, 5)], ['\\lstinputlisting[label=l]{codice/a.py}', '\\inputminted{python}{codice/a.py}']);
  assert.equal(line(move(files, 'doc.pdf', 'all/doc.pdf', { others }), 6), '\\includepdf[pages=-]{all/doc}');
  assert.equal(line(move(files, 'stile.sty', 'mio.sty', { others }), 1), '\\usepackage{amsmath,mio}');
});

test('subfiles e % !TEX root puntano al file principale', () => {
  const files = { 'main.tex': '\\subfile{cap/a}', 'cap/a.tex': '% !TEX root = ../main.tex\n\\documentclass[../main.tex]{subfiles}' };
  let r = move(files, 'main.tex', 'tesi.tex');
  assert.equal(r.out['cap/a.tex'], '% !TEX root = ../tesi.tex\n\\documentclass[../tesi.tex]{subfiles}');
  r = move(files, 'cap/a.tex', 'a.tex');
  assert.deepEqual([r.out['main.tex'], r.out['a.tex']], ['\\subfile{a}', '% !TEX root = main.tex\n\\documentclass[main.tex]{subfiles}']);
});

test('\\subimport da un file non importato: LaTeX parte dal principale', () => {
  const files = { 'main.tex': '\\input{cap/a}', 'cap/a.tex': '\\subimport{sub/}{c}', 'sub/c.tex': '', 'cap/sub/c.tex': '' };
  assert.deepEqual(move(files, 'sub', 'altro', { unsure: ['cap/a.tex:1'], back: false }).edits, []);
});

test('file principale spostato: si segnala e non si modifica', () => {
  const files = { 'main.tex': '\\graphicspath{{img/}}\n\\input{cap/a}\n\\includegraphics{x}\ntesto', 'cap/a.tex': '\\input{cap/b}', 'cap/b.tex': '' };
  const r = move(files, 'main.tex', 'tesi/main.tex', { others: ['img/x.png'], unsure: ['cap/a.tex:1', 'tesi/main.tex:1', 'tesi/main.tex:2'], back: false });
  assert.deepEqual(r.edits, []);
  assert.equal(r.unsure[2].text, '\\input{cap/a}');
  // Con tutta la sua cartella invece i percorsi interni restano validi.
  const inner = { 'tesi/main.tex': '\\input{cap/a}\n\\includegraphics{../img/x}', 'tesi/cap/a.tex': '\\input{cap/b}', 'tesi/cap/b.tex': '' };
  const m = move(inner, 'tesi', 'lavori/tesi', { mainFile: 'tesi/main.tex', others: ['img/x.png'] });
  assert.deepEqual(m.edits.map((e) => e.newText), ['../../img/x']);
});

test('percorsi con macro: segnalati solo se possono indicare il file spostato', () => {
  const files = { 'main.tex': '\\newcommand{\\dir}{img}\n\\includegraphics{\\dir/a}\n\\includegraphics{{img/a}.png}\n\\newcommand{\\cap}[1]{\\input{cap/#1}}\n\\includegraphics{\\jobname}' };
  const others = ['img/a.png', 'cap/uno.tex', 'note.txt'];
  assert.deepEqual(move(files, 'img', 'figure', { others, unsure: ['main.tex:2', 'main.tex:3', 'main.tex:5'], back: false }).edits, []);
  move(files, 'cap/uno.tex', 'cap/due.tex', { others, unsure: ['main.tex:4'] });
  move(files, 'note.txt', 'appunti.txt', { others });
});

test('macro con il percorso come argomento e comandi sconosciuti', () => {
  const r = move({
    'main.tex': '\\newcommand{\\foto}[2][1cm]{\\includegraphics[width=#1]{#2}}\n\\foto[2cm]{img/a}\n\\pgfplotstableread{img/dati.csv}\\x\n\\texttt{img/a.png}\n\\lstset{inputpath=img/}',
  }, 'img', 'f', { others: ['img/a.png', 'img/dati.csv'], unsure: ['main.tex:3', 'main.tex:5'], back: false });
  assert.deepEqual(r.edits.map((e) => [e.line, e.newText]), [[2, 'f/a']]);
});

test('nomi speciali: spazi dove LaTeX li accetta, il resto segnalato', () => {
  const files = { 'main.tex': '\\input{a}\n\\input a\n\\bibliography{r}\n\\addbibresource{r.bib}\n\\includeonly{a}', 'a.tex': '', 'r.bib': '' };
  let r = move(files, 'a.tex', 'mio file.tex', { unsure: ['main.tex:2', 'main.tex:5'], back: false });
  assert.deepEqual(r.edits.map((e) => e.newText), ['mio file']);
  r = move(files, 'r.bib', 'le fonti.bib', { unsure: ['main.tex:3'], back: false });
  assert.deepEqual(r.edits.map((e) => e.newText), ['le fonti.bib']);
  for (const bad of ['a#1.tex', '50%.tex', 'a~b.tex', '{a}.tex', 'a  b.tex']) {
    assert.deepEqual(move(files, 'a.tex', bad, { unsure: ['main.tex:1', 'main.tex:2', 'main.tex:5'], back: false }).edits, []);
  }
});

test('maiuscole diverse nel testo, percorsi assoluti e indirizzi', () => {
  const files = { 'main.tex': '\\input{Cap1}\n\\input{C:/tesi/cap1}\n\\includegraphics{https://x.it/cap1.tex}', 'cap1.tex': '' };
  const r = move(files, 'cap1.tex', 'cap2.tex', { unsure: ['main.tex:2'], back: false });
  assert.deepEqual(r.edits.map((e) => e.newText), ['cap2']);
});

test('file spostato: i percorsi al suo interno partono sempre dal principale', () => {
  const files = { 'main.tex': '\\input{cap/a}', 'cap/a.tex': '\\input{b}\n\\input{cap/c}\n\\input{d}', 'b.tex': '', 'cap/c.tex': '', 'cap/d.tex': '' };
  const r = move(files, 'cap/a.tex', 'parti/x/a.tex', { back: false });
  assert.equal(r.out['parti/x/a.tex'], '\\input{b}\n\\input{cap/c}\n\\input{../../cap/d}');
  // b va accanto a chi lo cita: l'app lo troverebbe ancora, LaTeX no.
  assert.equal(move(files, 'b.tex', 'cap/b.tex').out['cap/a.tex'].split('\n')[0], '\\input{cap/b}');
});

test('casi vuoti', () => {
  const p = { sources: map({ 'main.tex': R`\input{a}` }), paths: ['main.tex'], mainFile: 'main.tex' };
  for (const [a, b] of [['a.tex', 'a.tex'], ['', 'b'], ['cap', 'cap/dentro'], ['x.tex', 'y.tex']]) assert.deepEqual(renameFileEdits(a, b, p), { edits: [], unsure: [] });
  assert.deepEqual(renameFileEdits('a', 'b'), { edits: [], unsure: [] });
});

test('solo le maiuscole cambiate: il testo segue il nome nuovo', () => {
  const r = move({ 'main.tex': '\\input{cap1}\n\\input{altro}', 'cap1.tex': '', 'altro.tex': '' }, 'cap1.tex', 'Cap1.tex');
  assert.equal(r.out['main.tex'], '\\input{Cap1}\n\\input{altro}');
});

test('sul disco: CRLF e Latin-1, avanti e indietro con gli stessi byte', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'refactor-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const files = { 'main.tex': 'perché\r\nè \\input{cap/a} e \\cref{x,y}\r\n', 'cap/a.tex': '\\label{x} là\r\n\\input{cap/b}\n', 'cap/b.tex': '\\label{y}' };
  fs.mkdirSync(path.join(dir, 'cap'));
  const bytes = (f) => fs.readFileSync(path.join(dir, f));
  for (const [f, s] of Object.entries(files)) fs.writeFileSync(path.join(dir, f), Buffer.from(s, 'latin1'));
  const load = async (paths) => ({ paths, mainFile: 'main.tex', sources: new Map(await Promise.all(paths.map(async (f) => [f, (await textfile.readTextFile(path.join(dir, f))).text]))) });
  const step = async (from, to, label, newLabel) => {
    let p = await load(fs.readdirSync(path.join(dir, from)).map((f) => `${from}/${f}`).concat('main.tex'));
    const { edits } = renameFileEdits(from, to, p);
    fs.renameSync(path.join(dir, from), path.join(dir, to));
    assert.deepEqual((await applyedits.applyEdits(dir, edits)).skipped, []);
    p = await load(fs.readdirSync(path.join(dir, to)).map((f) => `${to}/${f}`).concat('main.tex'));
    assert.deepEqual((await applyedits.applyEdits(dir, renameSymbolEdits({ kind: 'ref', name: label }, newLabel, p).edits)).skipped, []);
  };
  await step('cap', 'città', 'x', 'più');
  assert.deepEqual(bytes('main.tex'), Buffer.from('perché\r\nè \\input{città/a} e \\cref{più,y}\r\n', 'latin1'));
  assert.deepEqual(bytes('città/a.tex'), Buffer.from('\\label{più} là\r\n\\input{città/b}\n', 'latin1'));
  await step('città', 'cap', 'più', 'x');
  for (const [f, s] of Object.entries(files)) assert.deepEqual(bytes(f), Buffer.from(s, 'latin1'));
});

test('chiave: le citazioni con altre maiuscole si segnalano', () => {
  const sources = new Map([['r.bib', '@book{rossi, title={x}}'], ['main.tex', '\\cite{rossi}\n\\cite{Rossi}']]);
  const r = renameSymbolEdits({ kind: 'bibkey', name: 'rossi' }, 'verdi', { sources });
  assert.equal(r.edits.length, 2);
  assert.deepEqual(r.unsure.map((u) => u.line), [2]);
});
