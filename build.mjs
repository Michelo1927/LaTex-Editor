// Bundle del renderer con esbuild + copia del worker di pdf.js.
// Uso: node build.mjs [--watch]
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const watch = process.argv.includes('--watch');
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdf.worker.mjs');

const options = {
  entryPoints: ['src/renderer/app.js'],
  bundle: true,
  format: 'esm',
  target: 'es2022',
  outfile: 'dist/renderer.js',
  sourcemap: true,
  logLevel: 'info',
};

if (watch) {
  const ctx = await esbuild.context(options);
  await ctx.watch();
  console.log('esbuild: in ascolto delle modifiche…');
} else {
  await esbuild.build(options);
}
