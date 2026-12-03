import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { GATE_OPEN, LIFT_TYPES, LIFT_UPGRADES, LOAD_AT, NOSE, stationHeight, TERMINAL, UNLOAD_AT } from '../src/sim/lifts';
import { TRACK_CAP } from '../src/sim/wildlife';
import { planRoad } from '../src/sim/roads';
import { CAR_SEATS, GUESTS_PER_BUS } from '../src/sim/traffic';
import { lotFromRoad } from '../src/sim/snap';
import { St } from '../src/sim/skiers';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 400000) game.tick(0.1);
};

describe('lift operations', () => {
  it('closes each lift at its own time and charges for the hours it runs', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const [beginner, main] = game.lifts;
    game.setLiftHours(beginner.id, 8, 13);
    until(game, 12);
    expect(beginner.accepting).toBe(true);
    expect(main.accepting).toBe(true);
    until(game, 14.9);
    expect(beginner.accepting).toBe(false);
    // (It only turns now if a patroller is riding it back up to their post.)
    if (!beginner.reserved) expect(beginner.running).toBe(false);
    expect(main.accepting).toBe(true);
    // Five hours of loading for the early closer, plus the queue left at closing time and one ride's
    // worth of clearing the line (on the game's compressed clock a ride up takes over an hour).
    const rideHours = (beginner.rideTime * 2) / 60;
    expect(beginner.costToday).toBeGreaterThan(beginner.runCost * 4.9);
    // (and, now and then, a patroller riding back up to their post after bringing somebody down).
    expect(beginner.costToday).toBeLessThan(beginner.runCost * (5.6 + 2 * rideHours));
    expect(main.costToday).toBeGreaterThan(main.runCost * 6.3);
    expect(game.ledger.lifts).toBeLessThan(0);
    // After that it only turns if a patroller needs a ride back up to their post.
    const frozen = beginner.costToday;
    until(game, 16);
    expect(beginner.costToday).toBeLessThanOrEqual(frozen + beginner.runCost * rideHours);
    expect(game.isOpen).toBe(true);
    until(game, 17.2);
    expect(game.isOpen).toBe(false);
    expect(game.lifts.every((l) => !l.accepting)).toBe(true);
    // Nobody is left queueing long after the last chair, and only the odd rider who boarded on the
    // stroke of five is still on the long ride up. Once the hill has been swept there is nobody at all.
    until(game, 19);
    expect(game.skiers.pool.filter((s) => s.alive && s.state === St.Queue).length).toBe(0);
    expect(game.skiers.pool.filter((s) => s.alive && s.state === St.Ride).length).toBeLessThan(4);
    until(game, 19.7);
    expect(game.skiers.pool.filter((s) => s.alive && (s.state === St.Ride || s.state === St.Queue)).length).toBe(0);
    // The network itself is sound (a busy run may be asking for a groomer by now).
    expect(game.issues.filter((i) => !i.text.includes('grooming'))).toEqual([]);
  });

  it('lines guests up in a switchback without anyone sharing a spot', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const lift = game.lifts[1];
    const seen = new Set<string>();
    const p = { x: 0, z: 0 };
    let prev = { x: 0, z: 0 };
    for (let i = 0; i < 80; i++) {
      const dir = lift.queueSlot(i, p);
      expect(Math.abs(dir)).toBe(1);
      const key = `${p.x.toFixed(1)},${p.z.toFixed(1)}`;
      expect(seen.has(key)).toBe(false);
      seen.add(key);
      // The line is continuous: each pair stands next to the pair in front.
      if (i > 0 && i % 2 === 0) expect(Math.hypot(p.x - prev.x, p.z - prev.z)).toBeLessThan(5);
      if (i % 2 === 0) prev = { ...p };
      expect(Math.hypot(p.x - lift.a.x, p.z - lift.a.z)).toBeLessThan(45);
    }
  });
});

describe('snow and grooming', () => {
  it('wears runs down through the day and grooms them overnight', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const skipped = game.runs[2];
    game.setRunGroom(skipped.id, false);
    until(game, 16.9);
    const busy = game.runs.filter((r) => r.visitsToday > 20);
    expect(busy.length).toBeGreaterThan(3);
    console.log('end of day:', game.runs.map((r) => `${r.name} ${Math.round(r.condition)}% (${r.visitsToday} descents)`).join(', '));
    for (const r of busy) expect(r.condition).toBeLessThan(90);
    const worn = skipped.condition;
    const cashBefore = game.ledger.grooming;
    until(game, 7.8, 2); // the cats knock off just before the lifts open
    console.log('next morning:', game.runs.map((r) => `${r.name} ${Math.round(r.condition)}%`).join(', '), 'day 1:', JSON.stringify(game.history[0]));
    for (const r of game.runs) {
      // The last guests home may leave a few tracks behind the snowcat.
      // An ungroomed run stays bumped up (a little fresh snow overnight only softens it).
      if (r === skipped) expect(r.condition).toBeLessThan(worn + 20);
      else if (r.groom) expect(r.condition).toBeGreaterThan(93);
      expect(r.grooming).toBe(false);
    }
    expect(game.history[0].expenses).toBeGreaterThan(-cashBefore);
    // Every cat has stopped work and is in, or heading back to, the shed.
    expect(game.groomers.cats.length).toBe(2);
    expect(game.groomers.cats.every((c) => c.state !== 'groom')).toBe(true);
  });

  it('makes a skied-out run ski a grade harder until it is groomed', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const green = game.runs.find((r) => r.difficulty === 0)!;
    green.condition = 25.1;
    expect(green.rating).toBe(0);
    expect(green.wear(green.length)).toBe(true);
    game.runWentRough(green);
    expect(green.rating).toBe(1);
    expect(game.issues.some((i) => i.id === green.id)).toBe(true);
    const before = game.money;
    expect(game.groomNow(green.id)).toBe(true);
    expect(game.money).toBe(before - game.groomNowCost(green));
    // A snowcat has to drive out from the shed and work the run pass by pass.
    expect(green.condition).toBeLessThan(30);
    let sawCat = false;
    // (Called out this late it is still at it when the day shift starts; it finishes the job overnight.)
    for (let i = 0; i < 14000 && (green.grooming || green.condition < 99); i++) {
      game.tick(0.1);
      sawCat ||= green.grooming;
    }
    expect(sawCat).toBe(true);
    expect(green.condition).toBeGreaterThan(95);
    expect(green.rating).toBe(0);
    expect(game.issues.some((i) => i.id === green.id)).toBe(false);
  });
});

describe('corduroy', () => {
  it('only shows where a snowcat has actually groomed', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    // The demo resort was groomed overnight, except runs that are off the list.
    for (const r of game.runs) expect(r.groomed).toBe(r.groom ? r.groomLanes : 0);
    // A brand-new run is fresh snow with no corduroy on it.
    const run = game.runs.find((r) => r.groom && r.groomLanes >= 2)!;
    const fresh = game.addRun(run.pts.map((p) => ({ x: p.x + 1, z: p.z })), run.width, { free: true });
    if (fresh.ok) expect(fresh.item!.groomed).toBe(0);

    // After the lifts close, a cat works the run one pass at a time: up the first, down the second.
    until(game, 17);
    run.groomed = 0;
    run.condition = 40;
    expect(game.groomNow(run.id)).toBe(true);
    let lastDone = 0;
    for (let i = 0; i < 20000 && !(run.grooming && run.groomLane === 1 && run.groomDone > 1.5); i++) {
      game.tick(0.1);
      const cover = Math.max(run.groomed, run.groomDone);
      expect(cover).toBeGreaterThanOrEqual(lastDone);
      lastDone = cover;
    }
    expect(run.grooming).toBe(true);
    expect(run.groomedSpan(0, run.groomDone)).toEqual([0, run.length]);
    const second = run.groomedSpan(1, run.groomDone)!;
    expect(second[0]).toBe(0); // the second pass started at the top
    expect(second[1]).toBeGreaterThan(run.length * 0.4);
    expect(second[1]).toBeLessThan(run.length);
    expect(run.groomedSpan(2, run.groomDone)).toBeNull();
    // Morning comes before the cat is done: the corduroy stays exactly where it got to.
    const done = run.groomDone;
    game.groomers.endNight();
    expect(run.grooming).toBe(false);
    expect(run.groomed).toBeCloseTo(done, 1);
    // And it survives a save.
    const loaded = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(loaded.runById(run.id)!.groomed).toBeCloseTo(done, 1);
    // Finishing a run covers every pass.
    run.startGrooming();
    run.finishGrooming();
    expect(run.groomed).toBe(run.groomLanes);
  });
});

describe('lift upgrades', () => {
  it('makes a chair carry more, run faster, ride storms out and feel better', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const quad = game.lifts.filter((l) => l.type.key === 'quad').sort((a, b) => b.topAltitude - a.topAltitude)[0];
    const before = { cap: quad.capacityPerHour, ride: quad.rideTime, cost: quad.runCost, fine: quad.comfort(-2), storm: quad.comfort(-12, true, true) };
    expect(before.storm).toBeLessThan(before.fine - 20);
    expect(quad.topAltitude).toBeGreaterThan(quad.windLimit);

    // Six-seaters and bubbles are only built on detachable lifts.
    expect(game.setLiftUpgrade(quad.id, 'seats').ok).toBe(false);
    expect(game.setLiftUpgrade(quad.id, 'bubble').ok).toBe(false);
    expect(game.setLiftUpgrade(quad.id, 'detachable').ok).toBe(true);
    const cash = game.money;
    expect(game.setLiftUpgrade(quad.id, 'seats').ok).toBe(true);
    expect(game.money).toBe(cash - LIFT_UPGRADES.seats.cost(quad));
    expect(quad.seats).toBe(6);
    expect(game.setLiftUpgrade(quad.id, 'seats').ok).toBe(false);
    expect(game.setLiftUpgrade(quad.id, 'tunnel').ok).toBe(false);
    for (const u of ['bubble', 'heated', 'footrests'] as const) expect(game.setLiftUpgrade(quad.id, u).ok).toBe(true);
    expect(quad.capacityPerHour).toBeGreaterThan(before.cap * 2);
    expect(quad.rideTime).toBeLessThan(before.ride * 0.8);
    expect(quad.runCost).toBeGreaterThan(before.cost);
    expect(quad.comfort(-2)).toBeGreaterThan(before.fine + 25);
    // Under a bubble, the weather barely registers.
    expect(quad.comfort(-2) - quad.comfort(-12, true, true)).toBeLessThan(8);
    expect(quad.windLimit).toBeGreaterThan(0.8);
    // A loading carpet does nothing for a lift that already crawls past the load board.
    const speed = quad.speed;
    expect(game.setLiftUpgrade(quad.id, 'loader').ok).toBe(true);
    expect(quad.speed).toBe(speed);
    // Stopped for the night (once ski patrol has finished riding it for the sweep), bubble chairs are in the barn.
    until(game, 3, 2);
    expect(quad.running).toBe(false);
    expect(quad.garaged).toBe(true);

    // Upgrades survive a save.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    const same = again.liftById(quad.id)!;
    expect([...same.upgrades].sort()).toEqual([...quad.upgrades].sort());
    expect(same.seats).toBe(6);
  });

  it('builds a summit cafe that belongs to its lift', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    const count = game.buildings.length;
    expect(game.setLiftUpgrade(lift.id, 'cafe').ok).toBe(true);
    const cafe = game.buildings.find((b) => b.liftId === lift.id)!;
    expect(cafe.type.key).toBe('cafe');
    expect(Math.hypot(cafe.x - lift.b.x, cafe.z - lift.b.z)).toBeLessThan(50);
    game.removeBuilding(cafe.id);
    expect(lift.has('cafe')).toBe(false);
    expect(game.setLiftUpgrade(lift.id, 'cafe').ok).toBe(true);
    game.removeLift(lift.id);
    expect(game.buildings.length).toBe(count);
  });

  it('gives beginners a magic carpet and a nursery slope', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const carpet = game.lifts.find((l) => l.type.key === 'carpet')!;
    expect(carpet).toBeTruthy();
    expect(carpet.plan.grade).toBeLessThan(LIFT_TYPES.carpet.maxSlope);
    // The belt hugs the snow rather than hanging from towers.
    for (const s of carpet.plan.supports) expect(s.top - s.ground).toBeLessThan(0.5);
    expect(game.setLiftUpgrade(carpet.id, 'bubble').ok).toBe(false);
    game.money = 1e6;
    expect(game.setLiftUpgrade(carpet.id, 'tunnel').ok).toBe(true);
    expect(carpet.shelter).toBe(1);
    until(game, 13);
    expect(carpet.ridersToday).toBeGreaterThan(10);
    expect(game.issues.filter((i) => i.kind === 'lift' && i.id === carpet.id)).toEqual([]);
  });
});

describe('roads and parking', () => {
  it('caps arrivals by bus seats and parking, and lets roads open up new car parks', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    expect(game.carParks.length).toBe(2);
    expect(game.carParks.map((l) => l.bays)).toEqual([18, 18]);
    const BUS_CAPACITY = game.buses * GUESTS_PER_BUS;
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 180);

    // Nowhere to park away from a road.
    const spot = { x: -330, z: 430 };
    expect(game.nearRoad(spot.x, spot.z)).toBe(false);
    expect(lotFromRoad(game.roadNetwork, spot, { x: spot.x + 40, z: spot.z - 20 })).toBeNull();
    expect(game.addLot({ x: spot.x, z: spot.z, rot: 0, w: 41, d: 19.8 }).ok).toBe(false);
    // A road must branch off the network, and cannot go straight up a steep face.
    expect(planRoad([{ x: -330, z: 300 }, { x: -330, z: 200 }], game.terrain, game.roadNetwork).valid).toBe(false);
    const start = { x: -330, z: 557 };
    let pts: { x: number; z: number }[] | null = null;
    for (const dx of [0, -30, 30, -60, 60]) {
      const tryPts = [start, { x: spot.x + dx / 2, z: 500 }, { x: spot.x + dx, z: 452 }];
      if (planRoad(tryPts, game.terrain, game.roadNetwork).valid) { pts = tryPts; break; }
    }
    expect(pts).toBeTruthy();
    const before = game.money;
    const road = game.addRoad(pts!);
    expect(road.ok).toBe(true);
    expect(game.money).toBeLessThan(before);
    // Lay a car park along the new road, off its last stretch.
    let lot: ReturnType<typeof game.addLot> | null = null;
    const r = road.item!.samples;
    for (let i = r.length - 4; i > 4 && !lot?.ok; i -= 2) {
      for (const side of [1, -1]) {
        const p = r[i], q = r[i - 3];
        const tx = (p.x - q.x) / Math.hypot(p.x - q.x, p.z - q.z), tz = (p.z - q.z) / Math.hypot(p.x - q.x, p.z - q.z);
        const a = { x: p.x - tz * side * 8, z: p.z + tx * side * 8 };
        const spec = lotFromRoad(game.roadNetwork, a, { x: a.x - tx * 41 - tz * side * 20, z: a.z - tz * 41 + tx * side * 20 });
        if (!spec) continue;
        lot = game.addLot(spec);
        if (lot.ok) break;
      }
    }
    expect(lot?.ok).toBe(true);
    const extra = lot!.item!.bays * CAR_SEATS;
    expect(extra).toBeGreaterThan(40);
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 180 + extra);

    // Guests drive up, ski, and go home to their cars.
    until(game, 12);
    const drivers = game.skiers.pool.filter((s) => s.alive && s.homeLot >= 0).length;
    expect(drivers).toBeGreaterThan(40);
    expect(game.skiers.count).toBeLessThanOrEqual(game.arrivalCapacity);
    expect(game.issues).toEqual([]);

    // Roads survive a save, and a car park that loses its road stops counting.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(again.roads.length).toBe(1);
    expect(again.lots.length).toBe(3);
    expect(again.arrivalCapacity).toBe(BUS_CAPACITY + 180 + extra);
    game.removeRoad(road.item!.id);
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 180);
    expect(game.issues.some((i) => i.kind === 'lot' && i.id === lot!.item!.id)).toBe(true);
  });
});

describe('earthworks', () => {
  it('reshapes open ground, protects what is built, and saves the result', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    // The village and lift stations are off limits.
    expect(game.sculpt(0, 430, 'raise').ok).toBe(false);
    const lift = game.lifts[1];
    expect(game.terrainLocked(lift.a.x, lift.a.z)).toBe(true);

    // Open ground well away from everything.
    const spot = { x: 420, z: 330 };
    const h0 = game.terrain.heightAt(spot.x, spot.z);
    const cash = game.money;
    for (let i = 0; i < 4; i++) expect(game.sculpt(spot.x, spot.z, 'raise').ok).toBe(true);
    const h1 = game.terrain.heightAt(spot.x, spot.z);
    expect(h1).toBeGreaterThan(h0 + 8);
    expect(game.money).toBeLessThan(cash);
    expect(game.sculpt(spot.x, spot.z, 'lower').ok).toBe(true);
    expect(game.terrain.heightAt(spot.x, spot.z)).toBeLessThan(h1);
    // Levelling flattens the ground around the tap.
    const rough = () => Math.abs(game.terrain.heightAt(spot.x + 14, spot.z) - game.terrain.heightAt(spot.x - 14, spot.z));
    const before = rough();
    for (let i = 0; i < 6; i++) game.sculpt(spot.x, spot.z, 'level');
    expect(rough()).toBeLessThan(Math.max(0.6, before * 0.6));

    // Nothing built has been left invalid, and trees sit on the new ground.
    expect(game.issues).toEqual([]);
    const f = game.forest;
    for (let i = 0; i < f.count; i += 7) expect(Math.abs(f.y[i] - game.terrain.heightAt(f.x[i], f.z[i]))).toBeLessThan(0.01);

    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(Math.abs(again.terrain.heightAt(spot.x, spot.z) - game.terrain.heightAt(spot.x, spot.z))).toBeLessThan(0.2);
    expect(again.lifts.length).toBe(game.lifts.length);
    expect(again.runs.length).toBe(game.runs.length);
  });

  it('refuses earthworks that would break a run', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const run = game.runs[0];
    const p = run.plan, i = Math.floor(p.n * 0.8);
    let refused = '';
    for (let k = 0; k < 14 && !refused; k++) {
      const res = game.sculpt(p.x[i], p.z[i], 'raise');
      if (!res.ok) refused = res.reason;
    }
    expect(refused).toContain(run.name);
    expect(game.issues).toEqual([]);
  });
});

describe('staff, tickets and traffic', () => {
  it('names each member of staff, keeps them through a rehire and a save', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.setStaff('mechanics', 3);
    const names = game.staffNames('mechanics');
    expect(names).toHaveLength(3);
    const everyone = (['groomers', 'mechanics', 'patrol', 'operators'] as const).flatMap((r) => game.staffNames(r));
    expect(new Set(everyone).size).toBe(everyone.length);
    expect(everyone.every((n) => /^\S+ \S+$/.test(n))).toBe(true);
    game.setStaff('mechanics', 2);
    expect(game.staffNames('mechanics')).toEqual(names.slice(0, 2));
    game.setStaff('mechanics', 3);
    expect(game.staffNames('mechanics')).toEqual(names);
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(again.staffNames('mechanics')).toEqual(names);
  });

  it('opens nothing until the crew has ridden out, and sends them home at night', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    expect(game.hour).toBeLessThan(7);
    expect(game.crew.sleds.length).toBe(game.crew.posts().length);
    expect(game.crew.sleds.every((s) => s.state === 'home')).toBe(true);
    until(game, 6.75);
    expect(game.lifts.every((l) => l.unstaffed && !l.accepting)).toBe(true);
    until(game, 6.95);
    expect(game.crew.sleds.some((s) => s.state === 'out')).toBe(true);
    // The furthest lift is still waiting for its operator.
    expect(game.lifts.some((l) => l.unstaffed)).toBe(true);
    until(game, 8.3);
    expect(game.lifts.every((l) => l.accepting)).toBe(true);
    expect(game.buildings.filter((b) => b.type.staffed).every((b) => b.serving)).toBe(true);
    // Nobody is still sitting on a snowmobile: lift operators stand by the load board, the rest are indoors.
    for (const s of game.crew.sleds) {
      if (!s.post) continue;
      expect(s.duty).toBe('working');
      expect(s.inside).toBe(s.post.kind !== 'lift');
      if (s.post.kind === 'lift') {
        const lift = game.liftById(s.post.id)!;
        expect(Math.hypot(s.ox - lift.a.x, s.oz - lift.a.z)).toBeLessThan(lift.gauge + 8);
        expect(Math.hypot(s.ox - s.x, s.oz - s.z)).toBeGreaterThan(2);
      }
    }
    // An hour after last chair they would lock up, but ski patrol is still riding lifts for the sweep.
    until(game, game.closeHour + 1.02);
    expect(game.patrol.sweeping).toBe(true);
    expect(game.crew.working).toBe(true);
    expect(game.lifts.some((l) => !l.unstaffed)).toBe(true);
    // Once the sweep is over (or out of time) they walk back to where they parked before riding home.
    for (let i = 0; i < 400000 && game.crew.working; i++) game.tick(0.1);
    expect(game.patrol.sweeping).toBe(false);
    game.tick(0.1);
    expect(game.crew.sleds.some((s) => s.duty === 'toSled')).toBe(true);
    expect(game.crew.sleds.filter((s) => s.duty === 'toSled').every((s) => s.state === 'back')).toBe(true);
    expect(game.lifts.every((l) => l.unstaffed)).toBe(true);
    until(game, 2, game.day + 1);
    expect(game.crew.sleds.every((s) => s.state === 'home' && s.duty === 'off')).toBe(true);
    expect(game.lifts.every((l) => l.unstaffed)).toBe(true);
    // Being shut for the night is not a staffing problem.
    expect(game.issues.filter((i) => i.kind !== 'run')).toEqual([]);
  });

  it('leaves a lift shut when there is nobody to run it', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const posts = game.crew.posts().length;
    game.setStaff('operators', posts - 2);
    expect(game.issues.length).toBe(2);
    expect(game.issues[0].text).toContain('Hire another operator');
    until(game, 10);
    const shut = game.crew.unfilled();
    expect(shut.length).toBe(2);
    for (const p of shut) {
      if (p.kind === 'lift') expect(game.liftById(p.id)!.accepting).toBe(false);
      else expect(game.buildingById(p.id)!.serving).toBe(false);
    }
    // Housing limits the payroll until a staff base is built.
    game.setStaff('operators', 99);
    expect(game.staff.operators).toBe(game.crew.beds);
  });

  it('brings guests in by road and sells every one of them a ticket', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    let peakVehicles = 0, sawBus = false, sawCar = false, maxParked = 0;
    for (let i = 0; i < 400000 && game.hour < 12; i++) {
      game.tick(0.1);
      peakVehicles = Math.max(peakVehicles, game.traffic.vehicles.length);
      for (const v of game.traffic.vehicles) {
        if (v.kind === 'bus') sawBus = true;
        else sawCar = true;
      }
      for (const l of game.lots) maxParked = Math.max(maxParked, game.traffic.parkedIn(l.id) - l.bays);
    }
    expect(sawBus && sawCar).toBe(true);
    expect(peakVehicles).toBeGreaterThan(3);
    expect(peakVehicles).toBeLessThan(40);
    expect(maxParked).toBeLessThanOrEqual(0);
    expect(game.skiers.count).toBeGreaterThan(150);
    // Every ticket was sold over a counter, and the kiosks by the car parks took their share.
    const sold = game.tickets.desks.reduce((n, d) => n + d.soldToday, 0);
    expect(sold).toBe(game.guestsToday);
    expect(game.tickets.desks.length).toBe(3);
    for (const d of game.tickets.desks) expect(d.soldToday).toBeGreaterThan(15);
    expect(game.traffic.delayAvg).toBeLessThan(8);
    // By the small hours every car has gone home.
    until(game, 4, 2);
    expect(game.traffic.vehicles.length).toBe(0);
    expect(game.traffic.parkedTotal).toBe(0);
  });

  it('jams when one small car park has to take everybody', () => {
    const quiet = new Game(DEMO_SEED);
    buildDemo(quiet);
    const busy = new Game(DEMO_SEED);
    buildDemo(busy);
    // No buses, and one of the two car parks shut: every guest drives to the same gate.
    busy.setBuses(0);
    busy.setLotOpen(busy.carParks[1].id, false);
    until(quiet, 10.5);
    until(busy, 10.5);
    expect(busy.arrivalCapacity).toBe(busy.carParks[0].bays * CAR_SEATS);
    expect(busy.skiers.count).toBeLessThanOrEqual(90);
    expect(quiet.skiers.count).toBeGreaterThan(busy.skiers.count);
    // Eighteen cars all arriving at one gate back up down the road.
    expect(busy.traffic.delayPeak).toBeGreaterThan(quiet.traffic.delayPeak + 4);
  });
});

describe('toilets', () => {
  it('get used when free, and snubbed when they cost too much', () => {
    const free = new Game(DEMO_SEED);
    buildDemo(free);
    const dear = new Game(DEMO_SEED);
    buildDemo(dear);
    // (The base lodge has toilets too, but they come with the building: only the blocks charge.)
    const loos = (g: Game) => g.buildings.filter((b) => b.type.toilet && !b.type.food);
    expect(loos(free).length).toBeGreaterThanOrEqual(1);
    for (const b of loos(dear)) b.price = 6;
    until(free, 15);
    until(dear, 15);
    const visits = (g: Game) => loos(g).reduce((n, b) => n + b.visitsToday, 0);
    const income = (g: Game) => loos(g).reduce((n, b) => n + b.incomeToday, 0);
    expect(visits(free)).toBeGreaterThan(45);
    expect(income(free)).toBe(0);
    // Most would rather hold it; the desperate pay up and say so.
    expect(visits(dear)).toBeLessThan(visits(free) * 0.7);
    expect(income(dear)).toBeGreaterThan(0);
    const said = (g: Game, text: string) => g.skiers.pool.some((s) => s.alive && s.thoughts.some((t) => t.text.includes(text)));
    expect(said(dear, "I'm not paying $6 to use the toilet!")).toBe(true);
    expect(said(free, "I'm not paying")).toBe(false);
    expect(dear.rating).toBeLessThan(free.rating);
  });
});

describe('wildlife', () => {
  it('lives on sensible ground, keeps clear of the village, and delights guests who pass', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const w = game.wildlife;
    const count = (kind: string) => w.animals.filter((a) => a.kind === kind).length;
    expect(count('wombat')).toBeGreaterThanOrEqual(5);
    expect(count('kangaroo')).toBeGreaterThanOrEqual(9);
    expect(count('emu')).toBeGreaterThanOrEqual(4);
    expect(w.birds.length).toBeGreaterThan(12);

    // The same mountain always has the same animals in the same places.
    const again = new Game(DEMO_SEED);
    expect(again.wildlife.animals.map((a) => [a.kind, a.x, a.z])).toEqual(new Game(DEMO_SEED).wildlife.animals.map((a) => [a.kind, a.x, a.z]));

    let fled = false, moved = 0;
    const start = w.animals.map((a) => ({ x: a.x, z: a.z }));
    for (let i = 0; i < 400000 && game.hour < 15; i++) {
      game.tick(0.1);
      if (i % 40) continue;
      for (const a of w.animals) {
        if (a.state === 'flee') fled = true;
        expect(game.terrain.inBounds(a.x, a.z, 20)).toBe(true);
        expect(Math.hypot(a.x, a.z - 430)).toBeGreaterThan(100);
        expect(Math.abs(a.y - game.terrain.heightAt(a.x, a.z))).toBeLessThan(0.01);
      }
    }
    w.animals.forEach((a, i) => { if (Math.hypot(a.x - start[i].x, a.z - start[i].z) > 5) moved++; });
    expect(moved).toBeGreaterThan(w.animals.length * 0.7);
    expect(w.birdsOut).toBe(true);
    // Guests have noticed them, each kind at most once per guest.
    expect(w.sightingsToday).toBeGreaterThan(10);
    const said = game.skiers.pool.filter((s) => s.alive && s.thoughts.some((t) => /wombat|roo|emu/i.test(t.text))).length;
    expect(said).toBeGreaterThan(3);
    expect(fled).toBe(true);
    until(game, 21);
    expect(w.birdsOut).toBe(false);
  });
});

describe('lift stations', () => {
  it('brings the rope down to a low terminal and takes carriers round the wheels', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    const sup = lift.plan.supports;
    // Low at both ends, line height from the first tower on.
    expect(sup[0].top - sup[0].ground).toBeCloseTo(stationHeight(lift.type));
    expect(sup[sup.length - 1].top - sup[sup.length - 1].ground).toBeCloseTo(stationHeight(lift.type));
    // The rope runs level out to the nose of the terminal, and only then climbs to the first tower.
    expect(sup.map((x) => x.role).slice(0, 3)).toEqual(['station', 'mouth', 'tower']);
    expect(sup.map((x) => x.role).slice(-3)).toEqual(['tower', 'mouth', 'station']);
    expect(sup[1].top).toBeCloseTo(sup[0].top);
    expect(sup[1].d).toBeCloseTo(NOSE);
    expect(sup[2].top - sup[2].ground).toBeGreaterThanOrEqual(lift.type.cableH);
    expect(sup[2].d).toBeLessThan(25);
    // The loop is continuous: no jumps anywhere, including round both bullwheels.
    const p = { x: 0, y: 0, z: 0 }, q = { x: 0, y: 0, z: 0 };
    for (let u = 0; u < lift.loop; u += 0.5) {
      lift.cablePoint(u, p);
      lift.cablePoint(u + 0.5, q);
      expect(Math.hypot(p.x - q.x, p.z - q.z, p.y - q.y)).toBeLessThan(0.9);
    }
    // A fixed-grip lift keeps its carriers evenly spaced.
    const us = lift.carriers.map((c) => c.u).sort((a, b) => a - b);
    const gaps = us.map((u, i) => (i ? u - us[i - 1] : u + lift.loop - us[us.length - 1]));
    expect(Math.max(...gaps) - Math.min(...gaps)).toBeLessThan(1);
  });

  it('loads riders from the board and lets them off short of the top wheel', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    let sawBoard = false, lowest = Infinity, highest = 0;
    for (let i = 0; i < 400000 && game.hour < 10.5; i++) {
      game.tick(0.1);
      if (lift.loading.length) {
        sawBoard = true;
        expect(lift.loading.length).toBeLessThanOrEqual(lift.seats);
        for (const id of lift.loading) expect(game.skiers.get(id).state).toBe(St.Load);
      }
      for (const c of lift.carriers) {
        if (!c.riders.length) continue;
        lowest = Math.min(lowest, c.u);
        highest = Math.max(highest, c.u);
        expect(c.riders.length).toBeLessThanOrEqual(lift.seats);
      }
    }
    expect(sawBoard).toBe(true);
    expect(lift.ridersToday).toBeGreaterThan(12);
    // Nobody rides round a bullwheel: on at the board, off before the top.
    expect(lowest).toBeGreaterThanOrEqual(LOAD_AT);
    expect(highest).toBeLessThan(lift.L - UNLOAD_AT + 2);
  });

  it('keeps the rope level through a detachable terminal and climbs from its mouth', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    expect(lift.plan.terminal).toBeCloseTo(NOSE);
    expect(game.setLiftUpgrade(lift.id, 'detachable').ok).toBe(true);
    // The upgrade re-plans the line: the terminal is now long, and the rope stays under its roof.
    expect(lift.plan.terminal).toBe(TERMINAL);
    const sup = lift.plan.supports;
    expect(sup[1].role).toBe('mouth');
    expect(sup[1].d).toBe(TERMINAL);
    const p = { x: 0, y: 0, z: 0 };
    const base = sup[0].top, top = sup[sup.length - 1].top;
    for (let u = 0; u <= TERMINAL; u += 1) expect(lift.cablePoint(u, p).y).toBeCloseTo(base, 5);
    for (let u = lift.L - TERMINAL; u <= lift.L; u += 1) expect(lift.cablePoint(u, p).y).toBeCloseTo(top, 5);
    expect(lift.cablePoint(TERMINAL + 6, p).y).toBeGreaterThan(base + 1);
    // The deck is level and never below the ground, so the level rope clears everything under it.
    for (let d = 0; d <= TERMINAL; d += 2) {
      const x = lift.a.x + lift.dirX * d, z = lift.a.z + lift.dirZ * d;
      expect(sup[0].ground).toBeGreaterThanOrEqual(game.terrain.heightAt(x, z) - 1e-6);
      expect(game.surfaceAt(x, z)).toBeCloseTo(sup[0].ground + 0.4, 5);
    }
    // Guests still load and ride, standing on the deck.
    until(game, 10.5);
    expect(lift.ridersToday).toBeGreaterThan(15);
    expect(game.issues.filter((i) => i.kind === 'lift')).toEqual([]);
  });

  it('slows detachable carriers through the terminals so they bunch there', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    game.money = 1e6;
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    const fixedRide = lift.rideTime;
    expect(lift.speedAt(0)).toBe(lift.speedAt(lift.L / 2));
    game.setLiftUpgrade(lift.id, 'detachable');
    expect(lift.speedAt(lift.L / 2)).toBeGreaterThan(lift.speedAt(LOAD_AT) * 3);
    expect(lift.rideTime).toBeLessThan(fixedRide * 0.8);
    const us = lift.carriers.map((c) => c.u).sort((a, b) => a - b);
    const gaps = us.map((u, i) => (i ? u - us[i - 1] : u + lift.loop - us[us.length - 1]));
    // Nose to tail in the station, strung out on the line.
    expect(Math.min(...gaps)).toBeLessThan(Math.max(...gaps) * 0.45);
    until(game, 10.5);
    expect(lift.ridersToday).toBeGreaterThan(15);
  });
});

describe('lift queues and gates', () => {
  it('walks guests through the turnstiles and along the lanes, not across the fences', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const p = { x: 0, z: 0 };
    const last = new Map<number, number>();
    let joined = 0, scanned = 0, gated = 0, worstOff = 0, biggestStep = 0, inMaze = 0;
    game.on('gate', (_lift: unknown, kind: string) => (kind === 'scan' ? scanned++ : gated++));
    for (let i = 0; i < 400000 && game.hour < 11; i++) {
      game.tick(0.1);
      for (const lift of game.lifts) {
        if (lift.type.surface) continue;
        lift.queue.forEach((id, idx) => {
          const sk = game.skiers.get(id);
          const target = lift.slotT(idx);
          if (target >= lift.mazeEnd) return;
          inMaze++;
          const before = last.get(id);
          if (before === undefined) {
            // Everyone starts outside the turnstiles.
            joined++;
            expect(sk.qT).toBeGreaterThan(lift.scanLine);
          } else biggestStep = Math.max(biggestStep, before - sk.qT);
          last.set(id, sk.qT);
          // Never ahead of their place, and (once settled) standing on the path through the maze.
          expect(sk.qT).toBeGreaterThanOrEqual(target - 1e-6);
          lift.mazePoint(sk.qT, idx % 2, p);
          if (before !== undefined && before < lift.mazeEnd) worstOff = Math.max(worstOff, Math.hypot(sk.x - p.x, sk.z - p.z));
        });
        for (const id of [...last.keys()]) if (game.skiers.get(id).state !== St.Queue) last.delete(id);
      }
    }
    expect(joined).toBeGreaterThan(40);
    expect(inMaze).toBeGreaterThan(500);
    // They shuffle, never jump: at most a walking pace per step.
    expect(biggestStep).toBeLessThan(1.2);
    // Swapping columns when the row ahead leaves is the only time anyone is off the centre of their lane.
    expect(worstOff).toBeLessThan(1.6);
    // Every pass was read at a turnstile (bar the few still walking up to one when the clock stopped),
    // and the timing gates opened for each row let through.
    let approaching = 0;
    for (const lift of game.lifts) {
      if (!lift.type.surface) for (const id of lift.queue) if (last.has(id) && game.skiers.get(id).qT > lift.scanLine) approaching++;
    }
    expect(scanned).toBe(joined - approaching);
    expect(gated).toBeGreaterThan(20);
  });

  it('opens the gates briefly and shuts them again', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const lift = game.lifts.find((l) => l.type.key === 'quad')!;
    let open = 0, shut = 0, scanOpen = 0;
    for (let i = 0; i < 400000 && game.hour < 10.5; i++) {
      game.tick(0.1);
      if (game.hour < 9) continue;
      if (lift.gate > 0) open++;
      else shut++;
      if (lift.scan[0] > 0 || lift.scan[1] > 0) scanOpen++;
      expect(lift.gate).toBeLessThanOrEqual(GATE_OPEN);
    }
    expect(open).toBeGreaterThan(10);
    expect(shut).toBeGreaterThan(open);
    expect(scanOpen).toBeGreaterThan(5);
  });
});

describe('snow on the surface', () => {
  it('buries corduroy and softens bumps when it snows, until the run is groomed again', () => {
    const game = new Game(DEMO_SEED);
    buildDemo(game);
    const run = game.runs.find((r) => r.groom && !r.needsWinch)!;
    // Leave it for the bumps to grow, with no snowcat booked to tidy it up.
    game.setRunGroom(run.id, false);
    until(game, 15);
    const bumps = run.moguls.mean;
    expect(run.dusting).toBe(0);
    expect(run.buried).toBe(0);
    // An afternoon and evening of steady snow.
    game.weather.today = { sky: 'snow', temp: -5, overnight: 12 };
    const fell = game.weather.rate(16);
    expect(fell).toBeGreaterThan(0);
    until(game, 20);
    expect(run.dusting).toBeGreaterThan(1);
    expect(run.buried).toBeGreaterThan(0.1);
    // Skiers kept building the bumps all afternoon, so measure the snow's effect on its own:
    // a good fall overnight rounds them off by about a quarter.
    expect(bumps).toBeGreaterThan(0);
    const before = run.moguls.mean;
    run.snowOn(8);
    expect(run.moguls.mean).toBeLessThan(before * 0.8);
    expect(run.moguls.mean).toBeGreaterThan(before * 0.6);
    // It round-trips through a save, and the snowcat grooms it back in.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(again.runById(run.id)!.dusting).toBeCloseTo(run.dusting, 0);
    run.startGrooming();
    run.finishGrooming();
    expect(run.dusting).toBe(0);
  });
});

describe('animal tracks', () => {
  it('are left where animals walk, weather away, and fill in fast under snowfall', () => {
    const clear = new Game(DEMO_SEED);
    const snowy = new Game(DEMO_SEED);
    const total = (g: Game) => Object.values(g.wildlife.tracks).reduce((n, list) => n + list.reduce((a, t) => a + t.strength, 0), 0);
    for (const g of [clear, snowy]) {
      g.weather.today = { sky: 'clear', temp: -3, overnight: 0 };
      for (let i = 0; i < 900; i++) g.tick(0.1);
    }
    for (const kind of ['wombat', 'kangaroo', 'emu'] as const) {
      const list = clear.wildlife.tracks[kind];
      expect(list.length).toBeGreaterThan(5);
      expect(list.length).toBeLessThanOrEqual(TRACK_CAP[kind]);
      for (const t of list) {
        expect(t.strength).toBeGreaterThan(0);
        expect(t.strength).toBeLessThanOrEqual(1);
      }
      // Oldest first: each animal's newest print is its freshest.
      expect(list[list.length - 1].strength).toBeGreaterThan(list[0].strength);
    }
    expect(total(snowy)).toBeCloseTo(total(clear), 5);
    // Same animals, same paths, but now it is snowing on one mountain.
    snowy.weather.today = { sky: 'storm', temp: -6, overnight: 20 };
    for (const g of [clear, snowy]) for (let i = 0; i < 600; i++) g.tick(0.1);
    expect(total(snowy)).toBeLessThan(total(clear) * 0.8);
  });
});
