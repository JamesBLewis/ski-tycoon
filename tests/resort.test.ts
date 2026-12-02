import { describe, expect, it } from 'vitest';
import { DIFFICULTIES } from '../src/config';
import { BASE_LEVELS } from '../src/sim/buildings';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { BANNER_RADIUS, Game, SLOW_LEAD, SWEEP_AFTER, SWEEP_BY } from '../src/sim/game';
import { newRunSample } from '../src/sim/runs';
import { BRAVE, LIFT_TYPES, LOAD_AT, planLift, UNLOAD_AT, type Carrier } from '../src/sim/lifts';
import { FINE_ABANDONED, FINE_NIGHT, GIVE_UP_AFTER } from '../src/sim/patrol';
import { St } from '../src/sim/skiers';
import { GUESTS_PER_BUS, PARKING_MAX } from '../src/sim/traffic';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 2000000) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  return game;
};
const roundTrip = (game: Game) => Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
const chair = (u: number, riders: number): Carrier => ({ u, riders: Array.from({ length: riders }, (_, i) => i) }) as unknown as Carrier;

describe('difficulty', () => {
  it('decides what a new resort starts with and how far the bank will go', () => {
    const easy = new Game(3, 'easy'), normal = new Game(3), hard = new Game(3, 'hard');
    expect(normal.difficulty).toBe('normal');
    expect(easy.money).toBe(DIFFICULTIES.easy.money);
    expect(hard.money).toBe(DIFFICULTIES.hard.money);
    expect(easy.money).toBeGreaterThan(normal.money);
    expect(normal.money).toBeGreaterThan(hard.money);
    expect(easy.loanLimit).toBeGreaterThan(normal.loanLimit);
    expect(normal.loanLimit).toBeGreaterThan(hard.loanLimit);
    // It is part of the save, and a save from before there was a choice plays on as normal.
    expect(roundTrip(hard).difficulty).toBe('hard');
    const old = JSON.parse(JSON.stringify(hard.toSave()));
    delete old.difficulty;
    expect(Game.fromSave(old).difficulty).toBe('normal');
  });
});

describe('the base lodge', () => {
  it('comes with every resort, sells the tickets, and cannot be knocked down or shut', () => {
    const game = new Game(5);
    const base = game.base!;
    expect(base).toBeDefined();
    expect(base.type.tickets && base.type.food && base.type.toilet).toBe(true);
    expect(game.tickets.desks.map((d) => d.id)).toEqual([base.id]);
    expect(game.tickets.desks[0].windows).toBe(BASE_LEVELS[0].windows);
    const n = game.buildings.length;
    game.removeBuilding(base.id);
    expect(game.buildings.length).toBe(n);
    expect(game.base).toBe(base);
    game.setBuildingOpen(base.id, false);
    expect(base.open).toBe(true);
  });

  it('can be extended twice: more ticket windows and a bigger canteen each time', () => {
    const game = new Game(5);
    const base = game.base!;
    const windows = base.windows, room = base.capacity;
    game.money = BASE_LEVELS[1].cost - 1;
    expect(game.upgradeBase().ok).toBe(false);
    expect(base.level).toBe(1);
    game.money = 100000;
    expect(game.baseUpgradeCost).toBe(BASE_LEVELS[1].cost);
    expect(game.upgradeBase().ok).toBe(true);
    expect(game.money).toBe(100000 - BASE_LEVELS[1].cost);
    expect(base.level).toBe(2);
    expect(base.windows).toBeGreaterThan(windows);
    expect(base.capacity).toBeGreaterThan(room);
    expect(game.tickets.desks[0].windows).toBe(base.windows);
    // The level survives a save.
    expect(roundTrip(game).base!.level).toBe(2);
    expect(game.upgradeBase().ok).toBe(true);
    expect(base.level).toBe(BASE_LEVELS.length);
    expect(game.baseUpgradeCost).toBe(0);
    expect(game.upgradeBase().ok).toBe(false);
  });

  it('is given to a resort saved before there was one', () => {
    const game = demo();
    const data = JSON.parse(JSON.stringify(game.toSave()));
    data.buildings = data.buildings.filter((b: { type: string }) => b.type !== 'base');
    const loaded = Game.fromSave(data);
    expect(loaded.base).toBeDefined();
    expect(new Set(loaded.buildings.map((b) => b.id)).size).toBe(loaded.buildings.length);
    expect(loaded.tickets.desks.some((d) => d.id === loaded.base!.id)).toBe(true);
  });

  it('has a morning queue at its windows, which a slower desk would make longer', () => {
    const game = demo();
    let longest = 0;
    for (let i = 0; i < 200000 && game.hour < 11.5; i++) {
      game.tick(0.1);
      for (const d of game.tickets.desks) longest = Math.max(longest, d.queue.length);
    }
    expect(longest).toBeGreaterThan(5);
    expect(game.tickets.desks.find((d) => d.id === game.base!.id)!.soldToday).toBeGreaterThan(50);
  }, 30000);
});

describe('getting there', () => {
  it('limits a resort with no car park to its bus contract, and charges drivers to park', () => {
    const empty = new Game(5);
    expect(empty.lots.length).toBe(0);
    expect(empty.arrivalCapacity).toBe(empty.buses * GUESTS_PER_BUS);

    const game = demo();
    expect(game.arrivalCapacity).toBeGreaterThan(game.buses * GUESTS_PER_BUS);
    const free = demo();
    free.setParkingFee(0);
    expect(free.parkingFee).toBe(0);
    until(game, 13);
    until(free, 13);
    expect(game.ledger.parking).toBeGreaterThan(0);
    expect(game.ledger.parking % game.parkingFee).toBe(0);
    expect(free.ledger.parking).toBe(0);
    // The buses are a contract: paid for by the day, full or not.
    expect(empty.ledger.upkeep).toBe(0);
    until(empty, 9);
    expect(empty.ledger.upkeep).toBeLessThan(0);
    game.setParkingFee(999);
    expect(game.parkingFee).toBe(PARKING_MAX);
    expect(roundTrip(game).parkingFee).toBe(PARKING_MAX);
  }, 30000);
});

describe('carriers', () => {
  it('lowers the restraint bar once riders are away and raises it for the top station', () => {
    const lift = demo().lifts[1];
    expect(lift.type.family).toBe('chair');
    const L = lift.L;
    // Loading: up. Out on the line: down. Coming in to unload: up again.
    expect(lift.barOpen(chair(LOAD_AT, 4))).toBe(1);
    expect(lift.barOpen(chair(LOAD_AT + 14, 4))).toBe(0);
    expect(lift.barOpen(chair(L * 0.5, 4))).toBe(0);
    expect(lift.barOpen(chair(L - UNLOAD_AT - 1, 4))).toBe(1);
    // In between it swings, never jumps.
    let last = 1;
    for (let u = LOAD_AT; u < LOAD_AT + 14; u += 0.5) {
      const open = lift.barOpen(chair(u, 4));
      expect(open).toBeLessThanOrEqual(last + 1e-9);
      expect(last - open).toBeLessThan(0.35);
      last = open;
    }
    // An empty chair, and every chair on the way back down, travels with it up.
    expect(lift.barOpen(chair(L * 0.5, 0))).toBe(1);
    expect(lift.barOpen(chair(L * 1.5, 0))).toBe(1);
  });

  it('keeps a bubble shut all the way round, and opens it only in the stations', () => {
    const game = demo();
    game.money = 1e6;
    const lift = game.lifts[1];
    expect(game.setLiftUpgrade(lift.id, 'detachable').ok).toBe(true);
    expect(game.setLiftUpgrade(lift.id, 'bubble').ok).toBe(true);
    const L = lift.L;
    expect(lift.barOpen(chair(L * 0.5, 4))).toBe(0);
    expect(lift.barOpen(chair(L * 0.5, 0))).toBe(0);
    expect(lift.barOpen(chair(L * 1.5, 0))).toBe(0);
    expect(lift.barOpen(chair(LOAD_AT, 4))).toBe(1);
    expect(lift.barOpen(chair(L - UNLOAD_AT, 4))).toBe(1);
  });

  it('opens gondola doors in the stations and shuts them for the ride', () => {
    const game = demo();
    const quad = game.lifts[1], a = { ...quad.a }, b = { ...quad.b };
    game.removeLift(quad.id);
    const res = game.addLift('gondola', a, b, { free: true });
    expect(res.ok).toBe(true);
    const lift = res.item!;
    expect(lift.doorOpen(chair(LOAD_AT, 0))).toBe(1);
    expect(lift.doorOpen(chair(lift.L - UNLOAD_AT, 6))).toBe(1);
    expect(lift.doorOpen(chair(lift.L * 0.5, 6))).toBe(0);
    expect(lift.doorOpen(chair(lift.L * 1.5, 0))).toBe(0);
  });

  it('takes bubble chairs off the rope at night and feeds them back on in the morning', () => {
    const game = demo();
    game.money = 1e6;
    const [fixed, lift] = game.lifts;
    game.setLiftUpgrade(lift.id, 'detachable');
    game.setLiftUpgrade(lift.id, 'bubble');
    expect(lift.stows).toBe(true);
    expect(fixed.stows).toBe(false);
    until(game, 12);
    expect(lift.cycle).toBe('line');
    expect(lift.onLine).toBe(lift.carriers.length);
    // Shutdown: the rope keeps turning until the last chair has come round and been put away
    // (once ski patrol has finished riding it for the evening sweep).
    until(game, 3, 2);
    expect(lift.garaged).toBe(true);
    expect(lift.onLine).toBe(0);
    expect(lift.running).toBe(false);
    expect(fixed.onLine).toBe(fixed.carriers.length);
    // It stays put away through a save made overnight.
    const loaded = roundTrip(game).liftById(lift.id)!;
    expect(loaded.garaged).toBe(true);
    // Startup: fed back on one at a time, an equal distance apart, starting before the lift opens.
    let launching = false, some = false, ridden = false;
    for (let i = 0; i < 400000 && (game.day < 2 || game.hour < 13); i++) {
      game.tick(0.1);
      if (lift.cycle !== 'launching') continue;
      launching = true;
      if (game.hour < game.openHour && lift.onLine > 0 && lift.onLine < lift.carriers.length) some = true;
      // Nobody is kept waiting for the last chair to come out: the first ones carry guests.
      if (lift.ridersToday > 0) ridden = true;
    }
    expect(launching).toBe(true);
    expect(some).toBe(true);
    expect(ridden).toBe(true);
    expect(lift.cycle).toBe('line');
    expect(lift.onLine).toBe(lift.carriers.length);
    // Out on the rope they are evenly spaced again.
    const us = lift.carriers.map((c) => c.u).sort((a, b) => a - b);
    expect(new Set(us.map((u) => Math.round(u))).size).toBeGreaterThan(us.length * 0.8);
  }, 60000);
});

describe('ski patrol', () => {
  it('sweeps the runs after last chair and brings down whoever is still out there', () => {
    const game = demo();
    const fined: string[] = [];
    game.on('toast', (m: string) => { if (m.includes('Fined')) fined.push(m); });
    until(game, game.closeHour + 0.05);
    expect(game.patrol.sweeping).toBe(false);
    expect(game.patrol.sweepOver).toBe(false);
    expect(game.runs.every((r) => !r.swept)).toBe(true);
    until(game, game.closeHour + SWEEP_AFTER + 0.05);
    expect(game.patrol.sweeping).toBe(true);
    // One or two guests a day are caught out; they sit tight until somebody comes.
    const caught = game.skiers.pool.filter((s) => s.alive && s.state === St.Stuck);
    expect(caught.length).toBeGreaterThanOrEqual(1);
    expect(caught.length).toBeLessThanOrEqual(2);
    expect(game.skiers.stuck).toBe(caught.length);
    // The snowcats do not start on a run until patrol has been down it, and a run with a cat on it is closed.
    let groomedUnswept = 0, sweepers = 0;
    for (let i = 0; i < 400000 && game.hour < SWEEP_BY - 0.1 && game.day === 1; i++) {
      game.tick(0.1);
      if (i % 20) continue;
      for (const r of game.runs) if (r.grooming && !r.swept && !game.patrol.sweepOver) groomedUnswept++;
      sweepers = Math.max(sweepers, game.patrol.team.filter((p) => p.job?.kind === 'sweep').length);
    }
    expect(groomedUnswept).toBe(0);
    expect(sweepers).toBeGreaterThan(1);
    expect(game.patrol.sweptCount).toBeGreaterThan(3);
    until(game, SWEEP_BY + 0.05);
    expect(game.patrol.sweeping).toBe(false);
    expect(game.patrol.sweepOver).toBe(true);
    expect(game.patrol.foundToday + game.patrol.missedToday).toBe(caught.length);
    // With three patrollers the busy runs are swept first, and that is where people get stuck.
    expect(game.patrol.foundToday).toBeGreaterThanOrEqual(1);
    expect(fined.length).toBe(game.patrol.missedToday ? 1 : 0);
    expect(game.skiers.stuck).toBe(0);
  }, 60000);

  it('costs a fine for every guest left out overnight when there is nobody to sweep', () => {
    const game = demo();
    game.setStaff('patrol', 0);
    until(game, game.closeHour + SWEEP_AFTER + 0.05);
    const caught = game.skiers.stuck;
    expect(caught).toBeGreaterThanOrEqual(1);
    // They are no reason to hold up the night, and the cats go out once everyone else has gone.
    until(game, 22);
    expect(game.skiers.stuck).toBe(caught);
    expect(game.skiers.awake).toBe(0);
    expect(game.patrol.sweepOver).toBe(true);
    const before = game.ledger.fines;
    until(game, SWEEP_BY + 0.05);
    expect(game.patrol.missedToday).toBe(caught);
    expect(game.ledger.fines).toBe(before - caught * FINE_NIGHT);
    expect(game.skiers.stuck).toBe(0);
  }, 60000);

  it('is fined when an injured guest is left lying with nobody on the way', () => {
    const game = demo();
    game.setStaff('patrol', 0);
    until(game, 11.5);
    const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0)!;
    const run = game.runById(sk.runId)!;
    (game.skiers as unknown as { fall(sk: unknown, run: unknown, chance: number, cause: string): void }).fall(sk, run, 1, 'terrain');
    expect(sk.state).toBe(St.Hurt);
    expect(game.patrol.calls.length).toBeGreaterThanOrEqual(1);
    const fines = game.ledger.fines;
    for (let i = 0; i < (GIVE_UP_AFTER + 3) * 10; i++) game.tick(0.1);
    expect(game.patrol.abandonedToday).toBeGreaterThanOrEqual(1);
    expect(game.ledger.fines).toBeLessThanOrEqual(fines - FINE_ABANDONED);
    // Nobody is lying there any more: only the snowman they left behind.
    expect(sk.alive).toBe(false);
    expect(game.snowmen.some((s) => s.name === sk.name)).toBe(true);
  }, 30000);

  it('sends a patroller, with a sled or a dog, to bring a casualty down', () => {
    const game = demo();
    expect(game.patrol.team.map((p) => p.kit)).toEqual(['sled', 'dog', 'sled']);
    until(game, 11.5);
    // By now they are out on the hill: at their posts at the top of the lifts, or busy.
    expect(game.patrol.team.every((p) => p.state !== 'off')).toBe(true);
    expect(game.patrol.team.some((p) => p.state === 'post')).toBe(true);
    const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.s > 60)!;
    const run = game.runById(sk.runId)!;
    (game.skiers as unknown as { fall(sk: unknown, run: unknown, chance: number, cause: string): void }).fall(sk, run, 1, 'terrain');
    const rescued = game.patrol.rescuedToday;
    let towed = false;
    for (let i = 0; i < 6000 && game.patrol.rescuedToday === rescued; i++) {
      game.tick(0.1);
      if (game.patrol.team.some((p) => p.state === 'tow')) towed = true;
    }
    expect(towed).toBe(true);
    expect(game.patrol.rescuedToday).toBe(rescued + 1);
    expect(game.patrol.abandonedToday).toBe(0);
  }, 30000);
});

describe('runs that meet lifts', () => {
  it('pads the towers a run passes, ropes off the terminals, and steers skiers round both', () => {
    const game = demo();
    const padded = game.lifts.filter((l) => l.pads.size > 0);
    expect(padded.length).toBeGreaterThan(0);
    // Only real towers are padded, and never a magic carpet's.
    for (const l of game.lifts) {
      for (const i of l.pads) expect(l.plan.supports[i].role).toBe('tower');
      if (l.type.key === 'carpet') expect(l.pads.size).toBe(0);
    }
    expect(game.lifts.some((l) => l.fencedBase || l.fencedTop)).toBe(true);
    const run = game.runs.find((r) => r.obstacles.length > 0)!;
    expect(run).toBeDefined();
    // How far inside any pad or fence a line at `off` would be, `s` down the run (negative: clear).
    const inside = (r: typeof run, s: number, off: number) => r.obstacles.reduce((m, o) => (Math.abs(o.s - s) < 0.5 ? Math.max(m, o.r - Math.abs(off - o.off)) : m), -Infinity);
    for (const r of game.runs) {
      for (const o of r.obstacles) {
        // Dead ahead: pushed out to one side or the other, clear of it and of whatever stands beside it.
        expect(inside(r, o.s, o.off)).toBeGreaterThan(0);
        const left = r.dodge(o.s, o.off, o.off - 50), right = r.dodge(o.s, o.off, o.off + 50);
        expect(left).toBeLessThan(o.off - o.r);
        expect(right).toBeGreaterThan(o.off + o.r);
        expect(inside(r, o.s, left)).toBeLessThan(0);
        expect(inside(r, o.s, right)).toBeLessThan(0);
      }
    }
    // Well above the first one, nobody is steered anywhere.
    const first = run.obstacles[0];
    if (first.s > first.r + 12) expect(run.dodge(first.s - first.r - 11, first.off)).toBe(first.off);

    // Take the lifts away and the run is clear again.
    for (const l of [...game.lifts]) game.removeLift(l.id);
    // (All that is left to steer round are the SLOW banners.)
    expect(game.runs.every((r) => r.obstacles.every((o) => o.r === BANNER_RADIUS))).toBe(true);
  });

  it('keeps skiers out of the pads all day', () => {
    const game = demo();
    let closest = Infinity, samples = 0;
    for (let i = 0; i < 200000 && game.hour < 13.5; i++) {
      game.tick(0.1);
      for (const sk of game.skiers.pool) {
        if (!sk.alive || sk.state !== St.Ski) continue;
        const run = game.runById(sk.runId);
        if (!run) continue;
        for (const o of run.obstacles) {
          // (Not the first few metres: guests step off a lift right beside its top station.)
          if (Math.abs(o.s - sk.s) > 1 || sk.s < 30) continue;
          samples++;
          closest = Math.min(closest, Math.abs(sk.off - o.off) - o.r);
        }
      }
    }
    expect(samples).toBeGreaterThan(20);
    expect(closest).toBeGreaterThan(-0.6);
  }, 60000);
});

describe('surface lifts on steep ground', () => {
  /** Every carpet or T-bar line on a coarse grid over the mountain, as planned. */
  const lines = (game: Game, key: string) => {
    const type = LIFT_TYPES[key], out: { a: { x: number; z: number }; b: { x: number; z: number }; plan: ReturnType<typeof planLift> }[] = [];
    const len = Math.min(type.maxLen, Math.max(type.minLen, 70));
    for (let x = -420; x <= 420; x += 40) {
      for (let z = -420; z <= 300; z += 40) {
        for (let dir = 0; dir < Math.PI * 2; dir += Math.PI / 4) {
          const a = { x, z }, b = { x: x + Math.cos(dir) * len, z: z + Math.sin(dir) * len };
          out.push({ a, b, plan: planLift(type, a, b, game.terrain) });
        }
      }
    }
    return out;
  };

  it('can be built steeper than they are meant for, with a warning instead of a refusal', () => {
    const game = new Game(DEMO_SEED);
    game.money = 1e6;
    for (const key of ['carpet', 'tbar']) {
      const type = LIFT_TYPES[key], all = lines(game, key);
      // Within its limits: no warning, as before.
      const gentle = all.find((l) => l.plan.valid && l.plan.steep === 0)!;
      expect(gentle).toBeDefined();
      expect(gentle.plan.warning).toBe('');
      expect(gentle.plan.grade).toBeLessThanOrEqual(type.maxSlope);
      // Past them: still allowed. It is the guests' choice.
      const steep = all.filter((l) => l.plan.valid && l.plan.steep > 3).sort((p, q) => q.plan.steep - p.plan.steep)[0];
      expect(steep).toBeDefined();
      expect(steep.plan.warning).toMatch(/steeper than a/);
      expect(steep.plan.steep).toBeLessThanOrEqual(BRAVE + 1e-9);
      const res = game.addLift(key, steep.a, steep.b);
      expect(res.ok).toBe(true);
      const lift = res.item!;
      expect(lift.steep).toBeCloseTo(steep.plan.steep);
      // Nobody enjoys it, and it is still that steep after a save.
      expect(lift.comfort()).toBeLessThan(type.comfort);
      expect(roundTrip(game).liftById(lift.id)!.steep).toBeCloseTo(lift.steep, 0);
      // There is a limit, though.
      const silly = all.find((l) => /even for the brave/.test(l.plan.reason));
      expect(silly).toBeDefined();
      expect(silly!.plan.valid).toBe(false);
      expect(game.addLift(key, silly!.a, silly!.b).ok).toBe(false);
    }
  });

  it('does not change what a chairlift will climb, or where the demo puts its nursery carpet', () => {
    const game = new Game(DEMO_SEED);
    const chairs = lines(game, 'double');
    expect(chairs.every((l) => l.plan.steep === 0 && l.plan.warning === '')).toBe(true);
    expect(chairs.every((l) => !l.plan.valid || l.plan.grade <= LIFT_TYPES.double.maxSlope)).toBe(true);
    const built = demo();
    expect(built.lifts.every((l) => l.steep === 0)).toBe(true);
    expect(built.lifts.some((l) => l.type.key === 'carpet')).toBe(true);
  });
});

describe('where a faster run meets a green one', () => {
  it('puts up SLOW banners above the meeting, on the faster run only', () => {
    const game = demo();
    const zoned = game.runs.filter((r) => r.slowZones.length > 0);
    expect(zoned.length).toBeGreaterThan(1);
    const greens = game.runs.filter((r) => r.difficulty === 0);
    for (const g of greens) {
      expect(g.slowZones).toEqual([]);
      expect(g.banners).toEqual([]);
    }
    const sample = newRunSample();
    const onGreen = (r: (typeof zoned)[number], s: number) => {
      r.at(s, sample);
      return greens.some((g) => g.nearest(sample.x, sample.z).dist < g.width * 0.5 + 2);
    };
    for (const r of zoned) {
      expect(r.difficulty).toBeGreaterThanOrEqual(1);
      expect(r.banners.length).toBe(r.slowZones.length * 2);
      r.slowZones.forEach((z, i) => {
        // The warning starts on clear snow, a little way above where the green comes in.
        expect(z.to).toBeGreaterThan(z.from + SLOW_LEAD - 1);
        expect(onGreen(r, z.from)).toBe(false);
        expect(onGreen(r, z.from + SLOW_LEAD + 2)).toBe(true);
        expect(r.slowAt(z.from + 1)).toBe(true);
        expect(r.slowAt(z.from - 5)).toBe(false);
        // Two banners at the top of it, one either side of the middle, staggered down the hill.
        const [a, b] = r.banners.slice(i * 2, i * 2 + 2);
        expect(a.off).toBeLessThan(0);
        expect(b.off).toBeGreaterThan(0);
        expect(Math.abs(a.off)).toBeLessThan(r.width * 0.25);
        expect(a.s).toBeGreaterThanOrEqual(z.from);
        expect(b.s).toBeGreaterThan(a.s + 5);
        expect(b.s).toBeLessThan(z.from + SLOW_LEAD);
        // They are there to be skied round.
        for (const banner of [a, b]) {
          expect(r.obstacles.some((o) => o.s === banner.s && o.off === banner.off && o.r === BANNER_RADIUS)).toBe(true);
          expect(Math.abs(r.dodge(banner.s, banner.off, banner.off + 9) - banner.off)).toBeGreaterThan(BANNER_RADIUS);
        }
      });
    }
    // Rope the greens off and there is nothing left to warn about.
    for (const g of greens) game.setRunShut(g.id, true);
    expect(game.runs.every((r) => r.slowZones.length === 0 && r.banners.length === 0)).toBe(true);
    expect(game.runs.every((r) => r.obstacles.every((o) => o.r !== BANNER_RADIUS))).toBe(true);
  });

  it('slows skiers down through it', () => {
    const game = demo();
    const zoned = game.runs.filter((r) => r.slowZones.length > 0);
    let inside = 0, insideN = 0, above = 0, aboveN = 0, fastest = 0;
    for (let i = 0; i < 400000 && game.hour < 15.5; i++) {
      game.tick(0.1);
      if (i % 5) continue;
      for (const sk of game.skiers.pool) {
        if (!sk.alive || sk.state !== St.Ski) continue;
        const run = zoned.find((r) => r.id === sk.runId);
        if (!run) continue;
        const z = run.slowZones[0];
        if (sk.s > z.from + 25 && sk.s < z.to) {
          inside += sk.v;
          insideN++;
          fastest = Math.max(fastest, sk.v);
        } else if (sk.s > z.from - 60 && sk.s < z.from - 10) {
          above += sk.v;
          aboveN++;
        }
      }
    }
    expect(insideN).toBeGreaterThan(30);
    expect(aboveN).toBeGreaterThan(30);
    expect(inside / insideN).toBeLessThan((above / aboveN) * 0.85);
    // Nobody is still flat out once they are well into it.
    expect(fastest).toBeLessThan(20);
  }, 60000);
});
