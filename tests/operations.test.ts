import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { LIFT_TYPES, LIFT_UPGRADES } from '../src/sim/lifts';
import { BUS_CAPACITY, planRoad } from '../src/sim/roads';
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
    expect(beginner.running).toBe(false);
    expect(main.accepting).toBe(true);
    // Five hours of loading for the early closer, plus one ride's worth of clearing the line
    // (on the game's compressed clock a ride up takes over an hour).
    const rideHours = (beginner.rideTime * 2) / 60;
    expect(beginner.costToday).toBeGreaterThan(beginner.runCost * 4.9);
    expect(beginner.costToday).toBeLessThan(beginner.runCost * (5.3 + rideHours));
    expect(main.costToday).toBeGreaterThan(main.runCost * 6.3);
    expect(game.ledger.lifts).toBeLessThan(0);
    const frozen = beginner.costToday;
    until(game, 16);
    expect(beginner.costToday).toBe(frozen);
    expect(game.isOpen).toBe(true);
    until(game, 17.2);
    expect(game.isOpen).toBe(false);
    expect(game.lifts.every((l) => !l.accepting)).toBe(true);
    // Nobody is left riding or queueing long after the last chair.
    until(game, 19);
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
    for (let i = 0; i < 6000 && (green.grooming || green.condition < 99); i++) {
      game.tick(0.1);
      sawCat ||= green.grooming;
    }
    expect(sawCat).toBe(true);
    expect(green.condition).toBeGreaterThan(95);
    expect(green.rating).toBe(0);
    expect(game.issues.some((i) => i.id === green.id)).toBe(false);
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

    const cash = game.money;
    expect(game.setLiftUpgrade(quad.id, 'seats').ok).toBe(true);
    expect(game.money).toBe(cash - LIFT_UPGRADES.seats.cost(quad));
    expect(quad.seats).toBe(6);
    expect(game.setLiftUpgrade(quad.id, 'seats').ok).toBe(false);
    expect(game.setLiftUpgrade(quad.id, 'tunnel').ok).toBe(false);
    for (const u of ['detachable', 'bubble', 'footrests', 'loader'] as const) expect(game.setLiftUpgrade(quad.id, u).ok).toBe(true);
    expect(quad.capacityPerHour).toBeGreaterThan(before.cap * 2);
    expect(quad.rideTime).toBeLessThan(before.ride * 0.6);
    expect(quad.runCost).toBeGreaterThan(before.cost);
    expect(quad.comfort(-2)).toBeGreaterThan(before.fine + 25);
    // Under a bubble, the weather barely registers.
    expect(quad.comfort(-2) - quad.comfort(-12, true, true)).toBeLessThan(8);
    expect(quad.windLimit).toBeGreaterThan(0.8);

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
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 180);

    // Nowhere to park away from a road.
    const spot = { x: -330, z: 430 };
    expect(game.nearRoad(spot.x, spot.z)).toBe(false);
    expect(game.addBuilding('carpark', spot.x, spot.z, 0).ok).toBe(false);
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
    const end = pts![2];
    const lot = game.addBuilding('carpark', end.x + 26, end.z, 0);
    expect(lot.ok).toBe(true);
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 270);

    // Guests drive up, ski, and go home to their cars.
    until(game, 12);
    const drivers = game.skiers.pool.filter((s) => s.alive && s.homeLot >= 0).length;
    expect(drivers).toBeGreaterThan(40);
    expect(game.skiers.count).toBeLessThanOrEqual(game.arrivalCapacity);
    expect(game.issues).toEqual([]);

    // Roads survive a save, and a car park that loses its road stops counting.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(again.roads.length).toBe(1);
    expect(again.arrivalCapacity).toBe(BUS_CAPACITY + 270);
    game.removeRoad(road.item!.id);
    expect(game.arrivalCapacity).toBe(BUS_CAPACITY + 180);
    expect(game.issues.some((i) => i.kind === 'building' && i.id === lot.item!.id)).toBe(true);
  });
});
