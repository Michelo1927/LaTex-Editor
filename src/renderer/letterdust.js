// «Polvere di lettere»: alla prima comparsa del PDF una copia delle lettere visibili nell'editor
// vola sopra il divisorio e va a posarsi dove la pagina ha dell'inchiostro. È solo un disegno
// sopra la finestra: non tocca né il testo né il PDF e lascia passare mouse e tastiera.

const FLY_MS = 1150;
const FLIGHT = 0.65; // parte della durata che ogni lettera passa in volo; il resto è il suo ritardo
const INK_DELAY = 0.68; // quando la pagina vera comincia ad affiorare sotto le lettere
const INK_MS = 330;
const MAX_LETTERS = 700;
const INK_STEP = 3; // px dello schermo per punto campionato
const INK_LEVEL = 24; // quanto un punto deve essere più scuro del bianco

const ease = (t) => (t < 0.5 ? 2 * t * t : 1 - (2 - 2 * t) ** 2 / 2);
const bezier = (a, c, b, t) => (1 - t) * (1 - t) * a + 2 * (1 - t) * t * c + t * t * b;

/** Punti [x, y] di un'immagine RGBA che non sono carta bianca. */
export function inkPoints(data, width, height) {
  const out = [];
  for (let y = 0, i = 0; y < height; y++) {
    for (let x = 0; x < width; x++, i += 4) {
      if (data[i + 3] && 255 - Math.min(data[i], data[i + 1], data[i + 2]) > INK_LEVEL) out.push([x, y]);
    }
  }
  return out;
}

/** Dov'è una lettera { x0, y0, x1, y1, lift, delay } al tempo t (0-1); null se non è in volo. */
export function letterAt(p, t) {
  const u = (t - p.delay) / FLIGHT;
  if (u <= 0 || u >= 1) return null;
  const e = ease(u);
  return {
    x: bezier(p.x0, (p.x0 + p.x1) / 2, p.x1, e),
    y: bezier(p.y0, Math.min(p.y0, p.y1) - p.lift, p.y1, e),
    alpha: u > 0.85 ? (1 - u) / 0.15 : 1,
  };
}

const pick = (list) => list[Math.floor(Math.random() * list.length)];
const intersect = (a, b) => {
  const r = { left: Math.max(a.left, b.left), top: Math.max(a.top, b.top), right: Math.min(a.right, b.right), bottom: Math.min(a.bottom, b.bottom) };
  return r.right > r.left && r.bottom > r.top ? r : null;
};

/** Lettere prese a caso fra quelle visibili nell'editor, con posizione e colore. */
function editorLetters(view, max) {
  const box = view.scrollDOM.getBoundingClientRect();
  const nodes = [];
  let total = 0;
  for (const line of view.contentDOM.querySelectorAll('.cm-line')) {
    if (!intersect(line.getBoundingClientRect(), box)) continue;
    const walk = document.createTreeWalker(line, NodeFilter.SHOW_TEXT);
    while (walk.nextNode()) {
      const node = walk.currentNode;
      if (!node.length) continue;
      nodes.push({ node, end: (total += node.length), color: null });
    }
  }
  const out = [];
  const range = document.createRange();
  for (let tries = Math.min(max * 3, total * 2); tries > 0 && out.length < max; tries--) {
    const at = Math.floor(Math.random() * total);
    let lo = 0;
    for (let hi = nodes.length - 1; lo < hi;) {
      const mid = (lo + hi) >> 1;
      if (nodes[mid].end > at) hi = mid; else lo = mid + 1;
    }
    const n = nodes[lo];
    const i = at - (n.end - n.node.length);
    const char = n.node.data[i];
    if (!/[\p{L}\p{N}\\{}$]/u.test(char)) continue; // niente righe decorative dei commenti (%=====)
    range.setStart(n.node, i);
    range.setEnd(n.node, i + 1);
    const r = range.getBoundingClientRect();
    if (!r.width || r.left < box.left || r.right > box.right || r.top < box.top || r.bottom > box.bottom) continue;
    n.color ||= getComputedStyle(n.node.parentElement).color;
    out.push({ char, color: n.color, x0: r.left, y0: r.top + r.height * 0.75 });
  }
  return out;
}

/** Punti dello schermo con dell'inchiostro, nella parte visibile delle pagine. */
function pageInk(canvases, box) {
  const out = [];
  for (const canvas of canvases) {
    const r = canvas.getBoundingClientRect();
    const seen = intersect(r, box);
    if (!seen) continue;
    const w = Math.max(1, Math.round((seen.right - seen.left) / INK_STEP));
    const h = Math.max(1, Math.round((seen.bottom - seen.top) / INK_STEP));
    const small = document.createElement('canvas');
    small.width = w;
    small.height = h;
    const ctx = small.getContext('2d', { willReadFrequently: true });
    const kx = canvas.width / r.width;
    const ky = canvas.height / r.height;
    ctx.drawImage(canvas, (seen.left - r.left) * kx, (seen.top - r.top) * ky,
      (seen.right - seen.left) * kx, (seen.bottom - seen.top) * ky, 0, 0, w, h);
    for (const [x, y] of inkPoints(ctx.getImageData(0, 0, w, h).data, w, h)) {
      out.push([seen.left + x * INK_STEP, seen.top + (y + 1) * INK_STEP]);
    }
  }
  return out;
}

/**
 * Fa partire l'animazione. Restituisce la funzione che la conclude subito, mostrando la pagina.
 * @param {EditorView} o.view editor da cui partono le lettere
 * @param {HTMLElement} o.container riquadro del PDF
 * @param {HTMLCanvasElement[]} o.canvases pagine visibili, già disegnate
 */
export function playLetterDust({ view, container, canvases }) {
  const box = container.getBoundingClientRect();
  const ink = pageInk(canvases, box);
  const letters = ink.length ? editorLetters(view, MAX_LETTERS) : [];
  // Anche i canvas delle immagini in modalità scura. Le animazioni finiscono da sole sulla pagina visibile.
  const reveal = canvases.flatMap((c) => [...c.parentElement.querySelectorAll(':scope > canvas')])
    .map((c) => c.animate([{ opacity: 0 }, { opacity: 1 }], {
      delay: letters.length ? FLY_MS * INK_DELAY : 0, duration: INK_MS, easing: 'ease-out', fill: 'backwards',
    }));
  if (!letters.length) return () => reveal.forEach((a) => a.cancel());

  const inkColor = container.classList.contains('pdf-dark') ? '#dde1e6' : '#1f2328';
  for (const p of letters) {
    [p.x1, p.y1] = pick(ink);
    p.lift = 40 + Math.random() * 130;
    p.delay = Math.random() * (1 - FLIGHT);
  }
  const canvas = document.createElement('canvas');
  canvas.id = 'letter-dust';
  canvas.setAttribute('aria-hidden', 'true');
  const ratio = window.devicePixelRatio || 1;
  canvas.width = Math.round(innerWidth * ratio);
  canvas.height = Math.round(innerHeight * ratio);
  const ctx = canvas.getContext('2d');
  ctx.scale(ratio, ratio);
  const style = getComputedStyle(view.contentDOM);
  const codeFont = `${style.fontSize} ${style.fontFamily}`;
  const pageFont = `${style.fontSize} Cambria, Georgia, serif`;
  document.body.appendChild(canvas);

  let raf = 0;
  let start = 0;
  let done = false;
  const stop = () => {
    if (done) return;
    done = true;
    cancelAnimationFrame(raf);
    reveal.forEach((a) => a.cancel());
    canvas.remove();
    container.removeEventListener('scroll', stop);
    window.removeEventListener('resize', stop);
  };
  const frame = (now) => {
    start ||= now;
    const t = (now - start) / FLY_MS;
    if (t >= 1 + INK_MS / FLY_MS) return stop();
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    // Passato il divisorio il carattere da codice diventa quello della pagina.
    for (const onPage of [false, true]) {
      ctx.font = onPage ? pageFont : codeFont;
      for (const p of letters) {
        const at = letterAt(p, t);
        if (!at || (at.x >= box.left) !== onPage) continue;
        ctx.globalAlpha = at.alpha;
        ctx.fillStyle = onPage ? inkColor : p.color;
        ctx.fillText(p.char, at.x, at.y);
      }
    }
    raf = requestAnimationFrame(frame);
  };
  // Se la pagina si sposta le lettere non cadrebbero più al posto giusto.
  container.addEventListener('scroll', stop, { passive: true });
  window.addEventListener('resize', stop);
  raf = requestAnimationFrame(frame);
  return stop;
}
