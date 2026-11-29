import * as THREE from 'three';
import './style.css';
import { CameraRig } from './input/camera';
import { Tools } from './input/tools';
import { World } from './render/world';
import { buildDemo, DEMO_SEED } from './sim/demo';
import { Game, type SaveData } from './sim/game';
import { UI } from './ui/ui';

const SAVE_KEY = 'ski-tycoon-save-v1';
const stage = document.getElementById('stage')!;
const uiRoot = document.getElementById('ui')!;

/** Browser storage can be unavailable (private windows, embedded previews), so never rely on it. */
function readSave(): SaveData | null {
  try {
    const raw = localStorage.getItem(SAVE_KEY);
    const data = raw ? (JSON.parse(raw) as SaveData) : null;
    return data && data.v === 1 ? data : null;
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

function makeGame(kind: StartKind, resume?: SaveData): Game {
  const save = resume ?? (kind === 'continue' ? readSave() : null);
  if (save) {
    try {
      return Game.fromSave(save);
    } catch (err) {
      console.warn('Could not load the saved resort', err);
    }
  }
  if (kind === 'random') return new Game(1 + Math.floor(Math.random() * 99999));
  const game = new Game(DEMO_SEED);
  if (kind === 'demo') {
    buildDemo(game);
    // Open on a busy mid-morning rather than an empty mountain at dawn.
    for (let i = 0; i < 1100; i++) game.tick(0.1);
    game.money = 60000;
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
  });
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
  else if (e.key === 'Escape') tools.cancel();
  else if (e.key === 'Enter') tools.confirm();
  else if (e.key.toLowerCase() === 'z') tools.undo();
  else if (e.key.toLowerCase() === 'r') tools.rotate();
});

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
    if (data?.save?.v === 1) choose('continue', data.save);
    else if (auto) choose(auto);
    else {
      // Show the mountain behind the title card straight away.
      start('empty');
      session!.game.speed = 0;
      session!.game.time = 10.5 * 60;
      UI.start(uiRoot, !!readSave(), (kind) => {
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
