// Posizione, misure e stato massimizzato della finestra, da una sessione all'altra.

const DEFAULT_SIZE = { width: 1440, height: 900 };
// Su Windows i bordi invisibili sporgono di 7-8 px dallo schermo quando la finestra è massimizzata o affiancata.
const FRAME = 8;

function overlap(a, b) {
  const w = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const h = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return w > 0 && h > 0 ? w * h : 0;
}

function centered(size, area) {
  const width = Math.min(size.width, area.width);
  const height = Math.min(size.height, area.height);
  return {
    x: Math.round(area.x + (area.width - width) / 2),
    y: Math.round(area.y + (area.height - height) / 2),
    width,
    height,
  };
}

function movedInside(b, area) {
  const width = Math.min(b.width, area.width);
  const height = Math.min(b.height, area.height);
  return {
    x: Math.min(Math.max(b.x, area.x), area.x + area.width - width),
    y: Math.min(Math.max(b.y, area.y), area.y + area.height - height),
    width,
    height,
  };
}

/**
 * Decide dove aprire la finestra con gli schermi collegati adesso.
 * @param saved { x, y, width, height, maximized } salvato alla chiusura, oppure null
 * @param areas aree di lavoro degli schermi collegati
 * @param primary area di lavoro dello schermo principale
 */
function restoreWindowState(saved, areas, primary) {
  const valid = saved && ['x', 'y', 'width', 'height'].every((k) => Number.isFinite(saved[k]))
    && saved.width > 0 && saved.height > 0;
  if (!valid) return { bounds: centered(DEFAULT_SIZE, primary), maximized: !!saved?.maximized };

  const b = { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
  const best = areas.reduce((m, a) => (overlap(b, a) > overlap(b, m) ? a : m), primary);
  const inner = { x: b.x + FRAME, y: b.y + FRAME, width: b.width - 2 * FRAME, height: b.height - 2 * FRAME };
  const visible = areas.reduce((sum, a) => sum + overlap(inner, a), 0) / (inner.width * inner.height);
  const lost = visible < 0.5; // lo schermo su cui stava non c'è più

  // Fino alla 0.3.3 si salvavano le misure della finestra massimizzata senza dire che lo era.
  if (typeof saved.maximized !== 'boolean') {
    const covers = overlap(b, best) >= best.width * best.height;
    if (covers || lost) return { bounds: centered(DEFAULT_SIZE, lost ? primary : best), maximized: true };
  }

  let bounds = b;
  if (lost) bounds = centered(b, primary);
  else if (visible < 0.99) bounds = movedInside(b, best);
  return { bounds, maximized: !!saved.maximized };
}

/**
 * Segue la finestra: current() dà lo stato da salvare, opened() va chiamata appena è visibile.
 * A schermo intero (F11) o ridotta a icona Electron risponde "non massimizzata", e a schermo
 * intero anche le misure normali sono sbagliate: in quei casi resta valido l'ultimo stato buono.
 * Con lo schermo ingrandito (125%...) Electron apre la finestra qualche pixel più grande del
 * richiesto: i valori che l'utente non ha cambiato si risalvano com'erano, se no crescerebbe a ogni avvio.
 */
function trackWindowState(win, initial) {
  let state = { ...initial.bounds, maximized: initial.maximized };
  let first = null; // misure effettive appena aperta
  const update = () => {
    if (win.isDestroyed() || !win.isVisible() || win.isMinimized() || win.isFullScreen()) return;
    state = { ...win.getNormalBounds(), maximized: win.isMaximized() };
    for (const k of Object.keys(initial.bounds)) if (first && state[k] === first[k]) state[k] = initial.bounds[k];
  };
  for (const e of ['resize', 'move', 'maximize', 'unmaximize']) win.on(e, update);
  return {
    opened() { first = win.getNormalBounds(); },
    current() {
      update();
      return state;
    },
  };
}

module.exports = { restoreWindowState, trackWindowState };
