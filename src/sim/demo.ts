import { DIFFICULTIES, VILLAGE, type Vec2 } from '../config';
import type { Game } from './game';
import { LIFT_TYPES, planLift } from './lifts';
import { lotToWorld } from './lots';
import { planRun, sampleSpline } from './runs';
import { lotFromRoad } from './snap';

/** Seed of the hand-checked demo mountain. */
export const DEMO_SEED = 7;

/** Nudge a wanted top station around until the lift is buildable. */
function liftTo(game: Game, type: string, base: Vec2, top: Vec2): Vec2 | null {
  for (let r = 0; r <= 60; r += 12) {
    for (let a = 0; a < 8; a++) {
      const p = { x: top.x + Math.cos(a * 0.785) * r, z: top.z + Math.sin(a * 0.785) * r };
      if (planLift(LIFT_TYPES[type], base, p, game.terrain).valid) return p;
      if (r === 0) break;
    }
  }
  return null;
}

/** Look around the village for the tallest lift line whose way back down is a green run. */
function findBeginnerLift(game: Game): { a: Vec2; b: Vec2 } | null {
  let best: { a: Vec2; b: Vec2 } | null = null, bestRise = 0;
  for (let x = -320; x <= -90; x += 20) {
    for (let z = 150; z <= 330; z += 18) {
      const d = Math.hypot(x - VILLAGE.x, z - VILLAGE.z);
      const a = { x: VILLAGE.x + ((x - VILLAGE.x) / d) * 88, z: VILLAGE.z + ((z - VILLAGE.z) / d) * 88 };
      const b = { x, z };
      const lift = planLift(LIFT_TYPES.double, a, b, game.terrain);
      if (!lift.valid || lift.dist < 170 || lift.rise <= bestRise) continue;
      const run = planRun(sweep([b, { x: a.x + 10, z: a.z + 16 }], 14, 2), 30, game.terrain);
      if (run.valid && run.difficulty === 0) {
        best = { a, b };
        bestRise = lift.rise;
      }
    }
  }
  return best;
}

/** A magic carpet and a nursery slope on the village apron, wherever there is a gentle, empty patch. */
export function addNursery(game: Game): boolean {
  const type = LIFT_TYPES.carpet;
  let best: { a: Vec2; b: Vec2; rise: number } | null = null;
  for (let ang = 0; ang < Math.PI * 2; ang += 0.2) {
    for (const r of [96, 112, 128]) {
      const a = { x: VILLAGE.x + Math.cos(ang) * r, z: VILLAGE.z + Math.sin(ang) * r };
      for (let dir = 0; dir < Math.PI * 2; dir += 0.35) {
        for (const len of [60, 80, 100]) {
          const b = { x: a.x + Math.cos(dir) * len, z: a.z + Math.sin(dir) * len };
          const mid = { x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 };
          const plan = planLift(type, a, b, game.terrain);
          // (A nursery slope: gentle enough for the carpet, not merely possible.)
          if (!plan.valid || plan.steep > 0 || (best && plan.rise <= best.rise)) continue;
          if (game.lifts.some((l) => Math.hypot(l.a.x - mid.x, l.a.z - mid.z) < 70)) continue;
          if (game.runs.some((run) => [a, b, mid].some((p) => run.nearest(p.x, p.z).dist < run.width * 0.5 + 34))) continue;
          if (game.buildings.some((o) => Math.hypot(o.x - mid.x, o.z - mid.z) < 60)) continue;
          best = { a, b, rise: plan.rise };
        }
      }
    }
  }
  if (!best) return false;
  const res = game.addLift('carpet', best.a, best.b, { free: true });
  if (!res.ok || !res.item) return false;
  const l = res.item;
  const top = { x: l.b.x + l.dirX * 8, z: l.b.z + l.dirZ * 8 };
  const foot = { x: l.a.x - l.dirX * 12, z: l.a.z - l.dirZ * 12 };
  for (const side of [16, -16, 24, -24]) {
    const off = (p: Vec2): Vec2 => ({ x: p.x - l.dirZ * side, z: p.z + l.dirX * side });
    const pts = [top, off(top), off({ x: (l.a.x + l.b.x) / 2, z: (l.a.z + l.b.z) / 2 }), off(foot), foot];
    if (planRun(pts, 20, game.terrain).valid && game.addRun(pts, 20, { free: true }).ok) return true;
  }
  game.removeLift(l.id);
  return false;
}

/** Control points for a run that sweeps through `stops` in gentle S-turns. */
export function sweep(stops: Vec2[], amp: number, waves: number): Vec2[] {
  const base = sampleSpline(stops, 62);
  return base.map((p, i) => {
    if (i === 0 || i === base.length - 1) return p;
    const a = base[i - 1], b = base[i + 1];
    const d = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const off = amp * Math.sin((Math.PI * waves * i) / (base.length - 1));
    return { x: p.x - ((b.z - a.z) / d) * off, z: p.z + ((b.x - a.x) / d) * off };
  });
}

/** Lay a run through the stops, trying a few shapes until one is skiable (ideally of the wanted grade). */
export function layRun(game: Game, stops: Vec2[], width: number, want = -1): boolean {
  let fallback: Vec2[] | null = null;
  for (const amp of [22, -22, 12, -12, 34, -34, 0]) {
    for (const waves of [2, 3, 1]) {
      const pts = sweep(stops, amp, waves);
      const plan = planRun(pts, width, game.terrain);
      if (!plan.valid) continue;
      if (want < 0 || plan.difficulty === want) return game.addRun(pts, width, { free: true }).ok;
      fallback ??= pts;
    }
  }
  return fallback ? game.addRun(fallback, width, { free: true }).ok : false;
}

/** Share of a planned run's centreline that lies on an existing run. */
function overlap(game: Game, plan: { n: number; x: Float32Array; z: Float32Array }): number {
  let on = 0;
  for (let i = 0; i < plan.n; i++) if (game.runs.some((r) => r.nearest(plan.x[i], plan.z[i]).dist < r.width * 0.5)) on++;
  return on / plan.n;
}

/**
 * Thin a glade through the thickest stand of trees between a lift top and somewhere guests can
 * get back on. Tries a few sweeps from each start to each end and keeps the most wooded one.
 */
export function layGlade(game: Game, starts: Vec2[], ends: Vec2[], width: number): boolean {
  let best: Vec2[] | null = null, bestTrees = 40;
  const h = (p: Vec2) => game.terrain.heightAt(p.x, p.z);
  for (const s of starts) {
    for (const e of ends) {
      // Pairs that could never make a glade: not enough drop, or further apart than it may be long.
      if (h(s) - h(e) < 6 || Math.hypot(s.x - e.x, s.z - e.z) > 800) continue;
      for (const amp of [0, 40, -40, 80, -80]) {
        const pts = sweep([s, e], amp, 1);
        const plan = planRun(pts, width, game.terrain, 'glade');
        if (!plan.valid || plan.length > 800) continue;
        // Ideally a black (tree skiing on a blue pitch) rather than an expert-only one.
        const trees = game.forest.treesAlong(pts, width * 0.5).length * (plan.difficulty === 2 ? 1.5 : 1);
        if (trees > bestTrees && overlap(game, plan) <= 0.35) {
          bestTrees = trees;
          best = pts;
        }
      }
    }
  }
  return !!best && game.addRun(best, width, { free: true, kind: 'glade' }).ok;
}

/** A cat track across the hill from one of `starts` to one of `ends`, gentle enough and mostly on new ground. */
export function layTrack(game: Game, starts: Vec2[], ends: Vec2[], width: number): boolean {
  let best: Vec2[] | null = null, bestLen = Infinity;
  const h = (p: Vec2) => game.terrain.heightAt(p.x, p.z);
  for (const s of starts) {
    for (const e of ends) {
      const d = Math.hypot(s.x - e.x, s.z - e.z);
      // Too close, not downhill at all, or already no shorter than the best found (a run is never shorter than the gap).
      if (d < 150 || h(s) - h(e) < 2) continue;
      for (const amp of [0, 20, -20, 40, -40, 70, -70]) {
        if (d >= bestLen) break;
        for (const waves of [1, 2]) {
          const pts = sweep([s, e], amp, waves);
          const plan = planRun(pts, width, game.terrain, 'track');
          if (plan.valid && plan.length < bestLen && overlap(game, plan) < 0.4) {
            bestLen = plan.length;
            best = pts;
          }
        }
      }
    }
  }
  return !!best && game.addRun(best, width, { free: true, kind: 'track' }).ok;
}

/**
 * A small working resort for the demo: a beginner chair, a main quad, an upper lift,
 * runs of several grades, a lodge, a hut and a lookout. Everything is placed for free.
 */
export function buildDemo(game: Game) {
  const exit = (i: number): Vec2 => {
    const l = game.lifts[i];
    return { x: l.b.x + l.dirX * 12, z: l.b.z + l.dirZ * 12 };
  };
  const behind = (i: number): Vec2 => ({ x: game.lifts[i].a.x - game.lifts[i].dirX * 14, z: game.lifts[i].a.z - game.lifts[i].dirZ * 14 });

  // Beginner double chair on the gentle apron west of the village.
  const beginner = findBeginnerLift(game) ?? { a: { x: -62, z: 362 }, b: { x: -232, z: 208 } };
  game.addLift('double', beginner.a, beginner.b, { free: true });
  // Main quad up the middle.
  const a1 = { x: 44, z: 348 };
  const b1 = liftTo(game, 'quad', a1, { x: 110, z: -40 });
  if (b1) game.addLift('quad', a1, b1, { free: true });

  if (game.lifts.length === 2) {
    // Two greens fanning out either side of the beginner chair.
    const l0 = game.lifts[0];
    const mid = { x: (l0.a.x + l0.b.x) / 2, z: (l0.a.z + l0.b.z) / 2 };
    const side = (k: number): Vec2 => ({ x: mid.x - l0.dirZ * k, z: mid.z + l0.dirX * k });
    layRun(game, [exit(0), side(-58), { x: l0.a.x + 26, z: l0.a.z + 14 }], 32, 0);
    layRun(game, [exit(0), side(62), { x: l0.a.x - 30, z: l0.a.z + 26 }], 28, 0);
    layRun(game, [exit(1), { x: 160, z: 150 }, { x: 70, z: 372 }], 30, 1);
    layRun(game, [exit(1), { x: 0, z: 40 }, { x: -130, z: 140 }, exit(0)], 24, -1);
    layRun(game, [exit(1), { x: 270, z: 60 }, { x: 250, z: 250 }, { x: 104, z: 384 }], 24, 2);

    // Upper lift from beside the quad's top station towards the summit ridge.
    const a2 = { x: game.lifts[1].b.x - 34, z: game.lifts[1].b.z + 4 };
    const b2 = liftTo(game, 'quad', a2, { x: -40, z: -270 });
    if (b2) {
      game.addLift('quad', a2, b2, { free: true });
      layRun(game, [exit(2), behind(2)], 28, 2);
      layRun(game, [exit(2), { x: 90, z: -200 }, behind(2)], 24, 3);
      layRun(game, [exit(2), { x: -130, z: -150 }, { x: -40, z: -40 }, behind(2)], 26, 1);
      for (const [dx, dz] of [[30, -6], [-30, 10], [10, -34], [34, 24]]) {
        if (game.addBuilding('lookout', game.lifts[2].b.x + dx, game.lifts[2].b.z + dz, 0.4, { free: true }).ok) break;
      }
    }
    for (const [dx, dz] of [[36, 20], [40, -10], [-40, -20]]) {
      if (game.addBuilding('hut', game.lifts[1].b.x + dx, game.lifts[1].b.z + dz, 2.4, { free: true }).ok) break;
    }
  }
  game.addBuilding('lodge', -34, 398, 0.5, { free: true });
  // Somewhere to go, at the bottom and half way up.
  for (const [x, z] of [[-58, 446], [58, 446], [-70, 420]]) if (game.addBuilding('toilet', x, z, 0, { free: true }).ok) break;
  if (game.lifts[1]) {
    const top = game.lifts[1].b;
    for (const [dx, dz] of [[-40, 24], [44, 34], [-46, -12], [26, 44]]) if (game.addBuilding('toilet', top.x + dx, top.z + dz, 0, { free: true }).ok) break;
  }
  addNursery(game);
  if (game.lifts.length >= 3) {
    // Off-piste through the snow gums, and a cat track to take the easy way across.
    // Either can finish part-way down a piste and join it.
    const onRuns = (fracs: number[]) => game.runs.filter((r) => r.kind === 'piste').flatMap((r) => fracs.map((f) => {
      const p = r.plan, i = Math.round((p.n - 1) * f);
      return { x: p.x[i], z: p.z[i] };
    }));
    layGlade(game, onRuns([0.15, 0.25]), [behind(1), behind(2), ...onRuns([0.6, 0.8])], 44);
    layTrack(game, [exit(1), exit(2), ...onRuns([0.3])], [behind(1), behind(2), exit(0), ...onRuns([0.5, 0.7])], 10);
  }
  // On the plaza, between the ticket office and the lifts: ski hire and the ski school. On the edge of
  // the village, a chalet for those staying on. Anywhere clear of the pistes, the queues and the cottages will do.
  const cottages = [[-52, 58], [-70, 34], [-36, 78], [66, 30], [62, 70], [-78, 66], [8, 92], [34, 52], [92, 86]];
  const place = (type: string, spots: number[][], rot: number) => {
    for (const [dx, dz] of spots) {
      const x = VILLAGE.x + dx, z = VILLAGE.z + dz;
      if (game.runs.some((r) => r.nearest(x, z).dist < r.width * 0.5 + 22)) continue;
      if (game.lifts.some((l) => Math.hypot(l.a.x - l.dirX * 14 - x, l.a.z - l.dirZ * 14 - z) < 44)) continue;
      if (cottages.some(([cx, cz]) => Math.hypot(cx - dx, cz - dz) < 25)) continue;
      if (game.addBuilding(type, x, z, rot, { free: true }).ok) return true;
    }
    return false;
  };
  place('hire', [[30, 20], [98, 40], [104, 14], [-104, 44], [120, 50], [-120, 20]], -Math.PI / 2);
  place('school', [[-34, 27], [-104, 34], [-110, 4], [100, 4], [-124, 60], [124, 26]], Math.PI / 2);
  place('chalet', [[122, 18], [-126, 84], [128, 52], [-128, -8], [134, -20], [-140, 56]], -Math.PI / 2);
  // Parking along the valley road, either side of the bus stop: two rows of nine bays each.
  let lots = 0;
  for (const x of [-120, 120, -170, 170, -220, 220]) {
    if (lots >= 2) break;
    const toward = Math.sign(x);
    const a = { x, z: 535 }, b = { x: x + toward * 42, z: 524 };
    const spec = lotFromRoad(game.roadNetwork, a, b);
    if (!spec) continue;
    const lot = game.addLot(spec, { free: true });
    if (!lot.ok) continue;
    lots++;
    // A ticket kiosk beside each car park, so drivers do not have to trek to the village office.
    const l = lot.item!;
    for (const [lx, lz] of [[0, -(l.d / 2 + 13)], [-(l.w / 2 + 12), 0], [l.w / 2 + 12, 0]]) {
      const p = lotToWorld(l, lx, lz);
      if (game.addBuilding('kiosk', p.x, p.z, Math.atan2(l.x - p.x, l.z - p.z), { free: true }).ok) break;
    }
  }
  // More posts than the village yard has beds for: a staff base by the nursery slope.
  for (const [x, z] of [[-150, 452], [150, 456], [-190, 470], [190, 470], [-110, 440]]) {
    if (game.addBuilding('staffbase', x, z, 0.3, { free: true }).ok) break;
  }
  // A working crew: two snowcats, a mechanic and a patroller. The first steep run gets a winch
  // anchor so the cats can groom it; any other stays a bumps run.
  game.staff = { groomers: 2, mechanics: 1, patrol: 3, operators: 3 };
  game.groomers.syncFleet(2);
  const steep = game.runs.find((r) => r.needsWinch);
  if (steep) {
    steep.winch = true;
    steep.groom = true;
  }
  // The cats were out last night: every run on the grooming list starts the day in corduroy.
  for (const r of game.runs) if (r.groom && (r.winch || !r.needsWinch)) r.groomed = r.groomLanes;
  game.changed();
  // One operator for every lift, ticket window, lodge and hut.
  game.staff.operators = Math.min(game.crew.beds, game.crew.posts().length);
  game.buses = 4;
  game.ticketPrice = Math.round((game.fairPrice * 0.85) / 5) * 5;
  game.crew.settle();
  game.staffingChanged();
  // A resort this size has already extended its base lodge once.
  if (game.base) game.base.level = 2;
  game.tickets.sync();
  game.patrol.settle();
  game.money = Math.round(DIFFICULTIES[game.difficulty].money * 0.9);
  // A going concern is held to a higher standard than a bare mountain: left alone it pleases its guests
  // but falls a little short on numbers and on profit.
  game.targets = { guests: 4600, profit: 110000, rating: 80 };
}
