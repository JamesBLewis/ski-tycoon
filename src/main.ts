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
  canvas: HTMLCanvasElement;
}
let session: Session | null = null;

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
  if (session) {
    session.rig.dispose();
    session.world.renderer.dispose();
    session.canvas.remove();
  }
  const canvas = document.createElement('canvas');
  stage.appendChild(canvas);
  const game = makeGame(kind, resume);
  const world = new World(canvas, game);
  const rig = new CameraRig(world.camera, canvas, game.terrain);
  const tools = new Tools(game, world, rig, canvas);
  const ui = new UI(uiRoot, game, world, rig, tools, {
    save: () => writeSave(game),
    newGame: (k) => {
      playing = true;
      start(k);
    },
  });
  game.on('structures', () => world.syncStructures());
  game.on('dayEnd', () => writeSave(game));
  game.on('structures', () => writeSave(game));
  session = { game, world, rig, tools, ui, canvas };
  (window as any).app = session;
  resize();
  if (kind === 'demo' && !resume) rig.frame(30, 170, 950, 0.5, 0.58);
  else rig.frame(0, 100, 1500, 0.3, 0.6);
}

function resize() {
  if (!session) return;
  session.world.resize(stage.clientWidth || innerWidth, stage.clientHeight || innerHeight);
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
function frame(now: number) {
  const dt = Math.min(0.1, (now - last) / 1000);
  last = now;
  if (session) {
    const { game, world, rig, ui } = session;
    try {
      game.tick(dt);
      if (!playing) rig.drift(dt * 0.035);
      rig.update(dt);
      world.focus.copy(rig.target);
      world.focusDist = rig.dist;
      world.update();
      ui.update(dt);
      world.render();
    } catch (err) {
      // One bad frame should not freeze the whole game.
      console.error(err);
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
  if (data?.save?.v === 1) choose('continue', data.save);
  else if (auto) choose(auto);
  else {
    // Show the mountain behind the title card straight away.
    start('empty');
    session!.game.speed = 0;
    session!.game.time = 10.5 * 60;
    UI.start(uiRoot, !!readSave(), (kind) => choose(kind));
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
