import type { Lot } from './lots';
import { AMENITY_RADIUS, LINK_RADIUS, VILLAGE, VILLAGE_RADIUS } from '../config';
import type { Building } from './buildings';
import type { Lift } from './lifts';
import type { Run } from './runs';

export type NodeKind = 'village' | 'liftBase' | 'liftTop' | 'run';
export type EdgeKind = 'lift' | 'ski' | 'walk';

export interface GEdge {
  from: number;
  to: number;
  kind: EdgeKind;
  liftId: number;
  runId: number;
  /** Rough travel time in seconds, used for route finding. */
  cost: number;
  /** Run difficulty for ski edges, -1 otherwise. */
  diff: number;
  /** An unlit run after dark: fine for getting home, not for another lap. */
  dark: boolean;
}

export interface GNode {
  id: number;
  kind: NodeKind;
  x: number;
  z: number;
  liftId: number;
  runId: number;
  /** Distance along the run, for run nodes. */
  s: number;
  out: GEdge[];
  /** Ids of buildings a guest can walk to from here. */
  amenities: number[];
  /** For a base node that is a car park: its id. -1 for the village itself. */
  lotId: number;
  /** Ids of chalets and hotels within a short walk of here. */
  stays: number[];
}

/** How far from a car park guests will walk to a lift, or ski in to reach their car. */
export const LOT_RADIUS = 75;
/** Car parks this close to the village (or each other) are joined by a footpath. */
const LOT_WALK = 190;

const TOLS = 4;

/**
 * The resort as a directed graph: lifts go up, runs go down, short walks join things that
 * were built close together. Guests navigate on this, and "can I get home from here on
 * terrain I can handle?" is answered by the precomputed fields.
 */
export class ResortGraph {
  nodes: GNode[] = [];
  village!: GNode;
  /** Everywhere a guest's day can start and end: the village and each car park. */
  bases: GNode[] = [];
  /** home[tol][node] = seconds to reach the village using runs of difficulty <= tol. */
  home: Float32Array[] = [];
  /** Like `home`, but without any lift that is about to close: "can I still get home later?" */
  homeSafe: Float32Array[] = [];
  /** food[tol][node] = seconds to reach a node with an open food building nearby. */
  food: Float32Array[] = [];
  /** loo[tol][node] = seconds to reach a node with open toilets nearby. */
  loo: Float32Array[] = [];
  private liftBase = new Map<number, GNode>();
  private liftTop = new Map<number, GNode>();
  private runNodes = new Map<number, GNode[]>();
  private rev: GEdge[][] = [];
  private bedFields = new Map<number, Float32Array | null>();
  /** Per lift and skill: how much the terrain reachable from the top suits that skill (0..1). */
  liftAppeal = new Map<number, number[]>();

  build(lifts: Lift[], allRuns: Run[], buildings: Building[], lots: Lot[] = []) {
    // Runs shut for lack of snow are simply not part of the network. Unlit runs after dark stay
    // in it, flagged, so that guests can still ski home down them.
    const runs = allRuns.filter((r) => !r.out);
    this.nodes = [];
    this.liftBase.clear();
    this.liftTop.clear();
    this.runNodes.clear();
    this.bedFields.clear();
    const add = (kind: NodeKind, x: number, z: number, liftId = -1, runId = -1, s = 0): GNode => {
      const n: GNode = { id: this.nodes.length, kind, x, z, liftId, runId, s, out: [], amenities: [], lotId: -1, stays: [] };
      this.nodes.push(n);
      return n;
    };
    const link = (a: GNode, b: GNode, kind: EdgeKind, cost: number, liftId = -1, runId = -1, diff = -1) => {
      if (a === b) return;
      for (const e of a.out) if (e.to === b.id && e.kind === kind) return;
      a.out.push({ from: a.id, to: b.id, kind, liftId, runId, cost, diff, dark: false });
    };
    const dist = (ax: number, az: number, bx: number, bz: number) => Math.hypot(ax - bx, az - bz);
    const walkCost = (a: GNode, b: GNode) => dist(a.x, a.z, b.x, b.z) / 5 + 2;

    this.village = add('village', VILLAGE.x, VILLAGE.z);
    this.bases = [this.village];
    for (const b of lots) {
      const lot = add('village', b.x, b.z);
      lot.lotId = b.id;
      for (const o of this.bases) {
        if (dist(o.x, o.z, lot.x, lot.z) < LOT_WALK) {
          link(o, lot, 'walk', walkCost(o, lot));
          link(lot, o, 'walk', walkCost(lot, o));
        }
      }
      this.bases.push(lot);
    }
    const inVillage = (x: number, z: number) => dist(x, z, VILLAGE.x, VILLAGE.z) < VILLAGE_RADIUS;
    const reachOf = (v: GNode) => (v.lotId < 0 ? VILLAGE_RADIUS : LOT_RADIUS);
    const basesNear = (x: number, z: number) => this.bases.filter((v) => dist(x, z, v.x, v.z) < reachOf(v));

    for (const l of lifts) {
      const base = add('liftBase', l.a.x, l.a.z, l.id);
      const top = add('liftTop', l.b.x, l.b.z, l.id);
      this.liftBase.set(l.id, base);
      this.liftTop.set(l.id, top);
      if (l.accepting) link(base, top, 'lift', l.rideTime + 12, l.id);
    }

    // Where two runs cross mid-way, skiers can switch from one to the other.
    const crossings: { a: Run; sa: number; b: Run; sb: number }[] = [];
    for (let i = 0; i < runs.length; i++) {
      for (let j = i + 1; j < runs.length; j++) {
        const hit = findCrossing(runs[i], runs[j]);
        if (hit) crossings.push({ a: runs[i], sa: hit.sa, b: runs[j], sb: hit.sb });
      }
    }

    // Every run gets a node at its top and bottom plus one wherever something joins it.
    for (const r of runs) {
      const L = r.length;
      const cuts: number[] = [0, L];
      for (const c of crossings) {
        if (c.a === r) cuts.push(c.sa);
        if (c.b === r) cuts.push(c.sb);
      }
      const consider = (x: number, z: number, radius = LINK_RADIUS) => {
        const near = r.nearest(x, z);
        if (near.dist < radius) cuts.push(near.s);
      };
      for (const l of lifts) {
        consider(l.a.x, l.a.z);
        consider(l.b.x, l.b.z);
      }
      for (const o of runs) {
        if (o === r) continue;
        const op = o.plan;
        consider(op.x[0], op.z[0]);
        consider(op.x[op.n - 1], op.z[op.n - 1]);
      }
      consider(VILLAGE.x, VILLAGE.z, VILLAGE_RADIUS);
      // Keep interior junctions that are clear of the ends and of each other.
      cuts.sort((a, b) => a - b);
      const merged: number[] = [0];
      for (const c of cuts) {
        if (c < 10 || c > L - 10) continue;
        if (c - merged[merged.length - 1] < 10) continue;
        merged.push(c);
      }
      merged.push(L);
      const list: GNode[] = [];
      const tmp = { x: 0, z: 0, tx: 0, tz: 0, slope: 0 };
      for (const s of merged) {
        r.at(s, tmp);
        list.push(add('run', tmp.x, tmp.z, -1, r.id, s));
      }
      for (let i = 0; i < list.length - 1; i++) {
        // Guests go by the trail map: a blue that has been skied to pieces is still signed blue, and
        // intermediates still set off down it. What it does to them is the skier system's business.
        link(list[i], list[i + 1], 'ski', (list[i + 1].s - list[i].s) / 14 + 1, -1, r.id, r.plan.difficulty);
        if (r.closed === 'dark') list[i].out[list[i].out.length - 1].dark = true;
      }
      this.runNodes.set(r.id, list);
    }

    const nearestRunNode = (r: Run, x: number, z: number): { node: GNode; d: number } => {
      const list = this.runNodes.get(r.id)!;
      let best = list[0], bd = Infinity;
      for (const n of list) {
        const d = dist(n.x, n.z, x, z);
        if (d < bd) {
          bd = d;
          best = n;
        }
      }
      return { node: best, d: bd };
    };
    const R = LINK_RADIUS + 11;

    for (const l of lifts) {
      const base = this.liftBase.get(l.id)!, top = this.liftTop.get(l.id)!;
      for (const r of runs) {
        // Step off the lift onto a run (anywhere except its very end).
        const t = nearestRunNode(r, top.x, top.z);
        if (t.d < R && t.node.s < r.length - 12) link(top, t.node, 'walk', walkCost(top, t.node));
        // Ski off a run into the lift queue.
        const b = nearestRunNode(r, base.x, base.z);
        if (b.d < R) link(b.node, base, 'walk', walkCost(b.node, base));
      }
      // Lift-to-lift transfers.
      for (const o of lifts) {
        if (o === l) continue;
        const ob = this.liftBase.get(o.id)!;
        if (dist(top.x, top.z, ob.x, ob.z) < R) link(top, ob, 'walk', walkCost(top, ob));
      }
      for (const v of basesNear(base.x, base.z)) link(v, base, 'walk', walkCost(v, base));
      // From a car park, guests cut straight across to any lift within a reasonable walk.
      for (const v of this.bases) if (v.lotId >= 0 && dist(base.x, base.z, v.x, v.z) < LOT_WALK) link(v, base, 'walk', walkCost(v, base));
      for (const v of basesNear(top.x, top.z)) link(top, v, 'walk', walkCost(top, v));
    }

    for (const r of runs) {
      const list = this.runNodes.get(r.id)!;
      const start = list[0], end = list[list.length - 1];
      for (const o of runs) {
        if (o === r) continue;
        // Branch: r starts beside o, so skiers on o can turn onto r.
        const br = nearestRunNode(o, start.x, start.z);
        if (br.d < R && br.node.s < o.length - 12) link(br.node, start, 'walk', walkCost(br.node, start));
        // Merge: r ends beside o, so skiers carry on down o.
        const mg = nearestRunNode(o, end.x, end.z);
        if (mg.d < R && mg.node.s < o.length - 12) link(end, mg.node, 'walk', walkCost(end, mg.node));
      }
      for (const n of list) {
        // Off the snow at the bottom, drivers head straight back to their car park.
        if (inVillage(n.x, n.z)) for (const v of this.bases) if (v.lotId >= 0 && dist(n.x, n.z, v.x, v.z) < LOT_WALK) link(n, v, 'walk', walkCost(n, v));
        for (const v of basesNear(n.x, n.z)) {
          link(n, v, 'walk', walkCost(n, v));
          for (const l of lifts) {
            const base = this.liftBase.get(l.id)!;
            if (dist(base.x, base.z, v.x, v.z) < reachOf(v)) link(n, base, 'walk', walkCost(n, base));
          }
        }
      }
    }

    for (const c of crossings) {
      const na = this.runNodeNear(c.a.id, c.sa), nb = this.runNodeNear(c.b.id, c.sb);
      if (!na || !nb || dist(na.x, na.z, nb.x, nb.z) > R) continue;
      if (nb.s < c.b.length - 12) link(na, nb, 'walk', walkCost(na, nb));
      if (na.s < c.a.length - 12) link(nb, na, 'walk', walkCost(nb, na));
    }

    for (const n of this.nodes) {
      for (const b of buildings) {
        if (b.serving && b.type.visit && dist(n.x, n.z, b.x, b.z) < AMENITY_RADIUS) n.amenities.push(b.id);
        if (b.open && b.type.beds && dist(n.x, n.z, b.x, b.z) < AMENITY_RADIUS) n.stays.push(b.id);
      }
    }

    this.computeFields(buildings, new Set(lifts.filter((l) => l.closingSoon).map((l) => l.id)), new Set(runs.filter((r) => r.closingSoon || r.closed === 'dark').map((r) => r.id)));
    this.computeAppeal(lifts);
  }

  private computeFields(buildings: Building[], closingSoon: Set<number>, closingRuns: Set<number>) {
    const N = this.nodes.length;
    const rev: GEdge[][] = Array.from({ length: N }, () => []);
    for (const n of this.nodes) for (const e of n.out) rev[e.to].push(e);
    this.rev = rev;
    const foodIds = new Set(buildings.filter((b) => b.serving && b.type.food).map((b) => b.id));
    const looIds = new Set(buildings.filter((b) => b.serving && b.type.toilet).map((b) => b.id));
    const none = new Set<number>();
    this.home = [];
    this.homeSafe = [];
    this.food = [];
    this.loo = [];
    for (let tol = 0; tol < TOLS; tol++) {
      const homes = this.bases.map((v) => v.id);
      this.home.push(this.dijkstra(rev, homes, tol, none, none));
      this.homeSafe.push(closingSoon.size || closingRuns.size ? this.dijkstra(rev, homes, tol, closingSoon, closingRuns) : this.home[tol]);
      const sources = this.nodes.filter((n) => n.amenities.some((id) => foodIds.has(id))).map((n) => n.id);
      this.food.push(this.dijkstra(rev, sources, tol, none, none));
      const loos = this.nodes.filter((n) => n.amenities.some((id) => looIds.has(id))).map((n) => n.id);
      this.loo.push(this.dijkstra(rev, loos, tol, none, none));
    }
  }

  private dijkstra(rev: GEdge[][], sources: number[], tol: number, skipLifts: Set<number>, skipRuns: Set<number>): Float32Array {
    const N = this.nodes.length;
    const d = new Float32Array(N).fill(Infinity);
    const done = new Uint8Array(N);
    for (const s of sources) d[s] = 0;
    for (let it = 0; it < N; it++) {
      let u = -1, best = Infinity;
      for (let i = 0; i < N; i++) {
        if (!done[i] && d[i] < best) {
          best = d[i];
          u = i;
        }
      }
      if (u < 0) break;
      done[u] = 1;
      for (const e of rev[u]) {
        if (e.diff > tol || (e.kind === 'lift' && skipLifts.has(e.liftId)) || (e.kind === 'ski' && skipRuns.has(e.runId))) continue;
        const nd = d[u] + e.cost;
        if (nd < d[e.from]) d[e.from] = nd;
      }
    }
    return d;
  }

  /**
   * bed[node] = seconds to reach a junction beside this chalet or hotel, for a guest of skill `tol`.
   * Worked out the first time somebody staying there asks, and kept until the network next changes.
   * Null if no lift, run or base is within a short walk of the place.
   */
  bedField(hotelId: number, tol: number): Float32Array | null {
    const key = hotelId * TOLS + tol;
    let f = this.bedFields.get(key);
    if (f === undefined) {
      const sources = this.nodes.filter((n) => n.stays.includes(hotelId)).map((n) => n.id);
      const none = new Set<number>();
      f = sources.length ? this.dijkstra(this.rev, sources, tol, none, none) : null;
      this.bedFields.set(key, f);
    }
    return f;
  }

  /** For each lift and skill, the best "fit" of any run reachable shortly after getting off. */
  private computeAppeal(lifts: Lift[]) {
    this.liftAppeal.clear();
    for (const l of lifts) {
      const top = this.liftTop.get(l.id)!;
      const best = [0, 0, 0, 0];
      const seen = new Set<number>();
      const visit = (n: GNode, depth: number) => {
        if (seen.has(n.id) || depth > 3) return;
        seen.add(n.id);
        for (const e of n.out) {
          if (e.kind === 'ski') {
            for (let skill = 0; skill < 4; skill++) {
              if (this.home[skill][e.to] < Infinity) best[skill] = Math.max(best[skill], PREF[skill][e.diff]);
            }
          } else if (e.kind === 'walk') visit(this.nodes[e.to], depth + 1);
        }
      };
      visit(top, 0);
      this.liftAppeal.set(l.id, best);
    }
  }

  /** The base node for a car park, or the village for -1 (or a car park that has gone). */
  baseFor(lotId: number): GNode {
    return this.bases.find((v) => v.lotId === lotId) ?? this.village;
  }

  baseOf(liftId: number): GNode | undefined { return this.liftBase.get(liftId); }
  topOf(liftId: number): GNode | undefined { return this.liftTop.get(liftId); }
  nodesOfRun(runId: number): GNode[] | undefined { return this.runNodes.get(runId); }

  /** The run node at (or the first one after) distance s. */
  runNodeAt(runId: number, s: number): GNode | undefined {
    const list = this.runNodes.get(runId);
    if (!list) return undefined;
    for (const n of list) if (n.s >= s - 1.5) return n;
    return list[list.length - 1];
  }

  /** The run node closest to distance s. */
  private runNodeNear(runId: number, s: number): GNode | undefined {
    const list = this.runNodes.get(runId);
    if (!list) return undefined;
    let best = list[0];
    for (const n of list) if (Math.abs(n.s - s) < Math.abs(best.s - s)) best = n;
    return best;
  }

  /** Nearest node from which the village is reachable at all. */
  nearestUsable(x: number, z: number, exclude = -1): GNode {
    let best = this.village, bd = Infinity;
    for (const n of this.nodes) {
      if (n.id === exclude || this.home[3][n.id] === Infinity) continue;
      const d = Math.hypot(n.x - x, n.z - z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    return best;
  }
}

/**
 * Closest approach of two runs away from their ends. Returns the distances along each run
 * if their pistes actually overlap there, otherwise null.
 */
function findCrossing(a: Run, b: Run): { sa: number; sb: number } | null {
  const pa = a.plan, pb = b.plan;
  const margin = 40;
  const stepA = pa.length / (pa.n - 1), stepB = pb.length / (pb.n - 1);
  const i0 = Math.ceil(margin / stepA), i1 = pa.n - 1 - i0;
  const j0 = Math.ceil(margin / stepB), j1 = pb.n - 1 - j0;
  let best = Infinity, bi = -1, bj = -1;
  for (let i = i0; i <= i1; i += 2) {
    for (let j = j0; j <= j1; j += 2) {
      const dx = pa.x[i] - pb.x[j], dz = pa.z[i] - pb.z[j];
      const d = dx * dx + dz * dz;
      if (d < best) {
        best = d;
        bi = i;
        bj = j;
      }
    }
  }
  if (bi < 0 || Math.sqrt(best) > (a.width + b.width) * 0.3) return null;
  return { sa: bi * stepA, sb: bj * stepB };
}

/** PREF[skill][difficulty]: how much a guest of that skill wants to ski that grade. */
export const PREF: number[][] = [
  [1.0, 0.0, 0.0, 0.0],
  [0.45, 1.0, 0.0, 0.0],
  [0.12, 0.5, 1.0, 0.0],
  [0.04, 0.2, 0.7, 1.0],
];
