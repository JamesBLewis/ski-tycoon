import type { SculptMode } from '../world/terrain';
import { SCULPT_RADIUS } from '../sim/game';
import { DIFF_NAMES, LINK_RADIUS, M_PER_UNIT, type Vec2 } from '../config';
import { BUILDING_TYPES, planBuilding, siteHeight } from '../sim/buildings';
import type { Game } from '../sim/game';
import { LIFT_TYPES, planLift, type LiftPlan } from '../sim/lifts';
import { nearestOnNetwork, planRoad, ROAD_MAX_GRADE, ROAD_SNAP, ROAD_WIDTH } from '../sim/roads';
import { insideLot, type LotSpec } from '../sim/lots';
import { lotFromRoad, resizeLot, snapStructure } from '../sim/snap';
import { CAR_SEATS } from '../sim/traffic';
import { newRunSample, planRun, runCost, RUN_DEFAULT_WIDTH, RUN_KINDS, type RunKind, type RunPlan } from '../sim/runs';
import type { Ring, World } from '../render/world';
import type { CameraRig } from './camera';

export type ToolKind = 'select' | 'lift' | 'run' | 'road' | 'building' | 'lot' | 'bulldoze' | 'terrain';
export interface Selection {
  kind: 'lift' | 'run' | 'building' | 'skier' | 'road' | 'lot';
  id: number;
}
export interface Chip {
  text: string;
  ok: boolean;
}

const m = (units: number) => `${Math.round(units * M_PER_UNIT)} m`;
const money = (v: number) => `$${Math.round(v).toLocaleString()}`;

/** The build and select tools: turns taps on the mountain into lifts, runs and buildings. */
export class Tools {
  kind: ToolKind = 'select';
  liftType = 'double';
  buildingType = 'lodge';
  selection: Selection | null = null;
  /** One-line description of what is being placed (or what to do next). */
  status = '';
  /** Why the current placement cannot be built, if it can't. */
  problem = '';
  /** Connection notes for the thing being placed. */
  chips: Chip[] = [];
  cost = 0;
  canConfirm = false;
  confirmLabel = 'Build';
  runWidth = RUN_DEFAULT_WIDTH;
  runKind: RunKind = 'piste';
  /** The last width chosen for each kind of run. */
  private kindWidth: Partial<Record<RunKind, number>> = {};
  sculptMode: SculptMode = 'level';
  /** Line new buildings up with roads and their neighbours. */
  snap = true;
  private brush: Vec2 | null = null;
  onChange: () => void = () => {};

  private liftA: Vec2 | null = null;
  private liftB: Vec2 | null = null;
  private liftPinned = false;
  private runPts: Vec2[] = [];
  private runHover: Vec2 | null = null;
  private runPlan: RunPlan | null = null;
  private bPos: Vec2 | null = null;
  private bRot = 0;
  private bPinned = false;
  /** Where the building actually goes once snapped, and what it snapped to. */
  private bPlaced: { x: number; z: number; rot: number; to: 'road' | 'structure' | null } | null = null;
  private lotA: Vec2 | null = null;
  private lotB: Vec2 | null = null;
  private lotPinned = false;
  /** Resizing an existing car park rather than laying out a new one. */
  lotEditId = -1;
  private lotSpec: LotSpec | null = null;
  private doomed: Selection | null = null;

  constructor(private game: Game, private world: World, private rig: CameraRig, private dom: HTMLElement) {
    rig.onTap = (x, y) => this.tap(x, y);
    rig.onHover = (x, y) => this.hover(x, y);
  }

  get active(): boolean { return this.kind !== 'select'; }
  get canUndo(): boolean { return (this.kind === 'run' || this.kind === 'road') && this.runPts.length > 0; }
  get hasDraft(): boolean {
    return !!(this.liftA || this.runPts.length || this.bPos || this.doomed || this.lotA || this.lotB);
  }

  setTool(kind: ToolKind, sub?: string) {
    this.reset();
    this.kind = kind;
    if (kind === 'lift' && sub) this.liftType = sub;
    if (kind === 'building' && sub) this.buildingType = sub;
    if (kind === 'terrain' && sub) this.sculptMode = sub as SculptMode;
    if (kind === 'run' && sub && sub in RUN_KINDS) {
      this.runKind = sub as RunKind;
      this.runWidth = this.kindWidth[this.runKind] ?? RUN_KINDS[this.runKind].defaultWidth;
    }
    if (kind !== 'select') this.select(null);
    this.world.ground.setBuildZones(kind === 'lift' || kind === 'run');
    this.refresh();
  }

  private reset() {
    this.liftA = this.liftB = null;
    this.liftPinned = false;
    this.runPts = [];
    this.runHover = null;
    this.runPlan = null;
    this.bPos = null;
    this.bPinned = false;
    this.bPlaced = null;
    this.lotA = this.lotB = null;
    this.lotPinned = false;
    this.lotEditId = -1;
    this.lotSpec = null;
    this.doomed = null;
    this.brush = null;
    this.world.clearPreviews();
  }

  select(sel: Selection | null) {
    this.selection = sel;
    this.world.ground.selectedRun = sel?.kind === 'run' ? sel.id : -1;
    this.world.ground.redraw();
    this.updateRings();
    if (sel?.kind !== 'skier') this.rig.follow = null;
    this.onChange();
  }

  /** Call after the resort changes: drop selections of things that no longer exist. */
  validate() {
    const s = this.selection, g = this.game;
    if (!s) return;
    const gone = (s.kind === 'lift' && !g.liftById(s.id)) || (s.kind === 'run' && !g.runById(s.id)) || (s.kind === 'building' && !g.buildingById(s.id))
      || (s.kind === 'lot' && !g.lotById(s.id));
    if (gone) this.select(null);
    else this.updateRings();
  }

  private updateRings() {
    const rings: Ring[] = [];
    const s = this.selection ?? this.doomed, g = this.game;
    const color = this.doomed ? 0xff5d5d : 0xffcf3f;
    if (s?.kind === 'lift') {
      const l = g.liftById(s.id);
      if (l) rings.push({ x: l.a.x, z: l.a.z, r: 13, color }, { x: l.b.x, z: l.b.z, r: 13, color });
    } else if (s?.kind === 'building') {
      const b = g.buildingById(s.id);
      if (b) rings.push({ x: b.x, z: b.z, r: b.type.radius + 4, color });
    } else if (s?.kind === 'lot') {
      const l = g.lotById(s.id);
      if (l) rings.push({ x: l.x, z: l.z, r: Math.hypot(l.w, l.d) / 2 + 3, color });
    } else if (s?.kind === 'run' && this.doomed) {
      const r = g.runById(s.id);
      if (r) rings.push({ x: r.plan.x[0], z: r.plan.z[0], r: 10, color }, { x: r.plan.x[r.plan.n - 1], z: r.plan.z[r.plan.n - 1], r: 10, color });
    }
    this.world.setRings(rings);
  }

  // ---------------------------------------------------------------- input

  tap(x: number, y: number) {
    const p = this.rig.pick(x, y);
    switch (this.kind) {
      case 'select': {
        this.select(this.pickObject(x, y, p, true));
        break;
      }
      case 'bulldoze': {
        const hit = this.pickObject(x, y, p, false);
        this.doomed = hit;
        this.updateRings();
        break;
      }
      case 'lift': {
        if (!p) break;
        if (!this.liftA) this.liftA = { x: p.x, z: p.z };
        else {
          this.liftB = { x: p.x, z: p.z };
          this.liftPinned = true;
        }
        break;
      }
      case 'run': {
        if (!p) break;
        this.runPts.push(this.snapRunPoint({ x: p.x, z: p.z }, this.runPts.length === 0));
        this.runHover = null;
        break;
      }
      case 'terrain': {
        if (!p) break;
        this.brush = { x: p.x, z: p.z };
        const res = this.game.sculpt(p.x, p.z, this.sculptMode);
        if (!res.ok) this.game.toast(res.reason, 'bad');
        break;
      }
      case 'road': {
        if (!p) break;
        this.runPts.push(this.snapRoadPoint({ x: p.x, z: p.z }, this.runPts.length === 0));
        this.runHover = null;
        break;
      }
      case 'building': {
        if (!p) break;
        this.bPos = { x: p.x, z: p.z };
        this.bPinned = true;
        break;
      }
      case 'lot': {
        if (!p) break;
        if (this.lotEditId >= 0 || this.lotA) {
          this.lotB = { x: p.x, z: p.z };
          this.lotPinned = true;
        } else if (lotFromRoad(this.game.roadNetwork, p, p)) {
          this.lotA = { x: p.x, z: p.z };
          this.lotB = null;
        } else {
          this.game.toast('Start a car park beside a road: its way in and way out open onto it', 'bad');
        }
        break;
      }
    }
    this.refresh();
  }

  /** Grow or shrink a car park that is already built. */
  resizeLot(id: number) {
    this.setTool('lot');
    this.lotEditId = id;
    this.refresh();
  }

  setSnap(on: boolean) {
    this.snap = on;
    this.refresh();
  }

  hover(x: number, y: number) {
    if (this.kind === 'select' || this.kind === 'bulldoze') return;
    const p = this.rig.pick(x, y);
    if (!p) return;
    if (this.kind === 'lift') {
      if (!this.liftA || this.liftPinned) return;
      this.liftB = { x: p.x, z: p.z };
    } else if (this.kind === 'run') {
      if (!this.runPts.length) return;
      this.runHover = this.snapRunPoint({ x: p.x, z: p.z }, false);
    } else if (this.kind === 'terrain') {
      this.brush = { x: p.x, z: p.z };
    } else if (this.kind === 'road') {
      if (!this.runPts.length) return;
      this.runHover = { x: p.x, z: p.z };
    } else if (this.kind === 'building') {
      if (this.bPinned) return;
      this.bPos = { x: p.x, z: p.z };
    } else if (this.kind === 'lot') {
      if (this.lotPinned || (!this.lotA && this.lotEditId < 0)) return;
      this.lotB = { x: p.x, z: p.z };
    }
    this.refresh();
  }

  /** A road has to branch off the network: pull its first point onto the nearest road. */
  private snapRoadPoint(p: Vec2, first: boolean): Vec2 {
    if (!first) return p;
    const near = nearestOnNetwork(this.game.roadNetwork, p.x, p.z);
    return near.dist < ROAD_SNAP * 3 ? { x: near.x, z: near.z } : p;
  }

  /** Pull a run's first point onto a lift's unloading spot, and later points onto lift bases. */
  private snapRunPoint(p: Vec2, first: boolean): Vec2 {
    const g = this.game;
    let best: Vec2 | null = null, bd = LINK_RADIUS * 0.9;
    const tmp = { x: 0, z: 0 };
    for (const l of g.lifts) {
      if (first) {
        l.exitPoint(tmp);
        const d = Math.hypot(tmp.x - p.x, tmp.z - p.z);
        if (d < bd) {
          bd = d;
          best = { x: l.b.x + l.dirX * 12, z: l.b.z + l.dirZ * 12 };
        }
      } else {
        const d = Math.hypot(l.a.x - p.x, l.a.z - p.z);
        if (d < bd * 0.6) {
          bd = d / 0.6;
          best = { x: l.a.x - l.dirX * 14, z: l.a.z - l.dirZ * 14 };
        }
      }
    }
    if (best) return best;
    // Otherwise lock onto another run's centreline, so branches and merges join up cleanly.
    // The very first point reaches further; later points only snap when placed on the other piste.
    let near: Vec2 | null = null, nd = Infinity;
    const tmpS = newRunSample();
    for (const r of g.runs) {
      const hit = r.nearest(p.x, p.z);
      const reach = first ? Math.max(LINK_RADIUS * 0.7, r.width * 0.5 + 4) : r.width * 0.5 + 3;
      if (hit.dist < reach && hit.dist < nd) {
        nd = hit.dist;
        r.at(hit.s, tmpS);
        near = { x: tmpS.x, z: tmpS.z };
      }
    }
    return near ?? p;
  }

  private pickObject(sx: number, sy: number, p: { x: number; z: number } | null, guests: boolean): Selection | null {
    const g = this.game, w = this.world;
    const rect = this.dom.getBoundingClientRect();
    const W = rect.width, H = rect.height;
    const lx = sx - rect.left, ly = sy - rect.top;
    if (guests) {
      let best = -1, bd = 26;
      for (const sk of g.skiers.pool) {
        if (!sk.alive || sk.hidden) continue;
        const s = w.project(sk.x, sk.y + 2, sk.z, W, H);
        if (!s) continue;
        const d = Math.hypot(s.x - lx, s.y - ly);
        if (d < bd) {
          bd = d;
          best = sk.id;
        }
      }
      if (best >= 0) return { kind: 'skier', id: best };
    }
    // Lifts: distance to the cable on screen.
    let liftHit = -1, ld = 13;
    for (const l of g.lifts) {
      const s = l.plan.supports;
      let prev = w.project(s[0].x, s[0].top, s[0].z, W, H);
      for (let i = 1; i < s.length; i++) {
        const cur = w.project(s[i].x, s[i].top, s[i].z, W, H);
        if (prev && cur) {
          const d = segDist(lx, ly, prev.x, prev.y, cur.x, cur.y);
          if (d < ld) {
            ld = d;
            liftHit = l.id;
          }
        }
        prev = cur;
      }
      if (p && (Math.hypot(l.a.x - p.x, l.a.z - p.z) < 11 || Math.hypot(l.b.x - p.x, l.b.z - p.z) < 11)) liftHit = l.id;
    }
    if (liftHit >= 0) return { kind: 'lift', id: liftHit };
    if (!p) return null;
    for (const l of g.lots) if (insideLot(l, p.x, p.z)) return { kind: 'lot', id: l.id };
    for (const b of g.buildings) {
      if (Math.hypot(b.x - p.x, b.z - p.z) < b.type.radius + 2) return { kind: 'building', id: b.id };
    }
    let runHit = -1, rd = Infinity;
    for (const r of g.runs) {
      const near = r.nearest(p.x, p.z);
      if (near.dist < r.width * 0.5 + 2 && near.dist < rd) {
        rd = near.dist;
        runHit = r.id;
      }
    }
    if (runHit >= 0) return { kind: 'run', id: runHit };
    // Roads can only be picked for demolition.
    if (!guests) {
      for (const r of g.roads) if (nearestOnNetwork([r.samples], p.x, p.z).dist < ROAD_WIDTH) return { kind: 'road', id: r.id };
    }
    return null;
  }

  // ---------------------------------------------------------------- actions

  undo() {
    if ((this.kind === 'run' || this.kind === 'road') && this.runPts.length) {
      this.runPts.pop();
      this.runHover = null;
      this.refresh();
    }
  }

  cancel() {
    if (this.hasDraft) {
      this.reset();
      this.updateRings();
      this.refresh();
    } else if (this.kind !== 'select') {
      this.setTool('select');
    } else {
      this.select(null);
    }
  }

  /** Turn the building: by quarter turns when it is snapped to something, eighths when free. */
  rotate() {
    this.bRot += this.bPlaced?.to ? Math.PI / 2 : Math.PI / 4;
    this.refresh();
  }

  setRunWidth(w: number) {
    const def = RUN_KINDS[this.runKind];
    this.runWidth = Math.max(def.minWidth, Math.min(def.maxWidth, w));
    this.kindWidth[this.runKind] = this.runWidth;
    this.refresh();
  }

  confirm() {
    if (!this.canConfirm) return;
    const g = this.game;
    if (this.kind === 'lift' && this.liftA && this.liftB) {
      const res = g.addLift(this.liftType, this.liftA, this.liftB);
      if (res.ok) g.toast(`${res.item!.name} is running`, 'good');
      else g.toast(res.reason, 'bad');
      if (res.ok) this.reset();
    } else if (this.kind === 'run') {
      const res = g.addRun(this.runPts, this.runWidth, { kind: this.runKind });
      if (res.ok) g.toast(`${res.item!.name} is open (${DIFF_NAMES[res.item!.difficulty]})`, 'good');
      else g.toast(res.reason, 'bad');
      if (res.ok) this.reset();
    } else if (this.kind === 'road') {
      const res = g.addRoad(this.runPts);
      if (res.ok) g.toast('The road is open. Car parks can go alongside it.', 'good');
      else g.toast(res.reason, 'bad');
      if (res.ok) this.reset();
    } else if (this.kind === 'lot' && this.lotSpec) {
      const editing = this.lotEditId;
      const res = editing >= 0 ? g.resizeLot(editing, this.lotSpec) : g.addLot(this.lotSpec);
      if (res.ok) g.toast(editing >= 0 ? `${res.item!.name} now has ${res.item!.bays} bays` : `${res.item!.name} is open: ${res.item!.bays} bays`, 'good');
      else g.toast(res.reason, 'bad');
      if (res.ok) {
        this.reset();
        if (editing >= 0) {
          this.setTool('select');
          this.select({ kind: 'lot', id: editing });
        }
      }
    } else if (this.kind === 'building' && this.bPos && this.bPlaced) {
      const res = g.addBuilding(this.buildingType, this.bPlaced.x, this.bPlaced.z, this.bPlaced.rot);
      if (res.ok) g.toast(`${res.item!.name} is open`, 'good');
      else g.toast(res.reason, 'bad');
      if (res.ok) this.reset();
    } else if (this.kind === 'bulldoze' && this.doomed) {
      const d = this.doomed;
      this.doomed = null;
      if (d.kind === 'lift') g.removeLift(d.id);
      else if (d.kind === 'run') g.removeRun(d.id);
      else if (d.kind === 'building') g.removeBuilding(d.id);
      else if (d.kind === 'road') g.removeRoad(d.id);
      else if (d.kind === 'lot') g.removeLot(d.id);
      this.updateRings();
    }
    this.world.ground.setBuildZones(this.kind === 'lift' || this.kind === 'run');
    this.refresh();
  }

  demolish(sel: Selection) {
    const g = this.game;
    this.select(null);
    if (sel.kind === 'lift') g.removeLift(sel.id);
    else if (sel.kind === 'run') g.removeRun(sel.id);
    else if (sel.kind === 'building') g.removeBuilding(sel.id);
    else if (sel.kind === 'lot') g.removeLot(sel.id);
  }

  // ---------------------------------------------------------------- preview

  /** Recompute the preview, cost and status line for whatever is being placed. */
  refresh() {
    const g = this.game, w = this.world;
    this.status = '';
    this.problem = '';
    this.chips = [];
    this.cost = 0;
    this.canConfirm = false;
    this.confirmLabel = 'Build';
    if (this.kind === 'lift') this.refreshLift();
    else if (this.kind === 'run') this.refreshRun();
    else if (this.kind === 'road') this.refreshRoad();
    else if (this.kind === 'terrain') {
      const verb = { raise: 'Raise', lower: 'Lower', smooth: 'Smooth', level: 'Level' }[this.sculptMode];
      this.status = `${verb}: tap the ground, as often as it takes. Each pass is paid for by how much earth it moves.`;
      const b = this.brush;
      w.setRings(b ? [{ x: b.x, z: b.z, r: SCULPT_RADIUS, color: g.terrainLocked(b.x, b.z) ? 0xff5d5d : 0x3ddc84 }] : []);
    }
    else if (this.kind === 'building') this.refreshBuilding();
    else if (this.kind === 'lot') this.refreshLot();
    else if (this.kind === 'bulldoze') {
      const d = this.doomed;
      if (!d) this.status = 'Tap a lift, run, building, car park or road to demolish it';
      else {
        const name = d.kind === 'road' ? 'this road' : d.kind === 'lift' ? g.liftById(d.id)?.name : d.kind === 'run' ? g.runById(d.id)?.name
          : d.kind === 'lot' ? g.lotById(d.id)?.name : g.buildingById(d.id)?.name;
        this.status = `Demolish ${name}? Clearing it away will cost ${money(d.kind === 'skier' ? 0 : g.demolitionCostOf(d.kind, d.id))}.`;
        this.canConfirm = true;
        this.confirmLabel = 'Demolish';
      }
    }
    if (this.kind !== 'lift' && this.kind !== 'run' && this.kind !== 'road') w.showLiftPreview(null);
    if (this.kind !== 'building') w.showBuildingGhost(null);
    if (this.kind !== 'lot') w.showLotPreview(null);
    if (this.cost > g.money && !this.problem && this.cost > 0) {
      this.problem = `Not enough money (${money(this.cost)} needed)`;
      this.canConfirm = false;
    }
    this.onChange();
  }

  private refreshLift() {
    const g = this.game, w = this.world;
    const type = LIFT_TYPES[this.liftType];
    if (!this.liftA) {
      this.status = `${type.name}: tap where the base station goes`;
      w.showLiftPreview(null);
      return;
    }
    const a = this.liftA;
    if (g.inVillage(a)) this.chips.push({ text: 'Base is in the village', ok: true });
    else {
      const near = g.runs.find((r) => r.nearest(a.x, a.z).dist < LINK_RADIUS);
      this.chips.push(near ? { text: `Base is beside ${near.name}`, ok: true } : { text: 'Base is not connected yet', ok: false });
    }
    if (!this.liftB) {
      this.status = `${type.name}: now tap where the top station goes`;
      w.showLiftPreview(null);
      w.setRings([{ x: a.x, z: a.z, r: 9, color: 0x3ddc84 }]);
      return;
    }
    const plan: LiftPlan = planLift(type, a, this.liftB, g.terrain);
    const trees = plan.valid ? g.liftTreeCost(a, this.liftB, 4) : 0;
    this.cost = plan.cost + trees;
    this.status = `${type.name} · ${m(plan.length)} long · rises ${m(Math.max(0, plan.rise))} · ${Math.max(0, plan.supports.length - 2)} towers`;
    this.problem = plan.valid ? '' : plan.reason;
    // Allowed, but they ought to know what they are building.
    if (plan.valid && plan.warning) this.chips.push({ text: plan.warning, ok: false });
    this.canConfirm = plan.valid && this.liftPinned;
    if (plan.valid && !this.liftPinned) this.status += ' · tap to place the top';
    w.showLiftPreview(plan, a);
    w.setRings([]);
  }

  private refreshRun() {
    const g = this.game, w = this.world;
    const pts = this.runHover ? [...this.runPts, this.runHover] : this.runPts;
    if (!this.runPts.length) {
      this.status = 'Tap the top of the run (beside a lift top works best)';
      this.runPlan = null;
      w.showRunPreview(null);
      return;
    }
    const first = pts[0], last = pts[pts.length - 1];
    const fromLift = g.lifts.find((l) => Math.hypot(l.b.x - first.x, l.b.z - first.z) < LINK_RADIUS + 8);
    const fromRun = g.runs.find((r) => r.nearest(first.x, first.z).dist < LINK_RADIUS);
    this.chips.push(fromLift ? { text: `Starts at ${fromLift.name}`, ok: true } : fromRun ? { text: `Branches off ${fromRun.name}`, ok: true } : { text: 'Top is not connected', ok: false });
    if (pts.length < 2) {
      this.status = 'Tap further down the hill to add points';
      this.runPlan = null;
      w.showRunPreview(null, this.runWidth, pts);
      return;
    }
    const toLift = g.lifts.find((l) => Math.hypot(l.a.x - last.x, l.a.z - last.z) < LINK_RADIUS + 8);
    const toRun = g.runs.find((r) => r.nearest(last.x, last.z).dist < LINK_RADIUS);
    this.chips.push(
      toLift ? { text: `Ends at ${toLift.name}`, ok: true }
        : g.inVillage(last) ? { text: 'Ends in the village', ok: true }
          : toRun ? { text: `Joins ${toRun.name}`, ok: true }
            : { text: 'Bottom is a dead end', ok: false },
    );
    const plan = planRun(pts, this.runWidth, g.terrain, this.runKind);
    this.runPlan = plan;
    this.cost = runCost(plan, this.runWidth, this.runKind) + (plan.valid ? g.runTreeCost(plan, this.runWidth, this.runKind) : 0);
    this.status = `${DIFF_NAMES[plan.difficulty]} ${this.runKind === 'piste' ? 'run' : RUN_KINDS[this.runKind].name.toLowerCase()} · ${m(plan.length)} · drops ${m(Math.max(0, plan.drop))} · steepest ${Math.round(plan.maxSlope)}°`;
    this.problem = plan.valid ? '' : plan.reason;
    // Only the tapped points count; the hover point is a look-ahead.
    const real = this.runPts.length >= 2 ? planRun(this.runPts, this.runWidth, g.terrain, this.runKind) : null;
    this.canConfirm = !!real?.valid;
    if (real && !this.runHover) this.problem = real.valid ? '' : real.reason;
    this.confirmLabel = 'Finish run';
    w.showRunPreview(plan, this.runWidth, this.runPts);
  }

  private refreshRoad() {
    const g = this.game, w = this.world;
    this.confirmLabel = 'Finish road';
    if (!this.runPts.length) {
      this.status = 'Road: tap the valley road (or any road) to branch off it';
      w.showRoadPreview(null);
      return;
    }
    const pts = this.runHover ? [...this.runPts, this.runHover] : this.runPts;
    const onNetwork = nearestOnNetwork(g.roadNetwork, pts[0].x, pts[0].z).dist <= ROAD_SNAP;
    this.chips.push(onNetwork ? { text: 'Joins the road network', ok: true } : { text: 'Not joined to a road', ok: false });
    if (pts.length < 2) {
      this.status = 'Tap where the road should go next';
      w.showRoadPreview(planRoad(pts, g.terrain, g.roadNetwork), pts);
      return;
    }
    const plan = planRoad(pts, g.terrain, g.roadNetwork);
    this.cost = plan.cost + (plan.valid ? g.roadTreeCost(plan.samples) : 0);
    this.status = `Road · ${m(plan.length)} · steepest ${Math.round(plan.maxGrade)}° (max ${ROAD_MAX_GRADE}°)`;
    this.problem = plan.valid ? '' : plan.reason;
    const real = this.runPts.length >= 2 ? planRoad(this.runPts, g.terrain, g.roadNetwork) : null;
    this.canConfirm = !!real?.valid;
    if (real && !this.runHover) this.problem = real.valid ? '' : real.reason;
    w.showRoadPreview(plan, this.runPts);
  }

  private refreshBuilding() {
    const g = this.game, w = this.world;
    const type = BUILDING_TYPES[this.buildingType];
    this.cost = type.cost;
    if (!this.bPos) {
      this.status = `${type.name}: tap where to build it`;
      this.bPlaced = null;
      w.showBuildingGhost(null);
      return;
    }
    const placed = this.snap
      ? snapStructure(type.foot, this.bPos.x, this.bPos.z, this.bRot, g.roadNetwork, g.footprints())
      : { x: this.bPos.x, z: this.bPos.z, rot: this.bRot, to: null };
    this.bPlaced = placed;
    const site = planBuilding(type, placed.x, placed.z, g.terrain);
    this.status = `${type.name} · ${type.blurb}`;
    this.problem = site.valid ? '' : site.reason;
    if (placed.to) this.chips.push({ text: placed.to === 'road' ? 'Lined up with the road' : 'Lined up with its neighbour', ok: true });
    this.canConfirm = site.valid && this.bPinned;
    w.showBuildingGhost(type.key, placed.x, siteHeight(g.terrain, placed.x, placed.z, type.radius), placed.z, placed.rot, site.valid);
  }

  private refreshLot() {
    const g = this.game, w = this.world;
    this.confirmLabel = this.lotEditId >= 0 ? 'Resize' : 'Build';
    const editing = g.lotById(this.lotEditId);
    if (!editing && !this.lotA) {
      this.status = 'Car park: tap beside a road where one front corner should go';
      this.lotSpec = null;
      w.showLotPreview(null);
      return;
    }
    if (editing && !this.lotB) {
      this.status = `${editing.name}: tap where the far corner should go. The bays repaint to fit.`;
      this.lotSpec = null;
      w.showLotPreview(null);
      return;
    }
    const spec = editing ? resizeLot(editing, this.lotB!) : lotFromRoad(g.roadNetwork, this.lotA!, this.lotB ?? this.lotA!);
    this.lotSpec = spec;
    if (!spec) {
      w.showLotPreview(null);
      return;
    }
    const plan = g.planLot(spec, editing ? editing.id : -1);
    const metres = `${Math.round(spec.w * M_PER_UNIT)} × ${Math.round(spec.d * M_PER_UNIT)} m`;
    this.status = `Car park · ${plan.bays} bays · room for ${plan.bays * CAR_SEATS} guests · ${metres}`;
    if (!this.lotPinned) this.status += ' · tap the far corner';
    if (editing) this.status += ` (was ${editing.bays} bays)`;
    this.chips.push({ text: 'Way in and way out onto the road', ok: !/road/.test(plan.reason) });
    this.cost = plan.cost;
    this.problem = plan.valid ? '' : plan.reason;
    this.canConfirm = plan.valid && this.lotPinned;
    w.showLotPreview(spec, plan.valid, editing ? editing.id : -1);
  }
}

function segDist(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax, dy = by - ay;
  const len2 = dx * dx + dy * dy || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len2));
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}
