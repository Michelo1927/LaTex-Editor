// Incolla un'immagine dagli appunti: regole su dove salvarla e come includerla.
// Niente DOM: si può importare dai test di node.

const IMAGE_DIRS = ['immagini', 'images', 'img', 'imgs', 'figure', 'figures', 'figs', 'fig', 'pictures', 'grafici'];

/** Cartella delle immagini: una già presente nella radice del progetto, altrimenti "immagini". */
export function imageFolder(tree) {
  const dirs = new Map();
  for (const n of tree || []) if (n && n.type === 'dir') dirs.set(String(n.name || n.path).toLowerCase(), n.path);
  for (const d of IMAGE_DIRS) if (dirs.has(d)) return dirs.get(d);
  return 'immagini';
}

/** Nome proposto per un'immagine incollata, es. immagine-20261215-170512. */
export function defaultImageName(date = new Date()) {
  const p = (n) => String(n).padStart(2, '0');
  return `immagine-${date.getFullYear()}${p(date.getMonth() + 1)}${p(date.getDate())}-${p(date.getHours())}${p(date.getMinutes())}${p(date.getSeconds())}`;
}

/** Estensione per il tipo MIME, se LaTeX la legge così com'è (altrimenti va convertita in png). */
export function imageExt(type) {
  if (type === 'image/png') return 'png';
  if (type === 'image/jpeg') return 'jpg';
  return null;
}

/**
 * Percorso da scrivere in \includegraphics: LaTeX lo risolve dalla cartella del file
 * principale, non da quella del file che si sta modificando.
 */
export function pathFromMain(mainFile, rel) {
  const from = String(mainFile || '').split('/').slice(0, -1);
  const to = String(rel).split('/');
  let i = 0;
  while (i < from.length && i < to.length - 1 && from[i] === to[i]) i++;
  return [...from.slice(i).map(() => '..'), ...to.slice(i)].join('/');
}

/** Il cursore (fine di textBefore) è dentro un ambiente figure non ancora chiuso? */
export function insideFigure(textBefore) {
  const src = textBefore.replace(/(?<!\\)%[^\n]*/g, '');
  const open = src.search(/\\begin\s*\{(?:figure|wrapfigure|subfigure)\*?\}(?![\s\S]*\\begin\s*\{(?:figure|wrapfigure|subfigure)\*?\})/);
  if (open < 0) return false;
  return !/\\end\s*\{(?:figure|wrapfigure|subfigure)\*?\}/.test(src.slice(open));
}

/** Il preambolo carica graphicx (o un pacchetto che lo include)? */
export function loadsGraphicx(mainSource) {
  return /\\(?:usepackage|RequirePackage)\s*(?:\[[^\]]*\])?\s*\{[^}]*\b(?:graphicx|graphics|tikz|pgf|beamer)\b/.test(mainSource || '')
    || /\\documentclass\s*(?:\[[^\]]*\])?\s*\{beamer\}/.test(mainSource || '');
}
