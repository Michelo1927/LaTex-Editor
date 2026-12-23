const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const { restoreWindowState, trackWindowState } = require('../src/main/windowstate.js');

const UNO = { x: 0, y: 0, width: 1536, height: 816 };
const DUE = { x: 1536, y: -48, width: 2048, height: 1104 };
const CENTRATA = { x: 48, y: 0, width: 1440, height: 816 }; // 1440x900 adattata a UNO

test('restoreWindowState: primo avvio e valori non validi', () => {
  assert.deepEqual(restoreWindowState(null, [UNO], UNO), { bounds: CENTRATA, maximized: false });
  assert.deepEqual(restoreWindowState({ x: 'a', width: 0 }, [UNO], UNO), { bounds: CENTRATA, maximized: false });
});

test('restoreWindowState: posizione ancora valida, resta com\'è', () => {
  const b = { x: 1700, y: 50, width: 1200, height: 800 };
  assert.deepEqual(restoreWindowState({ ...b, maximized: true }, [DUE, UNO], UNO), { bounds: b, maximized: true });
  assert.deepEqual(restoreWindowState({ ...b, maximized: false }, [DUE, UNO], UNO), { bounds: b, maximized: false });
  const cavallo = { x: 1000, y: 100, width: 1200, height: 600 }; // a cavallo dei due schermi
  assert.deepEqual(restoreWindowState({ ...cavallo, maximized: false }, [DUE, UNO], UNO).bounds, cavallo);
  const affiancata = { x: -7, y: 0, width: 974, height: 823 }; // con i bordi invisibili di Windows
  assert.deepEqual(restoreWindowState({ ...affiancata, maximized: false }, [UNO], UNO).bounds, affiancata);
});

test('restoreWindowState: schermo scollegato, si passa a quello principale', () => {
  const b = { x: 1700, y: 50, width: 1200, height: 800, maximized: true };
  assert.deepEqual(restoreWindowState(b, [UNO], UNO), { bounds: { x: 168, y: 8, width: 1200, height: 800 }, maximized: true });
  // Pochi pixel sullo schermo rimasto non bastano.
  const filo = { x: 1529, y: 0, width: 1200, height: 800, maximized: false };
  assert.deepEqual(restoreWindowState(filo, [UNO], UNO), { bounds: { x: 168, y: 8, width: 1200, height: 800 }, maximized: false });
});

test('restoreWindowState: finestra che sporge, riportata dentro lo schermo', () => {
  const b = { x: 100, y: 0, width: 1900, height: 1050, maximized: false };
  assert.deepEqual(restoreWindowState(b, [UNO], UNO).bounds, UNO);
  const c = { x: 800, y: 100, width: 1000, height: 600, maximized: false };
  assert.deepEqual(restoreWindowState(c, [UNO], UNO).bounds, { x: 536, y: 100, width: 1000, height: 600 });
});

test('restoreWindowState: impostazioni fino alla 0.3.3', () => {
  const vecchie = { x: 1529, y: -55, width: 2064, height: 1120 }; // massimizzata su DUE
  assert.deepEqual(restoreWindowState(vecchie, [DUE, UNO], UNO), { bounds: { x: 1840, y: 54, width: 1440, height: 900 }, maximized: true });
  assert.deepEqual(restoreWindowState(vecchie, [UNO], UNO), { bounds: CENTRATA, maximized: true });
  const normale = { x: 60, y: 60, width: 1200, height: 700 };
  assert.deepEqual(restoreWindowState(normale, [UNO], UNO), { bounds: normale, maximized: false });
});

test('trackWindowState: F11 e riduzione a icona non cambiano lo stato', () => {
  const s = { vis: true, max: false, min: false, fs: false, n: { x: 1, y: 2, width: 1000, height: 600 } };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isVisible: () => s.vis, isMaximized: () => s.max, isMinimized: () => s.min,
    isFullScreen: () => s.fs, getNormalBounds: () => s.n,
  });
  const normali = s.n;
  const stato = trackWindowState(win, { bounds: normali, maximized: false });
  s.max = true;
  win.emit('maximize');
  Object.assign(s, { max: false, fs: true, n: UNO });
  win.emit('resize');
  assert.deepEqual(stato.current(), { ...normali, maximized: true });
  Object.assign(s, { fs: false, min: true });
  win.emit('resize');
  assert.deepEqual(stato.current(), { ...normali, maximized: true });
  Object.assign(s, { min: false, n: normali });
  win.emit('unmaximize');
  assert.deepEqual(stato.current(), { ...normali, maximized: false });
});

test('trackWindowState: chiusa prima di comparire, resta lo stato ripristinato', () => {
  const win = Object.assign(new EventEmitter(), { isDestroyed: () => false, isVisible: () => false });
  assert.deepEqual(trackWindowState(win, { bounds: UNO, maximized: true }).current(), { ...UNO, maximized: true });
});

test('trackWindowState: i pixel aggiunti da Electron non si accumulano', () => {
  const chiesta = { x: 1840, y: 54, width: 1440, height: 900 };
  let n = { ...chiesta, height: 907 };
  const win = Object.assign(new EventEmitter(), {
    isDestroyed: () => false, isVisible: () => true, isMaximized: () => false, isMinimized: () => false,
    isFullScreen: () => false, getNormalBounds: () => n,
  });
  const stato = trackWindowState(win, { bounds: chiesta, maximized: false });
  stato.opened();
  assert.deepEqual(stato.current(), { ...chiesta, maximized: false });
  n = { ...n, x: 1700 }; // spostata: cambia solo la posizione
  assert.deepEqual(stato.current(), { ...chiesta, x: 1700, maximized: false });
  n = { ...n, height: 700 }; // ridimensionata
  assert.deepEqual(stato.current(), { ...chiesta, x: 1700, height: 700, maximized: false });
});
