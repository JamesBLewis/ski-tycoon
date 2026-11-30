# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## What this is

Ski Tycoon: a low-poly ski resort builder that runs in the browser. Three.js + TypeScript + Vite, with no other
runtime dependencies. Models are built in code and sounds are synthesised, so there are no asset files to load.
Live at https://ski.jameslewis.au/ (GitHub Pages, deployed from `main`).

## Commands

```bash
npm run dev            # Vite dev server on http://localhost:5173 (bound to all interfaces)
npm test               # all unit tests (Vitest, headless, ~5 s)
npx vitest run tests/operations.test.ts            # one file
npx vitest run -t "jams when one small car park"   # one test by name
npm run typecheck      # tsc --noEmit (covers src, tests and vite.config.ts)
npm run build          # typecheck, then build to dist/
npm run build:single   # one self-contained dist-single/index.html (vite-plugin-singlefile)
npm run build:embed    # build:single, then scripts/make-embed.mjs -> dist-single/ski-tycoon.html
npm run test:e2e       # plays the opening moves through the real UI; TOUCH=1 plays it as a phone
```

There is no linter. `npm run typecheck` is the only static check, and CI does not run it separately (`npm run build` does).

The e2e and screenshot scripts need `npm run dev` already running and a Playwright install that provides Chromium;
they are not wired into CI. `scripts/shots.mjs '<json steps>' [width] [height]` loads `?start=demo`, evaluates each
step's `js` in the page, waits, and saves a screenshot. It is the way to look at a change: unit tests cannot see rendering.
Screenshots go in `shots/` (git-ignored); the ones in `docs/` are used by the README.

In the browser, `window.app` exposes `{ game, world, rig, tools, ui }`. `?start=demo|empty|random` skips the title card.

CI (`.github/workflows/pages.yml`) runs on pushes to `main` only: `npm ci`, `npm test`, `npm run build`, deploy `dist/`.
Nothing runs on pull requests, so run the tests and build locally before pushing.

## Architecture

### The hard boundary: `src/sim` and `src/world` never touch the DOM or Three.js

Everything in `src/sim/` and `src/world/` is plain data and logic that runs headless under Vitest. `src/render/`,
`src/input/`, `src/ui/` and `src/audio/` only read simulation state and call the `Game` API. Keep it that way: a new
mechanic belongs in `sim/` with a test, and the renderer then draws whatever state it finds.

`src/main.ts` owns the single `WebGLRenderer`, creates a session (`Game`, `World`, `CameraRig`, `Tools`, `UI`), runs
the frame loop, and saves to `localStorage`.

### `Game` (`sim/game.ts`) is the hub

`Game` owns the clock, money and ledger, the entity lists (`lifts`, `runs`, `buildings`, `roads`, `lots`) and one instance of
each subsystem: `skiers`, `weather`, `patrol`, `groomers`, `crew`, `tickets`, `traffic`, `wildlife`, plus `terrain` and `forest`.
All building and demolition goes through its methods (`addLift`, `addRun`, `addBuilding`, `addRoad`, `addLot`, `resizeLot`, `sculpt`,
`setLiftUpgrade`, `setRunUpgrade`, ...), which validate, charge, and return `{ ok, reason, item }`.

- `tick(realDt)` scales by game speed and by the idle fast-forward, then calls `step(dt)` in slices of at most 0.1 s.
  Tests drive the game by calling `tick(0.1)` in a loop.
- Time: `GAME_MIN_PER_SEC = 2`, so 30 real seconds is one game hour. `time` is in game minutes; `hour` and `day` derive from it.
  A new game starts at 06:36. Daily events fire inside `step` with `crossed(hour)`: weather at 05:00, crew dispatch
  before opening, grooming after closing, `closeDay` three hours after the last lift shuts.
- Events (`game.on(name, fn)`): `structures` (something was built, removed or upgraded), `terrain`, `toast`, `goal`,
  `dayEnd`, `saveable`. The renderer and UI subscribe; the sim never calls them directly.
- After any structural change call `game.changed()`. It re-syncs crew and ticket desks, rebuilds the graph, recomputes
  issues and the fair ticket price, and emits `structures`.

### The navigation graph (`sim/graph.ts`) is what guests and vehicles route on

`ResortGraph.build` turns lifts, runs and buildings into a directed graph: lift edges go up, ski edges go down runs,
walk edges join anything within `LINK_RADIUS`. Base nodes (`graph.bases`) are the village plus each open, road-connected car park (`game.carParks`).
Dijkstra fields are precomputed per skill level: `home`, `homeSafe` (ignoring lifts and runs about to close),
`food`, `loo`. Guests never path-find individually; they read these fields.

There are two graphs. `game.graph` reflects what is open right now. `game.dayGraph` is the same resort with
everything switched on, used for issue detection, for deciding whether a skill level has anything to ski, and for
routing snowcats and snowmobiles. Use `dayGraph` for anything that should not flicker when lifts close for the night.

The graph is rebuilt whenever a lift's state changes (hours, breakdown, wind hold, staffing) or a run closes, not only
when something is built. Things that depend on it must tolerate being rebuilt: guests store where they were heading
as `thenKind/thenLift/thenRun/thenLot` and re-resolve it.

### Guests (`sim/skiers.ts`)

A fixed pool of `Skier` objects driven by a state machine (`St`: Walk, Queue, Ride, Ski, Inside, Fallen, Hurt, Ticket).
Decisions happen only when a guest arrives at a graph node (`arriveAt` then `choose`): mode (`free`, `food`, `loo`,
`home`) picks a field to follow, otherwise edges are weighted by the `PREF` skill-versus-difficulty matrix. Mood changes
go through `joy()` and are explained with `think()`, which feeds the Guests panel.

A guest's day: `Traffic` delivers them by bus or car, `spawn(lotId, delay)` creates them, they queue at a ticket desk
(`Tickets`), then walk to their base node. Guests are not saved.

### Run kinds

`Run.kind` (`RunKind`, `RUN_KINDS` in `sim/runs.ts`) is `piste`, `track` or `glade`, and `planRun` takes it: a cat track
must be green (`TRACK_MAX_SLOPE`) but needs almost no drop; a glade grades one harder than its pitch, is never groomed
(`run.groomable`), and thins the forest (`Forest.thinAlong`) instead of clearing it. `Game.changed` refreshes each
glade's `run.trees` (standing trees in the run's own `s`/`off` frame), which `Run.dodgeTrees` steers guests round.
On the ground texture, pistes have a soft shoulder and only get grade-coloured edges while building or on the slope overlay;
glades get no fill at all, just a faint wash as they are skied out.

### Snow: corduroy and moguls

`Run.condition` (0..100) is the run's overall snow quality and drives balance. Two records sit beside it.
`Run.groomed` counts the snowcat passes that carry corduroy, in the fixed order the cats drive (see `groomedSpan`).
`Run.moguls` (`sim/moguls.ts`) is a checkerboard of bump sites, spaced by skier speed. Snow scraped in each skier's turn
is deposited on the sites below it, so the field's mean height (`run.bumpiness`) tracks the condition while the bumps
form where people ski. Snowcats flatten the sites they pass over, including on any run they cross. `mogulProfile` is
the lopsided bump shape, shared by the mesh and by `heightAt`, which guests ride over. In a field, guests ski by skill
(`bumpMode` in `sim/skiers.ts`): experts follow the troughs, intermediates turn on the tops, beginners traverse.

### Opening up each morning

A lift is `accepting` only if it is switched on, inside its hours, not broken, not on wind hold, and staffed. Staffing
comes from `Crew`: each operator rides a snowmobile from the village yard or a staff base to a post (lift, ticket desk,
or a building whose type has `staffed: true`) and the post opens when they arrive. `Building.serving` is `open && staffed`;
use it rather than `open` for anything guests interact with.

### Lifts

`planLift` places supports, each with a `role`. An aerial lift has a terminal at each end: a `station` support at the
bullwheel and a `mouth` support `plan.terminal` further along, both at `stationHeight` above a level deck, so the rope
runs level through the terminal and only climbs (to the first `tower`) from its mouth. A detachable terminal is long, so
the plan depends on that upgrade and `rebuild` is called when any upgrade is fitted. On sloping ground the deck is raised
(`lift.deckAt`, `game.surfaceAt`) and a ramp leads up to it under the queue. A carrier's position `u` runs once round the loop:
up the line, half a turn round the top bullwheel (`arc`), down, and round the bottom one; `cablePoint(u)` gives position
and heading. Riders board at `LOAD_AT` and get off at `L - UNLOAD_AT`, so nobody rides round a wheel. Guests go
queue (`St.Queue`, front row is the wait line) to load board (`St.Load`, `lift.loading`) to carrier (`St.Ride`). The queue
is a path: `sk.qT` is the distance still to shuffle (`slotT`, `mazePoint`), entered at `mazeEntry` through the turnstiles,
and only guests who have reached the wait line are let on to the board.
`speedAt(u)` is constant for fixed grips; detachable lifts and gondolas crawl inside `TERMINAL`, and carriers are kept an
equal time apart (`respace`), which is what makes them bunch in stations. Upgrades can declare a prerequisite (`needs`).

### Car parks and snapping

Car parks are not buildings. A `Lot` (`sim/lots.ts`) is a rotated rectangle of sealed ground whose local +z faces the
road it hangs off; `lotLayout(w, d)` paints bays, aisles, an in lane (left) and an out lane (right) to fit, and
`fitWidth`/`fitDepth` round sizes to whole bays and rows. `Game.planLot` validates (both driveways within
`LOT_ROAD_REACH` of a road, no road through it, slope, overlaps). `Traffic` keeps per-bay occupancy (`traffic.bays`);
each car is routed to a specific bay via `lot.pathIn(bay)` and leaves via `lot.pathOut(bay)`, and pauses in the aisle
(`MANOEUVRE`) while it swings in, which is what makes a single busy car park jam.

`sim/snap.ts` is the placement grid: `snapStructure` faces a building to a nearby road on the road's own `GRID`, or
squares it up flush against / on the grid of the nearest footprint (`game.footprints()`); `lotFromRoad` and `resizeLot`
turn taps into a `LotSpec`. Building overlap uses rotated footprints (`BuildingType.foot`), not radii.

### Terrain and rendering

`Terrain` is a jittered grid heightfield. `heightAt` matches the rendered facets exactly, so simulation and picture agree.
`sculpt` edits vertex heights; `Game.sculpt` re-validates nearby lifts, runs and roads and reverts the edit if any would
no longer be buildable.

Boulders (`world/rocks.ts`) belong to the forest (`forest.rocks`): seeded on their own, bunched into crags on steep
faces and tors on the tops, and cleared by every `Forest` clearing call, so build code never has to think about them.

`render/world.ts` builds the scene from simulation state. Guests, trees, carriers, vehicles, moguls and props are
`InstancedMesh`; lifts are rebuilt when `lift.version` changes. Each car park is its own draped mesh with a canvas
texture painted by `render/lots.ts`. `render/ground.ts` paints one large canvas texture
draped over the terrain (pistes, roads, village, slope overlay) and a second one used as the emissive map for night
lighting. `render/models.ts` builds every model in code with `MeshBuilder` (`render/meshkit.ts`): `box(cx, yBottom, cz,
sx, sy, sz, color, topColor)`, `cyl`, `beam`, `quad`, positioned with `at(x, y, z, rotY)`. Station models use a local
frame where +Z points away from the lift line.

### UI and tools

`ui/ui.ts` is plain DOM built with a small `h()` helper; panels register closures in `panelLive` that refresh each
frame. `input/tools.ts` is a mode machine (`select`, `lift`, `run`, `road`, `building`, `lot`, `terrain`, `bulldoze`) that turns
taps into previews and then `Game` calls.

## Conventions that are easy to miss

- Units: one world unit is two metres (`M_PER_UNIT`). The map is 1200 units square, x east and z south; the village is
  at the south edge and the mountain rises to the north.
- Randomness: use `game.rng` (seeded) in the sim, never `Math.random`. Tests depend on determinism. Purely decorative
  systems (`sim/wildlife.ts`) carry their own seeded `Rng` so they never shift the sequence the resort itself plays out on.
- Saves: `SaveData` fields added after the first release are optional and `Game.fromSave` supplies defaults, so old
  saves keep loading. Follow that pattern when adding state. `DEMO_SEED = 7` is the hand-checked demo mountain;
  `buildDemo` places things by searching for valid spots rather than fixed coordinates, so terrain changes do not break it.
- Tuning numbers live beside the code they affect (`sim/game.ts`, `sim/lifts.ts`, `sim/buildings.ts`, `sim/traffic.ts`,
  `sim/skiers.ts`), not only in `config.ts`. Balance was last checked by simulating five days of the demo and of a
  one-lift start; do the same after changing costs or guest behaviour, since the tests assert relative outcomes
  (for example "an overpriced toilet gets fewer visits") rather than exact figures.
- Vehicles keep left.
- User-facing text uses Australian spelling (metres, centre, kerb).
