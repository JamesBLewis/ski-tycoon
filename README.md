# Ski Tycoon (prototype)

A low-poly ski resort builder in the browser. Build lifts up the mountain and runs back down,
then watch skiers and snowboarders ride them. Built with Three.js, TypeScript and Vite.

![The demo resort at midday](docs/resort.jpg)

| | |
|---|---|
| ![Village close-up](docs/village.jpg) | ![The village at night](docs/night.jpg) |

## Play it

Once GitHub Pages is switched on for the repo (Settings → Pages → Source: **GitHub Actions**), every push to `main`
is built and published by `.github/workflows/pages.yml` at:

https://jamesblewis.github.io/ski-tycoon/

It works on phones: drag to move, pinch to zoom, twist to rotate.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:5173
```

Other scripts:

| Command | What it does |
|---|---|
| `npm test` | Unit tests for terrain, simulation and the demo resort |
| `npm run test:e2e` | Plays the opening moves through the real UI in headless Chromium (needs `npm run dev` running and Playwright available) |
| `npm run build` | Type-check and build to `dist/` |
| `npm run build:single` | Build one self-contained `dist-single/index.html` |

Add `?start=demo`, `?start=empty` or `?start=random` to the URL to skip the title card.

## How to play

1. **Lifts**: pick a type, tap the base station, tap the top station, then **Build**.
2. **Runs**: tap the top of the run (beside a lift's top station), tap more points down the hill, then **Finish run**.
   A run is rated green, blue, black or double black from its steepest sustained pitch.
3. Everything has to connect: a lift needs a run leading down from its top, and a run needs to end at a
   lift, another run or the village. The dashed rings show where things link up, and the alert card lists anything broken.
4. Guests only ride a lift if they can get home on runs they can handle. Use the **Slopes** overlay to find terrain for each grade.
5. Tap a guest to read their thoughts. The **Guests** panel shows the most common ones, which tell you what to fix.
6. Hungry guests need a lodge or hut near a junction. Lookouts make guests happier the higher they sit.
7. The ticket price is in **Finance**. A bigger resort supports a higher price.
8. Tap a lift to set its opening hours: shorter hours save running costs, but guests leave after the last lift closes. Tap a run to see its snow condition and choose whether it is groomed each night.

![The slope overlay](docs/slopes.jpg)

| Input | Action |
|---|---|
| Drag | Move the camera |
| Right-drag / two-finger twist | Rotate and tilt |
| Scroll / pinch | Zoom |
| `W A S D`, `Q E` | Move, rotate |
| `Space`, `1 2 3` | Pause, speed |
| `Enter`, `Esc`, `Z`, `R` | Confirm, cancel, undo a run point, rotate a building |

## What is in the prototype

- **Mountain**: seeded procedural terrain with big flat-shaded facets, three summits, forests and a pre-built village.
- **Lifts**: T-bar, double chair, quad chair and gondola. Towers are placed automatically, including on ridge lines to keep the cable clear of the snow. Each lift has its own opening and closing time and costs money for every hour it turns. Guests queue in a fenced switchback line.
- **Runs**: free-form splines with adjustable width, draped on the terrain, with tree clearing and automatic difficulty rating. Runs that meet or cross merge into one piste.
- **Snow and grooming**: skiers wear a run down from corduroy to moguls. A skied-out run skis a grade harder and annoys less skilled guests. Snowcats groom overnight for a fee per run, or on demand at double the price.
- **Guests**: four skill levels, skiers and snowboarders, with hunger, energy and happiness. They walk from the shuttle carrying their gear, queue, ride, carve turns, fall on runs that are too hard, eat, and go home.
- **Navigation graph**: lifts, runs and short walks form a directed graph that guests route on. Runs join where they meet or cross.
- **Economy**: build costs, lift running costs, grooming, building upkeep, lift tickets, food sales, a resort rating that drives demand, and ten goals with cash rewards.
- **Buildings**: lodge, cocoa hut and lookout.
- **Day and night**: moving sun, dusk, glowing windows at night, and a clock that fast-forwards when the mountain is empty.
- **Tools**: slope-difficulty overlay, labels, inspector panels, demolish with partial refund, save to browser storage.
- **Look**: flat-shaded snow with blue shadows and an optional tilt-shift blur (Menu, on by default on desktop).
- **Demo resort** to watch straight away, plus empty and random mountains.

## Code map

```
src/
  config.ts          Tuning constants (world size, slope thresholds, clock, money)
  core/              Seeded RNG and noise
  world/
    terrain.ts       Heightfield and queries: height, slope, raycast
    forest.ts        Tree positions and clearing
  sim/               Simulation only, no rendering (runs headless in tests)
    game.ts          Clock, money, goals, build/demolish API, save data
    lifts.ts         Lift types, tower placement, carriers, queues
    runs.ts          Spline sampling, difficulty rating, validity
    graph.ts         Resort navigation graph and route fields
    skiers.ts        Guest state machine and decisions
    buildings.ts     Lodge, hut, lookout
    demo.ts          The demo resort
  render/
    world.ts         Scene, lighting, instanced guests/trees/carriers, previews
    ground.ts        Canvas texture for runs, village and overlays
    models.ts        Low-poly models built in code
    meshkit.ts       Box/roof/cylinder mesh builder
  input/
    camera.ts        Orbit camera, mouse and touch
    tools.ts         Lift, run, building, demolish and select tools
  ui/ui.ts           HUD, panels, labels, title card
```

`window.app` exposes the running game (`app.game`, `app.world`, `app.rig`, `app.tools`) for poking at it from the console.

## Not built yet

- Sound and music.
- Weather, snow depth and snowmaking.
- Staff, lift breakdowns and ski patrol.
- Terrain parks, night skiing and terrain editing.
- Guests do not avoid each other on a run.
- Balance is a first pass. Most numbers live in `config.ts`, `sim/lifts.ts`, `sim/buildings.ts` and `sim/game.ts`.
