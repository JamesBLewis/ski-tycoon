import * as THREE from 'three';
import './style.css';
import { CameraRig } from './input/camera';
import { Tools } from './input/tools';
import { World } from './render/world';
import { buildDemo, DEMO_SEED } from './sim/demo';
import { Game, type SaveData } from './sim/game';
import { UI } from './ui/ui';
import { Sound, type Cue } from './audio/sound';
import { St } from './sim/skiers';
import { newRunSample } from './sim/runs';
import { DIFFICULTIES, type Difficulty } from './config';

const slideAt = newRunSample();

const SAVE_KEY = 'ski-tycoon-save-v1';
const sound = new Sound();
addEventListener('click', (e) => {
  if ((e.target as HTMLElement)?.closest?.('button')) sound.play('click');
});
const stage = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui')!;

/** Browser storage can be unavailable (private windows, embedded previews), so never rely on it. */
function readSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const data = raw ? (JSON.parse(raw) as SaveData) : null;
    return data && (data.v === 1 || data.v === 2) ? data : null;
  } catch {
    return null;
  }
}
function writeSave(game: Game) {
  try {
    localStorage.setItem(SAVE_KEY, JSON.stringify(game.toSave()));
  } catch {
    /* storage unavailable: the game simply won't persist */
  }
}

interface Session {
  game: Game;
  world: World;
  rig: CameraRig;
  tools: Tools;
  ui: UI;
}
let session: Session | null = null;

// One canvas and one WebGL context for the life of the page. Phones are quick to kill a tab that
// keeps creating contexts, so starting a new resort only swaps the scene.
let canvas: HTMLCanvasElement | null = null;
let renderer: THREE.WebGLRenderer | null = null;
function getRenderer(): THREE.WebGLRenderer {
  if (!renderer) {
    canvas = document.createElement('canvas');
    stage.appendChild(canvas);
    canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      fail('The graphics context was lost. Reload the page to carry on (your resort is saved each time you build).');
    });
    renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
  }
  return renderer;
}

/** Put a readable message on screen instead of failing silently. */
let failed = false;
function fail(message: string) {
  if (failed) return;
  failed = true;
  const card = document.createElement('div');
  card.className = 'fatal';
  const title = document.createElement('b');
  title.textContent = "Ski Tycoon couldn't keep running";
  const body = document.createElement('p');
  body.textContent = message;
  card.append(title, body);
  uiRoot.append(card);
}

type StartKind = 'demo' | 'empty' | 'random' | 'continue';

const DIFFICULTY_KEY = 'ski-tycoon-difficulty';
/** The difficulty new resorts start at: whatever was last picked on the title card. */
function readDifficulty(): Difficulty {
  try {
    const v = localStorage.getItem(DIFFICULTY_KEY) as Difficulty | null;
    if (v && DIFFICULTIES[v]) return v;
  } catch {
    /* private browsing: keep the default */
  }
  return 'normal';
}
function writeDifficulty(d: Difficulty) {
  try {
    localStorage.setItem(DIFFICULTY_KEY, d);
  } catch {
    /* ignore */
  }
}

function makeGame(kind: StartKind, resume?: SaveData): Game {
  const save = resume ?? (kind === 'continue' ? readSave() : null);
  if (save) {
    try {
      return Game.fromSave(save);
    } catch (err) {
      console.warn('Could not load the saved resort', err);
    }
  }
  const difficulty = readDifficulty();
  if (kind === 'random') return new Game(1 + Math.floor(Math.random() * 99999), difficulty);
  const game = new Game(DEMO_SEED, difficulty);
  if (kind === 'demo') {
    buildDemo(game);
    // Open on a busy mid-morning rather than an empty mountain at dawn.
    const cash = game.money;
    for (let i = 0; i < 1100; i++) game.tick(0.1);
    game.money = cash;
  }
  return game;
}

/** True once the player has picked a resort (the mountain behind the title card doesn't count). */
let playing = false;

function start(kind: StartKind, resume?: SaveData) {
  const gl = getRenderer();
  const dom = gl.domElement;
  if (session) {
    session.rig.dispose();
    session.world.dispose();
    session = null;
  }
  const game = makeGame(kind, resume);
  const world = new World(gl, game);
  const rig = new CameraRig(world.camera, dom, game.terrain);
  const tools = new Tools(game, world, rig, dom);
  const ui = new UI(uiRoot, game, world, rig, tools, {
    save: () => writeSave(game),
    newGame: (k) => {
      playing = true;
      start(k);
    },
    soundOn: () => sound.enabled,
    setSound: (on) => sound.setEnabled(on),
  });
  game.on('toast', (_text: string, kind: string) => sound.play((kind === 'good' || kind === 'bad' ? kind : 'info') as Cue));
  game.on('goal', () => sound.play('goal'));
  game.on('seasonEnd', () => {
    sound.play('goal');
    writeSave(game);
  });
  game.on('gate', (lift: { a: { x: number; z: number } }, kind: 'scan' | 'time') => {
    // Only gates the camera is close to can be heard.
    const near = 1 - Math.hypot(lift.a.x - rig.target.x, lift.a.z - rig.target.z) / 230;
    sound.gate(kind, Math.min(1, near) * Math.max(0, Math.min(1, 1.6 - rig.dist / 420)));
  });
  game.on('structures', () => sound.play('build'));
  game.on('terrain', () => sound.play('demolish'));
  game.on('structures', () => world.syncStructures());
  game.on('terrain', () => world.refreshTerrain());
  game.on('dayEnd', () => writeSave(game));
  game.on('structures', () => writeSave(game));
  game.on('saveable', () => writeSave(game));
  session = { game, world, rig, tools, ui };
  (window as any).app = session;
  resize();
  if (kind === 'demo' && !resume) rig.frame(30, 170, 950, 0.5, 0.58);
  else rig.frame(0, 100, 1500, 0.3, 0.6);
}

let sizedW = 0, sizedH = 0;
function resize() {
  if (!session) return;
  sizedW = stage.clientWidth || innerWidth;
  sizedH = stage.clientHeight || innerHeight;
  session.world.resize(sizedW, sizedH);
}
addEventListener('resize', resize);

addEventListener('keydown', (e) => {
  if (!session || (e.target as HTMLElement)?.tagName === 'INPUT') return;
  const { game, tools } = session;
  if (e.key === ' ') {
    game.speed = game.speed ? 0 : 1;
    e.preventDefault();
  } else if (e.key === '1') game.speed = 1;
  else if (e.key === '2') game.speed = 2;
  else if (e.key === '3') game.speed = 4;
  else if (e.key === '4') game.speed = 8;
  else if (e.key === 'Escape') tools.cancel();
  else if (e.key === 'Enter') tools.confirm();
  else if (e.key.toLowerCase() === 'z') tools.undo();
  else if (e.key.toLowerCase() === 'r') tools.rotate();
});

let soundTick = 0;
/** What can be heard from where the camera is looking. */
function listen(game: Game, rig: CameraRig) {
  const x = rig.target.x, z = rig.target.z;
  const near = (px: number, pz: number, r: number) => Math.max(0, 1 - Math.hypot(px - x, pz - z) / r);
  // Pulled right back, the mountain is mostly wind.
  const close = Math.max(0, Math.min(1, 1.5 - rig.dist / 600));
  const h = game.hour;
  let lifts = 0, crowd = 0, engines = 0;
  for (const l of game.lifts) if (l.running) lifts = Math.max(lifts, near(l.a.x, l.a.z, 240), near(l.b.x, l.b.z, 240));
  for (const s of game.skiers.pool) if (s.alive && s.state === St.Ski) crowd += near(s.x, s.z, 130) > 0 ? 1 : 0;
  for (const c of game.groomers.cats) if (c.state !== 'parked') engines = Math.max(engines, near(c.x, c.z, 260));
  for (const v of game.traffic.vehicles) engines = Math.max(engines, near(v.x, v.z, 170) * 0.5);
  // An avalanche is the loudest thing on the mountain.
  for (const sl of game.avalanches.slides) {
    const run = sl.done ? undefined : game.runById(sl.runId);
    if (!run) continue;
    run.at(sl.front, slideAt);
    engines = Math.max(engines, near(slideAt.x, slideAt.z, 520) * 2.4);
  }
  const sky = game.weather.storming(h) ? 1 : game.weather.rate(h) > 0 || game.weather.raining ? 0.5 : 0.12;
  return {
    wind: Math.min(1, sky + (rig.target.y / game.terrain.maxHeight) * 0.3 + (1 - close) * 0.25),
    lifts: lifts * close, crowd: Math.min(1, crowd / 14) * close, engines: engines * close, paused: game.speed === 0,
  };
}

let last = performance.now();
let badFrames = 0;
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (session && !failed) {
    const { game, world, rig, ui } = session;
    // Embedded frames can start with no size and get one later without a resize event.
    if ((stage.clientWidth || innerWidth) !== sizedW || (stage.clientHeight || innerHeight) !== sizedH) resize();
    try {
      game.tick(dt);
      if (!playing) rig.drift(dt * 0.035);
      rig.update(dt);
      world.focus.copy(rig.target);
      world.focusDist = rig.dist;
      world.update();
      ui.update(dt);
      world.render();
      if (++soundTick % 12 === 0) sound.update(listen(game, rig));
      badFrames = 0;
    } catch (err) {
      // One bad frame should not freeze the whole game, but a run of them means it is broken.
      console.error(err);
      if (++badFrames > 30) fail(String((err as Error)?.message ?? err));
    }
  }
  requestAnimationFrame(frame);
}

// Some hosts can hot-swap a newer build of the page under the player. If this one does, hand it
// the resort so the swap doesn't throw their work away. Entirely optional: absent elsewhere.
const hot = (window as any).claude?.hot;
try {
  hot?.snapshot?.(() => (session && playing ? { save: session.game.toSave() } : {}));
} catch {
  /* no host hook */
}

let booted = false;
function boot(data: { save?: SaveData } = {}) {
  if (booted) return;
  booted = true;
  const choose = (kind: StartKind, resume?: SaveData) => {
    playing = true;
    start(kind, resume);
  };
  const auto = new URLSearchParams(location.search).get('start') as StartKind | null;
  try {
    if (data?.save?.v === 1 || data?.save?.v === 2) choose('continue', data.save);
    else if (auto) choose(auto);
    else {
      // Show the mountain behind the title card straight away.
      start('empty');
      session!.game.speed = 0;
      session!.game.time = 10.5 * 60;
      UI.start(uiRoot, !!readSave(), readDifficulty(), writeDifficulty, (kind) => {
        try {
          choose(kind);
        } catch (err) {
          console.error(err);
          fail(String((err as Error)?.message ?? err));
        }
      });
    }
  } catch (err) {
    console.error(err);
    const msg = String((err as Error)?.message ?? err);
    fail(/webgl|context/i.test(msg) ? `This browser could not start WebGL 2, which the game needs. (${msg})` : msg);
  }
  requestAnimationFrame(frame);
}
try {
  if (hot?.ready) hot.ready(boot);
  else boot(hot?.data ?? {});
} catch {
  boot();
}
setTimeout(() => boot(), 1500);
