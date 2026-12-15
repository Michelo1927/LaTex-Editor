import test from 'node:test';
import assert from 'node:assert/strict';
import { imageFolder, defaultImageName, imageExt, pathFromMain, insideFigure, loadsGraphicx } from '../src/renderer/pasteimage.js';

test('imageFolder: usa una cartella di immagini esistente, altrimenti "immagini"', () => {
  const dir = (name) => ({ name, path: name, type: 'dir', children: [] });
  assert.equal(imageFolder([dir('capitoli'), dir('Figures')]), 'Figures');
  assert.equal(imageFolder([dir('img'), dir('immagini')]), 'immagini');
  assert.equal(imageFolder([dir('capitoli'), { name: 'img', path: 'img', type: 'file' }]), 'immagini');
  assert.equal(imageFolder([]), 'immagini');
});

test('defaultImageName e imageExt', () => {
  assert.equal(defaultImageName(new Date(2026, 11, 5, 9, 3, 7)), 'immagine-20261205-090307');
  assert.equal(imageExt('image/png'), 'png');
  assert.equal(imageExt('image/jpeg'), 'jpg');
  assert.equal(imageExt('image/webp'), null);
});

test('pathFromMain: relativo alla cartella del file principale', () => {
  assert.equal(pathFromMain('main.tex', 'immagini/a.png'), 'immagini/a.png');
  assert.equal(pathFromMain('tesi/main.tex', 'tesi/immagini/a.png'), 'immagini/a.png');
  assert.equal(pathFromMain('tesi/main.tex', 'immagini/a.png'), '../immagini/a.png');
  assert.equal(pathFromMain('', 'a.png'), 'a.png');
});

test('insideFigure', () => {
  assert.equal(insideFigure('testo \\begin{figure}[h]\n  \\centering\n  '), true);
  assert.equal(insideFigure('\\begin{figure}\\end{figure}\n'), false);
  assert.equal(insideFigure('\\begin{figure}\\end{figure} \\begin{figure*}\n'), true);
  assert.equal(insideFigure('% \\begin{figure}\n'), false);
  assert.equal(insideFigure('nessuna figura'), false);
});

test('loadsGraphicx', () => {
  assert.equal(loadsGraphicx('\\usepackage[italian]{babel}\n\\usepackage{amsmath,graphicx}'), true);
  assert.equal(loadsGraphicx('\\usepackage{tikz}'), true);
  assert.equal(loadsGraphicx('\\documentclass{beamer}'), true);
  assert.equal(loadsGraphicx('\\usepackage{amsmath}'), false);
});
