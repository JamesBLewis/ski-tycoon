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

function makeGame(kind: StartKind): Game {
  if (kind === 'continue') {
    const save = readSave();
    if (save) {
      try {
        return Game.fromSave(save);
      } catch (err) {
        console.warn('Could not load the saved resort', err);
      }
    }
  }
  if (kind === 'random') return new Game(1 + Math.floor(Math.random() * 99999));
  const game = new Game(DEMO_SEED);
  if (kind === 'demo') buildDemo(game);
  return game;
}

function start(kind: StartKind) {
  if (session) {
    session.rig.dispose();
    session.world.renderer.dispose();
    session.canvas.remove();
  }
  const canvas = document.createElement('canvas');
  stage.appendChild(canvas);
  const game = makeGame(kind);
  const world = new World(canvas, game);
  const rig = new CameraRig(world.camera, canvas, game.terrain);
  const tools = new Tools(game, world, rig, canvas);
  const ui = new UI(uiRoot, game, world, rig, tools, {
    save: () => writeSave(game),
    newGame: (k) => start(k),
  });
  game.on('structures', () => world.syncStructures());
  game.on('dayEnd', () => writeSave(game));
  session = { game, world, rig, tools, ui, canvas };
  (window as any).app = session;
  resize();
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
    game.tick(dt);
    rig.update(dt);
    world.focus.copy(rig.target);
    world.focusDist = rig.dist;
    world.update();
    ui.update(dt);
    world.render();
  }
  requestAnimationFrame(frame);
}

// Show the mountain behind the title card straight away.
start('empty');
session!.game.speed = 0;
const params = new URLSearchParams(location.search);
const auto = params.get('start') as StartKind | null;
if (auto) start(auto);
else UI.start(uiRoot, !!readSave(), (kind) => start(kind));
requestAnimationFrame(frame);
