import { describe, expect, it } from 'vitest';
import { gatePaddles } from '../src/render/models';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game } from '../src/sim/game';
import { LIFT_UPGRADES, QUEUE_LANE_GAP, SCHOOL, SIDE_LANE_ROOM, SINGLES } from '../src/sim/lifts';
import { St } from '../src/sim/skiers';
import { SERVICE } from '../src/sim/tickets';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 2000000) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  game.money = 1e6;
  return game;
};

describe('ticket windows', () => {
  it('serve one guest each at a time, and a sale takes its time once they are standing there', () => {
    const game = demo();
    const atWindow = new Map<number, number>();
    let sold = 0, longest = 0, served = 0, quickest = Infinity, ticks = 0;
    for (let i = 0; i < 400000 && game.hour < 11.5; i++) {
      const before = game.tickets.desks.reduce((n, d) => n + d.soldToday, 0);
      game.tick(0.1);
      ticks++;
      longest = Math.max(longest, game.tickets.queued);
      const seen = new Set<number>();
      for (const d of game.tickets.desks) {
        expect(d.serving.length).toBe(d.windows);
        const busy = d.serving.filter((id) => id >= 0);
        // Nobody is at two windows, and everybody at a window is in this desk's queue.
        expect(new Set(busy).size).toBe(busy.length);
        for (const id of busy) {
          expect(d.queue.includes(id)).toBe(true);
          seen.add(id);
          if (game.skiers.atDesk(game.skiers.get(id))) atWindow.set(id, (atWindow.get(id) ?? 0) + 0.1);
        }
        // The line behind is everyone else.
        expect(game.tickets.waiting(d)).toBe(d.queue.length - busy.length);
      }
      // Whoever has just left a window with a ticket stood at it for the whole sale.
      for (const [id, t] of atWindow) {
        if (seen.has(id)) continue;
        atWindow.delete(id);
        if (game.skiers.get(id).state === St.Ticket) continue; // sent back to the line by a desk closing
        served++;
        quickest = Math.min(quickest, t);
      }
      sold += game.tickets.desks.reduce((n, d) => n + d.soldToday, 0) - before;
    }
    expect(served).toBeGreaterThan(100);
    expect(quickest).toBeGreaterThanOrEqual(SERVICE - 0.11);
    // No desk can beat one sale per window per SERVICE seconds.
    const windows = game.tickets.desks.reduce((n, d) => n + d.windows, 0);
    expect(sold).toBeLessThanOrEqual((windows * ticks * 0.1) / SERVICE + windows);
    // Which is slow enough that the first buses of the morning make a proper queue.
    expect(longest).toBeGreaterThan(25);
  }, 60000);

  it('clear the morning queue sooner when the base lodge has been extended', () => {
    const waits = [1, 3].map((level) => {
      const game = demo();
      // Just the lodge: no kiosks to share the load.
      for (const b of [...game.buildings]) if (b.type.tickets && !b.type.fixed) game.removeBuilding(b.id);
      game.base!.level = level;
      game.changed();
      expect(game.tickets.desks.length).toBe(1);
      let peak = 0, longest = 0;
      for (let i = 0; i < 400000 && game.hour < 11.5; i++) {
        game.tick(0.1);
        peak = Math.max(peak, game.tickets.waitAvg);
        longest = Math.max(longest, game.tickets.queued);
      }
      return { peak, longest, sold: game.tickets.desks[0].soldToday };
    });
    expect(waits[1].peak).toBeLessThan(waits[0].peak * 0.7);
    expect(waits[1].longest).toBeLessThan(waits[0].longest);
    expect(waits[1].sold).toBeGreaterThan(waits[0].sold);
  }, 60000);
});

describe('singles and ski school lanes', () => {
  it('are an upgrade for chairs of three seats or more', () => {
    const game = demo();
    const [double, quad] = game.lifts;
    const carpet = game.lifts.find((l) => l.type.key === 'carpet')!;
    expect(LIFT_UPGRADES.lanes.fits(carpet.type)).toBe(false);
    expect(game.setLiftUpgrade(carpet.id, 'lanes').ok).toBe(false);
    // A double has to become a triple first.
    const refused = game.setLiftUpgrade(double.id, 'lanes');
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/triple chairs first/);
    expect(double.sideLanes).toBe(false);
    expect(game.setLiftUpgrade(double.id, 'seats').ok).toBe(true);
    expect(double.seats).toBe(3);
    expect(game.setLiftUpgrade(double.id, 'lanes').ok).toBe(true);
    expect(double.sideLanes).toBe(true);
    // A quad takes them as it is.
    const money = game.money, version = quad.version;
    expect(game.setLiftUpgrade(quad.id, 'lanes').ok).toBe(true);
    expect(game.money).toBe(money - LIFT_UPGRADES.lanes.cost(quad));
    expect(quad.sideLanes).toBe(true);
    expect(quad.version).toBeGreaterThan(version);
    expect(Game.fromSave(JSON.parse(JSON.stringify(game.toSave()))).liftById(quad.id)!.sideLanes).toBe(true);
  });

  it('send singles and classes up beside the main line, on seats it would have left empty', () => {
    const game = demo();
    const quad = game.lifts[1], plain = game.lifts[2];
    game.setLiftUpgrade(quad.id, 'lanes');
    const p = { x: 0, z: 0 };
    let inSingles = 0, inSchool = 0, worstOff = 0;
    for (let i = 0; i < 400000 && game.hour < 15; i++) {
      game.tick(0.1);
      // Only the lift with the lanes ever has anybody in them.
      expect(plain.singles.length + plain.school.length).toBe(0);
      expect(quad.singles.length).toBeLessThanOrEqual(SIDE_LANE_ROOM);
      expect(quad.school.length).toBeLessThanOrEqual(SIDE_LANE_ROOM);
      expect(quad.waiting).toBe(quad.queue.length + quad.singles.length + quad.school.length);
      for (const [lane, list] of [[SINGLES, quad.singles], [SCHOOL, quad.school]] as const) {
        list.forEach((id, k) => {
          const sk = game.skiers.get(id);
          expect(sk.state).toBe(St.Queue);
          expect(sk.liftId).toBe(quad.id);
          expect(sk.qLane).toBe(lane);
          // The class is people who have had a lesson; nobody is in two lanes at once.
          if (lane === SCHOOL) expect(sk.lessoned).toBe(true);
          expect(quad.queue.includes(id)).toBe(false);
          if (lane === SINGLES) inSingles++;
          else inSchool++;
          // Once they are in the lane they stand in single file down the middle of it.
          if (sk.qT < quad.sideEntry - 1) {
            quad.sidePoint(lane, sk.qT, p);
            worstOff = Math.max(worstOff, Math.hypot(sk.x - p.x, sk.z - p.z));
            expect(sk.qT).toBeGreaterThanOrEqual(k * 1.9 - 1e-6);
          }
        });
      }
    }
    expect(inSingles).toBeGreaterThan(0);
    expect(inSchool).toBeGreaterThan(0);
    expect(worstOff).toBeLessThan(1.6);
    // The lanes are on the operator's side of the maze: singles next to it, ski school outside that.
    const side = (lane: 1 | 2) => {
      quad.sidePoint(lane, 5, p);
      return -(p.x - quad.a.x) * quad.dirZ + (p.z - quad.a.z) * quad.dirX;
    };
    expect(side(SINGLES)).toBeCloseTo(quad.gauge / 2 + QUEUE_LANE_GAP);
    expect(side(SCHOOL)).toBeCloseTo(quad.gauge / 2 + 2 * QUEUE_LANE_GAP);
    // People did ride from them, and every one of them was a rider on the lift.
    expect(quad.sideRidersToday).toBeGreaterThan(10);
    expect(quad.sideRidersToday).toBeLessThan(quad.ridersToday);
    expect(plain.sideRidersToday).toBe(0);
  }, 60000);

  it('shorten the main line and carry at least as many riders', () => {
    const run = (lanes: boolean) => {
      const game = demo();
      const quad = game.lifts[1];
      if (lanes) game.setLiftUpgrade(quad.id, 'lanes');
      let longest = 0, wait = 0, n = 0;
      for (let i = 0; i < 400000 && game.hour < 16.4; i++) {
        game.tick(0.1);
        longest = Math.max(longest, quad.queue.length);
        wait += quad.waitAvg;
        n++;
      }
      return { longest, wait: wait / n, riders: quad.ridersToday };
    };
    const without = run(false), withLanes = run(true);
    expect(withLanes.longest).toBeLessThan(without.longest);
    expect(withLanes.wait).toBeLessThan(without.wait);
    expect(withLanes.riders).toBeGreaterThanOrEqual(without.riders * 0.95);
  }, 60000);

  it('empty out with everybody else when the lift shuts', () => {
    const game = demo();
    const quad = game.lifts[1];
    game.setLiftUpgrade(quad.id, 'lanes');
    for (let i = 0; i < 400000 && game.hour < 15 && quad.singles.length + quad.school.length === 0; i++) game.tick(0.1);
    const ids = [...quad.singles, ...quad.school];
    expect(ids.length).toBeGreaterThan(0);
    game.setLiftOpen(quad.id, false);
    for (let i = 0; i < 20; i++) game.tick(0.1);
    expect(quad.waiting).toBe(0);
    for (const id of ids) expect(game.skiers.get(id).state).not.toBe(St.Queue);
  }, 60000);
});

describe('the ticket line', () => {
  it('is four files that only ever step forward', () => {
    const game = demo();
    const settled = new Map<number, { x: number; file: number; z: number }>();
    let sideways = 0, backwards = 0, checked = 0, spread = 0;
    for (let i = 0; i < 400000 && game.hour < 11.5; i++) {
      game.tick(0.1);
      const d = game.tickets.desks.find((k) => k.id === game.base!.id)!;
      const files = [0, 0, 0, 0];
      for (const id of d.queue) {
        const sk = game.skiers.get(id);
        if (d.serving.includes(id)) {
          settled.delete(id);
          continue;
        }
        files[sk.file]++;
        const was = settled.get(id);
        if (was) {
          checked++;
          // Same file, same line across the queue, never further from the windows than before.
          expect(sk.file).toBe(was.file);
          if (Math.abs(sk.x - was.x) > 0.2) sideways++;
          if (sk.z > was.z + 0.05) backwards++;
          was.z = Math.min(was.z, sk.z);
        } else if (sk.atSlot) settled.set(id, { x: sk.x, file: sk.file, z: sk.z });
      }
      for (const id of [...settled.keys()]) if (!d.queue.includes(id)) settled.delete(id);
      spread = Math.max(spread, Math.max(...files) - Math.min(...files));
    }
    expect(checked).toBeGreaterThan(2000);
    expect(sideways).toBe(0);
    expect(backwards).toBe(0);
    // Joining file by file keeps them the same length, give or take whoever has just been called.
    expect(spread).toBeLessThanOrEqual(3);
  }, 60000);
});

describe('turnstiles', () => {
  it('open the paddle in front of the guest going through', () => {
    const game = demo();
    const p = { x: 0, z: 0 };
    for (const lift of game.lifts.filter((l) => !l.type.surface)) {
      const paddles = gatePaddles(lift).filter((g) => g.kind === 'scan');
      expect(paddles.map((g) => g.index).sort()).toEqual([0, 1]);
      for (const col of [0, 1]) {
        // Where someone in this column of the queue crosses the line of readers...
        lift.mazePoint(lift.scanLine, col, p);
        const mid = (g: (typeof paddles)[number]) => Math.hypot(g.x + (Math.cos(g.rot) * g.len) / 2 - p.x, g.z - (Math.sin(g.rot) * g.len) / 2 - p.z);
        // ...the paddle across their path is the one their pass opens (`lift.scan[col]`).
        const theirs = paddles.reduce((a, b) => (mid(a) < mid(b) ? a : b));
        expect(theirs.index).toBe(col);
        expect(mid(theirs)).toBeLessThan(0.8);
      }
    }
  });
});
