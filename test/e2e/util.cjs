'use strict';
// Funzioni comuni a run.mjs e harness.cjs (niente dipendenze da Electron).
const fs = require('fs');
const path = require('path');

/** Documento LaTeX minimo con il corpo dato (il corpo è sulla terza riga). */
const doc = (corpo) => `\\documentclass{article}\n\\begin{document}\n${corpo}\n\\end{document}\n`;

/** Percorsi e file di uno scenario dentro la sua cartella temporanea. */
function creaContesto(work) {
  const dir = (...p) => path.join(work, ...p);
  return {
    work,
    dir,
    /** Crea un progetto con i file dati e ne restituisce la cartella. */
    progetto(nome, files) {
      const d = dir(nome);
      fs.mkdirSync(d, { recursive: true });
      for (const [f, c] of Object.entries(files)) fs.writeFileSync(path.join(d, f), c);
      return d;
    },
    impostazioni(extra) {
      fs.writeFileSync(dir('ud', 'settings.json'), JSON.stringify({
        autoCompile: false,
        autoUpdate: false,
        spellcheck: false,
        windowBounds: { x: 60, y: 60, width: 1200, height: 800 },
        ...extra,
      }));
    },
    leggi: (...p) => fs.readFileSync(dir(...p), 'utf8'),
    byte: (...p) => fs.readFileSync(dir(...p)),
    scrivifile: (rel, contenuto) => fs.writeFileSync(dir(rel), contenuto),
    esiste: (...p) => fs.existsSync(dir(...p)),
  };
}

/** PDF valido di una pagina che contiene solo il testo dato. */
function pdfMinimo(testo) {
  const t = String(testo).replace(/[\\()]/g, '\\$&');
  const flusso = `BT /F1 24 Tf 40 700 Td (${t}) Tj ET`;
  const oggetti = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${Buffer.byteLength(flusso, 'latin1')} >>\nstream\n${flusso}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let pdf = '%PDF-1.4\n';
  const posizioni = oggetti.map((o, i) => {
    const p = Buffer.byteLength(pdf, 'latin1');
    pdf += `${i + 1} 0 obj\n${o}\nendobj\n`;
    return p;
  });
  const xref = Buffer.byteLength(pdf, 'latin1');
  pdf += `xref\n0 ${oggetti.length + 1}\n0000000000 65535 f \n`;
  pdf += posizioni.map((p) => String(p).padStart(10, '0') + ' 00000 n \n').join('');
  pdf += `trailer\n<< /Size ${oggetti.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(pdf, 'latin1');
}

module.exports = { doc, creaContesto, pdfMinimo };
