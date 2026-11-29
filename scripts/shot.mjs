// Usage: node scripts/shot.mjs <out.png> [js to eval before the shot] [width] [height] [wait ms]
import { createRequire } from 'node:module';
// Playwright is pre-installed globally in the dev container; fall back to a local install.
let chromium;
try { ({ chromium } = createRequire('/opt/node-tools/node_modules/')('playwright')); } catch { ({ chromium } = await import('playwright')); }
const [out, js = '', w = '1280', h = '720', wait = '1500'] = process.argv.slice(2);
const url = process.env.URL || 'http://localhost:5173/';
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: { width: +w, height: +h }, deviceScaleFactor: 1 });
page.on('console', (m) => { if (m.type() === 'error' || m.type() === 'warning') console.log('[console]', m.type(), m.text()); });
page.on('pageerror', (e) => console.log('[pageerror]', e.message));
await page.goto(url, { waitUntil: 'load' });
await page.waitForFunction(() => !!window.app, null, { timeout: 30000 });
if (js) { const r = await page.evaluate(js); if (r !== undefined) console.log(JSON.stringify(r)); }
await page.waitForTimeout(+wait);
await page.screenshot({ path: out });
await browser.close();
