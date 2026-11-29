import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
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
    until(game, 14.5);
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
