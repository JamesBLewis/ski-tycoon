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

`Game` (`new Game(seed, difficulty)`; `DIFFICULTIES` in `config.ts` sets starting money and the bank's base facility)
owns the clock, money and ledger, the entity lists (`lifts`, `runs`, `buildings`, `roads`, `lots`) and one instance of
each subsystem: `skiers`, `weather`, `patrol`, `groomers`, `crew`, `tickets`, `traffic`, `wildlife`, plus `terrain` and `forest`.
All building and demolition goes through its methods (`addLift`, `addRun`, `addBuilding`, `addRoad`, `addLot`, `resizeLot`, `sculpt`,
`setLiftUpgrade`, `setRunUpgrade`, ...), which validate, charge, and return `{ ok, reason, item }`.

- `tick(realDt)` scales by the player's speed setting and by `game.nightPace` (1 by day; `WORKING_NIGHT_PACE`
  while the mountain is `idle` but cats or patrol are out; `EMPTY_NIGHT_PACE` when nothing is moving: gentle on
  purpose), then calls `step(dt)` in slices of at most 0.1 s. A test that counts per-step changes at night should
  call `tick(0.1 / game.nightPace)`.
  Tests drive the game by calling `tick(0.1)` in a loop.
- Time: `GAME_MIN_PER_SEC = 2`, so 30 real seconds is one game hour. `time` is in game minutes; `hour` and `day` derive from it.
  A new game starts at 06:36. Daily events fire inside `step` with `crossed(hour)`: weather at 05:00, crew dispatch
  before opening, the patrol sweep `SWEEP_AFTER` last chair (deadline `SWEEP_BY`), grooming after closing, `closeDay`
  three hours after the last lift shuts. A fine after `closeDay` lands in the next day's ledger.
- Events (`game.on(name, fn)`): `structures` (something was built, removed or upgraded), `terrain`, `toast`, `goal`,
  `dayEnd`, `seasonEnd` (with a `SeasonReport`), `bankrupt`, `gate`, `avalanche`, `saveable`. The renderer and UI subscribe; the sim
  never calls them directly.
- `game.toast(text, kind, at?)` is how the player is told anything. Each one is kept in `game.notices` (the inbox,
  `NOTICES_KEPT`) with a place: `at` if given, otherwise `game.locate(text)`, which finds the first lift, run, building
  or car park named in the message. `game.fine(amount, why, at?)` charges and toasts.
- Demolition costs money: every `remove*` spends `demolitionCost(built)` (`DEMOLISH_SHARE` of the build price).
- After any structural change call `game.changed()`. It re-syncs crew and ticket desks, rebuilds the graph, recomputes
  issues and the fair ticket price, and emits `structures`.

### Seasons, the board and the bank

`Weather` groups days into winters of `SEASON_DAYS` (14). `seasonDay` picks the temperature curve (mild, cold, thaw),
the crowd factor (`crowds`) and the month shown in the UI; `vintage(season)` makes a winter lean or bumper and is a
pure function of the seed, like every day's weather. When `nextDay()` rolls into a new winter the base is reset to
`openingBase`. The daytime `rate()` is what guests see falling and what dusts the runs; only `PACKING` of it reaches
the base, which also settles and melts (`meltRate`), so the snowpack curve is tuned there rather than by the rates.

`Game.season` accumulates guests, operating profit (takings less running costs; construction and rewards excluded)
and rating in `closeDay`. After the last day `endSeason` scores them against `game.targets`, pays `STAR_BONUS` per
target met, emits `seasonEnd`, sends every guest home and sets next winter's targets with `nextTargets` (the fixed
ladder in `TARGETS`, or 5% better than the winter just gone, whichever is more). `openSeason` runs at 05:00 next
morning: there is no summer. `buildDemo` sets its own first-season targets because it starts as a going concern.

Money can go negative. `closeDay` charges `LOAN_RATE` on `game.loan` and a steeper rate on an overdraft, then
`checkSolvency` rolls the overdraft into the loan while `loanLimit` (a base facility plus a share of `assetValue`)
allows; `RED_DAYS` day-ends overdrawn at the limit sets `bankrupt`, which stops `tick` for good: the game is over
(the UI's card says the resort has been sold) and only a new game follows.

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

A fixed pool of `Skier` objects driven by a state machine (`St`: Walk, Queue, Ride, Ski, Inside, Fallen, Hurt, Ticket,
Load, Sleep, Stuck).
Decisions happen only when a guest arrives at a graph node (`arriveAt` then `choose`): mode (`free`, `food`, `loo`,
`home`) picks a field to follow, otherwise edges are weighted by the `PREF` skill-versus-difficulty matrix. Mood changes
go through `joy()` and are explained with `think()`, which feeds the Guests panel.

A guest's day: `Traffic` delivers them by bus or car, `spawn(lotId, delay)` creates them, they queue at a ticket desk
(`Tickets`), run their errands, then walk to their base node. Guests are not saved.

Errands (`planErrands` in `sellTicket`) are buildings to call at before the snow: the nearest hire shop within
`SERVICE_REACH` for `HIRE_SHARE` of each skill level, then the ski school for `LESSON_SHARE`. They reuse the `'enter'`
walk and `St.Inside`; a full shop means waiting by the door (`tries`), not skipping lunch. A lesson raises `sk.skill`.

The school teaches by level (`SCHOOL_CLASSES`): `game.schoolClasses` says which classes have terrain right now
(first-timers need an open magic carpet and a green run, improvers a blue, the steeps clinic a black) and
`game.teaches(skill)` gates the lesson errand. `addBuilding` refuses a school with no first-timers' class (a saved
one is restored regardless) and an open school that loses its nursery slope shows up in `game.issues`.

Staying the night: `book` (in `spawn`) gives some arrivals `hotelId` and `nights` while a chalet or hotel has beds
(`Building.booked`, recounted every frame). In `home` mode a booked guest follows `graph.bedField(hotelId, tol)`
(a Dijkstra field to the junctions within `AMENITY_RADIUS` of that building, built lazily per graph) instead of
`home`, and from any base walks straight to the door. `checkIn` charges the room and sets `St.Sleep` until `wakeAt`;
before mid-afternoon it is only a rest (`napping`) and nothing is charged. `wake` resets their needs, charges
`ticketFor(true)` and marks them `resident`, which is what lets `targetGuests` exceed the road's capacity.
`skiers.awake` (not `count`) is what "the mountain is empty" means (`game.idle`), and the end-of-day sweep puts booked guests
to bed rather than removing them. Guests who are at a junction before the lifts open wait there (`early`).

### Run kinds

`Run.kind` (`RunKind`, `RUN_KINDS` in `sim/runs.ts`) is `piste`, `track` or `glade`, and `planRun` takes it: a cat track
must be green (`TRACK_MAX_SLOPE`) but needs almost no drop; a glade grades one harder than its pitch, is never groomed
(`run.groomable`), and thins the forest (`Forest.thinAlong`) instead of clearing it. Only a piste can `needsWinch`:
a track is validated on its sustained pitch, so it may have one steep step, and the cats drive it regardless. `Game.changed` refreshes each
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

### Terrain parks

`Run.park` lays out `run.features` (`layOutPark`: kickers, rails and boxes down alternate sides). A feature's `s` is
where a guest leaves the snow: `ridePark` gives park rats `sk.air` (0 to 1 over `FEATURE_LENGTH`) from there, and on
the way up a kicker `sk.rise`, read from `kickerProfile(d)`, so they ride the take-off rather than through it.
`kickerGeometry` is built from the same profile with its lip at the origin; the renderer lays every feature along the
slope between its two ends (`tilt`), so nothing is half buried or left hanging. Models must be closed and wound
outwards (the material is single-sided): `tests/park.test.ts` checks the kicker.

### Skill, challenge and injuries

Ability and difficulty share one scale: 0 to 1 green, 1 to 2 blue, 2 to 3 black, 3 up double black (`slopeGrade`
in `config.ts`; `Math.floor` of it is the old integer class). `Skier.ability` is continuous and `Skier.skill` is
always its floor; `RunPlan.grade` is the continuous version of `difficulty`. `Run.hazards()` is what the state of
the run adds (moguls, ice, thin cover, crowding, minus a little for corduroy), `Run.challenge` is grade plus those,
and `game.challenge(run)` adds the weather. `skiers.margin(sk, run)` is challenge minus ability minus `COMFORT`:
positive means out of their depth, and `fallRate`, `injuryChance`, `crashRate` and `practiceGain` (pure functions at
the top of `sim/skiers.ts`) all take it. `improve` is the only place ability changes (lessons, clean descents).

The graph routes on `plan.difficulty`, not on the state of the snow: guests go by the trail map. That is the point
of the system. A neglected blue still attracts intermediates, and the consequence is falls and injuries rather than
the run quietly dropping out of their network. `Skier.wary` is the only feedback: one frightening descent and they
avoid that run for the day. `Run.rating` (difficulty plus one when `rough`) still drives how they ski and feel.

Every injury goes through `fall(sk, run, chance, cause)` and `game.injured(run, cause)`. `blame` decides the cause:
`conditions` means the run would have been within them had it been looked after, and is the one that costs
reputation directly. `closeDay` folds the day into `game.injuryRate` (per 100 guests), which scales demand through
`safetyFactor`. `Run.shut` is the player's rope: `closed` becomes `'shut'`, and `Run.out` (no snow, or shut) is what
"not part of the mountain" means everywhere (the graph, demand, the ground paint).

### The base lodge and tickets

Every game has one `fixed` building, `game.base` (`BUILDING_TYPES.base` at `BASE_SPOT`): ticket windows, a canteen and
toilets. It cannot be demolished or shut; `upgradeBase()` raises `Building.level` through `BASE_LEVELS` (windows,
capacity, cost), and `fromSave` gives one to saves from before it existed. `Tickets` builds its desks only from
buildings with `type.tickets`. Each window serves one guest at a time (`desk.serving`): the next in line is called
to a free window, walks up, and the sale takes `SERVICE` seconds once they are standing there (`skiers.atDesk`), which
is what makes the morning queue. `desk.queue` holds everyone at the desk, served or waiting; `tickets.waiting(d)` is
the line behind the windows. The line is `TICKET_COLS` files: a guest takes the next file across when they join
(`sk.file`, `desk.joined`) and their place is how many are waiting ahead of them in that file (`fileLength`), so
nobody moves sideways when somebody is served. The base lodge's model reads the same constants (`VILLAGE_DESK`,
`WINDOW_GAP`, `LINE_BACK`, ...) to put its windows and ropes where the queue stands; change them together. Things that count "extra" amenities (goals, fair price, demand) skip `type.fixed`.

### Ski patrol (`sim/patrol.ts`)

`Patrol.team` is one `Patroller` per hire (odd hires bring a sled, even ones a dog), a small state machine
(`off`, `post`, `walk`, `ski`, `wait`, `ride`, `attend`, `tow`) following `legs` planned by Dijkstra over `dayGraph`
using only lifts that are `rideable`. With no lift route they climb (`CLIMB`), so a breakdown does not strand them.
By day they stand at the tops of the highest lifts and answer `report()` calls; a casualty nobody is assigned to
within `GIVE_UP_AFTER` is `FINE_ABANDONED`. At `lastChair()` every run is marked unswept; `startSweep()` first runs
`catchOut()` (one or two skiing guests become `St.Stuck`), then each free patroller takes the busiest unswept run for
the least travel, skis it top to bottom and finds anyone within `FIND_WITHIN`. `endSweep()` at `SWEEP_BY` fines
`FINE_NIGHT` per guest still stuck. Lifts stay staffed and turning while `patrol.sweeping` (`lift.reserved`), and
`Groomers.dispatch` leaves a run alone until it is `swept` or `patrol.sweepOver`. Stuck guests do not count as
`skiers.awake`, so they never hold up the night. A run is closed (`'shut'`) while `awaitingCat` or being groomed in
opening hours.

Avalanche control is a third kind of job (`control`, after rescues and before the sweep): from `CONTROL_LEAD` hours
before opening until last chair, each free patroller takes one of `avalanches.loaded` (most dangerous for the least
travel), rides up and skis it from the top. Only the last leg counts as the work: at `run.crown` they call
`avalanches.skiCut(run)` and, if it releases, stand and watch it run; at the bottom `avalanches.controlled(run)`.
`patrol.controlling(runId)` keeps the run shut until then.

One casualty per patroller: `dispatch` first drops any call whose `patId` is not that patroller's current rescue job,
so nobody is counted as on the way who is not. In `tow` the casualty is `sk.inSled`, placed `SLED_BACK` behind
whoever is towing (`strapIn`); the renderer gives a dog handler a sled for the trip down. `patrol.dogSpot(p)` says
where a handler's dog is (`lead`, `heel`, `seat` beside them on a chair wide enough and empty, `lap` otherwise,
`alongside` a surface lift) and the renderer only reads it.

### Steep surface lifts and avalanches (`sim/avalanche.ts`)

Two separate things. A surface lift with `lift.steep > 0` throws riders off: `skiers.updateLifts` rolls
`tumbleRate(steep, ability)` per unit of line travelled, and `tumble` puts the rider on the nearest open run
(`putOnRun`) and calls `fall` with `tumbleInjury(steep)` and cause `'lift'` (or strands them if no run is near). That
draws from `game.rng` only when such a lift exists. A rescue never sets off a slide.

Avalanches come from the weather. `Run.load` is the unsettled new snow on a run's start zone (cm, saved, cleared by
`openSeason`): `avalanches.snow(cm, hours)` adds the overnight fall (`newWeatherDay`) and the daytime rate (`step`) to
every run and settles it over `SETTLE_HOURS`. `loading(maxSlope, load)` is the danger, 0 to 1: nothing below
`START_PITCH` degrees or `LOADING_SNOW` cm, and never a cat track. On the demo that means the three runs with a pitch
of 28° or more, about six times in four winters.

`avalanches.closedForControl(run)` (read by `refreshStates`, so the run is `'shut'`) is true while a slide is running
or, with any patrol on the payroll, while the run is loaded or a patroller is still on it doing control. `skiCut`
rolls `controlRelease(danger)` unless anybody is below (`below`), and zeroes the load either way; a slide with cause
`'control'` buries nobody and leaves less debris. With no patrol the run opens loaded (an entry in `game.issues`,
refreshed by `game.checkIssues()`): each guest crossing `run.slab` (the middle of the steepest stretch; `run.crown` is
its top) rolls `skierTrigger(danger)` in `skierOn`. That is about one real avalanche in four winters of the demo with
nobody hired, and none with one patroller or more.

A `Slide` releases a little above the skier (or just below the patroller) and its `front` travels at `SLIDE_SPEED`
until the pitch eases; `skiers.bury` turns everyone it reaches on that run (and riders on any surface lift in its
path) into a buried casualty (`sk.buried`, `St.Hurt`, an ordinary patrol call). When it stops, the run takes `debris`
and the resort is fined `FINE_BURIED` a head. Slides are not saved. `Avalanches` rolls its own `Rng`, never
`game.rng`, so a winter without one plays out exactly as it would have.

### Vehicles on the snow (`sim/groomers.ts`, `sim/crew.ts`)

A grooming cat follows `run.laneOffset(lane)` up and down, but `Groomers.around` bends that line round anything in
`run.obstacles` (`run.dodge` with `CAT_CLEAR` of extra room), keeping to one side of a cluster (`cat.side`) and to the
piste where it can. At a lane end it drives a half-circle into the next lane (`cat.uturn`), and `steer` caps how fast
it can shift sideways. Travelling (`drive`) it moves where its nose points and slows while turning, so corners are
driven round. `route(..., clear)` samples extra points near obstacles on a piste and `avoid` bends any leg that would
pass a lift tower; the crew's snowmobiles use both with `SLED_CLEAR`.

People: `skiers.inTheWay(x, z, heading, half, out)` tells a vehicle how much to slow, which way to swing and whom it
is touching; `Groomers.brush` judges each new touch once (`HIT_CHANCE`): `skiers.hitBy` (an injury with cause
`'vehicle'` if they are on a run) or `nearMiss`. Skiers also give a cat working their run room. A collision between
skiers calls `shed`, which sets `sk.lostSkis` (1 or 2, never for a boarder) until they get up. A casualty nobody is
sent to, and a guest missed by the night sweep, go through `skiers.freeze`, which leaves a `Snowman` in
`game.snowmen` (saved, cleared by `openSeason`).

### Opening up each morning

A lift is `accepting` only if it is switched on, inside its hours, not broken, not on wind hold, and staffed. Staffing
comes from `Crew`: each operator rides a snowmobile from the village yard or a staff base to a post (lift, ticket desk,
or a building whose type has `staffed: true`) and the post opens when they arrive. `Building.serving` is `open && staffed`;
use it rather than `open` for anything guests interact with.

### Lifts

`planLift` validates a line. A chairlift or gondola is refused above its `maxSlope`; a surface lift is allowed up to
`BRAVE` degrees past it, with `plan.steep` (degrees over, also `lift.steep`) and a `plan.warning` the lift tool shows as
a chip. Code that searches for a sensible surface-lift line (`addNursery`) must ask for `steep === 0`, not just `valid`.
It places supports, each with a `role`. An aerial lift has a terminal at each end: a `station` support at the
bullwheel and a `mouth` support `plan.terminal` further along, both at `stationHeight` above a level deck, so the rope
runs level through the terminal and only climbs (to the first `tower`) from its mouth. A detachable terminal is long, so
the plan depends on that upgrade and `rebuild` is called when any upgrade is fitted. On sloping ground the deck is raised
(`lift.deckAt`, `game.surfaceAt`) and a ramp leads up to it under the queue. A carrier's position `u` runs once round the loop:
up the line, half a turn round the top bullwheel (`arc`), down, and round the bottom one; `cablePoint(u)` gives position
and heading. Riders board at `LOAD_AT` and get off at `L - UNLOAD_AT`, so nobody rides round a wheel. Guests go
queue (`St.Queue`, front row is the wait line) to load board (`St.Load`, `lift.loading`) to carrier (`St.Ride`). The queue
is a path: `sk.qT` is the distance still to shuffle (`slotT`, `mazePoint`), entered at `mazeEntry` through the turnstiles,
and only guests who have reached the wait line are let on to the board. `lift.scan[col]` opens the turnstile
paddle for that column of the queue (`gatePaddles` gives each paddle the column that walks through it).
A chair with three or more seats and the `lanes` upgrade (`lift.sideLanes`) has two straight lanes beside the maze on
the operator's side: `lift.singles` and `lift.school` (`laneQueue`, `sidePoint`, `sk.qLane`). `pickLane` sends guests
who have had a lesson to the class lane and one guest in three to singles when the maze has a queue. At the gate,
classes get first call on every other chair (`schoolTurn`), then the main line, and whatever seats that leaves go to
singles. Use `lift.waiting` and `lift.leaveQueue(id)` rather than `lift.queue` alone when counting or removing people.
A guest who joins any lane from off to one side walks to its mouth first (`walkToMouth`), not through the fences.
`speedAt(u)` is constant for fixed grips; detachable lifts and gondolas crawl inside `TERMINAL`, and carriers are kept an
equal time apart (`respace`), which is what makes them bunch in stations. Upgrades can declare a prerequisite (`needs`).

`lift.barOpen(c)` and `lift.doorOpen(c)` are pure functions of where a carrier is and whether it is loaded; the
renderer only reads them. A lift that `stows` (gondolas, and detachable chairs with bubbles) runs the `StowCycle` in
`lift.turn(dt, wanted, soon)`, called from `skiers.updateLifts`: `stowing` parks each empty carrier as it comes home
(`Carrier.parked`), `launching` puts one back on the rope every `loopTime / carriers.length`. Anything that walks
`lift.carriers` must skip parked ones.

`Game.markSlowZones` (in `changed`, after `markObstacles`) finds where a run of blue or harder meets a green one:
`run.slowZones` (from `SLOW_LEAD` above the meeting to the end of it) and two `run.banners` at the top of each, which
are also pushed into `run.obstacles`. `updateSki` caps speed through a zone (`SLOW_ZONE_SPEED`).

`Game.markObstacles` (in `changed`) finds towers and terminals standing on a piste: `lift.pads` (tower indices that get
a crash pad), `lift.fencedBase/fencedTop`, and `run.obstacles` in the run's `s`/`off` frame, which `run.dodge` steers
guests round (overlapping obstacles are merged, so leaving one never means entering the next).

### Car parks and snapping

Car parks are not buildings. A `Lot` (`sim/lots.ts`) is a rotated rectangle of sealed ground whose local +z faces the
road it hangs off; `lotLayout(w, d)` paints bays, aisles, an in lane (left) and an out lane (right) to fit, and
`fitWidth`/`fitDepth` round sizes to whole bays and rows. `Game.planLot` validates (both driveways within
`LOT_ROAD_REACH` of a road, no road through it, slope, overlaps). `Traffic` keeps per-bay occupancy (`traffic.bays`);
each car is routed to a specific bay via `lot.pathIn(bay)` and leaves via `lot.pathOut(bay)`, and pauses in the aisle
(`MANOEUVRE`) while it swings in, which is what makes a single busy car park jam. Each car that parks pays
`game.parkingFee` (ledger `parking`). A resort with no car park holds only `game.buses * GUESTS_PER_BUS` arrivals.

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
  saves keep loading. Follow that pattern when adding state. `v` is 2 since three goals were inserted mid-list
  (`fromSave` shifts a v1 `goalIndex`); `main.ts` accepts both. Add new goals at the end, or bump `v` again. `DEMO_SEED = 7` is the hand-checked demo mountain;
  `buildDemo` places things by searching for valid spots rather than fixed coordinates, so terrain changes do not break it.
- Tuning numbers live beside the code they affect (`sim/game.ts`, `sim/lifts.ts`, `sim/buildings.ts`, `sim/traffic.ts`,
  `sim/skiers.ts`, `sim/weather.ts`), not only in `config.ts`. Balance was last checked by simulating whole seasons of
  the demo (about 4,700 guests and $120k operating profit a winter, left alone, down from $230k before the rebalance),
  of one beginner chair with one or two green runs (about 1,100 guests and a loss of $300 to $600 a day: enough
  pressure to build, not enough to sink a new player; its two ticket windows give a morning wait of about an hour
  on the game's clock, which a kiosk or a lodge extension fixes) and of two double chairs with five runs and no amenities (about
  break-even). The fair ticket price grows with the square root of lifts and runs, so a big resort earns through
  numbers: buses cap out at `MAX_BUSES * GUESTS_PER_BUS`, and after that it takes car parks.
  The demo's three patrollers sweep about six of its ten runs but, taking the busy ones first, rarely miss anybody.
  Injuries: the demo as built hurts under 1 guest in 100; with grooming switched off that reaches 3 to 9 within
  three days, the rating drops about fifteen points and patrol cannot keep up. On the game's clock a guest fits in
  about two descents a day, which is why a single descent teaches (and risks) as much as it does.
  Do the same after changing costs or guest behaviour, since the tests assert relative outcomes (for example "an
  overpriced toilet gets fewer visits") rather than exact figures.
- The sim's `rng` is only drawn for hotels, hire and lessons when such a building exists, so a resort without them
  plays out exactly as it did before they were added. Keep new optional systems to that rule.
- Vehicles keep left.
- User-facing text uses Australian spelling (metres, centre, kerb).
