import { describe, expect, it } from 'vitest';
import { slopeClass, slopeGrade } from '../src/config';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { Game, INJURY_CAUSES, type InjuryCause } from '../src/sim/game';
import { COMFORT, crashInjury, crashRate, fallRate, injuryChance, practiceGain, St, type Skier } from '../src/sim/skiers';
import { THIN_COVER } from '../src/sim/weather';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 2000000) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  return game;
};
/** Play some days and add up who got hurt, and why. */
const season = (game: Game, days: number) => {
  const hurt: Record<InjuryCause, number> = { collision: 0, conditions: 0, terrain: 0, weather: 0, park: 0, lift: 0, avalanche: 0, vehicle: 0 };
  let guests = 0, falls = 0;
  for (let d = 1; d <= days; d++) {
    until(game, 19.4, d);
    for (const c of INJURY_CAUSES) hurt[c] += game.injuries[c];
    guests += game.guestsToday;
    falls += game.runs.reduce((n, r) => n + r.fallsToday, 0);
    until(game, 23.9, d);
  }
  const total = INJURY_CAUSES.reduce((n, c) => n + hurt[c], 0);
  return { hurt, total, guests, falls, per100: (total / Math.max(1, guests)) * 100 };
};

describe('the grade scale', () => {
  it('is the trail-map grade without the steps', () => {
    for (let deg = 0; deg <= 50; deg += 0.5) expect(Math.floor(slopeGrade(deg))).toBe(slopeClass(deg));
    for (let deg = 1; deg <= 50; deg++) expect(slopeGrade(deg)).toBeGreaterThanOrEqual(slopeGrade(deg - 1));
    const game = demo();
    for (const run of game.runs) {
      expect(Math.floor(run.plan.grade)).toBe(run.plan.difficulty);
      // Freshly groomed, a run skis a shade easier than its grade.
      expect(run.challenge).toBeLessThanOrEqual(run.plan.grade + 1e-9);
    }
  });

  it('makes a neglected run ski harder: moguls, ice, thin cover and crowds all add to it', () => {
    const game = demo();
    const run = game.runs.find((r) => r.plan.difficulty === 1)!;
    const groomed = run.challenge;
    expect(run.hazards().corduroy).toBeLessThan(0);
    // Skied all day with no cat booked: scraped, and bumped up.
    game.setRunGroom(run.id, false);
    for (let i = 0; i < 9000; i++) run.wear(8, 1, (i * 37) % run.length, ((i % 9) - 4) * 2);
    const worn = run.hazards();
    expect(run.condition).toBeLessThan(30);
    expect(worn.ice).toBeGreaterThan(0.2);
    expect(worn.moguls).toBeGreaterThan(0.3);
    expect(worn.corduroy).toBeCloseTo(0);
    expect(run.challenge).toBeGreaterThan(groomed + 0.7);
    expect(run.neglect).toBeGreaterThan(0.6);
    // The trail map still says blue, and intermediates still set off down it.
    expect(run.plan.difficulty).toBe(1);
    game.networkChanged();
    expect(game.graph.nodesOfRun(run.id)![0].out.find((e) => e.kind === 'ski')!.diff).toBe(1);
    // Rocks showing through.
    const before = run.challenge;
    run.depth = THIN_COVER - 12;
    expect(run.thinness).toBeCloseTo(0.6);
    expect(run.challenge).toBeGreaterThan(before + 0.2);
    run.depth = 90;
    // A crowd.
    run.skiers = Math.ceil((run.length * run.width * 4) / 1000);
    expect(run.hazards().crowd).toBeGreaterThan(0.25);
    run.skiers = 0;
    // The weather is on top of all that.
    game.weather.today = { sky: 'rain', temp: 5, overnight: 0 };
    expect(game.challenge(run)).toBeCloseTo(run.challenge + 0.2);
    // And a snowcat puts it right.
    run.startGrooming();
    run.finishGrooming();
    expect(run.challenge).toBeCloseTo(groomed);
  });
});

describe('ability', () => {
  it('sets the odds: nothing within their comfort, more the further beyond it', () => {
    expect(fallRate(-1)).toBe(0);
    expect(fallRate(0)).toBe(0);
    expect(fallRate(0.3)).toBeGreaterThan(0);
    expect(fallRate(1.2)).toBeGreaterThan(fallRate(0.6) * 2);
    expect(injuryChance(1, 0)).toBeGreaterThan(injuryChance(0, 0) * 2);
    expect(injuryChance(0, 1)).toBeGreaterThan(injuryChance(0, 0));
    expect(injuryChance(9, 1)).toBeLessThanOrEqual(0.5);
    // Somebody out of control is far likelier to plough into the skier in front, and speed is what hurts.
    expect(crashRate(1)).toBeGreaterThan(crashRate(0) * 2.5);
    expect(crashRate(-2)).toBe(crashRate(0));
    expect(crashInjury(12)).toBeGreaterThan(crashInjury(5) * 2);
    // Practice counts for most at the edge of what they can do, and for nothing on a doddle.
    expect(practiceGain(0)).toBeGreaterThan(practiceGain(-1));
    expect(practiceGain(0)).toBeGreaterThan(practiceGain(1));
    expect(practiceGain(-2)).toBe(0);
  });

  it('starts within their level, and grows with practice until some move up one', () => {
    const game = demo();
    until(game, 10);
    const early = game.skiers.pool.filter((s) => s.alive);
    expect(early.length).toBeGreaterThan(80);
    for (const s of early) {
      expect(Math.floor(s.ability)).toBe(s.skill);
      expect(s.ability).toBeLessThan(4);
    }
    until(game, 15.5);
    const guests = game.skiers.pool.filter((s) => s.alive);
    for (const s of guests) expect(Math.min(3, Math.floor(s.ability))).toBe(s.skill);
    const skied = guests.filter((s) => s.runCount >= 1);
    expect(skied.length).toBeGreaterThan(80);
    // Most people with a descent behind them are skiing better than when they arrived (an expert
    // cruising a blue learns nothing from it).
    expect(skied.filter((s) => s.learned > 0.03).length).toBeGreaterThan(skied.length * 0.6);
    expect(Math.max(...skied.map((s) => s.learned))).toBeLessThan(1.6);
    // A day-tripper fits in a descent or two, so practice alone is a nudge: it is guests who stay a
    // few nights who climb a level on it.
    const untaught = skied.filter((s) => !s.lessoned);
    const gain = untaught.reduce((n, s) => n + s.learned, 0) / untaught.length;
    expect(gain).toBeGreaterThan(0.04);
    expect(gain).toBeLessThan(0.3);
    expect(untaught.filter((s) => s.skill > Math.floor(s.ability - s.learned)).length).toBeLessThan(untaught.length * 0.3);
    // Getting better is what moves somebody up: an intermediate on the brink becomes an advanced skier.
    const sk = guests.find((s) => s.skill === 1)!;
    sk.ability = 1.9;
    (game.skiers as unknown as { improve(sk: Skier, grades: number): void }).improve(sk, 0.2);
    expect(sk.ability).toBeCloseTo(2.1);
    expect(sk.skill).toBe(2);
    expect(sk.thoughts[sk.thoughts.length - 1].text).toContain('black run');
  }, 60000);

  it('is what a lesson buys: pupils come out better than classmates who skipped it', () => {
    const game = demo();
    until(game, 15.5);
    const beginnersOnArrival = game.skiers.pool.filter((s) => s.alive && s.ability - s.learned < 1);
    const taught = beginnersOnArrival.filter((s) => s.lessoned), untaught = beginnersOnArrival.filter((s) => !s.lessoned);
    expect(taught.length).toBeGreaterThan(8);
    expect(untaught.length).toBeGreaterThan(8);
    const mean = (list: typeof taught, f: (s: (typeof taught)[0]) => number) => list.reduce((n, s) => n + f(s), 0) / list.length;
    expect(mean(taught, (s) => s.learned)).toBeGreaterThan(0.45);
    expect(mean(taught, (s) => s.learned)).toBeGreaterThan(mean(untaught, (s) => s.learned) + 0.4);
    // Most of them are intermediates now, and comfortable on more of the mountain.
    expect(taught.filter((s) => s.skill >= 1).length).toBeGreaterThan(taught.length * 0.5);
    const green = game.runs.find((r) => r.plan.difficulty === 0)!;
    expect(mean(taught, (s) => game.skiers.margin(s, green))).toBeLessThan(mean(untaught, (s) => game.skiers.margin(s, green)));
    expect(COMFORT).toBeGreaterThan(0);
  }, 60000);
});

describe('injuries', () => {
  it('follow from neglect: stop grooming and guests get hurt, the record sours and fewer come', () => {
    const kept = demo(), neglected = demo();
    for (const r of neglected.runs) neglected.setRunGroom(r.id, false);
    const a = season(kept, 3), b = season(neglected, 3);
    // Looked after, the odd guest is hurt: on a run beyond them, or in a collision.
    expect(a.per100).toBeLessThan(2);
    expect(a.hurt.conditions).toBeLessThanOrEqual(a.total);
    // Left to turn to ice and moguls, the same runs with the same grades hurt several times as many...
    expect(b.total).toBeGreaterThan(Math.max(8, a.total * 2.5));
    expect(b.falls).toBeGreaterThan(a.falls * 2);
    // ...and it is the state of the snow that did it.
    expect(b.hurt.conditions).toBeGreaterThan(a.hurt.conditions * 2.5);
    expect(b.hurt.conditions).toBeGreaterThan(b.total * 0.35);
    // The record follows, and so do the guests and what they think of the place.
    expect(neglected.injuryRate).toBeGreaterThan(kept.injuryRate + 1);
    expect(neglected.safetyFactor).toBeLessThan(kept.safetyFactor);
    expect(neglected.rating).toBeLessThan(kept.rating);
    expect(kept.safetyFactor).toBeGreaterThan(0.97);
    // It is on the save.
    const again = Game.fromSave(JSON.parse(JSON.stringify(neglected.toSave())));
    expect(again.injuryRate).toBeCloseTo(neglected.injuryRate, 1);
  }, 180000);

  it('are counted where they happen, flagged when a run keeps hurting people, and wiped at the end of the day', () => {
    const game = demo();
    const run = game.runs[0];
    const toasts: string[] = [];
    game.on('toast', (text: string) => toasts.push(text));
    const rating = game.ratingEma;
    game.injured(run, 'conditions');
    game.injured(run, 'collision');
    expect(game.injuriesToday).toBe(2);
    expect(run.injuriesToday).toBe(2);
    // Only the one that was the resort's fault costs it reputation directly.
    expect(game.ratingEma).toBeCloseTo(rating - 0.2);
    expect(game.issues.some((i) => i.text.includes('hurt here today'))).toBe(false);
    game.injured(run, 'conditions');
    expect(toasts.some((t) => t.includes(`hurt on ${run.name}`))).toBe(true);
    expect(game.issues.some((i) => i.id === run.id && i.text.includes('3 guests hurt here today'))).toBe(true);
    until(game, 23.9);
    expect(game.injuriesToday).toBe(0);
    expect(run.injuriesToday).toBe(0);
    expect(game.injuryRate).toBeGreaterThan(0);
  });

  it('can be headed off by closing a run: nobody starts down it until it reopens', () => {
    const game = demo();
    const run = game.runs.find((r) => r.plan.difficulty === 1)!;
    until(game, 11.5);
    expect(run.skiers).toBeGreaterThan(0);
    const open = game.guestDemand;
    game.setRunShut(run.id, true);
    expect(run.closed).toBe('shut');
    expect(run.out).toBe(true);
    expect(game.graph.nodesOfRun(run.id)).toBeUndefined();
    // A smaller mountain draws fewer people, and the warnings do not count a closed run as a dead end.
    expect(game.guestDemand).toBeLessThan(open);
    expect(game.issues.filter((i) => i.kind === 'run' && i.id === run.id)).toEqual([]);
    // Whoever was on it skis it out; nobody new arrives.
    const visits = run.visitsToday;
    until(game, 13.3);
    expect(run.skiers).toBe(0);
    expect(game.skiers.pool.filter((s) => s.alive && s.state === St.Ski && s.runId === run.id).length).toBe(0);
    expect(run.visitsToday).toBeLessThanOrEqual(visits + 12);
    const settled = run.visitsToday;
    until(game, 13.8);
    expect(run.visitsToday).toBe(settled);
    // It stays shut through a save, and reopens on request.
    expect(Game.fromSave(JSON.parse(JSON.stringify(game.toSave()))).runById(run.id)!.shut).toBe(true);
    game.setRunShut(run.id, false);
    expect(run.out).toBe(false);
    until(game, 16.9);
    expect(run.visitsToday).toBeGreaterThan(settled);
  }, 60000);
});
