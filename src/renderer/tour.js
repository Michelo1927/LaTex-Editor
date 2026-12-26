// Giro guidato: scurisce la finestra, mette in luce un pezzo dell'app alla volta e lo spiega in un
// riquadro. Finché è aperto il resto dell'app non riceve né mouse né tastiera: non può cambiare niente.

const GAP = 12; // fra la parte in luce e il riquadro
const MARGIN = 10; // fra il riquadro e il bordo della finestra
const HALO = 4; // di quanto la luce esce dalla parte mostrata

/** Le tappe. Senza un progetto si comincia e si finisce nella schermata iniziale (welcome). */
export function tourSteps(hasProject) {
  return [
    hasProject
      ? { target: '#btn-project-menu', title: 'Il menu Progetto', text: 'Da qui crei e apri i progetti, li esporti in uno ZIP e fai il controllo prima della consegna.' }
      : { target: '#welcome-start', welcome: true, title: 'Si parte da un modello', text: 'Scegli un modello e una cartella: il progetto si apre già pronto. Se hai già dei file, usa «Apri una cartella esistente…» o «Importa da ZIP…».' },
    { target: '#sidebar', title: 'I file del progetto', text: 'Un clic apre un file, il tasto destro mostra le altre azioni. Le schede in alto portano alla struttura del documento e alla ricerca in tutti i file.' },
    { target: '#editor-area', title: 'Qui scrivi', text: 'Il testo si salva da solo. Quando cominci un comando con \\ compaiono i suggerimenti; Ctrl+Spazio li richiama.' },
    { target: '#formatbar', title: 'I comandi più usati', text: 'Titoli, grassetto, elenchi, formule, figure, tabelle e citazioni con un clic, senza ricordare i comandi a memoria.' },
    { target: '.compile-group', title: 'Dal testo al PDF', text: '«Compila» crea il PDF (Ctrl+Invio). Con ▾ scegli se farlo da solo mentre scrivi. La prima volta serve internet, per scaricare quello che manca.' },
    { target: '#pdf-pane', title: 'Il PDF, accanto al testo', text: 'Un doppio clic su una parola del PDF porta allo stesso punto nel testo, e viceversa. In alto, «Editor», «Entrambi» e «PDF» scelgono cosa vedere.' },
    { target: '#btn-log', title: 'Se qualcosa non va', text: 'Qui trovi errori e avvisi. Un clic porta alla riga giusta, e i più comuni hanno una spiegazione in italiano.' },
    { target: '#btn-history', title: 'Cronologia delle versioni', text: 'Mentre lavori l\'app conserva le versioni del progetto: puoi confrontarle e ripristinare un file o tutto.' },
    { target: '#btn-settings', welcome: !hasProject, title: 'Come piace a te', text: 'Tema, carattere, controllo ortografico e altro. Per rifare il giro: Progetto\u00a0▾ → Giro\u00a0guidato.' + (hasProject ? '' : ' Ora scegli un modello e comincia!') },
  ];
}

/**
 * Dove mettere il riquadro (width, height) accanto a target, senza uscire dalla finestra né coprirlo.
 * Se non c'è posto da nessuna parte sta in fondo a target, che di solito comincia in alto; senza target al centro.
 */
export function placeCard(target, { width, height }, win) {
  const clamp = (v, max) => Math.max(MARGIN, Math.min(v, max - MARGIN));
  if (target) {
    const left = clamp((target.left + target.right - width) / 2, win.width - width);
    const top = clamp(target.top, win.height - height);
    const below = { left, top: target.bottom + GAP };
    const above = { left, top: target.top - GAP - height };
    const right = { left: target.right + GAP, top };
    const before = { left: target.left - GAP - width, top };
    // Accanto a un pannello alto, sopra o sotto a una barra o a un pulsante.
    const tall = target.bottom - target.top > height;
    const fits = (p) => p.left >= MARGIN && p.top >= MARGIN && p.left + width <= win.width - MARGIN && p.top + height <= win.height - MARGIN;
    const free = (tall ? [right, before, below, above] : [below, above, right, before]).find(fits);
    return free || { left, top: clamp(target.bottom - GAP - height, win.height - height) };
  }
  return { left: clamp((win.width - width) / 2, win.width - width), top: clamp((win.height - height) / 2, win.height - height) };
}

const CARD = `
  <div class="tour-spot"></div>
  <div class="tour-card" role="dialog" aria-modal="true" aria-labelledby="tour-title" aria-describedby="tour-text">
    <div aria-live="polite">
      <div class="tour-count"></div>
      <h3 id="tour-title"></h3>
      <p id="tour-text"></p>
    </div>
    <label class="tour-never"><input type="checkbox" /> <span>Non mostrare più all'avvio</span></label>
    <div class="modal-buttons"><button class="tour-skip"></button><button class="tour-back">Indietro</button><button class="tour-next primary"></button></div>
  </div>`;

/**
 * Apre il giro. ask: prima chiede se farlo. never: la spunta «Non mostrare più all'avvio», onNever(valore)
 * quando cambia. onStep(tappa) prima di mostrarla, onEnd() alla chiusura. behind: gli elementi da bloccare;
 * paused(): true se c'è una finestra di dialogo davanti, che allora riceve lei la tastiera.
 */
export function openTour({ steps, ask, never, behind, onNever, onStep, onEnd, paused }) {
  const root = document.createElement('div');
  root.id = 'tour';
  root.innerHTML = CARD;
  const el = (sel) => root.querySelector(sel);
  const [spot, card, box, next, back, skip] = ['.tour-spot', '.tour-card', '.tour-never input', '.tour-next', '.tour-back', '.tour-skip'].map(el);
  const focused = document.activeElement;
  let at = ask ? -1 : 0; // -1: la domanda iniziale
  let finished = false; // arrivati in fondo almeno una volta
  let target = null;

  const place = () => {
    const win = { width: innerWidth, height: innerHeight };
    const r = target?.getBoundingClientRect();
    root.classList.toggle('no-target', !r);
    if (r) {
      const left = Math.max(r.left - HALO, 0);
      const top = Math.max(r.top - HALO, 0);
      Object.assign(spot.style, {
        left: left + 'px', top: top + 'px',
        width: Math.min(r.right + HALO, win.width) - left + 'px', height: Math.min(r.bottom + HALO, win.height) - top + 'px',
      });
    }
    const p = placeCard(r, card.getBoundingClientRect(), win);
    card.style.left = p.left + 'px';
    card.style.top = p.top + 'px';
  };
  const resized = new ResizeObserver(place);

  const setNever = (on) => { box.checked = on; onNever(on); };
  box.checked = never;
  box.onchange = () => onNever(box.checked);

  function show(i) {
    at = i;
    const asking = at < 0;
    const last = at === steps.length - 1;
    const step = asking
      ? { title: 'Vuoi fare un giro dell\'app?', text: `In ${steps.length} tappe vedi dove stanno le cose e come si passa dal testo al PDF. Lo ritrovi quando vuoi in Progetto\u00a0▾ → Giro\u00a0guidato.` }
      : steps[at];
    if (!asking) onStep(step);
    // Chi l'ha visto tutto di solito non vuole rivederlo: la spunta si mette da sola, e si può togliere.
    if (last && !finished) { finished = true; if (!box.checked) setNever(true); }
    el('.tour-count').textContent = asking ? 'Giro guidato' : `${at + 1} di ${steps.length}`;
    el('#tour-title').textContent = step.title;
    el('#tour-text').textContent = step.text;
    el('.tour-never').hidden = !asking && !last;
    back.hidden = at < 1;
    skip.hidden = last;
    skip.textContent = asking ? 'Non ora' : 'Salta il giro';
    next.textContent = asking ? 'Inizia il giro' : last ? 'Fine' : 'Avanti';
    resized.disconnect();
    target = step.target ? document.querySelector(step.target) : null;
    if (target) resized.observe(target);
    resized.observe(card);
    place();
    next.focus();
  }

  function end() {
    if (!root.isConnected) return;
    resized.disconnect();
    removeEventListener('resize', place);
    removeEventListener('keydown', onKey, true);
    removeEventListener('beforeinput', onInput, true);
    root.remove();
    for (const b of behind) b.inert = false;
    onEnd();
    if (focused?.isConnected) focused.focus();
  }

  const forward = () => (at === steps.length - 1 ? end() : show(at + 1));

  // Prima di ogni altra scorciatoia dell'app; Tab, Invio e Spazio fanno il loro lavoro sui pulsanti del riquadro.
  function onKey(e) {
    if (paused()) return;
    e.stopPropagation();
    if (!card.contains(document.activeElement)) next.focus(); // si è appena chiusa una finestra di dialogo
    if (e.key === 'Escape') { e.preventDefault(); end(); }
    if (e.repeat || at < 0) return;
    if (e.key === 'ArrowRight' && at < steps.length - 1) show(at + 1);
    if (e.key === 'ArrowLeft' && at > 0) show(at - 1);
  }

  // «Annulla» e «Ripeti» dei menu (Ctrl+Z, Ctrl+Y) arrivano anche a un editor bloccato: toglierebbero testo senza farsi vedere.
  function onInput(e) {
    if (paused()) return;
    e.preventDefault();
    e.stopPropagation();
  }

  next.onclick = forward;
  back.onclick = () => show(at - 1);
  skip.onclick = end;
  // Un file lasciato cadere qui non va né aperto né importato.
  for (const type of ['dragenter', 'dragleave', 'drop']) root.addEventListener(type, (e) => { e.preventDefault(); e.stopPropagation(); });
  addEventListener('resize', place);
  addEventListener('keydown', onKey, true);
  addEventListener('beforeinput', onInput, true);
  for (const b of behind) b.inert = true;
  document.body.appendChild(root);
  show(at);
  return { end };
}

// ---------------------------------------------------------------- esempio
const EXAMPLE = {
  filetree: ['tour-files', `
    <div class="tree-item selected"><span class="ficon tex">TeX</span><span class="fname">tesi.tex</span><span class="main-badge">principale</span></div>
    <div class="tree-item"><span class="ficon bib">bib</span><span class="fname">bibliografia.bib</span></div>
    <div class="tree-item"><span class="ficon img">img</span><span class="fname">gufo.png</span></div>`],
  'editor-area': ['tour-source', '% Un esempio: non è un file vero\n\\section{I gufi}\nI gufi volano \\textbf{in silenzio}.\nL\'energia del volo è\n\\[ E = \\frac{1}{2} m v^2 \\]'],
  'pdf-wrap': ['tour-page', `
    <div><h4>1&ensp;I gufi</h4><p>I gufi volano <b>in silenzio</b>. L'energia del volo è</p>
    <p class="tour-formula"><i>E</i> = ½ <i>m</i> <i>v</i><sup>2</sup></p></div>`],
};

/** Senza un progetto i pannelli sono vuoti: ci disegna sopra un esempio, che non è un file. Restituisce come toglierlo. */
export function showExample() {
  const nodes = Object.entries(EXAMPLE).map(([id, [cls, html]]) => {
    const n = document.createElement('div');
    n.className = cls;
    n.innerHTML = html;
    document.getElementById(id).appendChild(n);
    return n;
  });
  const name = document.getElementById('current-file');
  const before = name.textContent;
  name.textContent = 'tesi.tex (esempio)';
  document.body.classList.add('tour-example');
  return () => {
    for (const n of nodes) n.remove();
    name.textContent = before;
    document.body.classList.remove('tour-example');
  };
}
