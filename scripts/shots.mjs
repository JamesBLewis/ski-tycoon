// Usage: node scripts/shots.mjs '<json array of {out, js, wait}>' [width] [height]
// Loads the game once, then for each step evaluates js, waits and takes a screenshot.
import { createRequire } from 'node:module';
let chromium;
try { ({ chromium } = createRequire('/opt/node-tools/node_modules/')('playwright')); } catch { ({ chromium } = await import('playwright')); }
const [stepsJson, w = '1280', h = '720'] = process.argv.slice(2);
const steps = JSON.parse(stepsJson);
const url = process.env.URL || 'http://localhost:5173/?start=demo';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1, hasTouch: process.env.TOUCH === '1', isMobile: process.env.TOUCH === '1' });
page.on('console', (m) => { if (m.type() === 'error') console.log('[console]', m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.app, null, { timeout: 30000 });
// The dev server may push one reload after recent edits: let it settle before driving the page.
await page.waitForTimeout(3000);
await page.waitForLoadState('load');
await page.waitForFunction(() => !!window.app, null, { timeout: 30000 });
for (const s of steps) {
  if (s.js) { const r = await page.evaluate(s.js); if (r !== undefined && r !== null) console.log(JSON.stringify(r)); }
  if (s.click) await page.mouse.click(s.click[0], s.click[1]);
  await page.waitForTimeout(s.wait ?? 800);
  if (s.out) await page.screenshot({ path: s.out });
}
await browser.close();
