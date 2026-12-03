import { describe, expect, it } from 'vitest';
import { GAME_MIN_PER_SEC } from '../src/config';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { DEMOLISH_SHARE, demolitionCost, EMPTY_NIGHT_PACE, Game, NOTICES_KEPT, SNOWMEN_KEPT, WORKING_NIGHT_PACE } from '../src/sim/game';
import { CAT_CLEAR, CAT_HALF, SLED_CLEAR } from '../src/sim/groomers';
import { DOG_SEAT, SLED_BACK } from '../src/sim/patrol';
import { SEAT_GAP } from '../src/sim/lifts';
import { runCost, type Run } from '../src/sim/runs';
import { St, type Skier } from '../src/sim/skiers';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 3000000) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  return game;
};
const towersOf = (game: Game) => game.lifts.filter((l) => l.type.key !== 'carpet')
  .flatMap((l) => l.plan.supports.filter((s) => s.role === 'tower').map((s) => ({ x: s.x, z: s.z })));
const turn = (a: number, b: number) => {
  let d = a - b;
  while (d > Math.PI) d -= Math.PI * 2;
  while (d < -Math.PI) d += Math.PI * 2;
  return Math.abs(d);
};
type Inner = { fall(sk: Skier, run: Run, chance: number, cause: string): void; shed(sk: Skier, chance: number): void };

describe('snowcats and snowmobiles', () => {
  it('go round lift towers, and a cat turns in an arc at the end of each lane', () => {
    const game = demo();
    const towers = towersOf(game);
    expect(towers.length).toBeGreaterThan(8);
    expect(game.lifts.some((l) => l.pads.size > 0)).toBe(true);
    let groomNear = Infinity, travelNear = Infinity, sledNear = Infinity;
    let uturns = 0, sharpest = 0, sideways = 0, moving = 0, biggestStep = 0;
    const before = new Map<number, { x: number; z: number; heading: number; state: string; uturn: number; lane: number }>();
    // Opening up in the morning, a whole day, and the night's grooming (one step of the sim at a
    // time, whatever pace the clock is keeping).
    for (let i = 0; i < 3000000 && (game.day < 2 || game.hour < 7); i++) {
      game.tick(0.1 / game.nightPace);
      for (const s of game.crew.sleds) {
        if (!s.path.length) continue;
        for (const t of towers) sledNear = Math.min(sledNear, Math.hypot(s.x - t.x, s.z - t.z));
      }
      for (const c of game.groomers.cats) {
        const was = before.get(c.id);
        before.set(c.id, { x: c.x, z: c.z, heading: c.heading, state: c.state, uturn: c.uturn, lane: c.lane });
        if (c.state === 'parked') continue;
        for (const t of towers) {
          const d = Math.hypot(c.x - t.x, c.z - t.z);
          if (c.state === 'groom') groomNear = Math.min(groomNear, d);
          else travelNear = Math.min(travelNear, d);
        }
        if (!was || was.state !== c.state) continue;
        const step = Math.hypot(c.x - was.x, c.z - was.z);
        biggestStep = Math.max(biggestStep, step);
        // It never swings its nose round faster than a tracked vehicle could.
        sharpest = Math.max(sharpest, turn(c.heading, was.heading));
        if (c.state === 'groom' && was.uturn >= 0 && c.uturn < 0) {
          // Out of the half-circle and into the next lane, facing back the way it came.
          uturns++;
          expect(c.lane).toBe(was.lane + 1);
        }
        if (c.state === 'travel' && c.path.length > 1 && step > 0.3) {
          // Under way it goes where it is pointing: no sliding sideways round a corner.
          moving++;
          if (turn(Math.atan2(c.x - was.x, c.z - was.z), c.heading) > 0.35) sideways++;
        }
      }
    }
    // Before, a grooming cat drove straight through the pads (0.7 from a tower's centre).
    expect(groomNear).toBeGreaterThan(4.5);
    expect(travelNear).toBeGreaterThan(CAT_CLEAR);
    expect(sledNear).toBeGreaterThan(SLED_CLEAR + 1);
    expect(uturns).toBeGreaterThan(10);
    expect(sharpest).toBeLessThan(0.35);
    expect(biggestStep).toBeLessThan(2.2);
    expect(moving).toBeGreaterThan(200);
    expect(sideways).toBe(0);
    // And the runs still got groomed.
    expect(game.runs.filter((r) => r.groomable && r.condition > 95).length).toBeGreaterThan(4);
  }, 120000);

  it('bend a route round a tower that is in the way, and leave a clear one alone', () => {
    const game = demo();
    const t = towersOf(game)[3];
    const from = { x: t.x - 30, z: t.z - 0.4 }, to = { x: t.x + 30, z: t.z + 0.4 };
    const path = game.groomers.avoid(from, [to], CAT_CLEAR);
    expect(path.length).toBe(2);
    expect(path[1]).toEqual(to);
    // Every leg now stays clear of it.
    const pts = [from, ...path];
    let nearest = Infinity;
    for (let i = 0; i + 1 < pts.length; i++) {
      for (let k = 0; k <= 40; k++) {
        const x = pts[i].x + ((pts[i + 1].x - pts[i].x) * k) / 40, z = pts[i].z + ((pts[i + 1].z - pts[i].z) * k) / 40;
        nearest = Math.min(nearest, Math.hypot(x - t.x, z - t.z));
      }
    }
    expect(nearest).toBeGreaterThan(CAT_CLEAR);
    // A snowmobile needs less room than a snowcat, so it swings out less.
    const sled = game.groomers.avoid(from, [to], SLED_CLEAR);
    expect(Math.hypot(sled[0].x - t.x, sled[0].z - t.z)).toBeLessThan(Math.hypot(path[0].x - t.x, path[0].z - t.z));
    // Nothing in the way: nothing added.
    const clear = game.groomers.avoid({ x: t.x - 30, z: t.z + 40 }, [{ x: t.x + 30, z: t.z + 40 }], CAT_CLEAR);
    expect(clear.length).toBe(1);
    // On a piste, a vehicle is given a wider berth round a pad than a skier is.
    const run = game.runs.find((r) => r.obstacles.length > 0)!;
    const o = run.obstacles[0];
    expect(Math.abs(run.dodge(o.s, o.off, o.off + 50, CAT_CLEAR) - o.off)).toBeGreaterThan(Math.abs(run.dodge(o.s, o.off, o.off + 50) - o.off) + 3);
    expect(Math.abs(game.groomers.around(run, o.s, o.off, CAT_CLEAR) - o.off)).toBeGreaterThan(o.r + CAT_CLEAR);
  });

  it('slow down and steer round people, and only touch whoever is under them', () => {
    const game = demo();
    until(game, 11.5);
    const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0)!;
    const way = { slow: 1, swing: 0, touching: [] as Skier[] };
    const heading = 0.7, fx = Math.sin(heading), fz = Math.cos(heading);
    const from = (along: number, lat: number) => {
      // A vehicle `along` behind the guest and `lat` to one side of the line through them.
      game.skiers.inTheWay(sk.x - fx * along + fz * lat, sk.z - fz * along - fx * lat, heading, CAT_HALF, way);
      return { slow: way.slow, swing: way.swing, touching: way.touching.includes(sk) };
    };
    // Dead ahead and close: brake hard, and pick a side.
    const close = from(4, 0.01);
    expect(close.slow).toBeLessThan(0.7);
    expect(close.touching).toBe(false);
    expect(Math.abs(close.swing)).toBeGreaterThan(1);
    // Off to either side: swing the other way.
    expect(Math.sign(from(10, 1.5).swing)).toBe(-Math.sign(from(10, -1.5).swing));
    // Further off it barely matters; behind it not at all.
    expect(Math.abs(from(16, 0.01).swing)).toBeLessThan(Math.abs(close.swing));
    expect(from(16, 0.01).slow).toBe(1);
    expect(from(-6, 0).touching).toBe(false);
    // Right on top of them is contact.
    expect(from(0.5, 0.3).touching).toBe(true);
  });

  it('can knock a skier down, which is an injury, a call for ski patrol and a notice with the spot', () => {
    const game = demo();
    until(game, 11.5);
    const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && !s.boarder)!;
    const run = game.runById(sk.runId)!;
    const rating = game.ratingEma, calls = game.patrol.calls.length, notices = game.notices.length;
    expect(game.skiers.hitBy(sk, 'snowcat')).toBe(true);
    expect(sk.state).toBe(St.Hurt);
    expect(sk.lostSkis).toBe(2);
    expect(game.injuries.vehicle).toBe(1);
    expect(game.patrol.calls.length).toBe(calls + 1);
    expect(game.ratingEma).toBeLessThan(rating);
    expect(sk.thoughts[sk.thoughts.length - 1].text).toMatch(/snowcat hit me/);
    const notice = game.notices[game.notices.length - 1];
    expect(game.notices.length).toBe(notices + 1);
    expect(notice.text).toContain(run.name);
    expect(Math.hypot(notice.x! - sk.x, notice.z! - sk.z)).toBeLessThan(0.01);
    // Somebody on foot in the village just gets a fright.
    const walker = game.skiers.pool.find((s) => s.alive && (s.state === St.Walk || s.state === St.Ticket) && s.runId < 0);
    if (walker) {
      const state = walker.state;
      expect(game.skiers.hitBy(walker, 'snowmobile')).toBe(false);
      expect(walker.state).toBe(state);
      expect(game.injuries.vehicle).toBe(1);
    }
  });
});

describe('a crash', () => {
  it('knocks a skier out of one or both skis until they have fetched them; a board stays on', () => {
    const game = demo();
    until(game, 11.5);
    const inner = game.skiers as unknown as Inner;
    const skiers = game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId >= 0 && !s.boarder).slice(0, 12);
    expect(skiers.length).toBeGreaterThan(5);
    const lost = new Set<number>();
    for (const sk of skiers) {
      inner.fall(sk, game.runById(sk.runId)!, 0, 'collision');
      expect(sk.state).toBe(St.Fallen);
      const timer = sk.timer;
      inner.shed(sk, 1);
      expect([1, 2]).toContain(sk.lostSkis);
      // Each one takes time to collect.
      expect(sk.timer).toBeCloseTo(timer + 1.4 * sk.lostSkis);
      lost.add(sk.lostSkis);
    }
    // Sometimes one, sometimes both.
    expect(lost.size).toBe(2);
    const boarder = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.boarder)!;
    inner.fall(boarder, game.runById(boarder.runId)!, 0, 'collision');
    inner.shed(boarder, 1);
    expect(boarder.lostSkis).toBe(0);
    // Back on their feet with everything they came with.
    for (let i = 0; i < 80; i++) game.tick(0.1);
    for (const sk of skiers) if (sk.alive && sk.state !== St.Fallen && sk.state !== St.Hurt) expect(sk.lostSkis).toBe(0);
    expect(skiers.some((sk) => sk.alive && sk.state === St.Ski)).toBe(true);
  });
});

describe('the clock', () => {
  it('runs at the speed the player set by day, and only a little faster through an empty night', () => {
    const game = demo();
    const pace = (speed: number) => {
      game.speed = speed;
      const t = game.time;
      for (let i = 0; i < 10; i++) game.tick(0.1);
      return (game.time - t) / (speed * GAME_MIN_PER_SEC);
    };
    until(game, 11);
    expect(game.idle).toBe(false);
    expect(game.nightPace).toBe(1);
    for (const speed of [1, 2, 4]) expect(pace(speed)).toBeCloseTo(1);
    // Small hours: nobody about, but the cats are still out, so it is only eased along.
    until(game, 2, 2);
    expect(game.idle).toBe(true);
    expect(game.groomers.active).toBe(true);
    expect(game.nightPace).toBe(WORKING_NIGHT_PACE);
    expect(pace(1)).toBeCloseTo(WORKING_NIGHT_PACE);
    expect(pace(2)).toBeCloseTo(WORKING_NIGHT_PACE);
    expect(EMPTY_NIGHT_PACE).toBeLessThanOrEqual(4);
    expect(WORKING_NIGHT_PACE).toBeLessThan(EMPTY_NIGHT_PACE);
    // The moment the first operators set out, it is back to the player's own speed.
    until(game, game.openHour - 0.2, 2);
    expect(game.nightPace).toBe(1);
  }, 60000);
});

describe('notices', () => {
  it('are kept for the inbox with the place they are about', () => {
    const game = demo();
    expect(game.notices).toEqual([]);
    const run = game.runs[3], lift = game.lifts[1], lodge = game.buildings.find((b) => !b.type.fixed)!;
    let heard = 0;
    game.on('toast', () => heard++);
    game.toast(`${run.name} needs grooming`, 'bad');
    game.toast(`${lift.name} has broken down`, 'bad');
    game.toast(`${lodge.name} is full`);
    game.toast('Clear today, -4°C.');
    game.toast('Something over here', 'good', { x: 12, z: -34 });
    expect(heard).toBe(5);
    const [a, b, c, d, e] = game.notices;
    expect([a.kind, b.kind, c.kind, d.kind, e.kind]).toEqual(['bad', 'bad', 'info', 'info', 'good']);
    expect([a.id, b.id, c.id, d.id, e.id]).toEqual([1, 2, 3, 4, 5]);
    expect(a.time).toBe(game.time);
    // A run: half way down it. A lift: its bottom station. A building: its door.
    expect(a.x).toBeCloseTo(run.plan.x[run.plan.n >> 1]);
    expect(a.z).toBeCloseTo(run.plan.z[run.plan.n >> 1]);
    expect([b.x, b.z]).toEqual([lift.a.x, lift.a.z]);
    expect([c.x, c.z]).toEqual([lodge.x, lodge.z]);
    // The weather happens everywhere.
    expect(d.x).toBeUndefined();
    expect([e.x, e.z]).toEqual([12, -34]);
    // Two names in one message: the one it leads with.
    expect(game.locate(`${lift.name} is closed, so nobody can reach ${run.name}`)).toEqual({ x: lift.a.x, z: lift.a.z });
    expect(game.locate('Nothing in particular')).toBeNull();
    // Only the latest are kept.
    for (let i = 0; i < NOTICES_KEPT + 20; i++) game.toast(`Notice ${i}`);
    expect(game.notices.length).toBe(NOTICES_KEPT);
    expect(game.notices[game.notices.length - 1].text).toBe(`Notice ${NOTICES_KEPT + 19}`);
    expect(game.notices[0].id).toBeGreaterThan(5);
  });

  it('pile up over an ordinary day', () => {
    const game = demo();
    until(game, 20);
    expect(game.notices.length).toBeGreaterThan(3);
    expect(game.notices.map((n) => n.text)).toContain('The lifts are open!');
    for (const n of game.notices) {
      expect(n.text.length).toBeGreaterThan(0);
      if (n.x !== undefined) expect(game.terrain.inBounds(n.x, n.z!, 0)).toBe(true);
    }
  }, 60000);
});

describe('demolition', () => {
  it('costs money: a share of what the thing cost to build, and nothing comes back', () => {
    const game = demo();
    game.money = 500000;
    const lift = game.lifts[2], run = game.runs[game.runs.length - 1], hut = game.buildings.find((b) => b.type.key === 'hut' || b.type.key === 'lodge')!;
    const lot = game.lots[0], road = game.roads[game.roads.length - 1];
    expect(hut).toBeDefined();
    expect(lot).toBeDefined();
    const check = (cost: number, quoted: number, remove: () => void) => {
      const before = game.money, built = game.ledger.construction;
      remove();
      expect(quoted).toBe(demolitionCost(cost));
      expect(game.money).toBe(before - demolitionCost(cost));
      expect(game.ledger.construction).toBe(built - demolitionCost(cost));
    };
    check(lift.plan.cost, game.demolitionCostOf('lift', lift.id), () => game.removeLift(lift.id));
    expect(game.liftById(lift.id)).toBeUndefined();
    check(runCost(run.plan, run.width, run.kind), game.demolitionCostOf('run', run.id), () => game.removeRun(run.id));
    check(hut.type.cost, game.demolitionCostOf('building', hut.id), () => game.removeBuilding(hut.id));
    check(lot.cost, game.demolitionCostOf('lot', lot.id), () => game.removeLot(lot.id));
    if (road) check(road.cost, game.demolitionCostOf('road', road.id), () => game.removeRoad(road.id));
    // Fifteen per cent, to the nearest hundred, and never nothing.
    expect(demolitionCost(20000)).toBe(3000);
    expect(demolitionCost(100)).toBe(100);
    expect(DEMOLISH_SHARE).toBeGreaterThan(0);
    expect(game.demolitionCostOf('lift', 99999)).toBe(0);
    // The base lodge still cannot be demolished at any price.
    const money = game.money;
    game.removeBuilding(game.base!.id);
    expect(game.base).toBeDefined();
    expect(game.money).toBe(money);
  });
});

describe('snowmen', () => {
  it('are what is left of a casualty nobody came for', () => {
    const game = demo();
    game.setStaff('patrol', 0);
    until(game, 11.5);
    const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.s > 50)!;
    const run = game.runById(sk.runId)!;
    (game.skiers as unknown as Inner).fall(sk, run, 1, 'terrain');
    const spot = { x: sk.x, z: sk.z }, hat = sk.hat, jacket = sk.jacket, name = sk.name;
    expect(game.snowmen).toEqual([]);
    const rating = game.ratingEma;
    for (let i = 0; i < 750 && !game.snowmen.length; i++) game.tick(0.1);
    expect(game.snowmen.length).toBe(1);
    const s = game.snowmen[0];
    expect([s.hat, s.jacket, s.name, s.day]).toEqual([hat, jacket, name, 1]);
    expect(Math.hypot(s.x - spot.x, s.z - spot.z)).toBeLessThan(0.5);
    expect(sk.alive).toBe(false);
    expect(rating).toBeGreaterThan(0);
    // The fine's notice points at the spot.
    const notice = [...game.notices].reverse().find((n) => /nobody came/.test(n.text))!;
    expect(Math.hypot(notice.x! - spot.x, notice.z! - spot.z)).toBeLessThan(0.5);
    // They are part of the save, and stay until the next winter opens.
    const loaded = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(loaded.snowmen.length).toBe(1);
    expect(loaded.snowmen[0].name).toBe(name);
    (game as unknown as { openSeason(): void }).openSeason();
    expect(game.snowmen).toEqual([]);
  }, 60000);

  it('stand where guests were left out overnight, and the oldest melt first', () => {
    const game = demo();
    game.setStaff('patrol', 0);
    until(game, 23.6);
    expect(game.patrol.missedToday).toBeGreaterThanOrEqual(1);
    // (Anyone hurt during the day with no patrol to fetch them is out there too.)
    expect(game.snowmen.length).toBeGreaterThanOrEqual(game.patrol.missedToday);
    expect(game.snowmen.length).toBeLessThanOrEqual(game.patrol.missedToday + game.injuriesToday + 3);
    for (const s of game.snowmen) expect(game.runs.some((r) => r.nearest(s.x, s.z).dist < r.width)).toBe(true);
    for (let i = 0; i < SNOWMEN_KEPT + 5; i++) game.addSnowman({ x: i, z: 0, hat: 1, jacket: 2, name: `Guest ${i}`, day: 3 });
    expect(game.snowmen.length).toBe(SNOWMEN_KEPT);
    expect(game.snowmen[game.snowmen.length - 1].name).toBe(`Guest ${SNOWMEN_KEPT + 4}`);
  }, 60000);
});

describe('a rescue', () => {
  it('brings the casualty down in a sled, whichever patroller fetches them', () => {
    for (const kit of ['sled', 'dog'] as const) {
      const game = demo();
      until(game, 11.5);
      // Only the patroller with this kit is on today.
      game.patrol.team = game.patrol.team.filter((p) => p.kit === kit).slice(0, 1);
      game.staff.patrol = 1;
      expect(game.patrol.team[0].kit).toBe(kit);
      const sk = game.skiers.pool.find((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.s > 60 && !s.boarder)!;
      (game.skiers as unknown as Inner).fall(sk, game.runById(sk.runId)!, 1, 'terrain');
      (game.skiers as unknown as Inner).shed(sk, 1);
      expect(sk.inSled).toBe(false);
      const p = game.patrol.team[0];
      let towed = 0;
      for (let i = 0; i < 9000 && sk.alive; i++) {
        game.tick(0.1);
        if (p.state !== 'tow' || !sk.alive) continue;
        towed++;
        // Strapped in, their skis collected, lying in the tub behind the patroller.
        expect(sk.inSled).toBe(true);
        expect(sk.lostSkis).toBe(0);
        expect(Math.hypot(sk.x - p.x, sk.z - p.z)).toBeCloseTo(SLED_BACK, 3);
        const behind = (p.x - sk.x) * Math.sin(p.heading) + (p.z - sk.z) * Math.cos(p.heading);
        expect(behind).toBeCloseTo(SLED_BACK, 3);
      }
      expect(towed).toBeGreaterThan(10);
      expect(sk.alive).toBe(false);
      expect(game.patrol.rescuedToday).toBeGreaterThanOrEqual(1);
    }
  }, 60000);

  it('is one casualty per patroller: everyone else waits their turn', () => {
    const game = demo();
    game.setStaff('patrol', 2);
    until(game, 11.5);
    const inner = game.skiers as unknown as Inner;
    const down = game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId >= 0 && s.s > 50).slice(0, 7);
    expect(down.length).toBe(7);
    for (const sk of down) inner.fall(sk, game.runById(sk.runId)!, 1, 'terrain');
    let busiest = 0, orphaned = 0, mostAssigned = 0;
    for (let i = 0; i < 2500; i++) {
      game.tick(0.1);
      // Half way through, a lift stops under them: whoever was on their way has to think again.
      if (i === 300) for (const l of game.lifts) l.broken = true;
      if (i === 500) for (const l of game.lifts) l.broken = false;
      const assigned = game.patrol.calls.filter((c) => c.patId >= 0);
      mostAssigned = Math.max(mostAssigned, assigned.length);
      for (const p of game.patrol.team) busiest = Math.max(busiest, assigned.filter((c) => c.patId === p.id).length);
      // Nobody is counted as on the way to a casualty for long unless that is truly their job.
      if (i % 10 === 9) {
        for (const c of assigned) {
          const p = game.patrol.team.find((t) => t.id === c.patId);
          if (!p || p.job?.kind !== 'rescue' || p.job.skierId !== c.skierId) orphaned++;
        }
      }
    }
    expect(mostAssigned).toBeGreaterThanOrEqual(1);
    expect(mostAssigned).toBeLessThanOrEqual(2);
    expect(busiest).toBe(1);
    expect(orphaned).toBeLessThanOrEqual(2);
  }, 60000);
});

describe('the ski school', () => {
  it('cannot be built until there is a magic carpet and a green run to teach on', () => {
    const game = demo();
    game.money = 1e6;
    // The demo has one already: take it and the nursery away and start again.
    const old = game.buildings.find((b) => b.type.school)!;
    const spot = { x: old.x, z: old.z, rot: old.rot };
    game.removeBuilding(old.id);
    const carpet = game.lifts.find((l) => l.type.key === 'carpet')!;
    const ends = { a: { ...carpet.a }, b: { ...carpet.b } };
    game.removeLift(carpet.id);
    expect(game.schoolClasses).toEqual([false, true, true]);
    const refused = game.addBuilding('school', spot.x, spot.z, spot.rot);
    expect(refused.ok).toBe(false);
    expect(refused.reason).toMatch(/magic carpet/);
    expect(game.buildings.some((b) => b.type.school)).toBe(false);
    // With the carpet back it goes up.
    expect(game.addLift('carpet', ends.a, ends.b).ok).toBe(true);
    expect(game.schoolClasses).toEqual([true, true, true]);
    const built = game.addBuilding('school', spot.x, spot.z, spot.rot);
    expect(built.ok).toBe(true);
    // A carpet with no green run to come down is not enough either.
    const bare = new Game(DEMO_SEED);
    expect(bare.schoolClasses).toEqual([false, false, false]);
    expect(bare.teaches(0)).toBe(false);
    // A saved resort that already has one keeps it, whatever has happened to the nursery since.
    const carpet2 = game.lifts.find((l) => l.type.key === 'carpet')!;
    game.removeLift(carpet2.id);
    const loaded = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(loaded.buildings.some((b) => b.type.school)).toBe(true);
    expect(loaded.issues.some((i) => /no magic carpet to teach beginners on/.test(i.text))).toBe(true);
    expect(game.issues.some((i) => i.id === built.item!.id && /magic carpet/.test(i.text))).toBe(true);
  });

  it('only takes the levels it has terrain for', () => {
    const lessons = (withCarpet: boolean) => {
      const game = demo();
      if (!withCarpet) game.removeLift(game.lifts.find((l) => l.type.key === 'carpet')!.id);
      until(game, 14);
      return {
        school: game.buildings.find((b) => b.type.school)!.visitsToday,
        taught: game.skiers.pool.filter((s) => s.alive && s.lessoned).length,
      };
    };
    const full = lessons(true), noNursery = lessons(false);
    expect(full.school).toBeGreaterThan(8);
    // Most of its trade is first-timers: without the carpet only the improvers and the clinic are left.
    expect(noNursery.school).toBeLessThan(full.school * 0.6);
    expect(noNursery.school).toBeGreaterThan(0);
  }, 60000);
});

describe("a handler's dog on a lift", () => {
  it('has the seat beside them when one is spare, and their lap when it is not', () => {
    const game = demo();
    until(game, 10);
    const p = game.patrol.team.find((t) => t.kit === 'dog')!;
    const on = (key: string) => {
      const lift = game.lifts.find((l) => l.type.key === key)!;
      expect(lift, key).toBeTruthy();
      p.state = 'ride';
      p.liftId = lift.id;
      // Somewhere up the line with nobody on the chairs either side of them.
      p.u = lift.L * 0.5;
      for (const c of lift.carriers) if (Math.abs(c.u - p.u) < 1.5) c.riders.length = 0;
      return lift;
    };
    // A quad has room for a dog one seat along; the handler fills a double by themselves.
    const quad = on('quad');
    expect(quad.seats * SEAT_GAP * 0.5).toBeGreaterThan(DOG_SEAT + 0.4);
    expect(game.patrol.dogSpot(p)).toBe('seat');
    // Guests on the same chair: the dog gives up its seat.
    const chair = quad.carriers.find((c) => !c.parked)!;
    p.u = chair.u;
    chair.riders.push(game.skiers.pool.find((s) => s.alive)!.id);
    expect(game.patrol.dogSpot(p)).toBe('lap');
    chair.riders.pop();
    expect(game.patrol.dogSpot(p)).toBe('seat');
    on('double');
    expect(game.patrol.dogSpot(p)).toBe('lap');
    // In a gondola cabin it is on their knees too; beside a carpet it trots up the hill.
    if (game.lifts.some((l) => l.type.key === 'gondola')) {
      on('gondola');
      expect(game.patrol.dogSpot(p)).toBe('lap');
    }
    on('carpet');
    expect(game.patrol.dogSpot(p)).toBe('alongside');
    // Off the lift it leads when they are moving and sits at heel when they stop.
    p.state = 'ski';
    expect(game.patrol.dogSpot(p)).toBe('lead');
    p.state = 'post';
    expect(game.patrol.dogSpot(p)).toBe('heel');
  });
});
