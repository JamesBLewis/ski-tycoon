import { TICKET_COLS } from './tickets';
import { GATE_OPEN, LOAD_AT, SCAN_OPEN, SCHOOL, SIDE_LANE_GAP, SEAT_GAP, SIDE_LANE_ROOM, SINGLES, SURFACE_GAP, UNLOAD_AT, type Carrier, type Lift, type QueueLane } from './lifts';
import { HIRE_SHARE, LESSON_GAIN, LESSON_SHARE, SERVICE_REACH, TOILET_FAIR, type Building } from './buildings';
import { clamp, TAU } from '../core/rng';
import { lotToWorld } from './lots';
import { MAX_GUESTS, VILLAGE, type Vec2 } from '../config';
import { tumbleInjury, tumbleRate } from './avalanche';
import type { Game, InjuryCause } from './game';
import { PREF, type GEdge, type GNode, type NodeKind } from './graph';
import { guestName } from './names';
import { bumpMode, FEATURE_LENGTH, KICKER_HALF, KICKER_HEIGHT, kickerProfile, newRunSample, type Run } from './runs';
import { SEASON_DAYS, THIN_COVER } from './weather';

export const enum St { Walk, Queue, Ride, Ski, Inside, Fallen, Hurt, Ticket, Load, Sleep, Stuck }
type Then = 'node' | 'enter' | 'leave' | 'ticket' | 'bed';
export type Mode = 'free' | 'food' | 'loo' | 'home';

export interface Thought {
  time: number;
  text: string;
  mood: number;
}

const BASE_SPEED = [8.5, 13, 18, 23];
const WAVELENGTH = [34, 42, 52, 62];
const AMPLITUDE = [0.78, 0.66, 0.55, 0.46];
/**
 * In a mogul field, by skill: how much it slows a guest, how often it throws them, and how fast
 * it tires their legs. Beginners side-slip and traverse; intermediates check their speed on the
 * tops of the bumps; good skiers take the zipper line down the troughs, absorbing every bump.
 */
const BUMP_SLOW = [0.5, 0.3, 0.12, 0.05];
const BUMP_FALL = [0.03, 0.016, 0.006, 0.003];
const BUMP_TIRE = [0.06, 0.045, 0.025, 0.015];
export { bumpMode };

/**
 * Ability and difficulty share one scale: 0 to 1 green, 1 to 2 blue, 2 to 3 black, 3 up double black.
 * A guest is comfortable on anything up to half a grade above their ability, so somebody in the
 * middle of the intermediate band (1.5) is at home on every groomed blue (up to 2.0).
 */
export const COMFORT = 0.5;
/** Falls per second for a guest skiing `margin` grades beyond their comfort. Nothing below it. */
export const fallRate = (margin: number) => (margin > 0 ? 0.035 * Math.pow(margin, 1.5) : 0);
/** The chance that a fall is an injury: worse the further out of their depth, and on rocks. */
export const injuryChance = (margin: number, thinness: number) => Math.min(0.5, 0.025 + 0.05 * Math.max(0, margin) + 0.05 * thinness);
/** Somebody skiing in control mostly misses the person in front; somebody who is not, does not. */
/** The speed skiers come down to through a slow zone (the careful ones are already under it). */
export const SLOW_ZONE_SPEED = 9;
export const crashRate = (margin: number) => 0.7 + 1.6 * Math.min(1.5, Math.max(0, margin));
/** The chance that each party to a collision is hurt, from how fast one ran into the other. */
export const crashInjury = (closing: number) => Math.min(0.3, 0.04 + 0.012 * Math.max(0, closing - 4.5));
/**
 * What a clean descent teaches, in grades: most at the edge of comfort, little on something easy.
 * On the game's compressed clock a guest fits in about two descents a day, so each one counts for a lot.
 */
export const practiceGain = (margin: number) => (margin > 0.6 ? 0.06 : margin > -0.5 ? 0.2 : margin > -1.2 ? 0.08 : 0);
const SKILL_MIX = [0.34, 0.36, 0.2, 0.1];
const WALK_SPEED = 5.6;
const GLIDE_SPEED = 7.5;
export const JACKETS = [0xe5484d, 0xf2a03d, 0xf7d046, 0x3fb68b, 0x2fa3d9, 0x5b6ee1, 0xa35bd6, 0xe86fa8, 0x30c5c0, 0xff7f50, 0x9ccc3c, 0xf25f9c];
export const HATS = [0xf7d046, 0xe5484d, 0x30c5c0, 0xffffff, 0xa35bd6, 0x3fb68b, 0xff7f50, 0x2fa3d9];
/** Where the shuttle drops guests off, relative to the village centre. */
export const BUS_STOP = { x: VILLAGE.x + 34, z: VILLAGE.z + 86 };

export class Skier {
  id = 0;
  alive = false;
  name = '';
  /** Skill level, 0 (beginner) to 3 (expert): always `Math.floor(ability)`. */
  skill = 0;
  /** How well they ski, on the same scale as run grades. Lessons and clean runs raise it. */
  ability = 0;
  /** What they have learned since they arrived, in grades. */
  learned = 0;
  /** Went down on the run they are on. */
  fellOnRun = false;
  /** Runs that turned out to be more than they could handle today: once bitten, twice shy. */
  wary = new Set<number>();
  /** Under an avalanche, waiting to be dug out. */
  buried = false;
  /** Strapped into a rescue sled, on the way down behind a patroller. */
  inSled = false;
  /** Skis knocked off in a crash (0, 1 or 2), lying in the snow with a pole each until they are collected. */
  lostSkis = 0;
  boarder = false;
  jacket = 0;
  hat = 0;
  x = 0; y = 0; z = 0;
  heading = 0;
  lean = 0;
  hidden = false;
  state: St = St.Walk;
  mode: Mode = 'free';
  happiness = 70;
  hunger = 0;
  /** How badly they need the toilet, 0 to 100. */
  bladder = 0;
  /** They go looking for a toilet once past this (it rises after one turns out to cost too much). */
  looAt = 62;
  warnedLoo = false;
  energy = 100;
  /** Energy lost per second; sets how long this guest stays. */
  drain = 0.7;
  spent = 0;
  // walking
  wx = 0; wz = 0;
  walkSpeed = 5.5;
  /** Walking with skis or board carried, rather than gliding on them. */
  onFoot = false;
  /** Distance walked, for the step bob. */
  stride = 0;
  then: Then = 'node';
  thenKind: NodeKind = 'village';
  /** Which base a 'village' destination means: -1 for the village, else a car park's id. */
  thenLot = -1;
  /** Where this guest's day started. */
  homeLot = -1;
  /** Ticket desk being queued at. */
  deskId = -1;
  /** How far along the lift queue's path this guest still is from the wait line (see `Lift.slotT`). */
  qT = 0;
  /** Standing in the overflow beyond a full queue maze. */
  spilled = false;
  thenLift = -1; thenRun = -1; thenS = 0;
  // skiing
  runId = -1;
  s = 0; targetS = 0;
  phase = 0; bias = 0; v = 0;
  /** The line this guest prefers on a run (-1..1 across its width); bias drifts back to it. */
  lane = 0;
  /** Current sideways offset from the centreline, in world units. */
  off = 0;
  /** Hits the jumps and rails in a terrain park (boarders and the more confident skiers). */
  parkRat = false;
  /** Progress through a jump or along a rail, 0..1, or -1 when on the snow. */
  air = -1;
  /** Height above the snow while riding up a kicker's take-off. */
  rise = 0;
  airKind: 'kicker' | 'rail' | 'box' = 'kicker';
  /** Seconds spent stuck on a stopped lift. */
  stuck = 0;
  skiedOnRun = 0;
  // lifts
  liftId = -1;
  carrier = -1; seat = 0;
  waited = 0;
  // buildings
  buildingId = -1;
  /** Went in to use the toilets (the base lodge serves food as well). */
  forLoo = false;
  timer = 0;
  // history
  thoughts: Thought[] = [];
  runsSkied = new Map<number, number>();
  seen = new Set<number>();
  /** Which kinds of wildlife this guest has already noticed today (one bit per species). */
  spotted = 0;
  runCount = 0;
  rideCount = 0;
  arrived = 0;
  warnedHungry = false;
  saidGoodbye = false;
  strandedAt = -1;
  /** The chalet or hotel they are booked into (-1 for a day visitor), and the nights still to come. */
  hotelId = -1;
  nights = 0;
  /** Woke up at the resort this morning, rather than coming up the road. */
  resident = false;
  /** Game time at which a sleeping guest gets up. */
  wakeAt = 0;
  /** Back in the room for a rest in the middle of the day, rather than for the night. */
  napping = false;
  /** Buildings to call at between the ticket window and the snow: the hire shop, the ski school. */
  errands: number[] = [];
  /** Times they have found the place they are calling at full. */
  tries = 0;
  hired = false;
  lessoned = false;
  /** Which lane of a lift queue they are in: the maze (0), singles or ski school. */
  qLane: QueueLane = 0;
  /** In a ticket line: which of the files across it they are standing in. */
  file = 0;
  /** In a ticket line: standing on their spot (rather than still shuffling up to it). */
  atSlot = false;
}

const tmpSample = newRunSample();
/** Scratch sample for placing somebody on a run (never held across a call that samples a run itself). */
const tmp = newRunSample();
const tmpV: Vec2 = { x: 0, z: 0 };
const tmpP = { x: 0, y: 0, z: 0 };

/** All guests: spawning, the per-guest state machine, and the decisions they make at junctions. */
export class SkierSystem {
  pool: Skier[] = [];
  count = 0;
  /** Guests sitting out on a run after closing, waiting for ski patrol's sweep. */
  stuck = 0;
  /** Guests in bed in a chalet or hotel, and those who woke up here this morning. */
  asleep = 0;
  residents = 0;
  turnedAway = [0, 0, 0, 0];
  private onRun = new Map<number, Skier[]>();

  constructor(private game: Game) {
    for (let i = 0; i < MAX_GUESTS; i++) {
      const s = new Skier();
      s.id = i;
      this.pool.push(s);
    }
  }

  get(id: number): Skier { return this.pool[id]; }

  /** Guests who are up and about (not in bed, and not sat waiting to be swept off the hill). */
  get awake(): number { return this.count - this.asleep - this.stuck; }

  /** Send everybody home at once (the end of the season). */
  clear() {
    for (const sk of this.pool) if (sk.alive) this.remove(sk, false);
    this.asleep = this.residents = 0;
  }

  // ---------------------------------------------------------------- spawning

  /** Which skill levels currently have something to ski from the village. */
  viableSkills(): boolean[] {
    // Judged on the resort with everything running: guests set off before the lifts open.
    const g = this.game.dayGraph;
    const ok = [false, false, false, false];
    for (const e of g.bases.flatMap((v) => v.out)) {
      const n = g.nodes[e.to];
      if (n.kind !== 'liftBase') continue;
      const appeal = g.liftAppeal.get(n.liftId);
      for (let k = 0; k < 4; k++) {
        if (g.home[k][n.id] < Infinity && appeal && appeal[k] > 0) ok[k] = true;
      }
    }
    return ok;
  }

  /** A guest steps out of a car (at car park `lotId`) or off the bus (-1), after `delay` seconds stuck in traffic. */
  spawn(lotId = -1, delay = 0, at?: Vec2): Skier | null {
    const game = this.game, rng = game.rng;
    if (this.count >= MAX_GUESTS) return null;
    let skill = 0;
    const roll = rng.next();
    let acc = 0;
    for (let k = 0; k < 4; k++) {
      acc += SKILL_MIX[k];
      if (roll < acc) { skill = k; break; }
    }
    if (!this.viableSkills()[skill]) {
      this.turnedAway[skill]++;
      return null;
    }
    const sk = this.pool.find((s) => !s.alive);
    if (!sk) return null;
    const id = sk.id;
    Object.assign(sk, new Skier());
    sk.id = id;
    sk.alive = true;
    sk.name = guestName(rng);
    sk.skill = skill;
    sk.ability = skill + rng.range(0.05, 0.95);
    sk.boarder = rng.chance(0.3);
    sk.parkRat = sk.boarder ? skill >= 1 || rng.chance(0.5) : skill >= 2 || (skill === 1 && rng.chance(0.35));
    sk.jacket = rng.pick(JACKETS);
    sk.hat = rng.pick(HATS);
    // By shuttle bus to the village, or by car to one of the car parks.
    const lot = lotId >= 0 ? game.lotById(lotId) ?? null : null;
    sk.homeLot = lot ? lot.id : -1;
    // Out of the car beside its bay, or off the bus at the stop.
    const from = lot ? at ?? lot : BUS_STOP;
    sk.x = from.x + rng.range(-3, 3) * (lot ? 1 : 2.3);
    sk.z = from.z + rng.range(-3, 3) * (lot ? 1 : 1.3);
    sk.y = game.terrain.heightAt(sk.x, sk.z);
    sk.bias = sk.lane = rng.range(-0.3, 0.3);
    sk.phase = rng.range(0, TAU);
    sk.hunger = rng.range(0, 38);
    sk.bladder = rng.range(0, 35);
    sk.energy = 100;
    sk.drain = 88 / rng.range(80, 160);
    sk.arrived = game.time;
    const ratio = game.ticketPrice / game.fairPrice;
    sk.happiness = clamp(66 + rng.range(-8, 8) + clamp((1 - ratio) * 24, -26, 9), 5, 95);
    sk.spent = 0;
    if (game.weather.fresh >= 8 && skill >= 1) {
      this.joy(sk, 6);
      this.think(sk, 'Powder day!', 1);
    }
    if (delay > 6) {
      this.joy(sk, -Math.min(18, delay * 0.55));
      this.think(sk, delay > 18 ? 'We sat in traffic for an age getting here' : 'The road up was slow this morning', -1);
    }
    sk.state = St.Walk;
    this.count++;
    this.book(sk);
    this.buyTicket(sk);
    return sk;
  }

  /** What guests reckon a night in this place is worth: more at a resort people rave about. */
  fairRoom(b: Building): number {
    return b.type.price * (0.55 + (this.game.rating / 100) * 0.6);
  }

  /** Some arrivals have booked a room, while there are beds going and the price is not silly. */
  private book(sk: Skier) {
    const game = this.game;
    const left = SEASON_DAYS - 1 - game.weather.seasonDay;
    if (left <= 0) return;
    let best: Building | null = null, free = 0;
    for (const b of game.buildings) {
      const spare = b.open && b.type.beds ? b.type.beds - b.booked : 0;
      if (spare <= 0) continue;
      free += spare;
      // Cheap rooms go first.
      if (!best || b.price / this.fairRoom(b) < best.price / this.fairRoom(best)) best = b;
    }
    if (!best) return;
    const rng = game.rng;
    const keen = clamp(1.9 - (0.9 * best.price) / this.fairRoom(best), 0, 1.2) * clamp(1.75 - (0.75 * game.stayPct) / 85, 0.6, 1.3);
    if (rng.next() >= clamp(free / 30, 0.08, 0.6) * keen) return;
    sk.hotelId = best.id;
    sk.nights = Math.min(left, 1 + (rng.chance(0.55) ? 1 : 0) + (rng.chance(0.3) ? 1 : 0));
    best.booked++;
    this.think(sk, `We've booked ${sk.nights === 1 ? 'a night' : `${sk.nights} nights`} at ${best.name}`, 1);
    this.joy(sk, 3);
  }

  remove(sk: Skier, counted = true) {
    if (!sk.alive) return;
    this.detach(sk);
    sk.alive = false;
    this.count--;
    if (counted) this.game.onGuestLeft(sk);
  }

  /** Take a guest off whatever lift, queue, run or building they are attached to. */
  private detach(sk: Skier) {
    const game = this.game;
    if (sk.state === St.Ticket) {
      const desk = game.tickets.desk(sk.deskId);
      const qi = desk ? desk.queue.indexOf(sk.id) : -1;
      if (qi >= 0) desk!.queue.splice(qi, 1);
    }
    if (sk.state === St.Load) {
      const lift = game.liftById(sk.liftId);
      const li = lift ? lift.loading.indexOf(sk.id) : -1;
      if (li >= 0) lift!.loading.splice(li, 1);
    }
    if (sk.state === St.Queue || sk.state === St.Ride) {
      const lift = game.liftById(sk.liftId);
      if (lift) {
        lift.leaveQueue(sk.id);
        for (const c of lift.carriers) {
          const ri = c.riders.indexOf(sk.id);
          if (ri >= 0) c.riders.splice(ri, 1);
        }
      }
    }
    if (sk.state === St.Inside) {
      const b = game.buildingById(sk.buildingId);
      if (b) b.occupants = Math.max(0, b.occupants - 1);
    }
    if (sk.runId >= 0) {
      const run = game.runById(sk.runId);
      if (run) run.skiers = Math.max(0, run.skiers - 1);
      sk.runId = -1;
    }
    sk.hidden = false;
    sk.liftId = -1;
  }

  think(sk: Skier, text: string, mood: number) {
    if (sk.thoughts.length && sk.thoughts[sk.thoughts.length - 1].text === text) return;
    sk.thoughts.push({ time: this.game.time, text, mood });
    if (sk.thoughts.length > 7) sk.thoughts.shift();
    this.game.logThought(text, mood);
  }

  private joy(sk: Skier, amount: number) {
    sk.happiness = clamp(sk.happiness + amount, 0, 100);
  }

  // ---------------------------------------------------------------- per-frame update

  update(dt: number) {
    const game = this.game;
    // Who is skiing each run right now, so guests can steer around one another.
    this.onRun.clear();
    for (const sk of this.pool) {
      if (!sk.alive || sk.runId < 0 || (sk.state !== St.Ski && sk.state !== St.Fallen)) continue;
      const list = this.onRun.get(sk.runId);
      if (list) list.push(sk);
      else this.onRun.set(sk.runId, [sk]);
    }
    for (const b of game.buildings) b.booked = b.asleep = 0;
    let asleep = 0, residents = 0, stuck = 0;
    for (const sk of this.pool) {
      if (!sk.alive) continue;
      if (sk.resident) residents++;
      if (sk.state === St.Stuck) stuck++;
      if (sk.hotelId >= 0 && (sk.nights > 0 || sk.state === St.Sleep)) {
        const b = game.buildingById(sk.hotelId);
        if (b) {
          b.booked++;
          if (sk.state === St.Sleep) b.asleep++;
        }
      }
      if (sk.state === St.Sleep) {
        // Dead to the world until morning.
        if (game.time >= sk.wakeAt) this.wake(sk);
        else asleep++;
        continue;
      }
      sk.hunger = Math.min(100, sk.hunger + dt * 0.55);
      if (sk.state !== St.Inside) sk.bladder = Math.min(100, sk.bladder + dt * 0.3);
      // Anyone already on their way home will just wait.
      if (sk.bladder > 90 && sk.state !== St.Inside && sk.mode !== 'home') {
        const heading = sk.mode === 'loo';
        this.joy(sk, -dt * (heading ? 0.06 : 0.22));
        if (!sk.warnedLoo) {
          sk.warnedLoo = true;
          const any = game.buildings.some((b) => b.type.toilet && b.serving);
          this.think(sk, heading ? 'I really need the toilet' : any ? "I'm bursting, and the toilets are miles away" : "I'm bursting, and this resort has no toilets", heading ? 0 : -1);
        }
      }
      if (sk.state !== St.Inside) sk.energy = Math.max(0, sk.energy - sk.drain * dt);
      if (sk.hunger > 88 && sk.state !== St.Inside && sk.mode !== 'home') {
        // Hungry and on the way to food is bearable; hungry with nowhere to go is not.
        const heading = sk.mode === 'food';
        this.joy(sk, -dt * (heading ? 0.05 : 0.2));
        if (!sk.warnedHungry) {
          sk.warnedHungry = true;
          if (heading) this.think(sk, "I'm getting really hungry", 0);
          else this.think(sk, "I'm starving and there's nowhere to eat", -1);
        }
      }
      switch (sk.state) {
        case St.Walk: this.updateWalk(sk, dt); break;
        case St.Queue: this.updateQueue(sk, dt); break;
        case St.Load: this.updateLoad(sk, dt); break;
        case St.Ticket: this.updateTicket(sk, dt); break;
        case St.Ski: this.updateSki(sk, dt); break;
        case St.Inside:
          sk.timer -= dt;
          if (sk.timer <= 0) this.leaveBuilding(sk);
          break;
        case St.Fallen:
          sk.timer -= dt;
          if (sk.timer <= 0) {
            sk.state = St.Ski;
            sk.v = 2;
            sk.lostSkis = 0;
          }
          break;
        case St.Hurt:
        case St.Stuck:
          break; // on the snow until ski patrol arrives (see patrol.ts)
      }
    }
    this.asleep = asleep;
    this.residents = residents;
    this.stuck = stuck;
    // Lifts close: anyone still out long after closing is taken down by patrol, or shown to their room.
    if (game.sweepNow) {
      for (const sk of this.pool) {
        // (Anyone sat out on a run waits for ski patrol's sweep, which has the rest of the evening.)
        if (!sk.alive || sk.state === St.Sleep || sk.state === St.Stuck) continue;
        if (sk.nights > 0 && game.buildingById(sk.hotelId)?.open) {
          this.detach(sk);
          this.checkIn(sk);
        } else this.remove(sk);
      }
    }
  }

  // ---------------------------------------------------------------- staying the night

  /** Head for the room. Returns false if there is no longer a room to head for. */
  private goToBed(sk: Skier): boolean {
    const game = this.game;
    const b = game.buildingById(sk.hotelId);
    if (!b || !b.open) {
      sk.nights = 0;
      sk.hotelId = -1;
      this.think(sk, 'Our hotel has shut, so we are going home', -1);
      this.joy(sk, -10);
      return false;
    }
    this.finishRun(sk);
    b.door(tmpV);
    this.walkTo(sk, tmpV.x + game.rng.range(-2, 2), tmpV.z + game.rng.range(-2, 2), 'bed', true);
    return true;
  }

  /** Through the door for the night: pay for the room and sleep until just before first chair. */
  private checkIn(sk: Skier) {
    const game = this.game, rng = game.rng;
    const b = game.buildingById(sk.hotelId);
    if (!b || !b.open) {
      sk.nights = 0;
      sk.hotelId = -1;
      this.leaveFrom(sk, game.graph.baseFor(sk.homeLot));
      return;
    }
    sk.state = St.Sleep;
    sk.hidden = true;
    sk.x = b.x;
    sk.z = b.z;
    sk.y = b.y;
    sk.runId = -1;
    sk.mode = 'free';
    if (game.hour > 5 && game.hour < game.closeHour - 2) {
      // Worn out with half the day still to go: put the feet up for an hour, then back out.
      sk.napping = true;
      sk.wakeAt = game.time + rng.range(40, 75);
      return;
    }
    sk.nights--;
    sk.spent += b.price;
    b.incomeToday += b.price;
    b.visitsToday++;
    b.visitsTotal++;
    game.earn(b.price, 'lodging');
    const dear = b.price > this.fairRoom(b) * 1.5;
    if (dear) {
      this.joy(sk, -4);
      this.think(sk, `$${b.price} a night at ${b.name} is steep`, -1);
    }
    // Up in time to be on the snow for first chair. After midnight, that is this morning.
    const day = Math.floor(game.time / 1440) + (game.hour >= 5 ? 1 : 0);
    sk.wakeAt = day * 1440 + (game.openHour - rng.range(0.3, 0.95)) * 60;
  }

  /** Morning: a rested guest steps out of the door with a lift pass on the room bill. */
  private wake(sk: Skier) {
    const game = this.game, rng = game.rng;
    const b = game.buildingById(sk.hotelId);
    sk.hidden = false;
    if (sk.napping) {
      // Only a rest: lunch from the minibar, legs back, and out again on the same pass.
      sk.napping = false;
      sk.hunger *= 0.4;
      sk.bladder = 0;
      sk.energy = rng.range(60, 85);
      sk.warnedHungry = sk.warnedLoo = false;
      sk.mode = 'free';
      if (b) {
        b.door(tmpV);
        sk.x = tmpV.x + rng.range(-2, 2);
        sk.z = tmpV.z + rng.range(-2, 2);
        if (rng.chance(0.25)) this.think(sk, `A rest at ${b.name} and I'm ready to go again`, 1);
      }
      sk.y = game.terrain.heightAt(sk.x, sk.z);
      const back = game.graph.nearestUsable(sk.x, sk.z);
      this.remember(sk, back);
      this.walkTo(sk, back.x + rng.range(-5, 5), back.z + rng.range(-5, 5), 'node', true);
      return;
    }
    sk.resident = true;
    sk.hunger = rng.range(4, 30);
    sk.bladder = rng.range(0, 25);
    sk.looAt = 62;
    sk.energy = 100;
    sk.drain = 88 / rng.range(80, 160);
    sk.warnedHungry = sk.warnedLoo = sk.saidGoodbye = false;
    sk.spotted = 0;
    // The cats were out overnight: everything is worth another look.
    sk.wary.clear();
    sk.arrived = game.time;
    sk.mode = 'free';
    // A night's sleep takes the edge off a bad day, and the shine off a perfect one.
    sk.happiness = clamp(sk.happiness * 0.5 + 38 + rng.range(-4, 6), 5, 95);
    if (sk.nights <= 0) sk.hotelId = -1;
    const pass = game.ticketFor(true);
    sk.spent += pass;
    game.earn(pass, 'tickets');
    game.guestsToday++;
    game.guestsTotal++;
    if (b) {
      b.door(tmpV);
      sk.x = tmpV.x + rng.range(-2, 2);
      sk.z = tmpV.z + rng.range(-2, 2);
      if (rng.chance(0.3)) this.think(sk, `Slept like a log at ${b.name}`, 1);
    }
    sk.y = game.terrain.heightAt(sk.x, sk.z);
    const node = game.graph.nearestUsable(sk.x, sk.z);
    this.remember(sk, node);
    this.walkTo(sk, node.x + rng.range(-5, 5), node.z + rng.range(-5, 5), 'node', true);
  }

  // ---------------------------------------------------------------- errands: gear hire and lessons

  /** Work out where this guest calls on the way to the snow: the hire shop first, then the ski school. */
  private planErrands(sk: Skier) {
    const game = this.game;
    sk.errands.length = 0;
    const near = (pick: (b: Building) => boolean | undefined): Building | null => {
      let best: Building | null = null, bd = SERVICE_REACH;
      for (const b of game.buildings) {
        if (!pick(b) || !b.open) continue;
        const d = Math.hypot(b.x - sk.x, b.z - sk.z);
        if (d < bd) {
          bd = d;
          best = b;
        }
      }
      return best;
    };
    // A silly price puts people off: they make do with what they have, or skip the lesson.
    const keen = (b: Building) => clamp(1.9 - (0.9 * b.price) / b.type.price, 0.15, 1.1);
    const hire = sk.hired ? null : near((b) => b.type.hire);
    if (hire && game.rng.next() < HIRE_SHARE[sk.skill] * keen(hire)) sk.errands.push(hire.id);
    // Lessons are a morning thing: there has to be time left to use what was learned.
    // (And the school has to have somewhere to teach their level: see `Game.schoolClasses`.)
    const school = sk.lessoned || LESSON_SHARE[sk.skill] <= 0 || game.hour > game.closeHour - 3 || !game.teaches(sk.skill) ? null : near((b) => b.type.school);
    if (school && game.rng.next() < LESSON_SHARE[sk.skill] * keen(school)) sk.errands.push(school.id);
  }

  /** Walk to the next place on the list. Returns false when there is nowhere left to call. */
  private nextErrand(sk: Skier): boolean {
    const game = this.game;
    while (sk.errands.length) {
      const b = game.buildingById(sk.errands.shift()!);
      if (!b || !b.open) continue;
      sk.buildingId = b.id;
      sk.tries = 0;
      b.door(tmpV);
      this.walkTo(sk, tmpV.x + game.rng.range(-2, 2), tmpV.z + game.rng.range(-2, 2), 'enter', true);
      return true;
    }
    return false;
  }

  /**
   * Send a guest somewhere in a straight line. On foot they carry their gear and walk;
   * otherwise it is a short glide on skis between a run and a lift.
   */
  private walkTo(sk: Skier, x: number, z: number, then: Then, onFoot: boolean, speed = onFoot ? WALK_SPEED : GLIDE_SPEED) {
    sk.state = St.Walk;
    sk.wx = x;
    sk.wz = z;
    sk.then = then;
    sk.walkSpeed = speed;
    sk.onFoot = onFoot;
    sk.lean = 0;
  }

  private updateWalk(sk: Skier, dt: number) {
    const dx = sk.wx - sk.x, dz = sk.wz - sk.z;
    const d = Math.hypot(dx, dz);
    const stepLen = sk.walkSpeed * dt;
    if (d <= stepLen + 0.01) {
      sk.x = sk.wx;
      sk.z = sk.wz;
      sk.y = this.game.surfaceAt(sk.x, sk.z);
      this.walkDone(sk);
      return;
    }
    sk.x += (dx / d) * stepLen;
    sk.z += (dz / d) * stepLen;
    sk.y = this.game.surfaceAt(sk.x, sk.z);
    sk.heading = Math.atan2(dx, dz);
    sk.stride += stepLen;
  }

  private walkDone(sk: Skier) {
    const game = this.game;
    if (sk.then === 'leave') {
      this.remove(sk);
      return;
    }
    if (sk.then === 'bed') {
      this.checkIn(sk);
      return;
    }
    if (sk.then === 'ticket') {
      const desk = game.tickets.desk(sk.deskId) ?? game.tickets.pick(sk.x, sk.z);
      if (!desk) {
        this.sellTicket(sk);
        return;
      }
      sk.deskId = desk.id;
      // The next file across: they stay in it until they are called to a window.
      sk.file = desk.joined++ % TICKET_COLS;
      desk.queue.push(sk.id);
      sk.state = St.Ticket;
      sk.waited = 0;
      return;
    }
    if (sk.then === 'enter') {
      const b = game.buildingById(sk.buildingId);
      if (b && b.serving && b.occupants < b.capacity) {
        b.occupants++;
        b.visitsToday++;
        b.visitsTotal++;
        sk.state = St.Inside;
        sk.hidden = true;
        const loo = sk.forLoo && b.type.toilet;
        sk.timer = (loo && b.type.food ? 2.4 : b.type.stay) * game.rng.range(0.8, 1.25);
        const fee = loo ? b.looFee : b.price;
        if (fee > 0) {
          sk.spent += fee;
          b.incomeToday += fee;
          game.earn(fee, b.type.hire || b.type.school ? 'services' : 'food');
        }
        return;
      }
      if (b && (b.type.hire || b.type.school)) {
        // Full, or nobody behind the counter yet: hang about by the door for a while, then give up.
        const waiting = b.serving || (game.crew.working && game.hour < game.openHour + 1);
        if (waiting && ++sk.tries < 9) {
          if (sk.tries === 4) this.think(sk, `The queue at ${b.name} is slow`, -1);
          this.joy(sk, -0.6);
          b.door(tmpV);
          this.walkTo(sk, tmpV.x + game.rng.range(-4, 4), tmpV.z + game.rng.range(-3, 3), 'enter', true, 1.4);
          return;
        }
        this.think(sk, waiting ? `I gave up on the queue at ${b.name}` : `${b.name} was shut`, -1);
        this.joy(sk, -5);
        if (!this.nextErrand(sk)) this.setOff(sk);
        return;
      }
      if (b && b.serving) this.tooFull(sk, b.name);
      this.returnToNode(sk);
      return;
    }
    const node = this.resolve(sk);
    if (node) this.arriveAt(sk, node);
    else this.strand(sk, null);
  }

  private leaveBuilding(sk: Skier) {
    const game = this.game;
    const b = game.buildingById(sk.buildingId);
    sk.hidden = false;
    if (b) {
      b.occupants = Math.max(0, b.occupants - 1);
      sk.seen.add(b.id);
      if (b.type.toilet && (sk.forLoo || !b.type.food)) {
        sk.bladder = 0;
        sk.looAt = 62;
        sk.warnedLoo = false;
        sk.forLoo = false;
        if (b.looFee > TOILET_FAIR) {
          this.joy(sk, -3);
          this.think(sk, `$${b.looFee} to use the toilet is daylight robbery`, -1);
        } else if (!b.type.food && game.rng.chance(0.2)) {
          this.joy(sk, 1);
          this.think(sk, b.looFee > 0 ? `${b.name}: worth every cent` : `${b.name} is spotless`, 1);
        }
        if (sk.mode === 'loo') sk.mode = 'free';
      } else if (b.type.hire) {
        sk.hired = true;
        // The day starts when the boots are on, not in the queue for them.
        sk.energy = 100;
        if (b.price > b.type.price * 1.6) {
          this.joy(sk, -3);
          this.think(sk, `$${b.price} to hire skis at ${b.name} is a bit rich`, -1);
        } else if (game.rng.chance(0.15)) this.think(sk, `Kitted out at ${b.name} in no time`, 1);
      } else if (b.type.school) {
        sk.lessoned = true;
        sk.energy = Math.max(sk.energy, 92);
        const pricey = b.price > b.type.price * 1.6;
        const level = sk.skill;
        this.improve(sk, game.rng.range(LESSON_GAIN[0], LESSON_GAIN[1]));
        if (sk.skill > level) {
          this.joy(sk, pricey ? 2 : b.type.joy);
          this.think(sk, sk.skill === 1 ? 'That lesson clicked: I can link my turns now!' : sk.skill >= 3 ? 'That clinic was the making of me: bring on the steeps' : 'That lesson has me ready for steeper runs', 1);
        } else {
          this.joy(sk, pricey ? -2 : 2);
          this.think(sk, pricey ? `The lesson at ${b.name} was not worth the money` : 'A good lesson, but I need more practice', pricey ? -1 : 0);
        }
      } else if (b.type.food) {
        sk.bladder = Math.min(100, sk.bladder + 20);
        sk.hunger *= 1 - b.type.relief;
        sk.energy = Math.min(100, sk.energy + b.type.energy);
        sk.warnedHungry = false;
        const pricey = b.price > b.type.price * 1.6;
        this.joy(sk, pricey ? -2 : b.type.joy);
        this.think(sk, pricey ? `${b.name} is overpriced` : `${b.name} hit the spot`, pricey ? -1 : 1);
        if (sk.mode === 'food') sk.mode = 'free';
      } else {
        const lift = clamp((b.y - game.terrain.villageY) / (game.terrain.maxHeight * 0.7), 0.15, 1);
        this.joy(sk, b.type.joy * (0.4 + lift * 1.6));
        this.think(sk, lift > 0.55 ? `What a view from ${b.name}!` : `${b.name} is nice enough`, 1);
      }
    }
    if (this.nextErrand(sk)) return;
    if (b && (b.type.hire || b.type.school)) this.setOff(sk);
    else this.returnToNode(sk);
  }

  /** Errands done: start the day from whichever base is nearest, not the car park left behind. */
  private setOff(sk: Skier) {
    let best = this.game.graph.village, bd = Infinity;
    for (const v of this.game.graph.bases) {
      const d = Math.hypot(v.x - sk.x, v.z - sk.z);
      if (d < bd) {
        bd = d;
        best = v;
      }
    }
    sk.thenKind = 'village';
    sk.thenLot = best.lotId;
    this.returnToNode(sk);
  }

  private tooFull(sk: Skier, name: string) {
    this.think(sk, `${name} is full`, -1);
    this.joy(sk, -3);
    if (sk.mode === 'loo') sk.looAt = Math.min(99, sk.bladder + 7);
    sk.mode = 'free';
    sk.hunger = Math.min(sk.hunger, 58);
  }

  private returnToNode(sk: Skier) {
    const node = this.resolve(sk);
    if (!node) {
      this.strand(sk, null);
      return;
    }
    this.walkTo(sk, node.x, node.z, 'node', true);
  }

  /** Something has put a guest's nose out of joint. */
  grumble(sk: Skier, amount: number, text: string) {
    this.joy(sk, -amount);
    this.think(sk, text, -1);
  }

  /** Something nice happened that is worth telling people about. */
  cheer(sk: Skier, amount: number, text: string) {
    this.joy(sk, amount);
    this.think(sk, text, 1);
  }

  /** Join the line at a ticket window. */
  buyTicket(sk: Skier) {
    const desk = this.game.tickets.pick(sk.x, sk.z);
    if (!desk) {
      this.sellTicket(sk);
      return;
    }
    sk.deskId = desk.id;
    sk.atSlot = false;
    this.game.tickets.joinSlot(desk, tmpV);
    this.walkTo(sk, tmpV.x, tmpV.z, 'ticket', true);
  }

  /** Standing where they have been told to: at the window, if they have been called to one. */
  atDesk(sk: Skier): boolean {
    return sk.alive && sk.state === St.Ticket && sk.atSlot;
  }

  private updateTicket(sk: Skier, dt: number) {
    const game = this.game;
    const desk = game.tickets.desk(sk.deskId);
    if (!desk) {
      this.buyTicket(sk);
      return;
    }
    game.tickets.slot(desk, sk.id, tmpV);
    const dx = tmpV.x - sk.x, dz = tmpV.z - sk.z;
    const d = Math.hypot(dx, dz);
    sk.atSlot = d <= 0.4;
    if (d > 0.15) {
      const stepLen = Math.min(d, 5.5 * dt);
      sk.x += (dx / d) * stepLen;
      sk.z += (dz / d) * stepLen;
      sk.y = game.terrain.heightAt(sk.x, sk.z);
    }
    sk.heading = Math.atan2(-desk.qx, -desk.qz);
    sk.waited += dt;
    if (game.hour >= game.closeHour - 1 || (!desk.staffed && !game.crew.working)) {
      // Too late to be worth a ticket now.
      this.think(sk, 'I queued so long for a ticket that the day was over', -1);
      this.joy(sk, -25);
      this.detach(sk);
      this.leaveFrom(sk, game.graph.baseFor(sk.homeLot));
      return;
    }
    // Up to an hour in the ticket line is part of the morning; after that it starts to rankle.
    if (sk.waited > 30) {
      this.joy(sk, -dt * 0.3);
      if (sk.waited > 45 && sk.waited - dt <= 45) this.think(sk, 'The queue for tickets is ridiculous', -1);
    }
  }

  /** Ticket in hand: pay, and head for the lifts. */
  sellTicket(sk: Skier) {
    const game = this.game, rng = game.rng;
    sk.deskId = -1;
    sk.waited = 0;
    const price = game.ticketFor(false);
    sk.spent += price;
    game.earn(price, 'tickets');
    game.guestsToday++;
    game.guestsTotal++;
    const ratio = price / game.fairPrice;
    if (ratio > 1.3) this.think(sk, `$${price} for a lift ticket is a rip-off`, -1);
    else if (ratio < 0.7) this.think(sk, price < game.ticketPrice ? 'The afternoon ticket is great value' : 'The lift ticket is great value', 1);
    sk.thenKind = 'village';
    sk.thenLot = sk.homeLot;
    // Gear and a lesson first, for those who need them.
    this.planErrands(sk);
    if (this.nextErrand(sk)) return;
    const lot = game.lotById(sk.homeLot);
    if (lot) this.walkTo(sk, lot.x + rng.range(-4, 4), lot.z + rng.range(-3, 3), 'node', true);
    else this.walkTo(sk, VILLAGE.x + rng.range(-14, 14), VILLAGE.z + rng.range(-10, 14), 'node', true);
  }

  /** Walk to the bus, or back to the car, and go home. */
  private leaveFrom(sk: Skier, base: GNode) {
    const rng = this.game.rng;
    const lot = base.lotId >= 0 ? this.game.lotById(base.lotId) : undefined;
    if (lot) {
      const p = lotToWorld(lot, rng.range(-0.35, 0.35) * lot.w, rng.range(-0.35, 0.35) * lot.d);
      this.walkTo(sk, p.x, p.z, 'leave', true);
    }
    else this.walkTo(sk, BUS_STOP.x + rng.range(-6, 6), BUS_STOP.z + rng.range(-3, 3), 'leave', true);
  }

  /** Find the graph node this guest was heading to (the graph may have been rebuilt since). */
  private resolve(sk: Skier): GNode | undefined {
    const g = this.game.graph;
    switch (sk.thenKind) {
      case 'village': return g.baseFor(sk.thenLot);
      case 'liftBase': return g.baseOf(sk.thenLift);
      case 'liftTop': return g.topOf(sk.thenLift);
      default: return g.runNodeAt(sk.thenRun, sk.thenS);
    }
  }

  private remember(sk: Skier, node: GNode) {
    sk.thenKind = node.kind;
    sk.thenLot = node.lotId;
    sk.thenLift = node.liftId;
    sk.thenRun = node.runId;
    sk.thenS = node.s;
  }

  /** Through the gate and onto the load board: shuffle into place and look back for the chair. */
  private updateLoad(sk: Skier, dt: number) {
    const game = this.game;
    const lift = game.liftById(sk.liftId);
    if (!lift || !lift.open || lift.windHold) {
      this.detach(sk);
      this.strand(sk, null);
      return;
    }
    const k = Math.max(0, lift.loading.indexOf(sk.id));
    lift.loadSlot(k, lift.loading.length, tmpV);
    const dx = tmpV.x - sk.x, dz = tmpV.z - sk.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.1) {
      const stepLen = Math.min(d, 9 * dt);
      sk.x += (dx / d) * stepLen;
      sk.z += (dz / d) * stepLen;
      sk.y = game.surfaceAt(sk.x, sk.z);
    }
    sk.onFoot = false;
    sk.heading = Math.atan2(lift.dirX, lift.dirZ);
  }

  private updateQueue(sk: Skier, dt: number) {
    const game = this.game;
    const lift = game.liftById(sk.liftId);
    if (!lift || !lift.open || lift.windHold) {
      if (lift) {
        lift.leaveQueue(sk.id);
        if (lift.windHold) this.think(sk, `${lift.name} is shut for the wind`, -1);
      }
      this.strand(sk, null);
      return;
    }
    if (lift.broken && sk.waited > 6 && sk.waited - dt <= 6) this.think(sk, `${lift.name} has broken down`, -1);
    if (sk.qLane) {
      this.updateSideLane(sk, lift, dt);
      return;
    }
    const idx = Math.max(0, lift.queue.indexOf(sk.id));
    const target = lift.slotT(idx);
    sk.onFoot = false;
    if (target >= lift.mazeEnd) {
      // The maze is full: the tail of the line stands in the open beyond it.
      const lane = lift.queueSlot(idx, tmpV);
      sk.qT = target;
      sk.spilled = true;
      const dx = tmpV.x - sk.x, dz = tmpV.z - sk.z;
      const d = Math.hypot(dx, dz);
      if (d > 0.15) {
        const stepLen = Math.min(d, 6 * dt);
        sk.x += (dx / d) * stepLen;
        sk.z += (dz / d) * stepLen;
        if (d > 1) sk.heading = Math.atan2(dx, dz);
      } else sk.heading = Math.atan2(lift.dirX * lane, lift.dirZ * lane);
    } else {
      // Shuffle along the lanes towards their place, round the end of each fence rather than through it.
      // (Anyone who was standing in the overflow comes in through the turnstiles like everybody else.)
      if (sk.spilled) {
        sk.spilled = false;
        sk.qT = lift.mazeEntry;
      }
      if (sk.qT >= lift.mazeEntry - 0.01) {
        lift.mazePoint(lift.mazeEntry, idx % 2, tmpV);
        if (this.walkToMouth(sk, tmpV, dt)) return;
      }
      const before = sk.qT;
      sk.qT = Math.max(target, Math.min(sk.qT, lift.mazeEntry) - 9 * dt);
      if (!lift.type.surface && before > lift.scanLine && sk.qT <= lift.scanLine) {
        // Through the turnstile: the reader beeps and the paddle swings.
        lift.scan[idx % 2] = SCAN_OPEN;
        game.emit('gate', lift, 'scan');
      }
      const px = sk.x, pz = sk.z;
      const lane = lift.mazePoint(sk.qT, idx % 2, tmpV);
      // Ease sideways into the path so nobody snaps on to it.
      const ex = tmpV.x - sk.x, ez = tmpV.z - sk.z;
      const e = Math.hypot(ex, ez);
      const stepLen = Math.min(e, 11 * dt);
      if (e > 1e-4) {
        sk.x += (ex / e) * stepLen;
        sk.z += (ez / e) * stepLen;
      }
      const mx = sk.x - px, mz = sk.z - pz;
      if (mx * mx + mz * mz > 1e-5) sk.heading = Math.atan2(mx, mz);
      else if (sk.qT <= target + 0.01) sk.heading = Math.atan2(lift.dirX * lane, lift.dirZ * lane);
    }
    sk.y = game.surfaceAt(sk.x, sk.z);
    sk.waited += dt;
    if (sk.waited > 14) {
      this.joy(sk, -dt * 0.4);
      if (sk.waited > 22 && sk.waited - dt <= 22) this.think(sk, `The queue for ${lift.name} is far too long`, -1);
    }
  }

  /**
   * Somebody who has joined a lift queue from off to one side (out of a chalet door, say) walks
   * round to the mouth of their lane before going in, rather than through the fences. Returns
   * true while they are still on their way there.
   */
  private walkToMouth(sk: Skier, mouth: Vec2, dt: number): boolean {
    const dx = mouth.x - sk.x, dz = mouth.z - sk.z;
    const d = Math.hypot(dx, dz);
    if (d <= 1.5) return false;
    const stepLen = Math.min(d, 9 * dt);
    sk.x += (dx / d) * stepLen;
    sk.z += (dz / d) * stepLen;
    sk.y = this.game.surfaceAt(sk.x, sk.z);
    sk.heading = Math.atan2(dx, dz);
    sk.onFoot = false;
    sk.waited += dt;
    return true;
  }

  /** Shuffling up the singles or the ski school lane: single file, straight to the front. */
  private updateSideLane(sk: Skier, lift: Lift, dt: number) {
    const game = this.game;
    const idx = Math.max(0, lift.laneQueue(sk.qLane).indexOf(sk.id));
    const target = idx * SIDE_LANE_GAP;
    sk.onFoot = false;
    if (sk.qT >= lift.sideEntry - 0.01 && this.walkToMouth(sk, lift.sidePoint(sk.qLane, lift.sideEntry, tmpV), dt)) return;
    sk.qT = Math.max(target, Math.min(sk.qT, lift.sideEntry) - 9 * dt);
    lift.sidePoint(sk.qLane, sk.qT, tmpV);
    const px = sk.x, pz = sk.z;
    const ex = tmpV.x - sk.x, ez = tmpV.z - sk.z;
    const e = Math.hypot(ex, ez);
    const stepLen = Math.min(e, 11 * dt);
    if (e > 1e-4) {
      sk.x += (ex / e) * stepLen;
      sk.z += (ez / e) * stepLen;
    }
    const mx = sk.x - px, mz = sk.z - pz;
    if (mx * mx + mz * mz > 1e-5) sk.heading = Math.atan2(mx, mz);
    else sk.heading = Math.atan2(lift.dirX, lift.dirZ);
    sk.y = game.surfaceAt(sk.x, sk.z);
    sk.waited += dt;
    // A short lane is the whole point: people in it only mind when it stops moving altogether.
    if (sk.waited > 22) this.joy(sk, -dt * 0.3);
  }

  /**
   * Which lane of a lift's queue a guest joins. Anyone who has had a lesson goes with the class; the
   * people skiing alone (one guest in three) take the singles lane when the maze has a queue in it.
   */
  private pickLane(sk: Skier, lift: Lift): QueueLane {
    if (!lift.sideLanes) return 0;
    if (sk.lessoned && lift.school.length < SIDE_LANE_ROOM) return SCHOOL;
    if (sk.id % 3 === 0 && lift.singles.length < SIDE_LANE_ROOM && lift.queue.length >= lift.seats) return SINGLES;
    return 0;
  }

  private updateSki(sk: Skier, dt: number) {
    const game = this.game;
    const run = game.runById(sk.runId);
    if (!run) {
      sk.runId = -1;
      this.strand(sk, null);
      return;
    }
    run.at(sk.s, tmpSample);
    const over = run.rating - sk.skill;
    // How far beyond what this guest can comfortably ski the run is right now (negative: well within it).
    const margin = this.margin(sk, run);
    let target = BASE_SPEED[sk.skill] * clamp(0.55 + tmpSample.slope / 24, 0.42, 1.5);
    if (over > 0) target *= 0.62;
    if (sk.boarder) target *= 0.94;
    const bumpy = bumpMode(run.bumpiness);
    target *= 1 - bumpy * BUMP_SLOW[sk.skill]; // moguls slow everyone down, beginners most
    // "SLOW": a green run is about to cross. Everybody eases off, the quick ones most.
    if (run.slowZones.length && run.slowAt(sk.s)) target = Math.min(target, SLOW_ZONE_SPEED + Math.max(0, target - SLOW_ZONE_SPEED) * 0.2);

    // Look ahead: steer around anyone close in front, and ease off rather than run into them.
    sk.bias += (sk.lane - sk.bias) * Math.min(1, dt * 0.2);
    const mates = this.onRun.get(run.id);
    if (mates && mates.length > 1) {
      for (const o of mates) {
        const ahead = o.s - sk.s;
        if (o === sk || ahead <= 0 || ahead > 11) continue;
        const side = o.off - sk.off;
        if (Math.abs(side) > 3.4) continue;
        sk.bias = clamp(sk.bias - (side >= 0 ? 1 : -1) * dt * 0.55, -0.72, 0.72);
        if (ahead < 4.5) target *= 0.72;
        if (ahead < 1.5 && Math.abs(side) < 1.1 && o.state === St.Ski && sk.v - o.v > 4.5 && game.rng.next() < dt * 1.2 * crashRate(margin)) {
          // Too fast, too close: both go down, and the harder the hit the likelier somebody is hurt.
          const hurt = crashInjury(sk.v - o.v);
          this.think(o, `Someone crashed into me on ${run.name}`, -1);
          this.think(sk, margin > 0.3 ? `I couldn't stop on ${run.name} and hit someone` : `It's so crowded on ${run.name} that I hit someone`, -1);
          for (const who of [sk, o]) {
            this.fall(who, run, hurt, 'collision');
            // A proper yard sale: bindings release, and one or both skis end up down the hill.
            this.shed(who, 0.75);
          }
          return;
        }
      }
    }
    // A snowcat working this run is hard to miss: give it room and take it slowly past.
    for (const cat of game.groomers.cats) {
      if (cat.state !== 'groom' || cat.runId !== run.id) continue;
      const ahead = cat.s - sk.s;
      if (ahead < -2 || ahead > 22) continue;
      const side = run.laneOffset(cat.lane) - sk.off;
      if (Math.abs(side) > 7) continue;
      sk.bias = clamp(sk.bias - (side >= 0 ? 1 : -1) * dt * 1.4, -0.9, 0.9);
      target *= 0.6;
    }
    sk.v += (target - sk.v) * Math.min(1, dt * 1.4);
    const ds = sk.v * dt;
    sk.s += ds;
    sk.skiedOnRun += ds;
    // New snow on a steep pitch that nobody has made safe: every skier across the top of it is a roll of the dice.
    if (run.load > 0) game.avalanches.skierOn(run, sk, sk.s - ds);
    sk.phase += (ds * TAU) / WAVELENGTH[sk.skill];
    if (over > 0) sk.energy = Math.max(0, sk.energy - dt * over * 0.3);
    if (bumpy > 0) sk.energy = Math.max(0, sk.energy - dt * bumpy * BUMP_TIRE[sk.skill]);
    // Every turn scrapes a little snow off the run (faster where the cover is thin) and drops it
    // on the bump below; fresh snow piles up quicker.
    const soft = 1 + 0.5 * Math.min(1, game.weather.fresh / 10);
    if (run.wear(ds, run.depth < THIN_COVER ? 1.6 : 1, sk.s, sk.off, soft)) game.runWentRough(run);

    // Anyone skiing beyond their ability falls sooner or later; moguls trip up the rest now and then.
    const choppy = bumpy * BUMP_FALL[sk.skill] * 0.35;
    if (game.rng.next() < dt * (fallRate(margin) + choppy)) {
      this.fall(sk, run, injuryChance(margin, run.thinness), this.blame(sk, run, margin));
      if (sk.state === St.Fallen) this.think(sk, `I wiped out on ${run.name}`, -1);
      return;
    }
    this.ridePark(sk, run, ds);

    if (sk.s >= sk.targetS) {
      const node = game.graph.runNodeAt(run.id, sk.s);
      if (node && node.s > sk.s + 4) {
        sk.targetS = node.s; // the junction we were aiming for is gone; carry on
      } else if (node) {
        sk.s = node.s;
        this.place(sk, run, dt);
        this.arriveAt(sk, node);
        return;
      } else if (sk.s < run.length - 1) {
        sk.targetS = run.length; // the run has just closed: ski it out to the bottom
      } else {
        this.strand(sk, null);
        return;
      }
    }
    this.place(sk, run, dt);
  }

  /** Grades by which a run, as it skis right now, is beyond what this guest is comfortable on. */
  margin(sk: Skier, run: Run): number {
    return this.game.challenge(run) - (sk.ability + COMFORT);
  }

  /**
   * Why somebody out of their depth is out of their depth. If the run as built is simply too steep
   * for them, that is the terrain; otherwise it is whatever has made it ski harder than it should:
   * the state of the snow (the resort's doing), the weather, or the crowd.
   */
  private blame(sk: Skier, run: Run, margin: number): InjuryCause {
    // A glade is left as nature made it: whatever state its snow is in, nobody neglected it.
    const surface = run.groomable ? run.neglect : 0, weather = this.game.weatherGrades;
    const crowd = run.hazards().crowd;
    if (margin - surface - weather - crowd > 0.15) return 'terrain';
    if (surface >= weather && surface >= crowd && surface > 0.1) return 'conditions';
    if (weather >= crowd && weather > 0) return 'weather';
    return crowd > 0 ? 'collision' : 'terrain';
  }

  /** Knock a guest over. Sometimes they are hurt and need ski patrol. */
  private fall(sk: Skier, run: Run, injuryChance: number, cause: InjuryCause) {
    sk.air = -1;
    sk.fellOnRun = true;
    run.fallsToday++;
    this.joy(sk, -4);
    if (this.game.rng.chance(injuryChance)) {
      sk.state = St.Hurt;
      const h = run.hazards();
      this.think(sk, cause === 'lift' ? `I came off the lift on to ${run.name} and I'm hurt`
        : cause === 'collision' ? `I was hurt in a collision on ${run.name}`
        : cause === 'conditions' ? (h.thin > h.moguls && h.thin > h.ice ? `I hit a rock on ${run.name} and hurt myself` : h.moguls >= h.ice ? `The moguls on ${run.name} threw me and I'm hurt` : `${run.name} is sheet ice. I've hurt myself`)
          : cause === 'terrain' ? `${run.name} was beyond me, and now I'm hurt`
            : `I've hurt myself on ${run.name}`, -1);
      this.game.injured(run, cause);
      this.game.patrol.report(sk, run.id);
      return;
    }
    sk.state = St.Fallen;
    sk.timer = 2.6;
  }

  /**
   * Somebody who has just gone down loses a ski or two (a snowboard stays strapped on). Getting
   * up takes longer for every one that has to be fetched.
   */
  private shed(sk: Skier, chance: number) {
    if (sk.boarder || !this.game.rng.chance(chance)) return;
    sk.lostSkis = this.game.rng.chance(0.45) ? 2 : 1;
    if (sk.state === St.Fallen) sk.timer += 1.4 * sk.lostSkis;
  }

  /**
   * People in the way of a vehicle at (x, z) heading `heading` and `half` wide. Fills `out` with how
   * much of its speed it can keep (`slow`, 1 when the way is clear), how far to swing sideways to go
   * round them (`swing`, positive to its left-hand normal (-fz, fx)), and whoever it is touching.
   */
  inTheWay(x: number, z: number, heading: number, half: number, out: { slow: number; swing: number; touching: Skier[] }) {
    const fx = Math.sin(heading), fz = Math.cos(heading);
    out.slow = 1;
    out.swing = 0;
    out.touching.length = 0;
    const wide = half + 2.6;
    for (const sk of this.pool) {
      if (!sk.alive || sk.hidden) continue;
      if (sk.state === St.Ride || sk.state === St.Inside || sk.state === St.Sleep || sk.state === St.Load) continue;
      const dx = sk.x - x, dz = sk.z - z;
      if (dx > 20 || dx < -20 || dz > 20 || dz < -20) continue;
      const along = dx * fx + dz * fz, lat = -dx * fz + dz * fx;
      if (dx * dx + dz * dz < half * half) out.touching.push(sk);
      if (along < -1 || along > 18 || Math.abs(lat) > wide) continue;
      // Swing out to the side they are not on, harder the nearer they are.
      const near = 1 - Math.max(0, along) / 18;
      out.swing += (lat >= 0 ? -1 : 1) * (wide - Math.abs(lat)) * near;
      // And ease off to a crawl when they are right under the front of it.
      if (along < 7 && Math.abs(lat) < half + 1) out.slow = Math.min(out.slow, Math.max(0.15, along / 7));
    }
    out.swing = clamp(out.swing, -wide * 1.5, wide * 1.5);
  }

  /**
   * A snowcat or a snowmobile has clipped a guest. On a run that is an injury and a call for ski
   * patrol; anywhere else they jump clear and tell everyone about it.
   */
  hitBy(sk: Skier, what: string): boolean {
    const game = this.game;
    const run = sk.runId >= 0 ? game.runById(sk.runId) : undefined;
    if (!run || (sk.state !== St.Ski && sk.state !== St.Fallen && sk.state !== St.Stuck)) {
      this.joy(sk, -10);
      this.think(sk, `A ${what} nearly ran me over`, -1);
      return false;
    }
    sk.air = -1;
    sk.v = 0;
    sk.state = St.Hurt;
    if (!sk.boarder) sk.lostSkis = 2;
    this.joy(sk, -22);
    this.think(sk, `A ${what} hit me on ${run.name}`, -1);
    run.fallsToday++;
    game.injured(run, 'vehicle');
    game.patrol.report(sk, run.id);
    game.toast(`A ${what} has hit ${sk.name} on ${run.name}. Ski patrol is on the way.`, 'bad', { x: sk.x, z: sk.z });
    return true;
  }

  /** It got close enough to touch, and no closer. */
  nearMiss(sk: Skier, what: string) {
    this.joy(sk, -5);
    this.think(sk, `A ${what} only just missed me`, -1);
  }

  /** A guest has got better: maybe enough to move up a level. */
  private improve(sk: Skier, grades: number) {
    if (grades <= 0 || sk.ability >= 3.99) return;
    const before = sk.skill;
    sk.ability = Math.min(3.99, sk.ability + grades);
    sk.learned += grades;
    sk.skill = Math.min(3, Math.floor(sk.ability));
    if (sk.skill > before) {
      this.joy(sk, 5);
      this.think(sk, ["", "I'm ready for the blue runs!", "I think I can handle a black run now", "Nothing on this mountain scares me any more"][sk.skill], 1);
    }
  }

  /**
   * The lifts have shut and this guest is not getting down on their own: lost, spent, or sitting by
   * a broken binding. They wait where they are for ski patrol's sweep.
   */
  strandOut(sk: Skier) {
    const run = this.game.runById(sk.runId);
    sk.state = St.Stuck;
    sk.v = 0;
    sk.air = -1;
    sk.lean = 0;
    sk.mode = 'home';
    this.joy(sk, -6);
    this.think(sk, this.game.rng.pick([
      `I'm stuck on ${run?.name ?? 'the hill'} and the lifts have stopped`,
      `My binding has broken on ${run?.name ?? 'the hill'} and it is getting dark`,
      `I've lost the way down ${run?.name ?? 'the hill'}. Is anyone coming?`,
    ]), -1);
  }

  /** The sweep has found them: back on their feet and away down the hill. */
  sweptUp(sk: Skier) {
    if (sk.state !== St.Stuck) return;
    sk.state = St.Ski;
    sk.v = 3;
    sk.mode = 'home';
    this.joy(sk, 8);
    this.think(sk, 'Ski patrol swept me up at closing. Thank goodness for them', 1);
  }

  /**
   * Off a surface lift that is too steep to ride: on to the run beside it if there is one (where
   * they may well be hurt), otherwise a long slide back to wherever the hill lets them stop.
   */
  private tumble(sk: Skier, lift: Lift, c: Carrier) {
    const game = this.game;
    const ri = c.riders.indexOf(sk.id);
    if (ri >= 0) c.riders.splice(ri, 1);
    sk.liftId = -1;
    sk.hidden = false;
    sk.stuck = 0;
    lift.tumblesToday++;
    this.joy(sk, -8);
    this.think(sk, `I fell off ${lift.name}. It is far too steep to ride`, -1);
    let run: Run | undefined, bs = 0, bd = Infinity;
    for (const r of game.runs) {
      if (r.out || !game.graph.nodesOfRun(r.id)) continue;
      const near = r.nearest(sk.x, sk.z);
      if (near.dist < r.width * 0.5 + 20 && near.dist < bd) {
        bd = near.dist;
        bs = near.s;
        run = r;
      }
    }
    if (!run) {
      sk.state = St.Walk;
      this.strand(sk, null);
      return;
    }
    run.at(bs, tmp);
    const half = run.width * 0.5;
    this.putOnRun(sk, run, bs, clamp((sk.x - tmp.x) * -tmp.tz + (sk.z - tmp.z) * tmp.tx, -half, half));
    this.fall(sk, run, tumbleInjury(lift.steep), 'lift');
  }

  /** Stand (or lie) a guest on a run part-way down it, heading for the next junction below. */
  private putOnRun(sk: Skier, run: Run, s: number, off: number) {
    if (sk.runId !== run.id) {
      this.finishRun(sk);
      sk.runId = run.id;
      sk.skiedOnRun = 0;
      sk.fellOnRun = false;
      run.skiers++;
      sk.phase = 0;
    }
    sk.s = s;
    sk.off = off;
    sk.v = 0;
    sk.air = -1;
    sk.lean = 0;
    const next = this.game.graph.runNodeAt(run.id, s + 2);
    sk.targetS = next && next.s > s ? next.s : run.length;
    run.at(s, tmp);
    sk.x = tmp.x - tmp.tz * off;
    sk.z = tmp.z + tmp.tx * off;
    sk.y = this.game.terrain.heightAt(sk.x, sk.z);
    sk.heading = Math.atan2(tmp.tx, tmp.tz);
  }

  /** An avalanche has gone over them, `s` down `run`. They stay there until ski patrol digs them out. */
  bury(sk: Skier, run: Run, s: number, off: number) {
    const game = this.game;
    const wasHurt = sk.state === St.Hurt;
    if (sk.state === St.Ride) {
      const lift = game.liftById(sk.liftId);
      if (lift) for (const c of lift.carriers) {
        const ri = c.riders.indexOf(sk.id);
        if (ri >= 0) c.riders.splice(ri, 1);
      }
      sk.liftId = -1;
      sk.hidden = false;
    }
    this.putOnRun(sk, run, s, off);
    sk.buried = true;
    sk.state = St.Hurt;
    this.joy(sk, -18);
    this.think(sk, `An avalanche on ${run.name} buried me`, -1);
    // Somebody already lying hurt has a patroller coming; everyone else needs one now.
    if (!wasHurt) {
      game.injured(run, 'avalanche');
      game.patrol.report(sk, run.id);
    }
  }

  /**
   * Nobody came at all. They are found in the end, but what the mountain remembers is a snowman
   * in their hat and scarf, standing where they were left.
   */
  freeze(sk: Skier) {
    const game = this.game;
    game.addSnowman({ x: sk.x, z: sk.z, hat: sk.hat, jacket: sk.jacket, name: sk.name, day: game.day });
    this.joy(sk, -30);
    game.ratingEma = Math.max(0, game.ratingEma - 1.2);
    sk.buried = false;
    sk.inSled = false;
    sk.lostSkis = 0;
    this.remove(sk);
  }

  /** Nobody came: the casualty gets up and heads home, and tells everyone about it. */
  limpAway(sk: Skier, run: Run | null) {
    this.joy(sk, -28);
    this.think(sk, sk.buried ? `I was buried on ${run?.name ?? 'the hill'} and had to dig myself out` : run ? `I was hurt on ${run.name} and nobody came to help` : 'I was hurt and nobody came to help', -1);
    sk.buried = false;
    this.game.ratingEma = Math.max(0, this.game.ratingEma - 1.2);
    sk.mode = 'home';
    sk.state = St.Ski;
    sk.v = 2;
    if (!run) this.strand(sk, null);
  }

  /** Ski patrol has brought a casualty down: they leave for the clinic. */
  rescued(sk: Skier, run: Run, waited: number) {
    if (waited < 45) {
      this.joy(sk, 6);
      this.think(sk, 'Ski patrol got to me in no time', 1);
    } else {
      this.joy(sk, -10);
      this.think(sk, `I lay on ${run.name} for ages before patrol came`, -1);
    }
    this.remove(sk);
  }

  /** Terrain park behaviour: line up for the next feature, then jump it or slide it. */
  private ridePark(sk: Skier, run: Run, ds: number) {
    sk.rise = 0;
    if (!run.park) {
      sk.air = -1;
      return;
    }
    const half = run.width * 0.5 - 2.2;
    for (const f of run.features) {
      const d = sk.s - f.s;
      if (d < -26 || d > FEATURE_LENGTH) continue;
      if (!sk.parkRat) {
        // Everyone else gives the feature a wide berth.
        if (d > -14) sk.bias = clamp(sk.bias + (f.off > 0 ? -1 : 1) * 0.06 * ds, -0.72, 0.72);
        sk.air = -1;
        return;
      }
      if (d < 0) {
        // Approach: straighten up and aim at it.
        sk.bias += (f.off / half - sk.bias) * Math.min(1, ds * 0.16);
        sk.phase += (Math.round(sk.phase / Math.PI) * Math.PI - sk.phase) * Math.min(1, ds * 0.2);
        sk.air = -1;
        // Up the take-off, which is shaped on the slope.
        if (f.kind === 'kicker' && Math.abs(sk.off - f.off) < KICKER_HALF) sk.rise = kickerProfile(d);
        return;
      }
      if (sk.air < 0) {
        // Take-off: the less skilled sometimes get it wrong.
        sk.airKind = f.kind;
        if (this.game.rng.chance(sk.skill === 0 ? 0.12 : sk.skill === 1 ? 0.05 : 0.015)) {
          this.fall(sk, run, 0.12, 'park');
          if (sk.state === St.Fallen) this.think(sk, `I bailed on a ${f.kind === 'kicker' ? 'jump' : 'rail'} in ${run.name}`, -1);
          return;
        }
      }
      sk.air = d / FEATURE_LENGTH;
      return;
    }
    sk.air = -1;
  }

  /** Position a skiing guest: centreline plus a carved sideways offset. */
  private place(sk: Skier, run: import('./runs').Run, dt: number) {
    run.at(Math.min(sk.s, run.length), tmpSample);
    const half = run.width * 0.5 - 2.2;
    let off = clamp(sk.bias + AMPLITUDE[sk.skill] * Math.sin(sk.phase), -0.95, 0.95) * half;
    const bumpy = bumpMode(run.bumpiness);
    let lean = Math.cos(sk.phase) * 0.38;
    if (bumpy > 0) {
      // In a mogul field the bumps choose the line.
      let line: number;
      if (sk.skill === 0) {
        // Beginners: long, slow traverses across the field, side-slipping in between.
        line = clamp(sk.bias + 0.85 * Math.sin(sk.phase * 0.45), -0.95, 0.95) * half;
      } else {
        // Intermediates turn on the tops to check their speed; good skiers zip down the troughs.
        const tops = sk.skill === 1;
        const f = run.moguls;
        line = clamp(f.lineAt(sk.s, f.laneNear(sk.bias * half, tops), tops), -half, half);
        lean = lean + (Math.sin(Math.PI * f.rowPhase(sk.s)) * 0.38 - lean) * bumpy;
      }
      off += (line - off) * bumpy;
      // Ease across rather than jump when they pick a different line.
      off = sk.off + (off - sk.off) * Math.min(1, dt * 6);
    }
    if (run.obstacles.length) {
      // A lift tower or a terminal on the piste: round it, on whichever side they are already on.
      const berth = run.obstacles.reduce((m, o) => Math.max(m, o.r), 0) + 3;
      off = sk.off + (clamp(run.dodge(Math.min(sk.s, run.length), off, sk.off), -half - berth, half + berth) - sk.off) * Math.min(1, dt * 8);
    }
    if (run.trees.length) {
      // In a glade: swing round any tree in the line, passing it on whichever side they are already on.
      const s = Math.min(sk.s, run.length);
      off = sk.off + (clamp(run.dodgeTrees(s, off, sk.off), -half - 2, half + 2) - sk.off) * Math.min(1, dt * 10);
    }
    const nx = -tmpSample.tz, nz = tmpSample.tx;
    const x = tmpSample.x + nx * off, z = tmpSample.z + nz * off;
    const dx = x - sk.x, dz = z - sk.z;
    if (dx * dx + dz * dz > 1e-5) {
      const h = Math.atan2(dx, dz);
      let dh = h - sk.heading;
      while (dh > Math.PI) dh -= TAU;
      while (dh < -Math.PI) dh += TAU;
      sk.heading += dh * Math.min(1, dt * 12);
    }
    sk.lean = lean;
    sk.off = off;
    sk.x = x;
    sk.z = z;
    // Over the moguls: up the faces and down into the troughs, exactly where the bumps are.
    const bumps = run.moguls.heightAt(Math.min(sk.s, run.length), off);
    // In a park: a parabola off a kicker, or a short hop onto a rail or box.
    // (They leave the lip at its height and come down to the snow at the far end.)
    const lift = sk.air < 0 ? sk.rise : sk.airKind === 'kicker' ? 3.4 * 4 * sk.air * (1 - sk.air) + KICKER_HEIGHT * (1 - sk.air) : 1.9;
    if (sk.air >= 0) sk.lean = 0;
    sk.y = this.game.terrain.heightAt(x, z) + bumps + lift;
  }

  // ---------------------------------------------------------------- decisions

  /** A guest has reached a junction: update what they want, then pick where to go next. */
  arriveAt(sk: Skier, node: GNode) {
    const game = this.game, g = game.graph, tol = sk.skill;
    this.remember(sk, node);
    sk.strandedAt = -1;

    // Before first chair the resort is not "closing": it has yet to open.
    const early = game.hour < game.openHour && game.hour > 4;
    if (sk.mode !== 'home') {
      if (game.closing && !early) {
        sk.mode = 'home';
      } else if (sk.energy < 12) {
        sk.mode = 'home';
        this.think(sk, sk.happiness > 60 ? "My legs are done. What a day!" : "I'm worn out, time to go", sk.happiness > 60 ? 1 : 0);
      } else if (sk.happiness < 14) {
        sk.mode = 'home';
        // Nobody stays another night at a place they have come to hate.
        sk.nights = 0;
        this.think(sk, "I've had enough of this place", -1);
      } else if (sk.bladder > Math.max(sk.looAt, 88) && g.loo[tol][node.id] < Infinity) {
        // Bursting beats lunch.
        sk.mode = 'loo';
      } else if (sk.hunger > 66 && g.food[tol][node.id] < Infinity) {
        sk.mode = 'food';
      } else if (sk.bladder > sk.looAt && g.loo[tol][node.id] < Infinity) {
        sk.mode = 'loo';
      } else if (sk.mode === 'food' || sk.mode === 'loo') {
        sk.mode = 'free';
      }
    }

    if (early && sk.mode !== 'home') {
      // Up with the lark: stand about by the snow until the lifts start turning.
      this.walkTo(sk, node.x + game.rng.range(-10, 10), node.z + game.rng.range(-8, 8), 'node', true, 2.5);
      return;
    }
    // Staying tonight: turn in as soon as the room is a short walk away, or from the bottom of the hill.
    if (sk.mode === 'home' && sk.nights > 0 && (node.kind === 'village' || node.stays.includes(sk.hotelId)) && this.goToBed(sk)) return;
    if (node.kind === 'village' && sk.mode === 'home') {
      this.finishRun(sk);
      this.leaveFrom(sk, node);
      return;
    }

    // Pop into a lodge, hut or lookout next to this junction.
    if (sk.mode !== 'home' && node.amenities.length) {
      let pick = -1, full = '', forLoo = false;
      for (const id of node.amenities) {
        const b = game.buildingById(id);
        if (!b || !b.serving) continue;
        if (b.type.toilet && (sk.mode === 'loo' || !b.type.food)) {
          if (sk.mode !== 'loo') continue;
          if (b.looFee > TOILET_FAIR && sk.bladder < 93) {
            // The classic: they would rather hold it.
            this.think(sk, `I'm not paying $${b.looFee} to use the toilet!`, -1);
            this.joy(sk, -2);
            sk.looAt = 93;
            sk.mode = 'free';
            continue;
          }
          if (b.occupants < b.capacity) {
            pick = id;
            forLoo = true;
            break;
          }
          full = b.name;
        } else if (b.type.food) {
          if (sk.mode !== 'food') continue;
          if (b.occupants < b.capacity) {
            pick = id;
            break;
          }
          full = b.name;
        } else if (!sk.seen.has(id)) {
          sk.seen.add(id); // decide once per lookout
          if (pick < 0 && game.rng.chance(0.55)) pick = id;
        }
      }
      if (pick < 0 && full && (sk.mode === 'food' || sk.mode === 'loo')) this.tooFull(sk, full);
      if (pick >= 0) {
        const b = game.buildingById(pick)!;
        this.finishRun(sk);
        sk.buildingId = pick;
        sk.forLoo = forLoo;
        b.door(tmpV);
        this.walkTo(sk, tmpV.x + game.rng.range(-2, 2), tmpV.z + game.rng.range(-2, 2), 'enter', true);
        return;
      }
    }

    const edge = this.choose(sk, node);
    if (!edge) {
      if (node.kind === 'village' && sk.mode !== 'home' && game.hour < game.openHour + 1.2 && game.viable) {
        // Early birds mill about until the lifts start turning.
        this.walkTo(sk, node.x + game.rng.range(-18, 18), node.z + game.rng.range(-14, 14), 'node', true);
        sk.thenKind = 'village';
        sk.thenLot = node.lotId;
        return;
      }
      if (node.kind === 'village') {
        this.think(sk, "There's nothing here I can ski", -1);
        this.joy(sk, -20);
        this.leaveFrom(sk, node);
        return;
      }
      this.strand(sk, node);
      return;
    }
    this.follow(sk, node, edge);
  }

  private choose(sk: Skier, node: GNode): GEdge | null {
    const game = this.game, g = game.graph, tol = sk.skill;
    const edges = node.out;
    if (!edges.length) return null;

    if (sk.mode === 'home' || sk.mode === 'food' || sk.mode === 'loo') {
      let fields = sk.mode === 'home' ? g.home : sk.mode === 'loo' ? g.loo : g.food;
      if (sk.mode === 'home' && sk.nights > 0) {
        // Home tonight is the hotel, if there is a way to ski or ride to it; otherwise the bottom, and walk.
        const bed = g.bedField(sk.hotelId, tol);
        if (bed && bed[node.id] < Infinity) fields = [bed, bed, bed, bed];
      }
      let useTol = tol;
      if (fields[tol][node.id] === Infinity) {
        if (sk.mode !== 'home') {
          sk.mode = 'free';
        } else {
          useTol = 3;
          if (fields[3][node.id] === Infinity) return null;
        }
      }
      if (sk.mode !== 'free') {
        let best: GEdge | null = null, bc = Infinity;
        for (const e of edges) {
          if (e.diff > useTol) continue;
          let c = e.cost + fields[useTol][e.to];
          if (e.kind === 'walk') {
            const n = g.nodes[e.to];
            if (n.kind === 'liftBase') c += game.liftById(n.liftId)?.estWait ?? 0;
          }
          if (c < bc) {
            bc = c;
            best = e;
          }
        }
        return best;
      }
    }

    // Free skiing: weigh every option by how well it suits this guest.
    const safe = g.homeSafe[tol];
    let total = 0;
    const weights: number[] = [];
    for (const e of edges) {
      const to = g.nodes[e.to];
      let w = 0;
      if (e.kind === 'lift') {
        if (g.home[tol][to.id] < Infinity) w = 1;
      } else if (to.kind === 'liftBase') {
        // Worth riding only if there is still a way home from the top once any last chairs have gone.
        const lift = game.liftById(to.liftId);
        const appeal = g.liftAppeal.get(to.liftId);
        const top = g.topOf(to.liftId);
        if (lift && lift.accepting && appeal && top && safe[top.id] < Infinity) w = (1.3 * appeal[sk.skill]) / (1 + (lift.estWait / 20) ** 2);
      } else if (safe[to.id] < Infinity && !e.dark) {
        if (e.kind === 'ski') {
          w = PREF[sk.skill][e.diff] * (sk.runId === e.runId ? 4 : 1) * this.parkPull(sk, e.runId) * this.bumpPull(sk, e.runId) * this.suitPull(sk, e.runId);
          if (!sk.runsSkied.has(e.runId)) w *= 1.5;
        } else if (to.kind === 'run') {
          const next = to.out.find((o) => o.kind === 'ski');
          if (next && !next.dark && safe[next.to] < Infinity) {
            w = PREF[sk.skill][next.diff] * 0.85 * this.parkPull(sk, next.runId) * this.bumpPull(sk, next.runId) * this.suitPull(sk, next.runId);
            const times = sk.runsSkied.get(next.runId) ?? 0;
            w *= times === 0 ? 1.6 : Math.max(0.45, 1 - times * 0.12);
          }
        } else if (to.kind === 'village') {
          w = 0.015;
        }
      }
      weights.push(w);
      total += w;
    }
    if (total <= 0 && (game.dark || game.runs.some((r) => r.closingSoon))) {
      // It is getting dark and nothing lit is left to ski: call it a day.
      sk.mode = 'home';
      return this.choose(sk, node);
    }
    if (total <= 0) {
      // Nothing suitable: get down by whatever means, however scary.
      let best: GEdge | null = null, bc = Infinity;
      for (const e of edges) {
        const c = e.cost + g.home[3][e.to];
        if (c < bc) {
          bc = c;
          best = e;
        }
      }
      if (best && best.kind === 'ski' && best.diff > tol && sk.runId !== best.runId) {
        this.think(sk, 'The only way down is too hard for me', -1);
        this.joy(sk, -5);
      }
      return best;
    }
    let roll = game.rng.next() * total;
    for (let i = 0; i < edges.length; i++) {
      roll -= weights[i];
      if (roll <= 0) return edges[i];
    }
    return edges[edges.length - 1];
  }

  /** Park rats seek out terrain parks; everyone else would rather avoid them. */
  /** Good skiers seek out a mogul field; everyone else would rather not. */
  private bumpPull(sk: Skier, runId: number): number {
    const run = this.game.runById(runId);
    const m = run ? bumpMode(run.bumpiness) : 0;
    return m ? 1 + m * [-0.7, -0.45, 0.3, 0.9][sk.skill] : 1;
  }

  /**
   * The trail map says what grade a run is, not what state it is in. Guests find that out by
   * skiing it, and one frightening descent is enough to put them off for the day.
   */
  private suitPull(sk: Skier, runId: number): number {
    return sk.wary.has(runId) ? 0.15 : 1;
  }

  private parkPull(sk: Skier, runId: number): number {
    const run = this.game.runById(runId);
    if (!run || !run.park) return 1;
    return sk.parkRat ? 1.9 : 0.45;
  }

  private follow(sk: Skier, node: GNode, edge: GEdge) {
    const game = this.game, g = game.graph;
    const to = g.nodes[edge.to];
    if (edge.kind === 'ski') {
      const run = game.runById(edge.runId);
      if (!run) return this.strand(sk, node);
      if (sk.runId !== run.id) {
        this.finishRun(sk);
        sk.runId = run.id;
        sk.skiedOnRun = 0;
        sk.fellOnRun = false;
        run.skiers++;
        sk.phase = 0;
        sk.v = Math.max(sk.v, 3);
      }
      sk.s = node.s;
      sk.targetS = to.s;
      sk.state = St.Ski;
      return;
    }
    this.finishRun(sk);
    if (edge.kind === 'lift') {
      const lift = game.liftById(edge.liftId);
      if (!lift || !lift.accepting) return this.strand(sk, node);
      sk.qLane = this.pickLane(sk, lift);
      lift.laneQueue(sk.qLane).push(sk.id);
      sk.liftId = lift.id;
      sk.waited = 0;
      // They come in through the turnstiles and walk the lanes to the back of the line
      // (or straight up the singles or the ski school lane).
      sk.qT = sk.qLane ? lift.sideEntry : lift.mazeEntry;
      sk.spilled = false;
      sk.state = St.Queue;
      return;
    }
    // A short walk or glide to the next thing.
    this.remember(sk, to);
    let tx = to.x, tz = to.z;
    if (to.kind === 'liftBase') {
      const lift = game.liftById(to.liftId);
      if (lift) {
        // Head for the mouth of the queue maze, or the tail of the line if it has spilled out of it.
        const col = game.rng.next() < 0.5 ? 0 : 1;
        const lane = this.pickLane(sk, lift);
        if (lane) lift.sidePoint(lane, lift.sideEntry, tmpV);
        else if (lift.slotT(lift.queue.length) >= lift.mazeEnd) lift.queueSlot(lift.queue.length, tmpV);
        else lift.mazePoint(lift.mazeEntry, col, tmpV);
        tx = tmpV.x;
        tz = tmpV.z;
      }
    } else if (to.kind === 'village') {
      tx += game.rng.range(-12, 12);
      tz += game.rng.range(-8, 12);
    } else if (to.kind === 'run') {
      // Aim for this guest's own line on the run so they don't snap sideways when they set off.
      const run = game.runById(to.runId);
      if (run) {
        run.at(to.s, tmpSample);
        const off = sk.bias * (run.width * 0.5 - 2.2);
        tx += -tmpSample.tz * off;
        tz += tmpSample.tx * off;
      }
    }
    // Around the village plaza guests are on foot; between a run and a lift they stay on their skis.
    this.walkTo(sk, tx, tz, 'node', node.kind === 'village' || to.kind === 'village');
  }

  /** Called when a guest leaves a run: was it fun? */
  private finishRun(sk: Skier) {
    if (sk.runId < 0) return;
    const game = this.game;
    const run = game.runById(sk.runId);
    sk.runId = -1;
    sk.lean = 0;
    if (!run) return;
    run.skiers = Math.max(0, run.skiers - 1);
    if (sk.skiedOnRun < Math.min(90, run.length * 0.5)) return;
    const times = sk.runsSkied.get(run.id) ?? 0;
    sk.runsSkied.set(run.id, times + 1);
    sk.runCount++;
    run.visitsToday++;
    run.visitsTotal++;
    const fresh = Math.max(0.35, 1 - times * 0.14);
    // Every descent is practice: a clean one near the edge of their comfort teaches the most.
    const margin = this.margin(sk, run);
    this.improve(sk, practiceGain(margin) * (sk.fellOnRun ? 0.3 : 1));
    if (margin > 0.3 || (sk.fellOnRun && margin > 0)) sk.wary.add(run.id);
    const gap = sk.skill - run.rating;
    if (gap === 0) {
      this.joy(sk, 5 * fresh);
      if (times === 0) this.think(sk, `${run.name} was brilliant!`, 1);
    } else if (gap === 1) {
      this.joy(sk, 2.6 * fresh);
      if (times === 0 && game.rng.chance(0.4)) this.think(sk, `${run.name} was a nice cruise`, 1);
    } else if (gap >= 2) {
      this.joy(sk, 0.4);
      if (times === 0) this.think(sk, `${run.name} is too easy for me`, 0);
    } else {
      this.joy(sk, -7);
      this.think(sk, `${run.name} was terrifying`, -1);
    }
    if (run.park) {
      if (sk.parkRat) {
        this.joy(sk, 3.5 * fresh);
        if (times === 0 || game.rng.chance(0.2)) this.think(sk, `The park on ${run.name} is so much fun`, 1);
      } else {
        this.joy(sk, -1.5);
        if (times === 0) this.think(sk, `Too many jumps on ${run.name} for me`, 0);
      }
    }
    if (run.kind === 'glade' && sk.skill >= 2 && gap >= 0) {
      // Good skiers come for the trees, and for the powder that lies in them after a storm.
      const powder = game.weather.fresh >= 8;
      this.joy(sk, (powder ? 5 : 2.5) * fresh);
      if (times === 0 || game.rng.chance(0.25)) this.think(sk, powder ? `Deep powder in the trees on ${run.name}!` : `Loved picking a line through ${run.name}`, 1);
    }
    if (run.depth < THIN_COVER) {
      this.joy(sk, -3.5);
      this.think(sk, `Rocks are poking through on ${run.name}`, -1);
    } else if (game.weather.fresh >= 8 && sk.skill >= 1) {
      this.joy(sk, 2);
      if (game.rng.chance(0.2)) this.think(sk, `Fresh powder on ${run.name}!`, 1);
    }
    if (game.weather.raining) {
      this.joy(sk, -2.5);
      if (game.rng.chance(0.3)) this.think(sk, 'Skiing in the rain is miserable', -1);
    }
    if (game.weather.storming(game.hour) && sk.skill <= 1) {
      this.joy(sk, -2);
      if (game.rng.chance(0.3)) this.think(sk, "I can't see a thing in this storm", -1);
    }
    // Snow condition: corduroy is a treat, scraped-off moguls are not (unless you came for bumps).
    if (run.condition > 88) {
      this.joy(sk, 1.2);
      // Only a run a snowcat has been over has corduroy; a new one is just smooth snow.
      const cord = run.groomed >= run.groomLanes * 0.5;
      if (game.rng.chance(0.12)) this.think(sk, cord ? `Fresh corduroy on ${run.name}!` : run.kind === 'glade' ? `Barely a track in ${run.name}` : `Lovely smooth snow on ${run.name}`, 1);
    } else if (run.condition < 45 || bumpMode(run.bumpiness) > 0.5) {
      const worn = Math.max(0, 1 - run.condition / 45);
      if (sk.skill === 3 || (sk.skill === 2 && run.difficulty >= 2)) {
        // Good skiers come looking for a mogul field.
        if (sk.skill === 3) this.joy(sk, 1.5 * bumpMode(run.bumpiness));
        if (game.rng.chance(0.15)) this.think(sk, `Great bumps on ${run.name}`, 1);
      } else {
        this.joy(sk, -4.5 * worn);
        if (worn > 0.3 || game.rng.chance(0.3)) {
          this.think(sk, sk.skill === 0 ? `${run.name} is all moguls: I side-slipped most of it` : `The moguls on ${run.name} are killing my legs`, -1);
        }
      }
    }
    const density = (run.skiers / (run.length * run.width)) * 1000;
    if (density > 3.2) {
      this.joy(sk, -2.5);
      this.think(sk, `${run.name} is too crowded`, -1);
    }
    if (times === 4 && sk.runsSkied.size <= 2) this.think(sk, 'I wish there were more runs to try', 0);
  }

  /** No way on from here: trudge to the nearest place that leads home. */
  strand(sk: Skier, from: GNode | null) {
    const game = this.game, g = game.graph;
    const wasOn = sk.runId >= 0 ? game.runById(sk.runId) : undefined;
    this.detach(sk);
    let best: GNode = g.village, bd = Infinity;
    for (const n of g.nodes) {
      if (n === from || g.home[3][n.id] === Infinity) continue;
      if (n.kind === 'liftBase' && !game.liftById(n.liftId)?.accepting) continue;
      const ny = game.terrain.heightAt(n.x, n.z);
      if (ny > sk.y + 12) continue; // no hiking uphill
      const d = Math.hypot(n.x - sk.x, n.z - sk.z);
      if (d < bd) {
        bd = d;
        best = n;
      }
    }
    if (bd === Infinity) bd = Math.hypot(best.x - sk.x, best.z - sk.z);
    if (bd > 45 && sk.strandedAt !== best.id) {
      this.joy(sk, -14);
      this.think(sk, wasOn ? `${wasOn.name} goes nowhere. I had to walk!` : 'I got stuck and had to walk', -1);
      if (wasOn && !wasOn.closed && !game.dark) game.flagDeadEnd(wasOn.id);
    }
    sk.strandedAt = best.id;
    this.remember(sk, best);
    this.walkTo(sk, best.x, best.z, 'node', true, 4);
  }

  // ---------------------------------------------------------------- lifts

  /** Move carriers, load from the queue at the base and unload at the top. */
  updateLifts(dt: number) {
    const game = this.game;
    for (const lift of game.lifts) {
      const L = lift.L, type = lift.type;
      lift.gate = Math.max(0, lift.gate - dt);
      lift.scan[0] = Math.max(0, lift.scan[0] - dt);
      lift.scan[1] = Math.max(0, lift.scan[1] - dt);
      const hasRiders = lift.carriers.some((c) => c.riders.length > 0);
      // After closing time the lift keeps turning until the queue and the line are clear.
      if (lift.broken) {
        // Stopped dead: everyone on the line dangles there getting cold and cross.
        lift.running = false;
        for (const c of lift.carriers) {
          for (const id of c.riders) {
            const sk = this.pool[id];
            sk.stuck += dt;
            this.joy(sk, -dt * 0.4);
            if (sk.stuck > 10 && sk.stuck - dt <= 10) this.think(sk, `I've been stuck on ${lift.name} for ages`, -1);
          }
        }
        continue;
      }
      const usable = lift.open && !lift.windHold && !lift.unstaffed;
      const wanted = hasRiders || (lift.open && !lift.windHold && (lift.accepting || lift.waiting > 0 || lift.loading.length > 0)) || (usable && lift.reserved > 0);
      // Carriers that spend the night in the barn are fed back on to the rope in the hour before opening.
      const soon = usable && game.hour >= lift.openHour - 1.2 && game.hour < lift.closeHour;
      lift.running = lift.turn(dt, wanted, soon);
      if (!lift.running) continue;
      const sideX = -lift.dirZ, sideZ = lift.dirX;
      const unloadAt = L - UNLOAD_AT;
      for (let ci = 0; ci < lift.carriers.length; ci++) {
        const c = lift.carriers[ci];
        if (c.parked) continue;
        const prev = c.u;
        lift.advance(c, dt);
        if (c.u < prev) {
          lift.home(c);
          if (c.parked) continue;
        }
        if (prev < unloadAt && c.u >= unloadAt && c.riders.length) {
          // Short of the top bullwheel: stand up and slide straight off down the ramp while the carrier goes round.
          const top = game.graph.topOf(lift.id);
          const comfort = game.liftComfort(lift);
          lift.cablePoint(c.u, tmpP);
          lift.exitPoint(tmpV);
          const n = c.riders.length;
          for (let k = 0; k < n; k++) {
            const sk = this.pool[c.riders[k]];
            // The ride itself is part of the day: a warm bubble lifts the mood, a frozen T-bar does not.
            this.joy(sk, (comfort - 50) / 20);
            if (type.key === 'rope') sk.energy = Math.max(0, sk.energy - 3);
            if (comfort < 28 && game.rng.next() < 0.3) this.think(sk, lift.shelter < 0.5 && game.weather.tempAt(game.hour) < -6 ? `I froze on ${lift.name}` : `${lift.name} is hard work`, -1);
            else if (comfort > 80 && game.rng.next() < 0.12) this.think(sk, `${lift.name} is such a comfy ride`, 1);
            const off = (k - (n - 1) / 2) * (type.surface ? SURFACE_GAP : SEAT_GAP);
            sk.x = tmpP.x + sideX * off;
            sk.z = tmpP.z + sideZ * off;
            sk.y = game.surfaceAt(sk.x, sk.z);
            sk.hidden = false;
            sk.liftId = -1;
            sk.stuck = 0;
            sk.rideCount++;
            if (top) {
              this.remember(sk, top);
              this.walkTo(sk, tmpV.x + off * 1.6 + game.rng.range(-1.5, 1.5), tmpV.z + game.rng.range(-1.5, 1.5), 'node', false, 9);
            } else {
              sk.state = St.Walk;
              this.strand(sk, null);
            }
          }
          c.riders.length = 0;
        }
        // Passing the load board, just after coming round the bottom wheel.
        const wrapped = c.u < prev;
        if ((prev < LOAD_AT || wrapped) && c.u >= LOAD_AT && (wrapped || prev < LOAD_AT)) {
          // Whoever is standing on the board sits down...
          const n = Math.min(lift.seats, lift.loading.length);
          for (let k = 0; k < n; k++) {
            const sk = this.pool[lift.loading.shift()!];
            sk.state = St.Ride;
            sk.carrier = ci;
            sk.seat = k;
            sk.hidden = type.key === 'gondola';
            c.riders.push(sk.id);
            lift.ridersToday++;
            lift.ridersTotal++;
            lift.waitAvg += (sk.waited - lift.waitAvg) * 0.08;
          }
          // ...and the gate lets the next row through behind it.
          if (lift.open && !lift.loading.length) {
            // Only people who have reached the wait line: anyone still walking the maze is not there yet.
            let room = lift.seats;
            // A side lane sends forward whoever has reached its front, as many as there are seats for.
            const call = (lane: QueueLane): number[] => {
              const list = lift.laneQueue(lane);
              let n = 0;
              while (n < room && n < list.length && this.pool[list[n]].qT <= n * SIDE_LANE_GAP + 0.5) n++;
              room -= n;
              return list.splice(0, n);
            };
            // Ski school classes get every other chair to themselves, as far as they fill it.
            let side: number[] = [];
            if (lift.sideLanes) {
              lift.schoolTurn = !lift.schoolTurn;
              if (lift.schoolTurn) side = call(SCHOOL);
            }
            let next = 0;
            while (next < room && next < lift.queue.length && this.pool[lift.queue[next]].qT <= lift.slotT(next) + 0.5) next++;
            room -= next;
            for (let k = 0; k < next; k++) {
              const sk = this.pool[lift.queue.shift()!];
              sk.state = St.Load;
              lift.loading.push(sk.id);
            }
            // Whatever seats the main line leaves empty go to the singles, then to the class.
            if (lift.sideLanes && room > 0) side = side.concat(call(SINGLES), call(SCHOOL));
            for (const id of side) {
              const sk = this.pool[id];
              sk.state = St.Load;
              sk.qLane = 0;
              lift.loading.push(id);
              lift.sideRidersToday++;
            }
            next += side.length;
            if (next > 0) {
              lift.gate = GATE_OPEN;
              if (!type.surface) game.emit('gate', lift, 'time');
            }
          }
        }
        if (c.riders.length) {
          lift.cablePoint(c.u, tmpP);
          const n = c.riders.length;
          for (let k = 0; k < n; k++) {
            const sk = this.pool[c.riders[k]];
            const off = (k - (n - 1) / 2) * (type.surface ? 1.5 : 1.15);
            sk.x = tmpP.x + sideX * off;
            sk.z = tmpP.z + sideZ * off;
            sk.y = type.surface ? game.terrain.heightAt(sk.x, sk.z) + (type.key === 'carpet' ? 0.3 : 0) : tmpP.y - type.hang - 0.8;
            sk.heading = Math.atan2(lift.dirX, lift.dirZ);
            sk.lean = 0;
          }
          // Built steeper than it is meant for: hanging on is the riders' problem, and they mostly fail.
          if (lift.steep > 0 && type.surface && c.u > LOAD_AT + 4 && c.u < unloadAt - 2 && c.u > prev) {
            for (let k = c.riders.length - 1; k >= 0; k--) {
              const sk = this.pool[c.riders[k]];
              if (game.rng.next() < (c.u - prev) * tumbleRate(lift.steep, sk.ability)) this.tumble(sk, lift, c);
            }
          }
        }
      }
      if (lift.queue.length === 0) lift.waitAvg *= 1 - Math.min(1, dt * 0.05);
    }
  }
}
