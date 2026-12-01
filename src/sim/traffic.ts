import type { Vec2 } from '../config';
import type { Game } from './game';
import { MAIN_ROAD, nearestOnPath } from './roads';

export interface Vehicle {
  id: number;
  kind: 'bus' | 'car';
  /** Leaving the resort rather than arriving. */
  out: boolean;
  /** Car park it is bound for or came from; -1 for the bus stop. */
  lotId: number;
  riders: number;
  /** Bay it is heading for or leaving, in its car park. */
  bay: number;
  /** Stretch of the path (arc lengths) that is inside a car park, where everyone crawls. */
  slowFrom: number;
  slowTo: number;
  /** Arc length where it stops in the aisle to swing into its bay (-1: never), and how long it has left. */
  pauseAt: number;
  hold: number;
  path: Vec2[];
  cum: number[];
  s: number;
  speed: number;
  /** Stopped at the end of its trip to unload, load or park. */
  stopped: boolean;
  timer: number;
  age: number;
  /** How long the trip would take on an empty road. */
  ideal: number;
  x: number;
  y: number;
  z: number;
  heading: number;
  color: number;
}

export const BUS_SEATS = 30;
export const CAR_SEATS = 5;
/** Guests one contracted bus can bring up in a day. */
export const GUESTS_PER_BUS = 40;
/** A shuttle contract is the quick way to bring guests, not the cheap one: a car park pays for itself. */
export const BUS_COST_PER_DAY = 300;
export const MAX_BUSES = 5;
/** What a car is charged to park, to start with, and the most guests take without a grumble. */
export const PARKING_FEE = 8;
export const PARKING_FAIR = 14;
export const PARKING_MAX = 30;
/** Where the shuttle pulls in. */
export const BUS_BAY = { x: 34, z: 524 };
const MAIN_SPEED = 32, SIDE_SPEED = 18, CRAWL = 8;
const PARK_TIME = 2, BUS_STOP_TIME = 6;
/** Seconds a car blocks the aisle while it swings into its bay. */
const MANOEUVRE = 4;
/** Vehicles keep to the left, as they do where this resort is. */
const LANE = 2.3;
const PAINT = [0xd94a3d, 0xf4f6f8, 0x2f3a4a, 0x3d7dd9, 0xb8c2cc, 0xf2c94c, 0x2f9c95, 0x8a93a0, 0xf4f6f8, 0x4a5261];

/** Arc length of the closest point on a polyline. */
function project(path: Vec2[], p: Vec2): number {
  let best = Infinity, bs = 0, acc = 0;
  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i], b = path[i + 1];
    const dx = b.x - a.x, dz = b.z - a.z;
    const len = Math.hypot(dx, dz) || 1;
    const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.z - a.z) * dz) / (len * len)));
    const d = Math.hypot(p.x - (a.x + dx * t), p.z - (a.z + dz * t));
    if (d < best) {
      best = d;
      bs = acc + len * t;
    }
    acc += len;
  }
  return bs;
}

/** The stretch of a polyline between two arc lengths, in travel order (s0 may be greater than s1). */
function slice(path: Vec2[], s0: number, s1: number): Vec2[] {
  const lo = Math.min(s0, s1), hi = Math.max(s0, s1);
  const out: Vec2[] = [];
  let acc = 0;
  const at = (i: number, s: number): Vec2 => {
    const a = path[i], b = path[i + 1];
    const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
    const t = (s - acc) / len;
    return { x: a.x + (b.x - a.x) * t, z: a.z + (b.z - a.z) * t };
  };
  for (let i = 0; i < path.length - 1; i++) {
    const len = Math.hypot(path[i + 1].x - path[i].x, path[i + 1].z - path[i].z);
    if (lo >= acc && lo <= acc + len) out.push(at(i, lo));
    if (acc + len > lo && acc + len < hi) out.push({ ...path[i + 1] });
    if (hi >= acc && hi <= acc + len) {
      out.push(at(i, hi));
      break;
    }
    acc += len;
  }
  return s0 <= s1 ? out : out.reverse();
}

/**
 * Buses and cars on the roads. Guests are not conjured at the village: they ride in on the
 * valley road, and every vehicle has to queue behind the one in front. One busy car park at
 * the end of one road will back traffic up for everybody.
 */
export class Traffic {
  vehicles: Vehicle[] = [];
  /** Each car park's bays: 0 empty, 1 a car is on its way, 2 a car is parked. */
  bays = new Map<number, Uint8Array>();
  /** Smoothed delay of arriving vehicles against an empty road, in seconds. */
  delayAvg = 0;
  /** Worst delay seen today. */
  delayPeak = 0;
  private nextId = 1;
  private carPool = 0;
  private busPool = 0;
  private carWait = 0;
  private busWait = 0;
  private leftBus = 0;
  private leftCar = new Map<number, number>();
  private flushing = false;
  private flushTimer = 0;
  private side = 0;

  constructor(private game: Game) {}

  /** Guests on their way in who have not yet set foot in the resort. */
  get inTransit(): number {
    let n = this.carPool + this.busPool;
    for (const v of this.vehicles) if (!v.out) n += v.riders;
    return Math.round(n);
  }

  /** Cars standing in a car park. */
  parkedIn(lotId: number): number {
    const b = this.bays.get(lotId);
    let n = 0;
    if (b) for (const v of b) if (v === 2) n++;
    return n;
  }

  get parkedTotal(): number {
    let n = 0;
    for (const id of this.bays.keys()) n += this.parkedIn(id);
    return n;
  }

  private freeBays(lotId: number): number {
    const b = this.bays.get(lotId);
    let n = 0;
    if (b) for (const v of b) if (v === 0) n++;
    return n;
  }

  /** Car parks were built, resized or knocked down: keep each one's bays, as far as they still fit. */
  syncLots() {
    const live = new Set<number>();
    for (const lot of this.game.lots) {
      live.add(lot.id);
      const old = this.bays.get(lot.id);
      if (old && old.length === lot.bays) continue;
      const next = new Uint8Array(lot.bays);
      if (old) {
        // Cars in bays that have gone squeeze into whatever is free.
        let spill = 0;
        old.forEach((v, i) => {
          if (i < next.length) next[i] = v;
          else if (v === 2) spill++;
        });
        for (let i = 0; i < next.length && spill > 0; i++) {
          if (next[i] === 0) {
            next[i] = 2;
            spill--;
          }
        }
      }
      this.bays.set(lot.id, next);
    }
    for (const id of [...this.bays.keys()]) if (!live.has(id)) this.bays.delete(id);
  }

  /** One more guest has decided to come: put them on a bus or in a car. */
  arrive() {
    const g = this.game;
    const bays = g.carParks.reduce((n, b) => n + Math.max(0, this.freeBays(b.id)), 0) - Math.ceil(this.carPool / CAR_SEATS);
    const carRoom = Math.max(0, bays) * CAR_SEATS;
    const busRoom = g.buses * GUESTS_PER_BUS;
    if (carRoom <= 0 && busRoom <= 0) return;
    if (g.rng.next() < carRoom / (carRoom + busRoom)) this.carPool++;
    else this.busPool++;
  }

  /** A guest has gone home from the village (-1) or from a car park. */
  guestLeft(lotId: number) {
    if (lotId < 0) this.leftBus++;
    else this.leftCar.set(lotId, (this.leftCar.get(lotId) ?? 0) + 1);
  }

  /** End of the day: every car still parked drives home. */
  flush() {
    this.flushing = true;
    this.carPool = this.busPool = 0;
  }

  newDay() {
    this.flushing = false;
    this.delayPeak = 0;
    this.delayAvg = 0;
    this.leftBus = 0;
    this.leftCar.clear();
  }

  // ---------------------------------------------------------------- routes

  /** Road polylines from the valley road end to a point beside some road, then to `tail`. */
  private routeIn(entry: Vec2, access: Vec2, tail: Vec2[]): Vec2[] {
    const roads = this.game.roads;
    // Which road is the access point on? Walk back from it to the valley road, branch by branch.
    const legs: Vec2[][] = [];
    let target = access;
    const seen = new Set<number>();
    for (let guard = 0; guard < 12; guard++) {
      let on = -1, od = nearestOnPath(MAIN_ROAD, target.x, target.z).dist;
      roads.forEach((r, i) => {
        if (seen.has(i)) return;
        const d = nearestOnPath(r.samples, target.x, target.z).dist;
        if (d < od - 0.5) {
          od = d;
          on = i;
        }
      });
      if (on < 0) break;
      seen.add(on);
      const r = roads[on];
      legs.unshift(slice(r.samples, 0, project(r.samples, target)));
      target = r.samples[0];
    }
    const main = slice(MAIN_ROAD, project(MAIN_ROAD, entry), project(MAIN_ROAD, target));
    return [...main, ...legs.flat(), ...tail];
  }

  /**
   * Shift the road part of a path into the left-hand lane, add the drive through the car park
   * (already on its own painted lanes) before or after it, and measure it all.
   */
  private finish(v: Vehicle, pts: Vec2[], lot: Vec2[] = [], lotFirst = false) {
    const clean = pts.filter((p, i) => i === 0 || Math.hypot(p.x - pts[i - 1].x, p.z - pts[i - 1].z) > 0.5);
    const road = clean.map((p, i) => {
      const a = clean[Math.max(0, i - 1)], b = clean[Math.min(clean.length - 1, i + 1)];
      const len = Math.hypot(b.x - a.x, b.z - a.z) || 1;
      return { x: p.x + ((b.z - a.z) / len) * LANE, z: p.z - ((b.x - a.x) / len) * LANE };
    });
    v.path = lotFirst ? [...lot, ...road] : [...road, ...lot];
    v.cum = [0];
    v.ideal = 0;
    for (let i = 1; i < v.path.length; i++) {
      const len = Math.hypot(v.path[i].x - v.path[i - 1].x, v.path[i].z - v.path[i - 1].z);
      v.cum.push(v.cum[i - 1] + len);
      // Through the car park (and its driveway) everyone crawls, jam or no jam.
      const inLot = lot.length > 0 && (lotFirst ? i <= lot.length : i >= road.length);
      v.ideal += len / (inLot ? CRAWL : this.limitAt(v.path[i]));
    }
    const total = v.cum[v.cum.length - 1];
    if (!lot.length) {
      v.slowFrom = v.slowTo = -1;
    } else if (lotFirst) {
      v.slowFrom = 0;
      v.slowTo = v.cum[lot.length - 1];
    } else {
      v.slowFrom = v.cum[road.length];
      v.slowTo = total;
    }
    v.pauseAt = lot.length >= 3 && !lotFirst ? v.cum[road.length + lot.length - 2] : -1;
    v.ideal += v.pauseAt >= 0 ? MANOEUVRE : 0;
    v.s = 0;
    this.place(v);
  }

  private limitAt(p: Vec2): number {
    return nearestOnPath(MAIN_ROAD, p.x, p.z).dist < 7 ? MAIN_SPEED : SIDE_SPEED;
  }

  private place(v: Vehicle) {
    const total = v.cum[v.cum.length - 1];
    const s = Math.min(total, v.s);
    let i = 0;
    while (i < v.cum.length - 2 && v.cum[i + 1] < s) i++;
    const a = v.path[i], b = v.path[i + 1] ?? a;
    const t = (s - v.cum[i]) / (v.cum[i + 1] - v.cum[i] || 1);
    v.x = a.x + (b.x - a.x) * t;
    v.z = a.z + (b.z - a.z) * t;
    v.y = this.game.terrain.heightAt(v.x, v.z);
    if (b !== a) v.heading = Math.atan2(b.x - a.x, b.z - a.z);
  }

  private entry(): Vec2 {
    this.side ^= 1;
    return this.side ? MAIN_ROAD[0] : MAIN_ROAD[MAIN_ROAD.length - 1];
  }

  private make(kind: Vehicle['kind'], lotId: number, riders: number, out: boolean): Vehicle {
    const v: Vehicle = {
      id: this.nextId++, kind, out, lotId, riders, bay: -1, slowFrom: -1, slowTo: -1, pauseAt: -1, hold: 0, path: [], cum: [0], s: 0, speed: 0, stopped: false, timer: 0, age: 0, ideal: 0,
      x: 0, y: 0, z: 0, heading: 0, color: kind === 'bus' ? 0xf2c94c : PAINT[this.nextId % PAINT.length],
    };
    this.vehicles.push(v);
    return v;
  }

  private sendCar(lotId: number, riders: number) {
    const lot = this.game.lotById(lotId), bays = this.bays.get(lotId);
    if (!lot || !bays) return;
    const bay = bays.indexOf(0);
    if (bay < 0) return;
    bays[bay] = 1;
    const v = this.make('car', lotId, riders, false);
    v.bay = bay;
    this.finish(v, this.routeIn(this.entry(), lot.inAccess, []), lot.pathIn(bay));
  }

  private sendBus(riders: number) {
    const junction = { x: BUS_BAY.x, z: nearestOnPath(MAIN_ROAD, BUS_BAY.x, BUS_BAY.z).z };
    this.finish(this.make('bus', -1, riders, false), this.routeIn(this.entry(), junction, [BUS_BAY]));
  }

  private leave(kind: Vehicle['kind'], lotId: number) {
    const v = this.make(kind, lotId, 0, true);
    const exit = this.entry();
    if (kind === 'bus') {
      const junction = { x: BUS_BAY.x, z: nearestOnPath(MAIN_ROAD, BUS_BAY.x, BUS_BAY.z).z };
      this.finish(v, this.routeIn(exit, junction, [BUS_BAY]).reverse());
    } else {
      const lot = this.game.lotById(lotId), bays = this.bays.get(lotId);
      const bay = bays ? bays.lastIndexOf(2) : -1;
      if (!lot || !bays || bay < 0) {
        this.vehicles.pop();
        return;
      }
      bays[bay] = 0;
      v.bay = bay;
      this.finish(v, this.routeIn(exit, lot.outAccess, []).reverse(), lot.pathOut(bay), true);
    }
  }

  // ---------------------------------------------------------------- simulation

  update(dt: number) {
    const g = this.game;
    // Fill vehicles from the people who want to come.
    this.carWait = this.carPool >= 1 ? this.carWait + dt : 0;
    this.busWait = this.busPool >= 1 ? this.busWait + dt : 0;
    while (this.carPool >= CAR_SEATS || (this.carPool >= 1 && this.carWait > 5)) {
      const lot = g.carParks.map((b) => ({ id: b.id, free: this.freeBays(b.id) })).sort((a, b) => b.free - a.free)[0];
      if (!lot || lot.free <= 0) {
        // Nowhere left to park: they take the bus instead, if there is one.
        this.busPool += g.buses > 0 ? this.carPool : 0;
        this.carPool = 0;
        break;
      }
      const n = Math.min(CAR_SEATS, Math.floor(this.carPool));
      this.carPool -= n;
      this.carWait = 0;
      this.sendCar(lot.id, n);
    }
    const busesOut = this.vehicles.reduce((n, v) => n + (v.kind === 'bus' ? 1 : 0), 0);
    if (busesOut < g.buses && (this.busPool >= BUS_SEATS || (this.busPool >= 1 && this.busWait > 7))) {
      const n = Math.min(BUS_SEATS, Math.floor(this.busPool));
      this.busPool -= n;
      this.busWait = 0;
      this.sendBus(n);
    }

    // People going home empty the car parks and fill the buses back down the valley.
    for (const [lotId, n] of this.leftCar) {
      if (n >= CAR_SEATS && this.parkedIn(lotId) > 0) {
        this.leftCar.set(lotId, n - CAR_SEATS);
        this.leave('car', lotId);
      }
    }
    if (this.leftBus >= BUS_SEATS - 6 && busesOut < Math.max(1, g.buses)) {
      this.leftBus = Math.max(0, this.leftBus - BUS_SEATS);
      this.leave('bus', -1);
    }
    if (this.flushing) {
      this.flushTimer += dt;
      if (this.flushTimer > 0.7) {
        this.flushTimer = 0;
        const lot = g.lots.find((l) => this.parkedIn(l.id) > 0);
        if (lot) {
          this.leave('car', lot.id);
        } else if (this.leftBus > 0 && busesOut === 0) {
          this.leftBus = 0;
          this.leave('bus', -1);
        } else {
          for (const b of this.bays.values()) b.fill(0);
          this.flushing = false;
        }
      }
    }

    // Drive. Each vehicle slows for whatever is in its lane just ahead.
    const list = this.vehicles;
    for (const v of list) {
      v.age += dt;
      const total = v.cum[v.cum.length - 1];
      if (v.stopped) {
        v.timer -= dt;
        if (v.kind === 'bus' && !v.out && v.riders > 0) {
          // Passengers step off a few at a time.
          const off = Math.min(v.riders, Math.max(1, Math.round((BUS_SEATS * dt) / (BUS_STOP_TIME * 0.8))));
          v.riders -= off;
          for (let k = 0; k < off; k++) g.skiers.spawn(-1, Math.max(0, v.age - v.ideal - BUS_STOP_TIME));
        }
        continue;
      }
      if (v.pauseAt >= 0 && v.s >= v.pauseAt) {
        v.pauseAt = -1;
        v.hold = MANOEUVRE;
      }
      if (v.hold > 0) {
        // Swinging into the bay: everyone behind in the aisle waits.
        v.hold -= dt;
        v.speed = 0;
        continue;
      }
      const dirX = Math.sin(v.heading), dirZ = Math.cos(v.heading);
      let limit = total - v.s < 20 || (v.s >= v.slowFrom - 8 && v.s <= v.slowTo) ? CRAWL : this.limitAt(v);
      for (const o of list) {
        if (o === v) continue;
        const rx = o.x - v.x, rz = o.z - v.z;
        const ahead = rx * dirX + rz * dirZ;
        if (ahead <= 0 || ahead > 26) continue;
        if (Math.abs(rx * dirZ - rz * dirX) > 1.9) continue;
        // Oncoming traffic is in the other lane; only things going our way are in the way,
        // and a car swinging into its bay, which blocks the aisle whichever way it points.
        if (o.hold <= 0 && Math.sin(o.heading) * dirX + Math.cos(o.heading) * dirZ < 0.3) continue;
        const gap = ahead - (v.kind === 'bus' || o.kind === 'bus' ? 10 : 5.5);
        limit = Math.min(limit, Math.max(0, gap * 2.2));
      }
      v.speed = limit < v.speed ? limit : Math.min(limit, v.speed + 26 * dt);
      v.s += v.speed * dt;
      this.place(v);
      if (v.s >= total) {
        v.s = total;
        v.stopped = true;
        v.speed = 0;
        v.timer = v.out ? 0 : v.kind === 'bus' ? BUS_STOP_TIME : PARK_TIME;
      }
    }

    // Arrivals and departures.
    for (let i = list.length - 1; i >= 0; i--) {
      const v = list[i];
      if (!v.stopped || v.timer > 0) continue;
      if (v.out) {
        list.splice(i, 1);
        continue;
      }
      const delay = Math.max(0, v.age - v.ideal - (v.kind === 'bus' ? BUS_STOP_TIME : PARK_TIME));
      this.delayAvg += (delay - this.delayAvg) * 0.12;
      this.delayPeak = Math.max(this.delayPeak, this.delayAvg);
      if (v.kind === 'car') {
        const bays = this.bays.get(v.lotId);
        if (bays && v.bay >= 0 && v.bay < bays.length) bays[v.bay] = 2;
        if (g.parkingFee > 0) g.earn(g.parkingFee, 'parking');
        for (let k = 0; k < v.riders; k++) {
          const sk = g.skiers.spawn(v.lotId, delay, v);
          if (sk && k === 0 && g.parkingFee > PARKING_FAIR) g.skiers.grumble(sk, 2 + (g.parkingFee - PARKING_FAIR) * 0.25, `$${g.parkingFee} just to park the car!`);
        }
        list.splice(i, 1);
      } else {
        // The empty bus heads back down the valley.
        for (let k = 0; k < v.riders; k++) g.skiers.spawn(-1, delay);
        list.splice(i, 1);
        this.leave('bus', -1);
      }
    }
    if (!list.length) this.delayAvg *= 1 - Math.min(1, dt * 0.01);
  }
}
