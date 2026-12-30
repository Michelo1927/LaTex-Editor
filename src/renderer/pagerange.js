// Scelta delle pagine da scaricare («1-3, 5, 8-»). Funzioni pure, si testano con node.

/**
 * Pagine scritte dall'utente, in ordine e senza doppioni: { pages } oppure { error } da mostrare.
 * «8-» arriva all'ultima pagina, «-4» parte dalla prima; total è il numero di pagine del PDF.
 */
export function parsePages(text, total) {
  const parts = String(text ?? '')
    .replace(/[‐-―−]/g, '-') // trattini tipografici, da testo incollato
    .replace(/\s*-\s*/g, '-')
    .split(/[\s,;]+/)
    .filter(Boolean);
  if (!parts.length) return { error: 'Scrivi quali pagine vuoi, per esempio 1-3, 5.' };
  const pages = new Set();
  for (const part of parts) {
    const m = /^(\d*)(-?)(\d*)$/.exec(part);
    if (!m || (!m[1] && !m[3])) return { error: `Non capisco «${part}». Scrivi per esempio 1-3, 5.` };
    const from = m[1] ? Number(m[1]) : 1;
    const to = m[3] ? Number(m[3]) : m[2] ? Math.max(from, total) : from;
    const missing = [from, to].find((n) => n < 1 || n > total);
    if (missing !== undefined) return { error: `La pagina ${missing} non c'è: il PDF va da 1 a ${total}.` };
    for (let n = Math.min(from, to); n <= Math.max(from, to); n++) pages.add(n);
  }
  return { pages: [...pages].sort((a, b) => a - b) };
}

/** [1, 2, 3, 5] → «1-3, 5» (pagine già in ordine). */
export function formatPages(pages) {
  const runs = [];
  for (const n of pages) {
    const last = runs.at(-1);
    if (last && n === last[1] + 1) last[1] = n;
    else runs.push([n, n]);
  }
  return runs.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(', ');
}
