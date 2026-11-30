// Smoke test: plays the opening moves of an empty mountain through the real UI
// (build a lift, draw a run, place a lodge), then lets the day run and takes screenshots.
// Usage: npm run dev (in another terminal), then: node scripts/e2e.mjs [outDir]
import { createRequire } from 'node:module';
let chromium;
try { ({ chromium } = createRequire('/opt/node-tools/node_modules/')('playwright')); } catch { ({ chromium } = await import('playwright')); }
const out = process.argv[2] || 'shots';
const touch = process.env.TOUCH === '1';
const size = touch ? { width: 390, height: 780 } : { width: 1280, height: 720 };
const browser = await chromium.launch({ args: ['--use-gl=angle', '--use-angle=swiftshader', '--enable-unsafe-swiftshader', '--ignore-gpu-blocklist'] });
const page = await browser.newPage({ viewport: size, deviceScaleFactor: 1, hasTouch: touch, isMobile: touch });
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(e.message));
await page.goto((process.env.URL || 'http://localhost:5173/') + '?start=empty', { waitUntil: 'load' });
await page.waitForFunction(() => !!window.app, null, { timeout: 30000 });
// The dev server may push one reload after recent edits: let it settle before driving the page.
await page.waitForTimeout(3000);
await page.waitForLoadState('load');
await page.waitForFunction(() => !!window.app, null, { timeout: 30000 });
const shot = (name) => page.screenshot({ path: `${out}/${name}.png` });
const settle = (ms = 700) => page.waitForTimeout(ms);
const tapWorld = async (x, z) => {
  const p = await page.evaluate(([x, z]) => {
    const a = window.app;
    return a.world.project(x, a.game.terrain.heightAt(x, z), z, innerWidth, innerHeight);
  }, [x, z]);
  if (touch) await page.touchscreen.tap(p.x, p.y);
  else {
    await page.mouse.move(p.x, p.y);
    await page.mouse.click(p.x, p.y);
  }
  await settle(350);
};
const press = async (label) => {
  const b = page.locator('button, .pill', { hasText: label }).first();
  if (touch) await b.tap(); else await b.click();
  await settle(350);
};
// The HUD covers the top of the screen and, while a tool is open, the bottom third as well: frame each
// step looking nearly straight down, with the action in the clear band above the middle.
const look = async (x, z) => {
  await page.evaluate(([x, z, touch]) => window.app.rig.setView(x, z + (touch ? 0 : 70), touch ? 1300 : 900, 0, touch ? 1.3 : 1.15), [x, z, touch]);
  await settle(500);
};
const simulate = (seconds) => page.evaluate((s) => { for (let i = 0; i < s * 10; i++) window.app.game.tick(0.1); }, seconds);

await page.evaluate(() => { window.app.game.speed = 1; window.app.rig.setView(innerWidth < 600 ? -150 : -60, innerWidth < 600 ? 420 : 300, innerWidth < 600 ? 1250 : 620, 0.25, innerWidth < 600 ? 1.0 : 0.75); });
await settle(1200);
await shot('e2e-0-empty');

// A double chair from the village up the gentle slope to the north-west.
await look(-156, 292);
await press('Lifts');
await press('Double Chair');
await tapWorld(-62, 362);
await tapWorld(-250, 222);
await shot('e2e-1-lift-preview');
await press('Build');
await shot('e2e-2-lift-built');

// A run from the top of the chair back to the village.
await look(-144, 294);
await press('Runs');
const top = await page.evaluate(() => { const l = window.app.game.lifts[0]; return [l.b.x + l.dirX * 10, l.b.z + l.dirZ * 10]; });
await tapWorld(top[0], top[1]);
await tapWorld(-200, 300);
await tapWorld(-110, 330);
await tapWorld(-30, 372);
await shot('e2e-3-run-preview');
await press('Finish run');
await press('Done');
await shot('e2e-4-run-built');

// A lodge in the village.
await page.evaluate(() => window.app.rig.setView(20, innerWidth < 600 ? 500 : 470, innerWidth < 600 ? 700 : 420, 0.25, innerWidth < 600 ? 1.0 : 0.75));
await settle(500);
await look(30, 392);
await press('Build');
await press('Lodge');
await tapWorld(30, 392);
await shot('e2e-5-lodge-preview');
await press('Build $');
await press('Done');
await page.evaluate(() => window.app.rig.setView(-120, 300, innerWidth < 600 ? 1000 : 520, 0.25, innerWidth < 600 ? 0.9 : 0.7));

const state = await page.evaluate(() => {
  const g = window.app.game;
  return { lifts: g.lifts.map((l) => l.name), runs: g.runs.map((r) => [r.name, r.difficulty]), buildings: g.buildings.map((b) => b.name), issues: g.issues, money: Math.round(g.money), goal: g.goalIndex };
});
console.log(JSON.stringify(state));

await page.evaluate(() => { window.app.game.time = 9 * 60; });
await simulate(110);
await settle(1500);
await shot('e2e-6-day');
// Inspect a guest.
const guest = await page.evaluate(() => {
  const a = window.app;
  const sk = a.game.skiers.pool.find((s) => s.alive && s.state === 3) || a.game.skiers.pool.find((s) => s.alive && !s.hidden);
  if (!sk) return null;
  a.game.speed = 0;
  return a.world.project(sk.x, sk.y + 2, sk.z, innerWidth, innerHeight);
});
if (guest) {
  if (touch) await page.touchscreen.tap(guest.x, guest.y); else await page.mouse.click(guest.x, guest.y);
  await settle(2500);
  await shot('e2e-7-guest');
  if (process.env.DEBUG_AT) {
    // Dump the raw WebGL output and every UI box, to tell a GL hole from a page compositing one.
    const data = await page.evaluate(() => new Promise((res) => requestAnimationFrame(() => {
      const a = window.app;
      a.world.render();
      const png = document.querySelector('canvas').toDataURL('image/png');
      const boxes = [...document.querySelectorAll('#ui *')].map((e) => { const r = e.getBoundingClientRect(); return [e.tagName + '.' + e.className, Math.round(r.left), Math.round(r.top), Math.round(r.right), Math.round(r.bottom)]; }).filter((b) => b[3] - b[1] > 200 && b[4] - b[2] > 100);
      res({ png, boxes });
    })));
    (await import('node:fs')).writeFileSync(`${out}/gl-raw.png`, Buffer.from(data.png.split(',')[1], 'base64'));
    console.log(JSON.stringify(data.boxes));
  }
}
await press(touch ? 'Cash' : 'Finance');
await settle(2000);
await shot('e2e-8-finance');
await press('Guests');
await settle(2000);
await shot('e2e-9-guests');
const end = await page.evaluate(() => { const g = window.app.game; return { guests: g.skiers.count, rating: Math.round(g.rating), money: Math.round(g.money), goal: g.goalIndex, selection: window.app.tools.selection }; });
console.log(JSON.stringify(end));
if (errors.length) console.log('ERRORS:\n' + errors.join('\n'));
await browser.close();
if (errors.length || state.lifts.length !== 1 || state.runs.length !== 1 || state.buildings.length !== 1) process.exit(1);
