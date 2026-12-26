'use strict';
// biber: il programma esterno che Tectonic chiama per le bibliografie di biblatex.
// Qui si capisce se manca (o se è della versione sbagliata) e quale servirebbe. L'app non lo scarica.

/** biblatex 3.x -> biber, dalla «Compatibility Matrix» del manuale di biber. */
const BIBER_FOR_3X = [
  '2.1', '2.2', '2.3', '2.4', '2.5', '2.6', '2.6', '2.7', '2.8', '2.9', '2.10', '2.11', '2.12',
  '2.13', '2.14', '2.15', '2.16', '2.17', '2.18', '2.19', '2.20', '2.21', '2.22', '2.24',
];

/** Versione del control file (.bcf) -> biber. La 3.11 vale per tutti dal 2.20 in poi. */
const BIBER_FOR_BCF = { '3.8': '2.17', '3.9': '2.18', '3.10': '2.19', '3.11': '2.22' };

/** Versione di biber per quella di biblatex («3.17», «3.18b»); null se non la conosciamo. */
function biberVersionFor(biblatexVersion) {
  const m = /^v?3\.(\d+)[a-z]?$/.exec(String(biblatexVersion || '').trim());
  return (m && BIBER_FOR_3X[Number(m[1])]) || null;
}

/**
 * La compilazione è fallita per biber? Guarda i messaggi di una sola esecuzione di Tectonic.
 * - manca: «error: program not found» (Windows) o «error: No such file or directory (os error 2)»;
 *   quando manca invece il .bib Tectonic scrive «error: can't open path …», che qui non conta;
 * - versione sbagliata: «Found biblatex control file version 3.8, expected version 3.9», scritto da biber.
 * version è null se biblatex è di una versione che non conosciamo.
 */
function needsBiber({ stderr, log } = {}) {
  const err = String(stderr || '');
  const pkg = /^Package: biblatex \S+ v(\S+)/m.exec(String(log || ''));
  const bad = /Found biblatex control file version (\S+), expected version \S+/.exec(err);
  if (bad) {
    const used = /biblatex \(([^)\s]+)\) versions are incompatible/.exec(err) || pkg;
    return { reason: 'mismatch', version: used ? biberVersionFor(used[1]) : BIBER_FOR_BCF[bad[1]] || null };
  }
  // 193: il file c'è ma non è un programma per questo Windows
  if (pkg && /^error: (?:program not found|(?!can't ).*\(os error (?:2|193)\))\s*$/m.test(err)) {
    return { reason: 'missing', version: biberVersionFor(pkg[1]) };
  }
  return null;
}

module.exports = { biberVersionFor, needsBiber };
