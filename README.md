# Ski Tycoon

A low-poly ski resort builder in the browser. Build lifts up the mountain and runs back down, get guests
to the snow, staff the place, and watch skiers and snowboarders ride it. Built with Three.js, TypeScript and Vite.

**Play it: https://ski.jameslewis.au/** (works on phones: drag to move, pinch to zoom, twist to rotate)

![The demo resort at midday](docs/resort.jpg)

| | |
|---|---|
| ![First buses of the morning and the queue for tickets](docs/village.jpg) | ![Snowcats grooming floodlit runs at night](docs/night.jpg) |
| ![A chairlift base station: scan gates, loading area, queue maze](docs/station.jpg) | ![A car park beside the valley road: painted bays, a way in and a way out, and a ticket kiosk](docs/parking.jpg) |

## Run it locally

```bash
npm install
npm run dev        # http://localhost:5173
```

| Command | What it does |
|---|---|
| `npm test` | Unit tests for the terrain, the simulation and the demo resort |
| `npm run test:e2e` | Plays the opening moves through the real UI in headless Chromium (needs `npm run dev` running and Playwright available). `TOUCH=1` plays it as a phone |
| `npm run build` | Type-check and build to `dist/` |
| `npm run build:single` | Build one self-contained `dist-single/index.html` |

Add `?start=demo`, `?start=empty` or `?start=random` to the URL to skip the title card.

Every push to `main` is tested, built and published to GitHub Pages by `.github/workflows/pages.yml`
(Settings → Pages → Source: **GitHub Actions**, custom domain `ski.jameslewis.au`).

## How to play

Pick **Easy**, **Normal** or **Hard** on the title card: it sets the money a new resort starts with and how much the
bank will lend.

1. **Lifts**: pick a type, tap the base station, tap the top station, then **Build**. A magic carpet, rope tow or
   T-bar can go up a slope steeper than it is meant for: the game warns you, and leaves the choice to you and your guests.
   Most of them will fall off it, some are hurt, and ski patrol has to fetch every one.
2. **Runs**: pick a piste, cat track or glade, tap the top of the run (beside a lift's top station), tap more points
   down the hill, then **Finish run**. A run is rated green, blue, black or double black from its steepest sustained pitch.
3. Everything has to connect: a lift needs a run leading down from its top, and a run needs to end at a
   lift, another run, the village or a car park. The dashed rings show where things link up, and the alert card lists anything broken.
4. Guests only ride a lift if they can get home on runs they can handle. Use the **Slopes** overlay to find terrain for each grade.
5. **Staff** (Mountain panel): every lift, ticket window, lodge and hut needs an operator. They ride out by snowmobile
   before first chair, and nothing opens until its operator arrives. Groomers drive the snowcats at night, mechanics fix
   breakdowns. Ski patrol waits at the top of the lifts, brings the injured down, and sweeps every run after last
   chair. One or two guests a day are still out there at closing time: miss one and it is a fine, so hire a patroller
   for every three runs or so.
6. **Getting here** (Mountain panel): a new resort has two shuttle buses of 40 seats. Contract up to five, and after
   that the only way to grow is a car park, which also earns a parking fee you set. **Build → Car Park**: tap beside a
   road, then tap the far corner; the bays, aisles, way in and way out lay themselves out to fit, and **Resize**
   repaints them. Draw new roads with **Build → Road**. Everyone buys a ticket first. The **Base Lodge** in the village
   sells them (and food, and has the toilets): tap it to **extend** it when the morning queue gets long, and put a
   kiosk wherever else guests arrive.
   Buildings snap to roads (facing them) and square up to their neighbours; turn **Snap** off to place them freely.
7. Tap a lift for its hours, comfort score and **upgrades**. A chair with three or more seats can have **singles and
   ski school lanes**: singles fill the seats the main line leaves empty, and classes get every other chair. Tap a run for its snow, grooming and upgrades
   (snowmaking, floodlights, winch anchor, terrain park).
8. Tap a guest to read their thoughts and see how well they ski. The **Guests** panel shows the most common
   thoughts, which tell you what to fix.
9. The ticket price is in **Finance**, with a cheaper afternoon ticket and the pass hotel guests get. A bigger,
   better resort supports a higher price. The bank and the marketing department are there too.
10. **Shape** moves earth: level a bench for a building, soften a pitch, or build a ramp.
11. A winter is 14 days, June to October. The card under the goal shows the board's three targets for it: guests,
    operating profit and average rating. Each one met by the last day is a star and a cash bonus, and next winter
    they ask for more. Stay overdrawn with no credit left for three days and the game is over: nobody will lend to
    you, and the resort is sold.
12. **Build → Ski Hire** and **Ski School** near where guests arrive; **Chalet** and **Hotel** anywhere a lift, a run
    or the village is a short walk away, including half way up the mountain. A ski school needs somewhere to teach:
    build a magic carpet and a green run first.
13. Keep the snow in order. A run left to turn to ice and moguls is still signed with its grade, guests of that
    grade still ski it, and they get hurt. Tap a run for its **Hazard**; groom it, or **Close the run** until you can.
    The **Mountain** panel keeps the safety record.

![The slope overlay](docs/slopes.jpg)

| Input | Action |
|---|---|
| Drag | Move the camera |
| Right-drag / two-finger twist | Rotate and tilt |
| Scroll / pinch | Zoom |
| `W A S D`, `Q E` | Move, rotate |
| `Space`, `1 2 3` | Pause, speed |
| `Enter`, `Esc`, `Z`, `R` | Confirm, cancel, undo a point, rotate a building |

## What is in the game

- **Mountain**: seeded procedural terrain with big flat-shaded facets, three summits, snow gum woodland and a pre-built village.
  The **Shape** tool raises, lowers, smooths and levels it; lifts re-plan their towers and runs are re-graded on the new ground.
- **Lifts**: magic carpet, rope tow, T-bar, double chair, quad chair and gondola. Towers are placed automatically.
  Each lift has its own hours and costs money for every hour it turns.
- **Stations that work like real ones**: the rope comes down from the first tower to a low terminal, and carriers
  swing round a bullwheel at each end. Guests scan in at turnstiles (which beep and swing aside) at the mouth of a switchback maze, walk its lanes, wait at timing gates behind
  the wheel, slide forward to the load board and sit as the next chair comes round. At the top they stand up short
  of the wheel and slide off down a ramp.
- **Lift upgrades**: triple or six-seat chairs, detachable grips, weather bubbles, heated seats, footrests, a loading carpet, a
  tunnel over a magic carpet, a summit café. Detachable chairs let go of the rope in a long terminal, crawl through
  it nose to tail and are flung back up to nearly twice the speed; six-seaters, bubbles and heated seats need them.
  Bubbles open in the station, close on the line, and the chairs are run into a barn overnight. Each lift has a comfort score that drops in cold, snow and storms unless riders are sheltered.
- **Runs**: free-form splines with adjustable width, draped on the terrain, with tree clearing and automatic difficulty
  rating. Runs that meet or cross merge into one piste. Three kinds: pistes (up to 128 m wide), cat tracks (narrow,
  gentle traverses that link runs) and glades (wide, never groomed, with the trees thinned rather than cleared, so
  guests weave between them; a grade harder than their pitch, and best after a snowfall). Upgrades: snowmaking, floodlights for night skiing, a winch
  anchor so snowcats can groom steep pitches, and a terrain park with kickers, rails and boxes.
- **Snow**: skiers wear a run from corduroy into moguls; a skied-out run skis a grade harder. Snow depth varies with
  altitude and weather, thin cover wears fast, and runs close when the snow runs out.
- **Skill and safety**: every guest has an ability on the same scale as the runs are graded on, and every run has
  a grade within its colour (an easy blue, a hard blue). Moguls, scraped icy snow, thin cover, crowds, storms and
  rain all make a run ski harder than its grade. Guests go by the trail map, so they find out the hard way: anyone
  skiing beyond their ability falls, the further beyond the more often and the worse, and somebody out of control
  ploughs into the skier in front. One bad descent puts a guest off a run for the day. Lessons raise ability, and
  so does every clean run near the edge of it, so guests who stay a few nights move up a level. Injuries go on the
  resort's safety record by cause; a poor record, above all one caused by neglected snow, costs reputation and
  keeps people away. A run can be roped off until the snowcats have been.
- **Grooming**: snowcats leave the shed after closing, drive up the pistes and groom each booked run lane by lane,
  once ski patrol has swept it. They swing round in a half-circle at the end of each lane, go round lift towers and
  terminals, and slow down and steer round anybody still on the hill (with a small chance of clipping them). A run with a cat on it is closed. Too many runs for the fleet and some are not
  finished by morning.
- **Ski patrol**: patrollers with a rescue toboggan or an avalanche dog (which runs ahead of them, takes the seat
  beside them on a chair with room to spare, and rides on their lap when there is none). They ski to casualties one
  at a time and bring each down strapped into a sled, and at closing they sweep the mountain, busiest runs first,
  riding the lifts back up for the next one. Too few and somebody is left out overnight, or lies hurt until they give
  up: both are fines.
- **Avalanches**: they come from the weather. A heavy fall of new snow (a storm, once or twice a winter) loads any
  run with a pitch of 28° or more, and a loaded run stays shut until ski patrol has skied it, which they start on before
  the lifts open. Sometimes that brings the snow down, on to an empty run, which is the point. With no patrol on the
  payroll the run opens as it is: rope it off yourself or a skier may set it off, and every guest buried is a fine and
  a rescue. Left alone, the new snow settles in about a day.
- **Queues**: each ticket window serves one guest at a time and a sale takes a few minutes, so a busload at a
  two-window lodge is a long line until you extend it or add a kiosk. The line stands in four files between two
  ropes, each guest stepping forward in their own file. Lift queues are a fenced switchback from the
  turnstiles to the wait line, with a singles lane and a ski school lane beside it on lifts that have them.
- **Slow zones**: where a blue or black run comes down on to a green one, two "SLOW" banners go up across the
  middle of the faster run just above the meeting. Skiers turn round them and ease right off until they are through.
- **Crashes**: a collision can knock a skier out of one or both skis, which lie in the snow with their poles until
  they have been fetched. Snowboarders keep their boards on, and skate side-on through the lift queues.
- **Snowmen**: a guest left out overnight, or hurt and never fetched, is remembered by a snowman in their hat and
  scarf where they were left. It stays until the next winter.
- **Lifts that behave**: restraint bars come down once a chair is away and go up for the top station, bubbles shut
  for the whole trip, gondola doors open only in the stations, and bubble chairs and cabins are run off the rope at
  night and fed back on one by one in the morning. A tower standing on a piste gets a yellow crash pad, a station
  gets a rope fence and a packed apron, and skiers go round both.
- **Seasons**: each winter opens mild in June on thin cover, turns cold and snowy through July and August, and thaws
  through September. Crowds follow the calendar (the opening weekend, the July school holidays, a long tail into
  spring). Some winters are bumper years and some are lean ones where the lower runs struggle; the outlook is known
  before the season opens. The board sets three targets for every winter and asks more of a resort that did well.
- **Weather**: a rolling forecast of clear, cloudy, snowy and stormy days, and rain when it is warm. Fresh snow is a
  powder day; storms put exposed lifts on wind hold; rain eats the base and keeps guests at home.
- **Guests**: four skill levels, skiers and snowboarders, with hunger, energy, happiness and a bladder. They arrive by
  bus or car, queue for a ticket, walk carrying their gear, queue for lifts, carve turns, steer around each other,
  fall on runs that are too hard, eat, and go home.
- **Tracks in the snow**: wombats, kangaroos and emus leave prints that weather away, are skied flat on a piste, and
  fill in fast when it snows. New snow also lies over the corduroy and rounds off the moguls until it is skied off or groomed in.
- **Wildlife**: wombats potter across the runs without a care, mobs of kangaroos and pairs of emus graze the lower
  slopes and bolt when skiers get close, and cockatoos and rosellas wheel over the trees until dusk. Guests love spotting them.
- **Getting there**: shuttle buses and cars drive the road network and queue behind one another. A car park is cleared,
  sealed ground beside a road, painted with as many bays as fit. Cars come in one driveway, drive the one-way lanes to their
  own bay and leave by the other; each one blocks the aisle while it swings in, so one car park serving everybody backs up
  onto the road. A car park away from the village is a second base area.
- **Staff**: operators ride out by snowmobile, park, and work their post on foot (beside the load board, or indoors at a
  shop or ticket window), then walk back and ride home; plus staff bases, groomers, lift mechanics and ski patrol.
- **Staying the night**: chalets and hotels take bookings of one to three nights from arriving guests, at a nightly
  rate you set. Hotel guests ski home to their door (or walk from the bottom), sleep, and are on the snow before
  first chair with a pass on the room bill: no drive, no parking space, no ticket queue. Worn out at lunchtime, they
  go back to the room for an hour and come out again. Beds let the resort hold more people than the road can bring.
- **Ski hire and ski school**: a share of guests arrive without gear, most of them beginners, and call at the hire
  shop on the way from the ticket window. The ski school runs three classes, each needing terrain to teach on:
  first-timers (a magic carpet and a green run, without which it cannot be built), improvers (a blue run) and a
  steeps clinic (a black run). Most come out a grade better and head for runs they could not ski that morning.
  Overcharge and they go without.
- **Buildings**: the base lodge every resort starts with (tickets, canteen and toilets, extendable twice), lodge, café,
  cocoa hut, toilets (free, or not: your call), lookout, ski hire, ski school, chalet, hotel, ticket kiosk, staff base;
  all of them snap to roads and to each other.
- **Economy**: construction, lift running costs, wages, power, upkeep, the bus contract and fines; lift tickets (full
  day, afternoon and hotel passes), food, rooms, hire, lessons, parking and toilet takings; three difficulty levels; a bank that lends against the resort
  and sells up a resort that stays overdrawn; radio and TV campaigns; a resort rating that drives demand; thirteen
  goals with cash rewards.
- **Day and night**: moving sun, dusk, glowing windows and floodlit pistes. The clock runs at the speed you set
  (pause, 1, 2 or 4 times; keys 1 to 3), and is eased along a little through the empty hours of the night.
- **Sound**: synthesised wind, lift machinery, carving skis and engines near the camera, and interface cues. Mute it in the menu.
- **Notifications**: everything the game tells you is kept behind the bell, newest first. Tap one (or the pop-up
  itself) and the camera goes to the lift, run, building or spot it is about.
- **Tools**: slope-difficulty overlay, labels, inspector panels, demolition (which costs money: think before you build), save to browser storage.
- **Demo resort** to watch straight away, plus empty and random mountains.

## Code map

```
src/
  config.ts          Shared constants (world size, slope thresholds, clock, money)
  core/              Seeded RNG and noise
  audio/sound.ts     WebAudio ambience and interface cues
  world/
    terrain.ts       Heightfield, queries (height, slope, raycast) and earthworks
    forest.ts        Tree positions and clearing
  sim/               Simulation only, no rendering (runs headless in tests)
    game.ts          Clock, money, goals, build/demolish API, issues, save data
    lifts.ts         Lift types and upgrades, tower placement, carriers, queues
    runs.ts          Spline sampling, difficulty rating, snow, grooming state, upgrades
    graph.ts         Resort navigation graph and route fields
    skiers.ts        Guest state machine and decisions
    buildings.ts     Building types and placement
    roads.ts         Road planning and the valley road
    lots.ts          Car parks: bay layout, entrance and exit paths
    snap.ts          Snapping structures to roads and to each other
    traffic.ts       Buses and cars: routing, car-following, parking
    tickets.ts       Ticket windows and their queues
    crew.ts          Operators and their snowmobiles
    groomers.ts      Snowcat fleet and route finding over the pistes
    patrol.ts        Ski patrol: posts, rescues, the evening sweep, fines
    avalanche.ts     Falling off lifts that are too steep; avalanches after heavy snow, and patrol's control work
    weather.ts       Seasons, forecast, snowfall, rain, temperature
    wildlife.ts      Wombats, kangaroos, emus and birds
    demo.ts          The demo resort
  render/
    world.ts         Scene, lighting, instanced guests/trees/vehicles, previews
    ground.ts        Canvas texture for runs, roads, village, overlays and night lighting
    models.ts        Low-poly models built in code
    meshkit.ts       Box/roof/cylinder mesh builder
  input/
    camera.ts        Orbit camera, mouse and touch
    tools.ts         Lift, run, road, building, shape, demolish and select tools
  ui/ui.ts           HUD, panels, labels, title card
```

`window.app` exposes the running game (`app.game`, `app.world`, `app.rig`, `app.tools`) for poking at it from the console.

## Not built yet

- Music.
- Guests are not saved: loading a resort starts the day with an empty mountain.
- Roads do not bridge or tunnel, and vehicles never overtake.
- Lessons happen indoors: there is no instructor leading a snake of beginners down the nursery slope yet.
- Guests never knowingly choose a run above their level, so nobody is hurt showing off on a black they had no
  business on. They get into trouble when a run skis harder than it is signed, or when it is the only way down.
- Summer. The off-season passes in a blink between one winter's report and the next one's opening day.
- Balance is checked by simulating whole seasons of the demo and of a one-lift start. Most numbers live in
  `sim/game.ts`, `sim/lifts.ts`, `sim/buildings.ts`, `sim/weather.ts`, `sim/traffic.ts` and `sim/skiers.ts`.
