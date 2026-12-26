// Spiega in italiano gli errori e gli avvisi di LaTeX. Senza DOM.
// Regola: se non si è sicuri si restituisce null, una spiegazione sbagliata è peggio di nessuna.
// Il motore è XeTeX (Tectonic), che si ferma al primo errore.
import { commands, environments } from './latex-data.js';

// ------------------------------------------------------------ tabelle

const words = (s) => s.trim().split(/\s+/);

// pacchetto | comandi | ambienti. Se un nome è in più pacchetti vale il primo.
const PACKAGES = String.raw`
graphicx | includegraphics graphicspath resizebox scalebox rotatebox reflectbox DeclareGraphicsExtensions
amsmath | text eqref dfrac tfrac binom dbinom tbinom iint iiint oint DeclareMathOperator substack boldsymbol operatorname intertext tag notag numberwithin boxed implies impliedby lvert rvert lVert rVert xrightarrow xleftarrow overset underset cfrac allowdisplaybreaks pmod dddot | align align* alignat alignat* flalign flalign* gather gather* multline multline* split aligned alignedat gathered cases matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix subequations equation*
mathtools | coloneqq eqqcolon DeclarePairedDelimiter DeclarePairedDelimiterX prescript mathclap mathllap mathrlap shortintertext | dcases dcases* rcases psmallmatrix bsmallmatrix
amsthm | theoremstyle qedhere qed qedsymbol newtheoremstyle | proof
amssymb | mathbb mathfrak lesssim gtrsim varnothing nexists blacksquare square leqslant geqslant therefore because complement checkmark bigstar blacktriangle triangleq trianglelefteq rightsquigarrow twoheadrightarrow upharpoonright ltimes rtimes vDash Vdash subsetneq supsetneq subseteqq lozenge eth hslash ulcorner urcorner nmid nleq ngeq backsim
hyperref | href nolinkurl autoref hypersetup texorpdfstring hyperlink hypertarget phantomsection hyperref
nameref | nameref
url | url urlstyle
xcolor | textcolor color definecolor colorbox fcolorbox pagecolor colorlet
colortbl | rowcolor columncolor cellcolor arrayrulecolor
booktabs | toprule midrule bottomrule cmidrule addlinespace specialrule
multirow | multirow
makecell | makecell thead
array | newcolumntype arraybackslash
siunitx | SI si num ang qty unit SIrange SIlist numrange qtyrange qtylist sisetup DeclareSIUnit
cleveref | cref Cref crefname Crefname crefrange Crefrange cpageref labelcref
varioref | vref Vref vpageref
natbib | citep citet citealt citealp citeyearpar citeauthor citeyear Citet Citep setcitestyle natexlab bibpunct
biblatex | addbibresource printbibliography parencite textcite autocite footcite fullcite Textcite Parencite Autocite parencites textcites autocites printbibheading
subcaption | subcaption subcaptionbox | subfigure subtable
subfig | subfloat
caption | captionof captionsetup
listings | lstset lstinline lstinputlisting lstdefinestyle lstdefinelanguage lstlistoflistings | lstlisting
tikz | tikz usetikzlibrary tikzset draw node filldraw coordinate | tikzpicture
pgfplots | pgfplotsset addplot addlegendentry | axis semilogxaxis semilogyaxis loglogaxis
circuitikz | ctikzset | circuitikz
forest | forestset | forest
enumitem | setlist newlist
csquotes | enquote textquote blockquote foreignquote MakeOuterQuote | displayquote
todonotes | todo listoftodos missingfigure
float | newfloat floatstyle restylefloat
tabularx | | tabularx
tabulary | | tabulary
tabularray | SetCell SetRow | tblr longtblr
longtable | endfirsthead endhead endfoot endlastfoot | longtable
threeparttable | tnote | threeparttable tablenotes
geometry | geometry newgeometry restoregeometry
eurosym | euro EUR officialeuro
microtype | microtypesetup textls
setspace | onehalfspacing doublespacing singlespacing setstretch | spacing onehalfspace doublespace singlespace
fancyhdr | fancyhf fancyhead fancyfoot fancypagestyle lhead chead rhead lfoot cfoot rfoot
titlesec | titleformat titlespacing
tocloft | cftsecleader cftsetindents
lipsum | lipsum
blindtext | blindtext Blindtext
fontspec | setmainfont setsansfont setmonofont newfontfamily fontspec defaultfontfeatures
polyglossia | setmainlanguage setotherlanguage setdefaultlanguage setotherlanguages
babel | selectlanguage foreignlanguage babelfont | otherlanguage otherlanguage*
multicol | columnbreak | multicols multicols*
ulem | sout uline uuline uwave xout
soul | hl sethlcolor
placeins | FloatBarrier
pdfpages | includepdf
lettrine | lettrine
imakeidx | printindex indexsetup
glossaries | makeglossaries gls glspl Gls newglossaryentry newacronym printglossary printglossaries glsaddall
acronym | acrodef acf acs acl acp
algpseudocode | State Require Ensure Procedure EndProcedure EndIf EndFor EndWhile algrenewcommand | algorithmic
algorithm | listofalgorithms | algorithm
algorithm2e | KwIn KwOut KwData KwResult KwTo SetAlgoLined SetKwInOut DontPrintSemicolon | algorithm2e
diagbox | diagbox
arydshln | hdashline cdashline
tcolorbox | tcbset newtcolorbox tcbox newtcbtheorem | tcolorbox
mdframed | mdfsetup newmdenv | mdframed
framed | | framed shaded leftbar
xspace | xspace
pifont | ding
ifthen | ifthenelse whiledo
ragged2e | RaggedRight RaggedLeft justifying
esvect | vv
mathrsfs | mathscr
bm | bm
dsfont | mathds
stmaryrd | llbracket rrbracket
cancel | cancel bcancel xcancel cancelto
mhchem | ce
chemfig | chemfig
physics | dv pdv
braket | bra ket braket Braket
gensymb | degree
wrapfig | | wrapfigure wraptable
rotating | rotcaption | sidewaysfigure sidewaystable sideways
pdflscape | | landscape
adjustbox | adjustbox | adjustbox
comment | | comment
fancyvrb | VerbatimInput | Verbatim
subfiles | subfile
appendix | | appendices
epigraph | epigraph
parskip | |
footmisc | |
changepage | | adjustwidth
marginnote | marginnote
`;
const CMD_PKG = new Map();
const ENV_PKG = new Map();
const KNOWN_PACKAGES = new Set(words(`inputenc fontenc textcomp amsfonts lmodern etoolbox calc verbatim bookmark
  xparse tocbibind chngcntr minitoc standalone nicefrac units subfigure svg minted enumerate`));
for (const row of PACKAGES.trim().split('\n')) {
  const [name, cmds = '', envs = ''] = row.split('|').map((s) => s.trim());
  KNOWN_PACKAGES.add(name);
  for (const c of words(cmds)) if (c && !CMD_PKG.has(c)) CMD_PKG.set(c, name);
  for (const e of words(envs)) if (e && !ENV_PKG.has(e)) ENV_PKG.set(e, name);
}

// Opzioni che servono quasi sempre.
const PKG_OPTIONS = { ulem: 'normalem', mhchem: 'version=4', babel: 'italian' };
// Pacchetti che ne caricano altri.
const IMPLIES = {
  hyperref: ['url', 'nameref'], mathtools: ['amsmath'], subcaption: ['caption'], pgfplots: ['tikz', 'graphicx', 'xcolor'],
  tikz: ['graphicx', 'xcolor'], circuitikz: ['tikz'], tcolorbox: ['tikz', 'xcolor'], todonotes: ['tikz', 'xcolor'],
  pdfpages: ['graphicx'], polyglossia: ['fontspec'], tabularx: ['array'], adjustbox: ['graphicx'],
  beamer: ['graphicx', 'xcolor', 'hyperref', 'url', 'nameref', 'amsmath', 'amssymb', 'amsthm', 'geometry'],
};
// Insieme non funzionano: non si suggerisce uno se c'è l'altro.
const CONFLICTS = {
  natbib: ['biblatex'], biblatex: ['natbib'], subcaption: ['subfig', 'subfigure'], subfig: ['subcaption'],
  algpseudocode: ['algorithm2e'], algorithm2e: ['algpseudocode', 'algorithm'], algorithm: ['algorithm2e'],
  polyglossia: ['babel'], babel: ['polyglossia'],
};

const TIKZ_ONLY = new Set(words('draw node filldraw coordinate'));
const PLOT_ONLY = new Set(words('addplot addlegendentry'));
const BEAMER = new Set(words(`frametitle framesubtitle pause usetheme usecolortheme usefonttheme only onslide uncover alert
  setbeamertemplate setbeamercolor setbeamerfont insertframenumber inserttotalframenumber institute subtitle titlepage`));
const BEAMER_ENVS = new Set(words('frame block alertblock exampleblock columns column'));
const CLASS_COMMANDS = new Set(words('section subsection subsubsection paragraph part chapter maketitle tableofcontents listoffigures listoftables'));
// Comandi di base che non sono nella tabella dei completamenti.
const CORE = words(`section subsection textbf textit emph underline item begin end label ref cite caption centering footnote
  newcommand renewcommand usepackage documentclass maketitle tableofcontents hline newpage clearpage noindent hspace vspace
  textwidth linewidth columnwidth textheight frac sqrt sum int alpha beta gamma delta epsilon lambda sigma omega infty partial
  left right cdot times leq geq neq approx rightarrow ldots LaTeX TeX today title author date bibliography bibliographystyle`);
// A parità di somiglianza vincono questi.
const COMMON = new Set(words(`textbf textit emph section subsection item ref cite label caption frac sqrt begin end footnote
  includegraphics centering textwidth alpha beta gamma delta lambda sigma newcommand usepackage`));

const LANGUAGES = {
  italiano: 'italian', inglese: 'english', francese: 'french', tedesco: 'ngerman', spagnolo: 'spanish',
  portoghese: 'portuguese', latino: 'latin', greco: 'greek', russo: 'russian', olandese: 'dutch', italy: 'italian',
};
const LANGUAGE_NAMES = words('italian english french german ngerman spanish portuguese latin greek russian dutch american british polish swedish');
const COLORS = {
  rosso: 'red', blu: 'blue', verde: 'green', giallo: 'yellow', nero: 'black', bianco: 'white', grigio: 'gray',
  arancione: 'orange', viola: 'violet', marrone: 'brown', rosa: 'pink', grey: 'gray',
};
const COLOR_NAMES = words('red blue green yellow black white gray orange violet brown pink purple cyan magenta teal olive lime');
const DVIPS_COLORS = new Set(words(`Apricot Aquamarine Bittersweet BlueGreen BlueViolet BrickRed BurntOrange CadetBlue Cerulean
  CornflowerBlue Dandelion DarkOrchid Emerald ForestGreen Fuchsia Goldenrod JungleGreen Lavender LimeGreen Mahogany Maroon
  Melon MidnightBlue Mulberry NavyBlue OliveGreen Orchid Periwinkle PineGreen Plum ProcessBlue RawSienna RedOrange RedViolet
  Rhodamine RoyalBlue RoyalPurple Salmon SeaGreen Sepia SkyBlue SpringGreen Tan TealBlue Thistle Turquoise WildStrawberry`));
const OPTION_KEYS = words(`width height scale angle trim clip page keepaspectratio totalheight margin left right top bottom
  inner outer hmargin vmargin a4paper landscape includehead includefoot headheight headsep footskip bindingoffset textwidth textheight
  language caption label numbers basicstyle frame breaklines captionpos commentstyle keywordstyle stringstyle showstringspaces tabsize`);
const THEOREMS = {
  theorem: 'Teorema', lemma: 'Lemma', corollary: 'Corollario', proposition: 'Proposizione', definition: 'Definizione',
  remark: 'Osservazione', example: 'Esempio', teorema: 'Teorema', corollario: 'Corollario', proposizione: 'Proposizione',
  definizione: 'Definizione', osservazione: 'Osservazione', esempio: 'Esempio', esercizio: 'Esercizio',
};

const MATH_COMMANDS = new Set(words(`alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi
  varpi rho varrho sigma varsigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega
  frac dfrac tfrac sqrt sum prod int iint oint infty partial nabla leq geq le ge neq ne approx equiv sim simeq cong propto times div
  cdot cdots pm mp in notin ni subset supset subseteq supseteq cup cap setminus emptyset forall exists neg land lor to rightarrow
  leftarrow Rightarrow Leftarrow leftrightarrow Leftrightarrow mapsto hat bar vec tilde dot ddot overline sin cos tan log ln exp
  lim max min sup inf det binom left right circ bullet star ast perp parallel angle mid otimes oplus langle rangle prime ell hbar`));
const MATH_ENVS = new Set(words(`equation align gather multline alignat flalign eqnarray displaymath math split aligned gathered
  cases matrix pmatrix bmatrix Bmatrix vmatrix Vmatrix smallmatrix array subequations`));

// Caratteri che di solito non sono nel font del testo, e come si scrivono in una formula.
const MATH_CHARS = {
  '≤': 'leq', '≥': 'geq', '≠': 'neq', '≈': 'approx', '∞': 'infty', '→': 'rightarrow', '←': 'leftarrow', '↔': 'leftrightarrow',
  '⇒': 'Rightarrow', '⇐': 'Leftarrow', '⇔': 'Leftrightarrow', '×': 'times', '÷': 'div', '±': 'pm', '−': '-', '∈': 'in', '∉': 'notin',
  '⊂': 'subset', '⊆': 'subseteq', '∪': 'cup', '∩': 'cap', '∀': 'forall', '∃': 'exists', '∅': 'emptyset', '√': 'sqrt{x}', '∑': 'sum',
  '∏': 'prod', '∫': 'int', '∂': 'partial', '∇': 'nabla', '≡': 'equiv', '∝': 'propto', '∼': 'sim', '⋅': 'cdot', '∙': 'bullet',
  α: 'alpha', β: 'beta', γ: 'gamma', δ: 'delta', ε: 'varepsilon', ϵ: 'epsilon', ζ: 'zeta', η: 'eta', θ: 'theta', κ: 'kappa',
  λ: 'lambda', μ: 'mu', ν: 'nu', ξ: 'xi', π: 'pi', ρ: 'rho', σ: 'sigma', τ: 'tau', φ: 'varphi', ϕ: 'phi', χ: 'chi', ψ: 'psi',
  ω: 'omega', Γ: 'Gamma', Δ: 'Delta', Θ: 'Theta', Λ: 'Lambda', Ξ: 'Xi', Π: 'Pi', Σ: 'Sigma', Φ: 'Phi', Ψ: 'Psi', Ω: 'Omega',
};

const FIXED = String.raw`nel file principale, prima di \begin{document}`;
const usePackage = (p) => `\\usepackage${PKG_OPTIONS[p] ? `[${PKG_OPTIONS[p]}]` : ''}{${p}}`;
const addPackage = (p) => `Aggiungi ${usePackage(p)} ${FIXED}${p === 'cleveref' ? ', dopo gli altri pacchetti' : ''}.`;

// --------------------------------------------------------- strumenti

/** Quante lettere cambiare, aggiungere, togliere o scambiare per passare da a a b. */
function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i]);
  for (let j = 0; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) {
    for (let j = 1; j <= b.length; j++) {
      d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) d[i][j] = Math.min(d[i][j], d[i - 2][j - 2] + 1);
    }
  }
  return d[a.length][b.length];
}

/** Il nome più simile, solo se è uno: i nomi corti si somigliano tutti e valgono solo per le maiuscole. */
function similar(name, candidates) {
  const max = name.length >= 6 ? 2 : name.length >= 4 ? 1 : 0;
  let best = max + 0.1;
  let found = [];
  for (const c of new Set(candidates)) {
    if (c === name) return null; // è un nome giusto: manca altro
    if (Math.abs(c.length - name.length) > 2) continue;
    const n = c.toLowerCase() === name.toLowerCase() ? 0.05 : distance(name, c);
    if (n < best) { best = n; found = [c]; } else if (n === best) found.push(c);
  }
  if (found.length > 1) found = found.filter((c) => COMMON.has(c));
  return found.length === 1 ? found[0] : null;
}

let lastPreamble = null; // gli avvisi sono tanti, il file è sempre lo stesso

/** Che cosa si sa dal file principale: pacchetti con la riga in cui sono caricati, classe, definizioni. */
function readPreamble(source) {
  if (lastPreamble?.source === source) return lastPreamble;
  const text = String(source || '').replace(/(^|[^\\])%.*$/gm, '$1');
  const packages = new Map();
  let cls = null;
  for (const m of text.matchAll(/\\(usepackage|RequirePackage|documentclass)\s*(?:\[[^\]]*\]\s*)?\{([^}]*)\}/g)) {
    const line = text.slice(0, m.index).split('\n').length;
    for (const name of m[2].split(',').map((s) => s.trim())) {
      if (m[1] === 'documentclass') cls = name;
      packages.set(name, [...(packages.get(name) || []), line]);
    }
  }
  const loaded = new Set();
  const add = (p) => { if (!loaded.has(p)) { loaded.add(p); (IMPLIES[p] || []).forEach(add); } };
  [...packages.keys()].forEach(add);
  const macros = [...text.matchAll(/\\(?:(?:re)?newcommand|providecommand|DeclareMathOperator|DeclareRobustCommand|New\w*Command)\*?\s*\{?\s*\\([A-Za-z]+)|\\def\s*\\([A-Za-z]+)/g)].map((m) => m[1] || m[2]);
  const envs = [...text.matchAll(/\\(?:newtheorem\*?|(?:re)?newenvironment|newtcolorbox)\s*\{([^}]+)\}/g)].map((m) => m[1]);
  lastPreamble = { source, text, packages, loaded, cls, macros, envs };
  return lastPreamble;
}

/**
 * I punti in cui TeX si è fermato, dal più interno: { label, before }. Di ognuno TeX scrive due righe, spezzate
 * dove è arrivato a leggere: before è la prima. label: "l.12", "<argument>" o la macro che stava eseguendo.
 */
function contexts(raw) {
  const lines = String(raw || '')
    .replace(/\.\.\.(?=l\.\d+ |No pages of output)/g, '...\n') // il parser unisce le righe lunghe 79
    .split('\n').slice(1);
  const out = [];
  for (const line of lines) {
    const m = /^(l\.\d+|<[a-z* ]+>)(?: (.*))?$/.exec(line) || /^(\\\S+?)(?:->| (?:[^>]*?->)?)(.*)$/.exec(line);
    if (m) out.push({ label: m[1], before: m[2] || '' });
    if (m && m[1].startsWith('l.')) break;
  }
  return out;
}

/** Ultimo comando prima dell'interruzione, senza la barra, o null. */
const lastCommand = (before) => /\\([\p{L}@]+|[^\p{L}])\s*$/u.exec(before)?.[1] ?? null;

/** Testo della riga l.NN fino a dove è arrivato TeX; null se non si sa. */
const lineBefore = (ctx) => ctx.find((c) => c.label.startsWith('l.'))?.before ?? null;

const decimal = (n, digits = 1) => n.toFixed(digits).replace(/\.0+$/, '').replace('.', ',');

/** "12.5" -> "12,5 pt (circa 4 mm)" */
function points(value) {
  const pt = parseFloat(value);
  const mm = pt * 0.3515;
  return `${decimal(pt)} pt (${mm < 1 ? 'meno di 1 mm' : mm < 100 ? `circa ${Math.round(mm)} mm` : `circa ${Math.round(mm / 10)} cm`})`;
}

// ------------------------------------------- comandi e ambienti sconosciuti

/** Consiglio per un comando o ambiente che viene da un pacchetto; null se il consiglio potrebbe non servire. */
function packageFix(name, pkg, d, pre) {
  if (pre.packages.has(pkg)) {
    // C'è già: o è usato prima, o il motivo è un altro.
    const line = Math.min(...pre.packages.get(pkg));
    const here = (pre.text.split('\n')[d.line - 1] || '').includes(name);
    return d.line && here && line > d.line ? `Sposta ${usePackage(pkg).replace(/\[.*\]/, '')} sopra questa riga: ora è caricato dopo.` : null;
  }
  if (pre.loaded.has(pkg) || (CONFLICTS[pkg] || []).some((p) => pre.loaded.has(p))) return null;
  return addPackage(pkg);
}

const BIB_TWINS = { parencite: 'citep', autocite: 'citep', textcite: 'citet' };

function undefinedCommand(d, pre) {
  const [ctx] = contexts(d.raw).filter((c) => c.before.trim() || c.label.startsWith('l.'));
  const cmd = ctx ? lastCommand(ctx.before) : null;
  if (!cmd) {
    return {
      text: 'In questa riga c\'è un comando che LaTeX non conosce.',
      fix: 'Controlla come sono scritti i comandi che cominciano con \\ e che ci siano i pacchetti da cui vengono.',
    };
  }
  if (cmd.includes('@')) return null; // interno di un pacchetto
  const inside = pre.macros.includes(ctx.label.slice(1)) ? ` Si trova nella definizione di ${ctx.label}.` : '';
  const unknown = `LaTeX non conosce il comando \\${cmd}.${inside}`;

  if (pre.text.trim() && !pre.cls && CLASS_COMMANDS.has(cmd)) return noClass();
  if (cmd === 'chapter') {
    return { text: 'Il comando \\chapter esiste solo nelle classi per libri e tesi, come book e report.', fix: 'Usa \\section, oppure cambia la prima riga in \\documentclass{report}.' };
  }
  if (BEAMER.has(cmd) && pre.cls !== 'beamer') {
    return { text: `Il comando \\${cmd} è delle presentazioni, e questo tipo di documento non ce l'ha.`, fix: 'Funziona se il documento comincia con \\documentclass{beamer}; altrimenti toglilo.' };
  }
  if (cmd === 'includesvg') return svg();
  if (cmd === 'mintinline' || cmd === 'inputminted') return minted();

  const pkg = CMD_PKG.get(cmd);
  if (pkg) {
    const own = TIKZ_ONLY.has(cmd) ? 'tikzpicture' : PLOT_ONLY.has(cmd) ? 'axis' : null;
    if (own && pre.loaded.has(pkg)) return { text: `Il comando \\${cmd} funziona solo dentro l'ambiente ${own}.`, fix: `Mettilo tra \\begin{${own}} e \\end{${own}}.` };
    if (BIB_TWINS[cmd] && pre.loaded.has('natbib')) {
      return { text: `Il comando \\${cmd} è di biblatex, ma questo documento usa natbib.`, fix: `Al suo posto scrivi \\${BIB_TWINS[cmd]}.` };
    }
    if (pkg === 'natbib' && pre.packages.has('biblatex')) {
      if (cmd !== 'citep' && cmd !== 'citet') return null;
      return { text: `Il comando \\${cmd} è di natbib, ma questo documento usa biblatex.`, fix: `Al suo posto scrivi \\${cmd === 'citep' ? 'parencite' : 'textcite'}.` };
    }
    const fix = packageFix('\\' + cmd, pkg, d, pre);
    return fix && { text: `Il comando \\${cmd} fa parte del pacchetto ${pkg}, che qui non è ancora caricato.${inside}`, fix };
  }

  const names = [...CORE, ...pre.macros, ...CMD_PKG.keys(), ...commands.map((c) => /^\\([A-Za-z]+)/.exec(c.label)?.[1]).filter(Boolean)];
  const near = similar(cmd, names);
  if (near) {
    const needs = CMD_PKG.get(near);
    return { text: unknown, fix: `Forse volevi scrivere \\${near}.${needs && !pre.loaded.has(needs) ? ` Serve anche ${usePackage(needs)} ${FIXED}.` : ''}` };
  }
  const glued = /^(item|hline|noindent|centering|newline|newpage|quad|cdot|times|bigskip|medskip|smallskip)(\p{L}+)$/u.exec(cmd);
  if (glued) return { text: unknown, fix: `Se volevi \\${glued[1]}, metti uno spazio dopo: \\${glued[1]} ${glued[2]}.` };
  return { text: unknown, fix: `O è scritto male, o manca il pacchetto da cui viene: in quel caso aggiungi il suo \\usepackage{…} ${FIXED}.` };
}

const noClass = () => ({
  text: 'Il file principale non ha \\documentclass, la riga con cui comincia ogni documento.',
  fix: 'Se è un capitolo, imposta come file principale quello che contiene \\documentclass (clic destro sul file); altrimenti aggiungi \\documentclass{article} nella prima riga.',
});
const svg = () => ({ text: 'Le immagini SVG hanno bisogno di Inkscape, un programma esterno che qui non viene usato.', fix: 'Converti l\'immagine in PDF o PNG e inseriscila con \\includegraphics.' });
const minted = () => ({ text: 'Il pacchetto minted ha bisogno di un programma esterno che qui non viene usato.', fix: 'Per il codice usa il pacchetto listings, con \\begin{lstlisting}…\\end{lstlisting}.' });

function undefinedEnvironment(name, d, pre) {
  if (name === 'minted') return minted();
  if (BEAMER_ENVS.has(name) && pre.cls !== 'beamer') return { text: `L'ambiente ${name} esiste solo nelle presentazioni.`, fix: 'Funziona se il documento comincia con \\documentclass{beamer}.' };
  if (name === 'abstract' && /^(book|scrbook)$/.test(pre.cls)) return { text: `Nella classe ${pre.cls} l'ambiente abstract non esiste.`, fix: 'Usa un capitolo senza numero, \\chapter*{Sommario}, oppure la classe report.' };
  const pkg = ENV_PKG.get(name);
  if (pkg) {
    const fix = packageFix(`{${name}}`, pkg, d, pre);
    return fix && { text: `L'ambiente ${name} fa parte del pacchetto ${pkg}, che qui non è ancora caricato.`, fix };
  }
  const title = THEOREMS[name];
  if (title) return { text: `L'ambiente ${name} non esiste finché non lo definisci.`, fix: `Aggiungi \\newtheorem{${name}}{${title}} ${FIXED}.` };
  const text = `LaTeX non conosce l'ambiente ${name}.`;
  const near = similar(name, [...environments.map((e) => e.name), ...ENV_PKG.keys(), ...pre.envs]);
  if (near) return { text, fix: `Forse volevi scrivere ${near}: correggilo sia in \\begin sia in \\end.` };
  return { text, fix: `O è scritto male, o manca il pacchetto da cui viene: in quel caso aggiungi il suo \\usepackage{…} ${FIXED}.` };
}

// ------------------------------------------------------------- formule

const TEXT_ARG = /\\(?:(?:sub)*section|chapter|part|(?:sub)?paragraph|title|author|caption|frametitle|footnote|text\w\w|emph|underline)\*?(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})*)\}$/;

function missingDollar(d) {
  const ctx = contexts(d.raw).find((c) => !/^<(inserted text|to be read again)>$/.test(c.label));
  const general = {
    text: 'C\'è un simbolo da formula nel testo normale, oppure una formula aperta e non chiusa.',
    fix: 'Racchiudi la formula tra due $, per esempio $x^2$, e controlla che ogni $ abbia il suo compagno.',
  };
  if (!ctx) return general;
  const before = ctx.before.trimEnd();
  if (!before) {
    return ctx.label.startsWith('l.')
      ? { text: 'Una riga vuota è arrivata mentre una formula era ancora aperta.', fix: 'Chiudi la formula prima della riga vuota, oppure togli la riga vuota se sta dentro la formula.' }
      : general;
  }
  const end = /\\end\s*\{([^}]+)\}$/.exec(before)?.[1];
  if (end && !MATH_ENVS.has(end.replace('*', ''))) {
    return { text: `Una formula aperta prima di \\end{${end}} non è mai stata chiusa.`, fix: 'Cerca più sopra la formula senza chiusura: manca un $, un \\] o un \\end{equation}.' };
  }
  if (end) return general;
  // _ o ^ appena letto, oppure dentro il titolo o la didascalia che TeX ha appena finito di leggere.
  const title = TEXT_ARG.exec(before)?.[1].replace(/\\(?:label|\w*ref|\w*cite\w*|url|href)\*?\{[^}]*\}|\$[^$]*\$|\\\(.*?\\\)/g, '');
  const char = /(?:^|[^\\])([_^])$/.exec(before)?.[1] || (title && !title.includes('$') && /(?:^|[^\\])([_^])/.exec(title)?.[1]);
  if (char) {
    return {
      text: `Il carattere ${char} funziona solo nelle formule, ma qui è nel testo normale.`,
      fix: char === '_' ? 'Se è testo scrivi \\_ ; se è una formula racchiudila tra due $, per esempio $x_1$.' : 'Se è una formula racchiudila tra due $, per esempio $x^2$; se è testo scrivi \\^{}.',
    };
  }
  const [, cmd, args] = /\\([A-Za-z]+)\s*((?:\{[^{}]*\}?)*)$/.exec(before) || [];
  const env = cmd === 'begin' ? /^\{(\w+)\*?\}/.exec(args)?.[1] : null;
  if (env && MATH_ENVS.has(env)) return { text: `L'ambiente ${env} funziona solo dentro una formula.`, fix: `Mettilo tra \\[ e \\], cioè \\[ \\begin{${env}} … \\end{${env}} \\].` };
  if (MATH_COMMANDS.has(cmd)) return { text: `Il comando \\${cmd} funziona solo nelle formule, ma qui è nel testo normale.`, fix: `Racchiudi la formula tra due $, per esempio ${mathExample(cmd)}.` };
  return general;
}

function mathExample(cmd) {
  if (/^[dt]?frac$/.test(cmd)) return `$\\${cmd}{1}{2}$`;
  if (cmd === 'binom') return '$\\binom{n}{k}$';
  if (/^(sqrt|hat|bar|vec|tilde|d?dot|overline)$/.test(cmd)) return `$\\${cmd}{x}$`;
  if (cmd === 'left' || cmd === 'right') return '$\\left( x \\right)$';
  if (/^(leq?|geq?|neq?|approx|equiv|sim(eq)?|cong|propto|times|div|cdot|pm|mp|(not)?in|(sub|sup)set(eq)?|cup|cap|setminus|land|lor|to|(left|right)arrow|(Left|Right)arrow|mapsto|perp|mid|otimes|oplus)$/.test(cmd)) return `$a \\${cmd} b$`;
  return `$\\${cmd}$`;
}

// ---------------------------------------------------- file che mancano

function missingFile(name, d, pre) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase();
  const base = name.replace(/\.[^.]+$/, '');
  if (ext === 'sty') {
    if (base === 'minted') return minted();
    if (base === 'svg') return svg();
    if (KNOWN_PACKAGES.has(base)) return { text: `Il pacchetto ${base} non è ancora su questo computer.`, fix: 'Collegati a internet e ricompila: i pacchetti che mancano si scaricano da soli.' };
    const near = similar(base, KNOWN_PACKAGES);
    return {
      text: `Non trovo il pacchetto ${base}.`,
      fix: near ? `Forse volevi scrivere \\usepackage{${near}}.` : 'Controlla il nome e la connessione a internet; se è un file tuo, mettilo nella cartella del progetto.',
    };
  }
  if (ext === 'cls') {
    const near = similar(base, words('article report book letter beamer memoir scrartcl scrreprt scrbook standalone IEEEtran elsarticle llncs'));
    return {
      text: `Non trovo la classe ${base}, il tipo di documento indicato in \\documentclass.`,
      fix: near ? `Forse volevi scrivere \\documentclass{${near}}.` : 'Controlla il nome (le più comuni sono article, report e book); se è un modello scaricato, metti il file .cls nella cartella del progetto.',
    };
  }
  const place = 'il percorso parte dalla cartella del file principale';
  if (ext === 'tex') return { text: `Non trovo il file ${name}.`, fix: `Controlla nome e cartella nel pannello dei file: ${place}, per esempio \\input{capitoli/uno}.` };
  // Senza estensione è un'immagine: \input e \include aggiungono .tex.
  if (!ext || /^(png|jpe?g|pdf|eps|bmp)$/.test(ext) || /\\includegraphics/.test(d.raw || '')) {
    const folder = /\\graphicspath/.test(pre.text) ? '' : `: ${place}, per esempio \\includegraphics{immagini/foto}`;
    return { text: `Non trovo l'immagine ${name}.`, fix: `Controlla nome e cartella nel pannello dei file${folder}.` };
  }
  if (ext === 'bib') return missingBib(name);
  return null;
}

const missingBib = (name) => ({ text: `Non trovo il file della bibliografia ${name}.`, fix: 'Controlla che sia nel progetto e che il nome sia scritto uguale, compreso .bib, in \\addbibresource{…}.' });

/** Immagine che c'è ma non si può usare. */
function badImage(name) {
  const ext = /\.([A-Za-z0-9]+)$/.exec(name)?.[1].toLowerCase();
  if (ext === 'svg') return svg();
  if (!ext) return null;
  if (/^(png|jpe?g|pdf)$/.test(ext)) return { text: `Non riesco a leggere l'immagine ${name}: il file manca o è rovinato.`, fix: 'Controlla nome e cartella; se il file c\'è, aprilo con un altro programma e salvalo di nuovo in PNG, JPG o PDF.' };
  return { text: `LaTeX non sa usare le immagini .${ext}.`, fix: 'Converti l\'immagine in PNG, JPG o PDF e cambia il nome in \\includegraphics.' };
}

// ----------------------------------------------------------- caratteri

function missingCharacter(code) {
  const ch = String.fromCodePoint(code);
  const hex = 'U+' + code.toString(16).toUpperCase().padStart(4, '0');
  if (code < 32 || (code >= 0x7f && code < 0xa0) || /[\u00ad\u034f\u061c\u200b-\u200f\u2028-\u202e\u2060-\u206f\ufe00-\ufe0f\ufeff]/.test(ch)) {
    return { text: `Nel testo c'è un carattere invisibile (${hex}), di solito arrivato con un copia e incolla.`, fix: 'Cancella e riscrivi a mano le lettere in quel punto.' };
  }
  if (code >= 0x300 && code <= 0x36f) return { text: 'Una lettera accentata è scritta come lettera più accento separato, e il font non sa unirli.', fix: 'Cancella la lettera accentata e riscrivila dalla tastiera.' };
  const text = `Il font del documento non ha il carattere ${ch} (${hex}), che nel PDF manca.`;
  if (MATH_CHARS[ch]) return { text, fix: `Scrivilo come formula: $${ch === '−' ? '-' : '\\' + MATH_CHARS[ch]}$.` };
  if (/\p{Extended_Pictographic}/u.test(ch)) return { text, fix: 'Toglilo, oppure inserisci il simbolo come immagine.' };
  return { text, fix: 'Sostituiscilo, oppure scegli un font che lo contiene con \\usepackage{fontspec} e \\setmainfont{nome del font}.' };
}

// -------------------------------------------------------------- regole
// [espressione sul messaggio, (corrispondenza, d, preambolo) => spiegazione o null]. Vale la prima che corrisponde.

const Q = '[`\'"‘“]([^`\'"’”]+)[\'"’”]'; // nome tra virgolette di LaTeX: `x' oppure 'x'
const rx = (s, f) => new RegExp(s.replaceAll('%Q', Q), f);

const ERRORS = [
  [/^Undefined control sequence/, (m, d, pre) => undefinedCommand(d, pre)],
  [/^Environment (\S+) undefined/, (m, d, pre) => undefinedEnvironment(m[1], d, pre)],
  [/^Missing \$ inserted/, (m, d) => missingDollar(d)],

  // graffe e ambienti
  [/^Extra \}, or forgotten \$/, () => ({ text: 'In una formula c\'è una } di troppo, oppure la formula non è stata chiusa prima della }.', fix: 'Controlla che ogni { abbia la sua } e che la formula finisca con $.' })],
  [/^Extra \}, or forgotten \\right/, () => ({ text: 'Un \\left non ha il suo \\right prima della }.', fix: 'Aggiungi \\right) , oppure \\right. se non vuoi mostrare la parentesi.' })],
  [/^Extra \}, or forgotten \\endgroup/, () => ({ text: 'Una } non corrisponde a nessuna { aperta.', fix: 'Togli la } di troppo, o aggiungi la { che manca; controlla anche che ogni \\begin abbia il suo \\end.' })],
  [/^Too many \}'s/, () => ({ text: 'C\'è una } in più.', fix: 'Toglila, o aggiungi la { che manca prima. Se vuoi proprio stampare una graffa scrivi \\}.' })],
  [/^Missing \} inserted/, () => ({ text: 'Manca una graffa chiusa }.', fix: 'Controlla che ogni { abbia la sua }, in questa riga e in quelle appena sopra.' })],
  [/^Missing \{ inserted/, () => ({ text: 'LaTeX si aspettava una graffa aperta {.', fix: 'Controlla che il comando in questa riga abbia il suo argomento tra { e }.' })],
  [/^File ended while scanning (?:use of|definition of|text of) \\(\S+?)\s*\.?$/, (m) => {
    if (/^@xverbatim|^@sxverbatim/.test(m[1])) return { text: 'L\'ambiente verbatim non viene mai chiuso.', fix: 'Aggiungi \\end{verbatim} da solo su una riga, scritto esattamente così.' };
    if (isMathEnv(m[1])) return { text: `L'ambiente ${m[1]} non viene mai chiuso.`, fix: `Aggiungi \\end{${m[1]}} dove finisce la formula.` };
    return { text: `Qualcosa che hai aperto${m[1].includes('@') ? '' : ` con \\${m[1]}`} non viene mai chiuso, e LaTeX è arrivato in fondo al file cercando la fine.`, fix: 'Cerca una { senza la sua }. Attento anche ai %: quello che li segue è un commento, compresa una eventuale }. Per stampare il simbolo scrivi \\%.' };
  }],
  [/^Paragraph ended before \\(\S+) was complete/, (m) => {
    if (isMathEnv(m[1])) return { text: `C'è una riga vuota dentro l'ambiente ${m[1]}.`, fix: 'Togli la riga vuota: nelle formule non è permessa.' };
    return { text: `C'è una riga vuota dentro le graffe di ${m[1].includes('@') ? 'un comando' : `\\${m[1]}`}, o manca la } che le chiude.`, fix: 'Aggiungi la } che manca, oppure togli la riga vuota: questi comandi valgono per un solo paragrafo.' };
  }],
  [/^\\begin\{([^}]+)\} on input line (\d+) ended by \\end\{([^}]+)\}/, (m) => (m[3] === 'document'
    ? { text: `L'ambiente ${m[1]}, aperto alla riga ${m[2]}, non viene mai chiuso.`, fix: `Aggiungi \\end{${m[1]}} dove finisce.` }
    : { text: `Alla riga ${m[2]} si apre ${m[1]}, ma qui si chiude ${m[3]}.`, fix: `Se è lo stesso ambiente usa lo stesso nome in \\begin e \\end; altrimenti chiudi prima quello interno con \\end{${m[1]}}.` })],
  [/^\\begin\{document\} ended by \\end\{([^}]+)\}/, (m) => ({ text: `Qui si chiude l'ambiente ${m[1]}, che però non è aperto.`, fix: `Togli \\end{${m[1]}}, o aggiungi \\begin{${m[1]}} dove comincia.` })],
  [/^Argument of \\(\S+)\s+has an extra \}/, (m) => ({ text: `C'è una } al posto di quello che ${m[1].includes('@') ? 'un comando' : `\\${m[1]}`} si aspettava.`, fix: m[1] === 'frac' ? 'Servono due argomenti: \\frac{sopra}{sotto}.' : 'Controlla che il comando abbia tutti i suoi argomenti, ognuno tra { e }.' })],

  // tabelle
  [/^Misplaced alignment tab character &/, () => ({ text: 'Il simbolo & serve a separare le colonne, ma qui non sei in una tabella.', fix: 'Se vuoi stampare una e commerciale scrivi \\&.' })],
  [/^Extra alignment tab/, (m, d) => (/matrix\}/.test(lineBefore(contexts(d.raw)) || '')
    ? { text: 'La matrice ha più di 10 colonne, il massimo previsto.', fix: `Aggiungi \\setcounter{MaxMatrixCols}{20} ${FIXED}.` }
    : { text: 'Questa riga ha più colonne di quelle dichiarate all\'inizio della tabella.', fix: 'Aggiungi le colonne che mancano, per esempio \\begin{tabular}{lll} per tre, oppure togli una &. Controlla anche che la riga sopra finisca con \\\\.' })],
  [/^Misplaced \\noalign/, (m, d) => {
    const cmd = contexts(d.raw).map((c) => c.label).find((l) => /^\\(hline|toprule|midrule|bottomrule|cmidrule|cline|addlinespace|specialrule)$/.test(l));
    return cmd ? { text: `Il comando ${cmd} è nel punto sbagliato: va solo nelle tabelle, all'inizio di una riga.`, fix: `Metti \\\\ alla fine della riga di tabella che sta sopra ${cmd}.` } : null;
  }],
  [/^Misplaced \\omit/, (m, d) => (contexts(d.raw).some((c) => /^\\multi(span|column)$/.test(c.label))
    ? { text: 'Il comando \\multicolumn deve essere la prima cosa nella sua cella.', fix: 'Metti una & prima di \\multicolumn, o togli quello che lo precede nella cella.' } : null)],
  [/^(?:Illegal character in array arg|Illegal pream-token)/, (m, d, pre) => {
    const cols = [...(lineBefore(contexts(d.raw)) || '').matchAll(/\\begin\{(?:tabular|array)\}(?:\[[^\]]*\])?\{((?:[^{}]|\{[^{}]*\})*)\}/g)].at(-1)?.[1].replace(/\{[^{}]*\}/g, '');
    const text = 'Le colonne della tabella sono descritte con una lettera che LaTeX non conosce.';
    if (/X/.test(cols)) return { text: 'Le colonne X funzionano solo nell\'ambiente tabularx.', fix: `Usa \\begin{tabularx}{\\textwidth}{…}${pre.loaded.has('tabularx') ? '' : ` e aggiungi \\usepackage{tabularx} ${FIXED}`}.` };
    if (/S/.test(cols) && !pre.loaded.has('siunitx')) return { text: 'Le colonne S fanno parte del pacchetto siunitx, che qui non è ancora caricato.', fix: addPackage('siunitx') };
    if (/[mb]/.test(cols) && !pre.loaded.has('array')) return { text: 'Le colonne m{…} e b{…} fanno parte del pacchetto array, che qui non è ancora caricato.', fix: addPackage('array') };
    return { text, fix: 'Usa l (sinistra), c (centro), r (destra) o p{3cm} (larghezza fissa), una per colonna: \\begin{tabular}{lcr}.' };
  }],

  // struttura del documento
  [/^Missing \\begin\{document\}/, (m, d, pre) => {
    if (/\.(aux|toc|out|bbl|sty|cls)$/.test(d.file || '')) return null;
    if (pre.cls && !/\\begin\s*\{document\}/.test(pre.text)) return { text: 'Nel file principale manca \\begin{document}.', fix: 'Aggiungilo dopo i pacchetti e prima del testo, e metti \\end{document} in fondo.' };
    return { text: 'C\'è del testo prima di \\begin{document}, dove possono stare solo pacchetti e impostazioni.', fix: 'Sposta il testo dopo \\begin{document}; se non ne hai scritto, cerca un carattere sfuggito in questa riga.' };
  }],
  [/^The font size command \\normalsize is not defined/, (m, d, pre) => (pre.text.trim() && !pre.cls ? noClass() : null)],
  [/^Can be used only in preamble/, (m, d) => {
    const before = lineBefore(contexts(d.raw)) || '';
    if (/\\begin\s*\{document\}\s*$/.test(before)) return { text: 'C\'è un secondo \\begin{document}.', fix: 'Lasciane uno solo, nel file principale: i file inclusi con \\input o \\include non devono averlo.' };
    const cmd = lastCommand(before);
    return {
      text: `${cmd && /^\p{L}+$/u.test(cmd) ? `Il comando \\${cmd}` : 'Questo comando'} può stare solo prima di \\begin{document}.`,
      fix: `Spostalo ${FIXED}.`,
    };
  }],
  [/^Two \\documentclass/, () => ({ text: 'Ci sono due \\documentclass.', fix: 'Lasciane uno solo, nella prima riga del file principale: i file inclusi con \\input o \\include non devono averlo.' })],
  [/^Emergency stop/, (m, d, pre) => {
    if (!/no legal \\end found/.test(d.raw || '')) return null;
    return /\\end\s*\{document\}/.test(pre.text)
      ? { text: 'LaTeX è arrivato in fondo senza mai incontrare \\end{document}.', fix: 'Controlla che più sopra non ci sia qualcosa rimasto aperto che lo nasconde, come un ambiente verbatim, comment o lstlisting.' }
      : { text: 'Manca \\end{document} alla fine del documento.', fix: 'Aggiungilo come ultima riga del file principale.' };
  }],
  [/^There's no line here to end/, () => ({ text: 'Qui \\\\ va a capo, ma non c\'è nessuna riga da interrompere.', fix: 'Togli \\\\ . Per cominciare un paragrafo basta una riga vuota; per lasciare spazio usa \\vspace{1em}.' })],
  [/^No \\title given/, () => ({ text: '\\maketitle stampa il titolo, ma il titolo non c\'è.', fix: 'Aggiungi \\title{Il tuo titolo} prima di \\maketitle.' })],
  [/^\\caption outside float/, () => ({ text: '\\caption funziona solo dentro una figura o una tabella.', fix: 'Mettilo tra \\begin{figure} e \\end{figure}; altrove usa \\captionof{figure}{…} del pacchetto caption.' })],

  // formule
  [/^Double (superscript|subscript)/, (m, d) => {
    const up = m[1] === 'superscript';
    if (up && /'$/.test(lineBefore(contexts(d.raw)) || '')) return { text: 'Un apice \' dopo un esponente conta come un secondo esponente.', fix: 'Scrivi prima l\'apice e poi l\'esponente: $f\'^2$.' };
    return { text: `La stessa lettera ha due ${up ? 'esponenti' : 'pedici'} di fila.`, fix: up ? 'Usa le graffe per dire a chi va il secondo: $a^{2^3}$ oppure ${a^2}^3$.' : 'Usa le graffe per dire a chi va il secondo: $a_{i_j}$ oppure $a_{ij}$.' };
  }],
  [/^Missing \\right\s?\. inserted/, () => ({ text: 'Un \\left non ha il suo \\right.', fix: 'Aggiungi \\right) nella stessa formula, oppure \\right. se non vuoi mostrare la parentesi.' })],
  [/^Extra \\right/, () => ({ text: 'Un \\right non ha il suo \\left.', fix: 'Aggiungi \\left( nella stessa formula, oppure \\left. se non vuoi mostrare la parentesi.' })],
  [/^Missing delimiter/, (m, d) => (/\\(left|right)\s*\}$/.test((lineBefore(contexts(d.raw)) || '').trimEnd())
    ? { text: 'Dopo \\left o \\right la graffa va scritta con la barra.', fix: 'Scrivi \\left\\{ e \\right\\}.' }
    : { text: 'Dopo \\left e \\right ci vuole una parentesi.', fix: 'Scrivi per esempio \\left( … \\right) ; se da un lato non vuoi mostrarla metti un punto, come \\right.' })],
  [/^Display math should end with \$\$/, () => ({ text: 'Dentro una formula già aperta c\'è un $ singolo.', fix: 'Togli il $: tra $$ e $$, o in un ambiente come equation, sei già in una formula.' })],
  [/^Bad math environment delimiter/, () => ({ text: 'I segni che aprono e chiudono le formule non tornano.', fix: 'Ogni \\( vuole il suo \\) e ogni \\[ il suo \\], senza metterne uno dentro l\'altro.' })],
  [/^(\\\S+) allowed only in math mode/, (m) => ({ text: `${m[1].startsWith('\\begin') ? `L'ambiente ${/\{(.+)\}/.exec(m[1])?.[1]}` : `Il comando ${m[1]}`} funziona solo nelle formule.`, fix: m[1].startsWith('\\begin') ? 'Mettilo tra \\[ e \\].' : 'Racchiudi la formula tra due $.' })],
  [/^Erroneous nesting of equation structures/, () => ({ text: 'Un ambiente per formule è dentro un altro, e questi due insieme non vanno.', fix: 'Dentro equation usa aligned al posto di align, oppure togli equation e lascia solo align.' })],
  [/^\\begin\{split\} won't work here/, () => ({ text: 'L\'ambiente split funziona solo dentro una formula come equation.', fix: 'Mettilo tra \\begin{equation} e \\end{equation}, oppure usa align.' })],
  [/^Multiple \\label's: label '([^']+)'/, (m) => ({ text: `Questa equazione ha due \\label, e «${m[1]}» andrebbe perso.`, fix: 'Lasciane uno solo.' })],
  [/^You can't use `macro parameter character #'/, () => ({ text: 'Il simbolo # ha un significato speciale e non si può scrivere così.', fix: 'Per stamparlo scrivi \\#.' })],
  [/^You can't use `\\spacefactor'/, (m, d) => (contexts(d.raw)[0]?.label === '\\@'
    ? { text: 'C\'è un comando interno, con @ nel nome, usato direttamente nel documento.', fix: 'Metti \\makeatletter prima e \\makeatother dopo le righe che lo usano.' } : null)],

  // elenchi e figure
  [/^Something's wrong--perhaps a missing \\item/, (m, d, pre) => {
    const list = /\\begin\{(itemize|enumerate|description)\}\[[^\]]*=/.test(d.raw || '') && !pre.loaded.has('enumitem');
    if (list) return { text: 'Le opzioni dell\'elenco, tra parentesi quadre, hanno bisogno del pacchetto enumitem.', fix: addPackage('enumitem') };
    return { text: 'In un elenco c\'è del testo senza \\item, oppure l\'elenco è vuoto.', fix: 'Comincia ogni voce con \\item; se l\'elenco è vuoto toglilo.' };
  }],
  [/^Lonely \\item/, () => ({ text: '\\item funziona solo dentro un elenco.', fix: 'Metti le voci tra \\begin{itemize} e \\end{itemize}, o enumerate per i numeri.' })],
  [/^Too deeply nested/, () => ({ text: 'Ci sono troppi elenchi uno dentro l\'altro: il massimo è quattro per tipo.', fix: 'Riduci i livelli, e controlla che ogni elenco sia chiuso con il suo \\end.' })],
  [/^Not in outer par mode/, () => ({ text: 'Una figura, una tabella o una nota a margine è dentro qualcosa che non può contenerla, come un riquadro, una minipage o una formula.', fix: 'Spostala fuori; se deve restare lì, togli \\begin{figure} e \\end{figure} e lascia solo l\'immagine.' })],
  [/^Too many unprocessed floats/, () => ({ text: 'Ci sono troppe figure o tabelle in attesa di un posto nella pagina.', fix: 'Aggiungi \\clearpage ogni tanto fra le figure, o un po\' di testo.' })],
  [rx('^Unknown float option %Q'), (m, d, pre) => (m[1] === 'H'
    ? (pre.loaded.has('float') ? null : { text: 'L\'opzione [H], che tiene la figura esattamente qui, fa parte del pacchetto float.', fix: addPackage('float') })
    : { text: `Dopo \\begin{figure} o \\begin{table} c'è un'opzione che non esiste: ${m[1]}.`, fix: 'Usa h (qui), t (in alto), b (in basso) o p (pagina a parte), per esempio [htbp].' })],

  // file e immagini
  [rx('^File %Q not found'), (m, d, pre) => missingFile(m[1], d, pre)],
  [/^can't open path [`'"]([^`'"]+\.bib)[`'"]/, (m) => missingBib(m[1])],
  [/^(?:Unable to load picture or PDF file '([^']+)'|Unknown graphics extension: (\.\w+)|Cannot determine size of graphic in (.+?) \(no BoundingBox\))/, (m) => badImage(m[1] || m[2] || m[3])],
  [/^I can't write on file [`'"]([^`'"]+)/, (m) => ({ text: `LaTeX non riesce a scrivere il file ${m[1].trim()}.`, fix: 'Controlla che non sia aperto in un altro programma e che la cartella non sia di sola lettura, poi ricompila.' })],

  // pacchetti, comandi, misure
  [/^Option clash for package ([^\s.]+)/, (m, d, pre) => {
    const p = m[1];
    const text = `Il pacchetto ${p} viene caricato due volte, con opzioni diverse.`;
    if (pre.packages.get(p)?.length > 1) return { text, fix: `Lascia una sola riga \\usepackage[…]{${p}}, con tutte le opzioni insieme.` };
    if (pre.packages.has(p)) return { text: `Le opzioni di ${p} arrivano tardi: un altro pacchetto, o la classe, lo ha già caricato.`, fix: `Togli le opzioni da \\usepackage{${p}} e aggiungi come prima riga del file principale \\PassOptionsToPackage{opzioni}{${p}}.` };
    return { text, fix: `Cerca le righe che caricano ${p} e lasciane una sola, con tutte le opzioni insieme.` };
  }],
  [/^Command \\(\S+) already defined/, (m, d) => {
    if (/\.(sty|cls)$/.test(d.file || '')) return { text: `Un pacchetto vuole creare \\${m[1]}, che però esiste già.`, fix: 'Di solito sono due pacchetti che si scontrano: prova a togliere quello che non ti serve.' };
    const line = lineBefore(contexts(d.raw)) || '';
    if (/\\new(environment|theorem\*?)\s*\{/.test(line)) return { text: `Il nome ${m[1]} è già usato, da LaTeX, da un pacchetto o da te.`, fix: 'Scegli un altro nome per il tuo ambiente.' };
    return { text: `Il nome ${m[1]} è già usato, da LaTeX, da un pacchetto o da te.`, fix: `Scegli un altro nome.${/\\newcommand/.test(line) ? ' Solo se vuoi davvero sostituirlo, usa \\renewcommand al posto di \\newcommand.' : ''}` };
  }],
  [/^Command \\(\S+) undefined/, (m) => ({ text: `\\renewcommand cambia un comando che esiste, ma \\${m[1]} non c'è ancora.`, fix: 'Usa \\newcommand, o controlla come è scritto il nome.' })],
  [/^Illegal parameter number in definition of \\(\S+?)\.?$/, (m) => (/@|^iterate$/.test(m[1]) ? null
    : { text: `Nella definizione di \\${m[1]} c'è un #1, ma il comando non dichiara abbastanza argomenti.`, fix: `Scrivi quanti sono tra parentesi quadre: \\newcommand{\\${m[1]}}[1]{…}. Per stampare il simbolo scrivi \\#.` })],
  [/^Use of \\(\S+) doesn't match its definition/, (m) => (m[1].includes('@') ? null
    : { text: `Il comando \\${m[1]} non è seguito da quello che si aspetta.`, fix: 'Controlla parentesi e argomenti, confrontandoli con il modo in cui il comando è definito.' })],
  [/^(Missing number, treated as zero|Illegal unit of measure)/, (m, d) => {
    const before = lineBefore(contexts(d.raw)) || '';
    if (/^\s*\[[^\]]*\]$|\\\\\s*\[[^\]]*\]$/.test(before)) return { text: 'Una parentesi quadra subito dopo \\\\ viene letta come una misura.', fix: 'Se è testo scrivi {[} al posto di [ ; se è uno spazio dai una misura, come \\\\[5mm].' };
    return m[1].startsWith('Missing')
      ? { text: 'Qui LaTeX si aspettava un numero o una misura.', fix: 'Controlla i valori in questa riga, per esempio 3cm, 10pt o 0.5\\textwidth.' }
      : { text: 'Una misura è senza unità, o ha un\'unità che non esiste.', fix: 'Scrivi l\'unità subito dopo il numero: 3cm, 5mm, 10pt, 1em o 0.5\\textwidth.' };
  }],
  [/^Dimension too large/, () => ({ text: 'Una misura è più grande di quanto LaTeX possa gestire, più di 5 metri.', fix: 'Controlla i numeri e le unità in questa riga. Nei grafici succede con valori molto grandi: riduci la scala.' })],
  [rx('^No counter %Q defined'), (m) => ({ text: `Il contatore ${m[1]} non esiste.`, fix: `Controlla il nome, o crealo prima con \\newcounter{${m[1]}}.` })],
  [/^TeX capacity exceeded, sorry \[(.+?)=/, (m, d) => {
    const loop = contexts(d.raw).find((c) => c.label.startsWith('\\') && new RegExp(`\\\\${c.label.slice(1).replace(/\W/g, '\\$&')}(?![A-Za-z@])`).test(c.before));
    if (loop && !loop.label.includes('@')) return { text: `Il comando ${loop.label} richiama sé stesso e non finisce mai.`, fix: `Togli ${loop.label} dalla sua stessa definizione, o dai al nuovo comando un altro nome.` };
    if (!/input stack|parameter stack|grouping levels|main memory|save size/.test(m[1])) return null;
    return { text: 'LaTeX ha finito la memoria: quasi sempre un comando richiama sé stesso senza fermarsi.', fix: 'Guarda i comandi che hai definito tu e le ultime modifiche; in un grafico, riduci il numero di punti.' };
  }],
  [/^\\verb ended by end of line/, () => ({ text: '\\verb non viene chiuso sulla stessa riga.', fix: 'Usa lo stesso carattere all\'inizio e alla fine: \\verb|testo|.' })],
  [/^\\verb illegal in/, () => ({ text: '\\verb non può stare dentro un altro comando.', fix: 'Usa \\texttt{…} al suo posto, con la barra davanti ai simboli speciali.' })],
  [/shell-escape/, (m, d) => (/minted/.test(d.message + (d.file || '')) ? minted() : null)],

  // messaggi dei pacchetti
  [rx('^Unknown option %Q\\. Either you misspelled it|^Unknown language %Q'), (m, d, pre) => {
    const lang = m[1] || m[2];
    const near = LANGUAGES[lang.toLowerCase()] || similar(lang, LANGUAGE_NAMES);
    if (near) return { text: `babel non conosce la lingua «${lang}».`, fix: `I nomi delle lingue sono in inglese: scrivi ${near}.` };
    if (m[1] || !LANGUAGE_NAMES.includes(lang)) return { text: `babel non conosce la lingua o l'opzione «${lang}».`, fix: 'Controlla come è scritta: i nomi delle lingue sono in inglese, come italian o english.' };
    return { text: `La lingua ${lang} è usata nel documento ma non è caricata.`, fix: `Aggiungila alle opzioni di babel: \\usepackage[${lang},${/\\usepackage\s*\[([^\]]+)\]\s*\{babel\}/.exec(pre.text)?.[1] || (lang === 'italian' ? 'english' : 'italian')}]{babel}. L'ultima è quella principale.` };
  }],
  [rx('^Unknown option %Q for package %Q'), (m) => ({ text: `Il pacchetto ${m[2]} non ha un'opzione «${m[1]}».`, fix: 'Controlla come è scritta, o toglila dalle parentesi quadre di \\usepackage.' })],
  [/^(?:\[?keyval\]? )?([A-Za-z]+) undefined\.?$/, (m, d) => {
    if (!d.message.includes('keyval')) return null;
    const near = similar(m[1], OPTION_KEYS);
    return { text: `L'opzione «${m[1]}» non esiste.`, fix: near ? `Forse volevi scrivere ${near}.` : 'Controlla come è scritta, tra le parentesi quadre.' };
  }],
  [rx('^Undefined color %Q'), (m, d, pre) => {
    const text = `Il colore «${m[1]}» non è definito.`;
    if (DVIPS_COLORS.has(m[1]) && !/dvipsnames/.test(pre.text)) return { text, fix: `Fa parte dei colori aggiuntivi di xcolor: caricalo con \\usepackage[dvipsnames]{xcolor}, ${FIXED}.` };
    const near = COLORS[m[1].toLowerCase()] || similar(m[1], COLOR_NAMES);
    return { text, fix: near ? `Scrivi ${near}: i nomi dei colori sono in inglese.` : `Definiscilo con \\definecolor{${m[1]}}{RGB}{200,60,40}, o usa un nome come red, blue o gray.` };
  }],
  [/^Giving up on this path\. Did you forget a semicolon/, () => ({ text: 'Nel disegno manca un punto e virgola.', fix: 'Ogni comando di TikZ, come \\draw o \\node, deve finire con ;' })],
  [/^I do not know the key '\/(tikz|pgfplots|pgf)\/([^']+)'/, (m) => ({ text: `L'opzione «${m[2]}» del disegno non esiste.`, fix: 'Controlla come è scritta; alcune opzioni hanno bisogno di una libreria, caricata con \\usetikzlibrary{…}.' })],
  [/^No shape named [`']([^`']+)' is known/, (m) => ({ text: `Nel disegno non c'è nessun nodo chiamato «${m[1]}».`, fix: `Controlla il nome, o crealo prima: \\node (${m[1]}) at (0,0) {testo};` })],
  [/^I did not find the tikz library '([^']+)'/, (m) => ({ text: `La libreria di TikZ «${m[1]}» non esiste.`, fix: 'Controlla il nome in \\usetikzlibrary{…}.' })],
  [/^Couldn't load requested language/, () => ({ text: 'listings non conosce il linguaggio indicato in language=….', fix: 'Controlla il nome (per esempio Python, Java, C++, SQL), o togli l\'opzione language.' })],
  [/^inputenc is not designed for xetex/, () => ({ text: 'Qui i file sono sempre letti in UTF-8, e questa opzione di inputenc ne chiede un\'altra.', fix: 'Togli la riga \\usepackage[…]{inputenc}: non serve.' })],
  [/^The font "([^"]+)" cannot be found/, (m) => ({ text: `Il font «${m[1]}» non è installato su questo computer.`, fix: 'Controlla il nome esatto tra i font installati, oppure scegline un altro.' })],
  [/not loadable: Metric \(TFM\) file or installed font not found/, () => ({ text: 'Manca un font usato dal documento.', fix: 'Se hai scelto tu il font controlla il nome; altrimenti collegati a internet e ricompila: i font che mancano si scaricano da soli.' })],

  // programmi della bibliografia
  [/^program not found$/, (m, d, pre) => (USES_BIBTEX.test(pre.text) ? null : { text: 'Per la bibliografia di biblatex serve Biber, un programma a parte che non è installato.', fix: 'Installa Biber, oppure carica il pacchetto con \\usepackage[backend=bibtex]{biblatex}, che non ne ha bisogno.' })],
  [/^the external tool exited with error code|control file version|biber .* and biblatex .* versions are incompatible/i, (m, d, pre) => {
    if (USES_BIBTEX.test(pre.text) || (/^the/i.test(m[0]) && !pre.loaded.has('biblatex'))) return null;
    return { text: 'Biber, il programma che prepara la bibliografia, si è fermato con un errore.', fix: 'Controlla virgole e graffe nel file .bib. Se è a posto, può essere una versione di Biber che non va d\'accordo con biblatex: prova \\usepackage[backend=bibtex]{biblatex}.' };
  }],
];

const USES_BIBTEX = /backend\s*=\s*bibtex/;
const isMathEnv = (name) => MATH_ENVS.has(name.replace(/\*$/, ''));

const RERUN = {
  text: 'Numeri, indice o riferimenti sono cambiati durante la compilazione.',
  fix: 'Di solito basta ricompilare. Se l\'avviso resta, usa «Ricompila da zero» nel menu accanto a Compila.',
};
const UNDEFINED_REF = 'Controlla che i nomi in \\ref e \\label, e le chiavi in \\cite e nel file .bib, siano uguali.';
const SHAPES = { it: 'corsivo', sl: 'inclinato', sc: 'maiuscoletto', scit: 'maiuscoletto corsivo' };

const WARNINGS = [
  [rx('^Reference %Q on page \\S+ undefined'), (m) => ({ text: `Nel documento non c'è nessun \\label{${m[1]}}: nel PDF al posto del numero compare ??.`, fix: 'Controlla che il nome sia uguale in \\label e nel riferimento. Se l\'hai appena aggiunto, ricompila.' })],
  [rx('^Citation %Q (?:on page \\S+ )?undefined'), (m) => ({ text: `La citazione «${m[1]}» non è nella bibliografia.`, fix: 'Controlla che la chiave sia uguale a quella nel file .bib. Se l\'hai appena aggiunta, ricompila.' })],
  [rx('^Label %Q multiply defined'), (m) => ({ text: `L'etichetta «${m[1]}» è usata due volte, quindi i riferimenti possono portare nel punto sbagliato.`, fix: `Cerca \\label{${m[1]}} e cambia il nome di una delle due.` })],
  [/^There were multiply-defined labels/, () => ({ text: 'Alcune etichette sono usate più di una volta.', fix: 'Dai un nome diverso a ogni \\label.' })],
  [/^There were undefined (?:references|citations)/, () => ({ text: 'Alcuni riferimenti o citazioni non sono stati trovati.', fix: UNDEFINED_REF })],
  [/\(re\)run (?:Biber|BibTeX)/i, () => ({ text: 'La bibliografia non è ancora aggiornata.', fix: 'Se in questo elenco c\'è un errore sulla bibliografia, comincia da quello; altrimenti usa «Ricompila da zero» nel menu accanto a Compila.' })],
  [/\brerun\b|may have changed|Table widths have changed/i, () => RERUN],
  [/^File '.*\.bbl' is wrong format version/, () => ({ text: 'La bibliografia già preparata viene da una versione diversa di biblatex.', fix: 'Usa «Ricompila da zero» nel menu accanto a Compila; se nel progetto c\'è un file .bbl, toglilo.' })],
  [/^Empty (?:bibliography|`thebibliography')/, () => ({ text: 'La bibliografia è vuota.', fix: 'Compaiono solo le opere citate con \\cite{chiave}, o tutte con \\nocite{*}. Se ne hai già citate, guarda gli altri avvisi sulla bibliografia.' })],
  [/^errors were issued by BibTeX/, () => ({ text: 'BibTeX ha trovato dei problemi nella bibliografia.', fix: 'Controlla che il file .bib esista con il nome scritto in \\bibliography{…}, e che nelle voci ci siano tutte le virgole e le graffe.' })],
  [/^did not produce ".*\.xdv"/, () => ({ text: 'Il documento è vuoto, quindi non c\'è nessuna pagina da mostrare.', fix: 'Scrivi qualcosa tra \\begin{document} e \\end{document}, e controlla i nomi dei file in \\include.' })],

  // righe e pagine troppo piene o vuote
  [/^Overfull \\hbox \(([\d.]+)pt too wide\)(.*)/, (m) => {
    const text = `${/in paragraph/.test(m[2]) ? 'Una riga sporge' : 'Qualcosa sporge'} a destra di ${points(m[1])}.`;
    if (parseFloat(m[1]) < 2) return { text, fix: 'Non si nota: puoi ignorarlo.' };
    if (/in alignment/.test(m[2])) return { text: `Una tabella o una formula sporge a destra di ${points(m[1])}.`, fix: 'Stringi le colonne: p{4cm} manda il testo a capo, e \\small rimpicciolisce i caratteri.' };
    return { text, fix: 'Riformula la frase, o indica dove spezzare una parola lunga con \\- . Se è un\'immagine o una tabella, falla larga al massimo \\textwidth.' };
  }],
  [/^Underfull \\hbox/, () => ({ text: 'Una riga ha poco testo, e gli spazi fra le parole sono molto larghi.', fix: 'Spesso è un \\\\ di troppo prima di una riga vuota: toglilo. Se la pagina ti sembra a posto, ignoralo.' })],
  [/^Overfull \\vbox \(([\d.]+)pt too high\)(.*)/, (m) => {
    const page = /\\output is active/.test(m[2]);
    const text = `Il contenuto di ${page ? 'una pagina' : 'un riquadro'} è più alto dello spazio di ${points(m[1])}.`;
    if (parseFloat(m[1]) < 2) return { text, fix: 'Non si nota: puoi ignorarlo.' };
    return { text, fix: page ? 'Cerca un\'immagine o una tabella troppo alta e riducila, per esempio con height=0.8\\textheight.' : 'Riduci il contenuto o dai più altezza al riquadro.' };
  }],
  [/^Underfull \\vbox(.*)/, (m) => (/\\output is active/.test(m[1])
    ? { text: 'Una pagina ha poco contenuto, e gli spazi verticali sono stati allargati.', fix: 'Se la pagina ti sembra a posto ignoralo; per lasciare lo spazio in fondo aggiungi \\raggedbottom prima di \\begin{document}.' }
    : { text: 'Un riquadro ha poco contenuto, e gli spazi verticali sono stati allargati.', fix: 'Se il risultato ti sembra a posto, ignoralo.' })],

  // font e caratteri
  [/^Font shape `[^/']+\/([^/']+)\/([^/']+)\/([^']+)' undefined(?: using `[^/']+\/([^/']+)\/)?/, (m) => {
    if (m[4] && m[4] !== m[1]) return { text: `Il font «${m[1]}» non è disponibile, e al suo posto ne è stato usato un altro.`, fix: 'Controlla il nome in \\fontfamily; se il risultato ti va bene, ignoralo.' };
    const style = [/^b/.test(m[2]) ? 'grassetto' : '', SHAPES[m[3]] || ''].filter(Boolean).join(' ');
    return { text: `Il font non ha ${style ? `la variante ${style}` : 'una delle varianti richieste'}, e ne è stata usata una simile.`, fix: 'Se il risultato ti va bene ignoralo; altrimenti non combinare quegli stili, o scegli un altro font.' };
  }],
  [/^Font shape `[^']+' in size <([\d.]+)> not available|^Size substitutions with differences/, () => ({ text: 'Il font non esiste nella grandezza richiesta, ed è stata usata quella più vicina.', fix: 'La differenza di solito non si nota: puoi ignorarlo.' })],
  [/^Some font shapes were not available/, () => ({ text: 'Alcune varianti del font non esistono, e ne sono state usate di simili.', fix: 'Se il PDF ti sembra a posto, ignoralo.' })],
  [/^Missing character: There is no .*?\(?U\+([0-9A-F]{4,6})\)? in font (?!nullfont)/i, (m) => missingCharacter(parseInt(m[1], 16))],
  [/^could not represent character ".*" \(0x([0-9a-f]+)\) in font "(?!nullfont)/i, (m) => missingCharacter(parseInt(m[1], 16))],
  [/^inputenc package ignored with utf8 based engines/, () => ({ text: 'Qui i file sono sempre letti in UTF-8, quindi inputenc non serve.', fix: 'Puoi togliere la riga \\usepackage[utf8]{inputenc}, o ignorare l\'avviso.' })],
  [/^accessing absolute path/, () => ({ text: 'Il documento usa un file di questo computer fuori dal progetto, di solito un font installato.', fix: 'Qui va tutto bene; su un altro computer potrebbe mancare.' })],

  // figure e note
  [/^`!?h' float specifier changed to `!?ht'/, () => ({ text: 'Una figura o tabella non stava nel punto indicato, e LaTeX può spostarla in cima a una pagina.', fix: 'Puoi ignorarlo. Per dargli più scelta usa [htbp]; per tenerla ferma usa [H] con \\usepackage{float}.' })],
  [/^Float too large for page by ([\d.]+)pt/, (m) => ({ text: `Una figura o tabella è più alta della pagina di ${points(m[1])}.`, fix: 'Riducila, per esempio con \\includegraphics[height=0.8\\textheight]{…}.' })],
  [/^Marginpar on page (\S+) moved/, (m) => ({ text: `Una nota a margine a pagina ${m[1]} è stata spostata più in basso, perché due note si toccavano.`, fix: 'Se la posizione ti va bene ignoralo; altrimenti accorcia le note o allontanale.' })],
  [rx('^File %Q not found'), (m, d, pre) => missingFile(m[1], d, pre)],

  // pacchetti e classi
  [/^Token not allowed in a PDF string.*?removing `([^']+)'/, (m) => ({ text: `Nei segnalibri del PDF non possono comparire formule o comandi, quindi qui è stato tolto ${m[1] === 'math shift' ? 'un $' : m[1]}.`, fix: 'Puoi ignorarlo, o scrivere nel titolo \\texorpdfstring{$\\alpha$}{alfa}: la prima parte va nella pagina, la seconda nei segnalibri.' })],
  [/^Token not allowed in a PDF string/, () => ({ text: 'Nei segnalibri del PDF non possono comparire formule o comandi.', fix: 'Puoi ignorarlo, o usare nel titolo \\texorpdfstring{formula}{testo semplice}.' })],
  [/^Difference \(\d+\) between bookmark levels is greater than one/, () => ({ text: 'Un titolo salta un livello, per esempio da \\section direttamente a \\subsubsection.', fix: 'Usa il livello intermedio, come \\subsection, oppure ignoralo.' })],
  [/^Unused global option\(s\):\s*\[([^\]]+)\]/, (m) => ({ text: `Nessuno usa l'opzione «${m[1]}» di \\documentclass.`, fix: 'Controlla come è scritta, o toglila.' })],
  [/^No \\author given/, () => ({ text: '\\maketitle stampa anche l\'autore, ma l\'autore non c\'è.', fix: 'Aggiungi \\author{Nome Cognome} prima di \\maketitle, oppure \\author{} per lasciarlo vuoto.' })],
  [/^\\headheight is too small.*?at least ([\d.]+pt)/, (m) => ({ text: 'L\'intestazione è più alta dello spazio riservato in cima alla pagina.', fix: `Aggiungi \\setlength{\\headheight}{${m[1]}} ${FIXED}.` })],
  [/'csquotes' missing/, () => ({ text: 'biblatex consiglia il pacchetto csquotes, che sceglie le virgolette giuste per la lingua.', fix: addPackage('csquotes') })],
];

/**
 * @param {{ severity: string, file: ?string, line: ?number, message: string, raw: ?string }} d come da logparser.js
 * @param {{ preamble?: string }} [o] testo del file principale
 * @returns {{ text: string, fix: string } | null} che cosa è successo e che cosa fare
 */
export function explainDiagnostic(d, { preamble = '', stopped = false } = {}) {
  if (!d?.message) return null;
  // Via i prefissi: "! ", "LaTeX Error: ", "Package babel Error: ", "[hyperref] ".
  const message = String(d.message).trim()
    .replace(/^[!\s]+/, '')
    .replace(/^(?:LaTeX(?: \w+)?|(?:Package|Class) \S+) (?:Error|Warning):\s*/, '')
    .replace(/^\[[\w-]+\] /, '');
  // Se la compilazione si è fermata a un errore, anche citazioni e riferimenti giusti risultano mancanti.
  if (stopped && /^(?:(?:Reference|Citation) .* undefined|There were undefined )/.test(message)) {
    return { text: 'La compilazione si è fermata a un errore, quindi questo avviso può essere falso.', fix: 'Correggi l\'errore, ricompila e guarda se resta.' };
  }
  // Gli avvisi possono essere segnati come errori o informazioni da chi li ordina: contano le parole.
  for (const [re, explain] of [...ERRORS, ...WARNINGS]) {
    const m = re.exec(message);
    if (m) return explain(m, d, readPreamble(preamble));
  }
  return null;
}
