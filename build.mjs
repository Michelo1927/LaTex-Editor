// Bundle del renderer con esbuild + copia del worker di pdf.js e di CSS/font di KaTeX.
// Uso: node build.mjs [--watch]
import * as esbuild from 'esbuild';
import fs from 'node:fs';

const watch = process.argv.includes('--watch');
fs.mkdirSync('dist', { recursive: true });
fs.copyFileSync('node_modules/pdfjs-dist/build/pdf.worker.min.mjs', 'dist/pdf.worker.mjs');
// KaTeX (anteprima delle formule): il CSS cerca i font in ./fonts; bastano i .woff2.
fs.mkdirSync('dist/katex/fonts', { recursive: true });
fs.copyFileSync('node_modules/katex/dist/katex.min.css', 'dist/katex/katex.min.css');
for (const f of fs.readdirSync('node_modules/katex/dist/fonts')) {
  if (f.endsWith('.woff2')) fs.copyFileSync(`node_modules/katex/dist/fonts/${f}`, `dist/katex/fonts/${f}`);
}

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
