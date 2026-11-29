// Packs the single-file build (dist-single/index.html) as an HTML fragment with no
// <html>/<head>/<body> wrapper, for hosts that supply their own page skeleton.
// Usage: npm run build:single && node scripts/make-embed.mjs [out.html]
import { readFileSync, writeFileSync } from 'node:fs';

const out = process.argv[2] || 'dist-single/ski-tycoon.html';
const html = readFileSync('dist-single/index.html', 'utf8');
const styles = [...html.matchAll(/<style[^>]*>([\s\S]*?)<\/style>/g)].map((m) => m[1]).join('\n');
const scripts = [...html.matchAll(/<script type="module"[^>]*>([\s\S]*?)<\/script>/g)].map((m) => m[1]);
const fonts = [...html.matchAll(/<link rel="stylesheet"[^>]*>/g)].map((m) => m[0]).join('\n');
if (!styles || !scripts.length) throw new Error('Run `npm run build:single` first.');
const page = [
  '<title>Ski Tycoon</title>',
  fonts,
  `<style>${styles}</style>`,
  '<div id="stage"></div>',
  '<div id="ui"></div>',
  ...scripts.map((s) => `<script type="module">${s}</script>`),
].join('\n');
writeFileSync(out, page);
console.log(`${out}: ${(page.length / 1024).toFixed(0)} KB`);
