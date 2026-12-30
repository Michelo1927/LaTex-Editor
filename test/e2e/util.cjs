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
        showTour: false, // coprirebbe la finestra: lo accendono gli scenari del giro guidato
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
  return componiPdf(`BT /F1 24 Tf 40 700 Td (${t}) Tj ET`, '');
}

/**
 * PDF di una pagina (600 x 800) con la stessa immagine arancione (255,128,0) in tutti i modi che
 * contano per il PDF scuro. Coordinate PDF, origine in basso a sinistra.
 */
function pdfConImmagini() {
  const img = (m) => `q ${m} cm /Im1 Do Q`;
  const modulo = img('100 0 0 80 50 350');
  return componiPdf([
    'BT /F1 24 Tf 40 750 Td (con immagini) Tj ET',
    img('100 0 0 80 50 650'), // normale
    ...[50, 150, 250, 350].map((x) => img(`60 0 0 60 ${x} 500`)), // ripetuta: pdf.js le raggruppa
    'q /GS1 gs /Fm1 Do Q', // dentro un gruppo di trasparenza (metà opacità)
    img('60 60 -60 60 300 330'), // ruotata di 45 gradi
    'q 50 200 40 40 re W n 200 0 0 100 50 200 cm /Im1 Do Q', // ritagliata
    'q 50 0 0 50 300 200 cm /Ma1 Do Q', // maschera nera a un colore: conta come testo
  ].join('\n'), '/XObject << /Im1 6 0 R /Fm1 7 0 R /Ma1 8 0 R >> /ExtGState << /GS1 << /ca 0.5 >> >>', [
    flussoPdf('/Type /XObject /Subtype /Image /Width 2 /Height 2 /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /ASCIIHexDecode', 'FF8000'.repeat(4) + '>'),
    flussoPdf('/Type /XObject /Subtype /Form /BBox [0 0 600 800] /Group << /S /Transparency /I true >> /Resources << /XObject << /Im1 6 0 R >> >>', modulo),
    flussoPdf('/Type /XObject /Subtype /Image /ImageMask true /Width 8 /Height 8 /BitsPerComponent 1 /Filter /ASCIIHexDecode', '00'.repeat(8) + '>'),
  ], [600, 800]);
}

/** PDF di n pagine: su ognuna «testo, pagina k». */
function pdfPagine(testo, n) {
  const corpo = (k) => flussoPdf('', `BT /F1 24 Tf 40 700 Td (${testo}, pagina ${k}) Tj ET`);
  const pagina = (contenuto) => `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents ${contenuto} 0 R /Resources << /Font << /F1 3 0 R >> >> >>`;
  const numeri = Array.from({ length: n }, (_, i) => i);
  return scriviPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    `<< /Type /Pages /Kids [${numeri.map((i) => `${4 + 2 * i} 0 R`).join(' ')}] /Count ${n} >>`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...numeri.flatMap((i) => [pagina(5 + 2 * i), corpo(i + 1)]),
  ]);
}

const flussoPdf = (diz, dati) => `<< ${diz} /Length ${Buffer.byteLength(dati, 'latin1')} >>\nstream\n${dati}\nendstream`;

function componiPdf(flusso, risorse, altri = [], [w, h] = [595, 842]) {
  return scriviPdf([
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${w} ${h}] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> ${risorse} >> >>`,
    flussoPdf('', flusso),
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
    ...altri,
  ]);
}

function scriviPdf(oggetti) {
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

module.exports = { doc, creaContesto, pdfMinimo, pdfConImmagini, pdfPagine };
