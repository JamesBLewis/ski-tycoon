import { describe, expect, it } from 'vitest';
import { buildDemo, DEMO_SEED } from '../src/sim/demo';
import { CAMPAIGNS, Game, GOALS, LOAN_STEP, nextTargets, RED_DAYS, seasonTargets, type SaveData, type SeasonReport } from '../src/sim/game';
import { St } from '../src/sim/skiers';
import { phaseOf, SEASON_DAYS, Weather } from '../src/sim/weather';

const until = (game: Game, hour: number, day = game.day) => {
  let guard = 0;
  while ((game.day < day || game.hour < hour) && guard++ < 2000000 && !game.bankrupt) game.tick(0.1);
};
const demo = () => {
  const game = new Game(DEMO_SEED);
  buildDemo(game);
  return game;
};

describe('winters', () => {
  it('open mild, turn cold in the middle and thaw at the end', () => {
    const temps = Array.from({ length: SEASON_DAYS }, () => 0);
    let n = 0;
    for (let seed = 1; seed <= 30; seed++) {
      const w = new Weather(seed);
      for (let day = 0; day < SEASON_DAYS * 3; day++) {
        temps[w.seasonDay] += w.today.temp;
        w.nextDay();
      }
      n += 3;
    }
    const mean = (from: number, to: number) => temps.slice(from, to).reduce((a, b) => a + b, 0) / n / (to - from);
    expect(mean(4, 9)).toBeLessThan(-2.5);
    expect(mean(0, 2)).toBeGreaterThan(mean(4, 9) + 2);
    expect(mean(12, 14)).toBeGreaterThan(2);
    expect(phaseOf(0)).toBe('early');
    expect(phaseOf(6)).toBe('peak');
    expect(phaseOf(SEASON_DAYS - 1)).toBe('spring');
  });

  it('only rain when it is warm, and never snow overnight on a wet day', () => {
    let rain = 0, snow = 0;
    for (let seed = 1; seed <= 20; seed++) {
      const w = new Weather(seed);
      for (let day = 0; day < SEASON_DAYS * 4; day++) {
        const t = w.nextDay();
        if (t.sky === 'rain') {
          rain++;
          expect(t.temp).toBeGreaterThan(0);
          expect(t.overnight).toBe(0);
          expect(w.rate(12)).toBe(0);
          expect(w.demand).toBeLessThan(0.6);
        }
        if (t.sky === 'snow') snow++;
      }
    }
    expect(rain).toBeGreaterThan(20);
    expect(snow).toBeGreaterThan(rain * 2);
  });

  it('build a snowpack through the cold months and start afresh each year', () => {
    let peakSum = 0, openSum = 0, years = 0, lean = 0, bumper = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const w = new Weather(seed);
      expect(w.vintage(0)).toBeGreaterThan(0);
      expect(w.base).toBe(50);
      for (let season = 0; season < 4; season++) {
        let peak = 0;
        for (let d = 0; d < SEASON_DAYS; d++) {
          if (season || d) w.nextDay();
          if (d === 0) {
            // Last year's snow is gone: only the opening cover (and any fall that night) is on the ground.
            expect(w.season).toBe(season);
            expect(w.base).toBe(w.openingBase(season) + w.today.overnight);
            openSum += w.base;
          }
          for (let h = 5; h < 29; h += 0.25) w.update(0.25, h % 24);
          peak = Math.max(peak, w.base);
        }
        peakSum += peak;
        years++;
        const v = w.vintage();
        if (v < -0.4) lean++;
        if (v > 0.4) bumper++;
        expect(w.outlook()).toBe(v > 0.4 ? 'A bumper snow year' : v < -0.4 ? 'A lean snow year' : 'An average winter');
      }
    }
    // On average the base at least doubles between the opening weekend and its peak.
    expect(peakSum / years).toBeGreaterThan((openSum / years) * 2);
    expect(lean).toBeGreaterThan(2);
    expect(bumper).toBeGreaterThan(2);
  });

  it('are the same every time for the same seed', () => {
    const a = new Weather(42), b = new Weather(42);
    for (let d = 0; d < 40; d++) expect(a.nextDay()).toEqual(b.nextDay());
  });
});

describe('seasons', () => {
  it('asks more of each winter, and more again of a resort that did well', () => {
    for (let n = 1; n < 8; n++) {
      expect(seasonTargets(n).guests).toBeGreaterThanOrEqual(seasonTargets(n - 1).guests);
      expect(seasonTargets(n).rating).toBeGreaterThanOrEqual(seasonTargets(n - 1).rating);
    }
    // A poor year leaves the board's own ladder in force; a great one raises the bar past it.
    expect(nextTargets(1, { guests: 300, profit: -5000, rating: 50 })).toEqual(seasonTargets(1));
    const raised = nextTargets(1, { guests: 4000, profit: 150000, rating: 84 });
    expect(raised.guests).toBeGreaterThan(4000);
    expect(raised.profit).toBeGreaterThan(150000);
    expect(raised.rating).toBe(82);
  });

  it('reports on the winter after its last day, pays the bonus and opens the next one', () => {
    const game = demo();
    const reports: SeasonReport[] = [];
    game.on('seasonEnd', (r: SeasonReport) => reports.push(r));
    const targets = { ...game.targets };
    until(game, 22, SEASON_DAYS - 1);
    expect(reports.length).toBe(0);
    const mid = game.seasonProgress();
    expect(mid.day).toBe(SEASON_DAYS - 1);
    expect(mid.guests).toBeGreaterThan(2500);
    const before = game.money;
    until(game, 23.9, SEASON_DAYS);
    expect(reports.length).toBe(1);
    const r = reports[0];
    expect(r.season).toBe(1);
    expect(r.targets).toEqual(targets);
    expect(r.hit).toEqual([r.guests >= targets.guests, r.profit >= targets.profit, r.rating >= targets.rating]);
    expect(r.stars).toBe(r.hit.filter(Boolean).length);
    // A resort this size, run sensibly, pleases its guests even if the money target gets away.
    expect(r.hit[2]).toBe(true);
    expect(r.bonus).toBe(r.stars * 3000);
    expect(game.stars).toBe(r.stars);
    expect(game.money).toBeGreaterThan(before + r.bonus - 20000);
    // Everyone has gone home for the summer, hotel guests included.
    expect(game.skiers.count).toBe(0);
    expect(game.seasonNo).toBe(1);
    expect(game.season.days).toBe(0);
    expect(game.targets.guests).toBeGreaterThanOrEqual(seasonTargets(1).guests);
    expect(game.targets.guests).toBeGreaterThanOrEqual(r.guests);

    // It all survives a save.
    const again = Game.fromSave(JSON.parse(JSON.stringify(game.toSave())));
    expect(again.seasonNo).toBe(1);
    expect(again.targets).toEqual(game.targets);
    expect(again.reports).toEqual(game.reports);
    expect(again.stars).toBe(game.stars);

    // Next morning is the opening day of a new winter, on new snow.
    until(game, 7, SEASON_DAYS + 1);
    expect(game.weather.season).toBe(1);
    expect(game.weather.seasonDay).toBe(0);
    expect(game.weather.base).toBeLessThan(game.weather.openingBase(1) + 30);
    expect(game.runs.every((run) => run.madeSnow === 0 && run.condition > 95)).toBe(true);
    until(game, 12, SEASON_DAYS + 1);
    expect(game.skiers.count).toBeGreaterThan(50);
  }, 120000);

  it('loads a save from before seasons existed', () => {
    const game = demo();
    const old = JSON.parse(JSON.stringify(game.toSave())) as SaveData;
    old.v = 1;
    old.goalIndex = 6;
    for (const key of ['loan', 'inRed', 'season', 'targets', 'seasonNo', 'stars', 'reports', 'afternoonPct', 'stayPct', 'campaign'] as const) delete old[key];
    const loaded = Game.fromSave(old);
    // Three goals were slotted in ahead of where this player had got to.
    expect(loaded.goalIndex).toBe(8);
    expect(GOALS[8].text).toContain('rating');
    expect(loaded.loan).toBe(0);
    expect(loaded.seasonNo).toBe(0);
    expect(loaded.targets).toEqual(seasonTargets(0));
    expect(loaded.afternoonPct).toBe(70);
    expect(Game.fromSave(JSON.parse(JSON.stringify(game.toSave()))).goalIndex).toBe(game.goalIndex);
  });
});

describe('the bank', () => {
  it('lends against the resort, up to a limit', () => {
    const empty = new Game(3), built = demo();
    expect(built.loanLimit).toBeGreaterThan(empty.loanLimit);
    const cash = empty.money;
    expect(empty.borrow()).toBe(true);
    expect(empty.loan).toBe(LOAN_STEP);
    expect(empty.money).toBe(cash + LOAN_STEP);
    while (empty.loan < empty.loanLimit) expect(empty.borrow()).toBe(true);
    expect(empty.borrow()).toBe(false);
    expect(empty.loan).toBe(empty.loanLimit);
    expect(empty.repay(LOAN_STEP * 2)).toBe(true);
    expect(empty.loan).toBe(empty.loanLimit - LOAN_STEP * 2);
    // Nothing to repay with.
    empty.money = 0;
    expect(empty.repay()).toBe(false);
  });

  it('charges interest, covers an overdraft from the loan, then forecloses', () => {
    const game = new Game(3);
    game.loan = 10000;
    game.money = -5000;
    until(game, 23.9);
    // Interest on both, then the overdraft is rolled into the loan in round thousands.
    expect(game.ledger.interest).toBe(0);
    expect(game.history[0].expenses).toBeGreaterThan(150);
    expect(game.loan).toBeGreaterThan(15000);
    expect(game.money).toBeGreaterThanOrEqual(0);
    expect(game.inRed).toBe(0);
    expect(game.bankrupt).toBe(false);

    // At the limit there is nothing left to roll it into: the bank waits a few days, then calls it in.
    let called = 0;
    game.on('bankrupt', () => called++);
    game.loan = game.loanLimit;
    game.money = -2000;
    for (let d = 1; d < RED_DAYS; d++) {
      until(game, 23.9, game.day + (game.hour > 23 ? 1 : 0));
      expect(game.inRed).toBe(d);
      expect(game.bankrupt).toBe(false);
      until(game, 1, game.day + 1);
    }
    until(game, 23.9);
    expect(game.bankrupt).toBe(true);
    expect(called).toBe(1);
    // The clock has stopped.
    const frozen = game.time;
    for (let i = 0; i < 50; i++) game.tick(0.1);
    expect(game.time).toBe(frozen);
    // And that is that: there is no rescue. Nothing the player does starts it again.
    game.speed = 8;
    game.money = 1e6;
    for (let i = 0; i < 50; i++) game.tick(0.1);
    expect(game.time).toBe(frozen);
    expect(game.bankrupt).toBe(true);
    expect('bailout' in game).toBe(false);
    expect(game.notices[game.notices.length - 1].text).toMatch(/Nobody will lend to you any more/);
  });
});

describe('prices and promotion', () => {
  it('sells a cheaper ticket after lunch and on a room booking', () => {
    const game = demo();
    game.ticketPrice = 60;
    until(game, 10);
    expect(game.ticketFor(false)).toBe(60);
    expect(game.ticketFor(true)).toBe(51);
    until(game, 13);
    expect(game.ticketFor(false)).toBe(42);
    game.afternoonPct = 100;
    expect(game.ticketFor(false)).toBe(60);
  });

  it('draws more guests while a campaign runs, and only one at a time', () => {
    const game = demo();
    until(game, 10);
    const quiet = game.guestDemand, cash = game.money;
    expect(game.startCampaign('tv')).toBe(true);
    expect(game.money).toBe(cash - CAMPAIGNS.tv.cost);
    expect(game.ledger.marketing).toBe(-CAMPAIGNS.tv.cost);
    expect(game.guestDemand).toBeGreaterThan(quiet * 1.25);
    expect(game.startCampaign('radio')).toBe(false);
    // It runs for its days and then lapses.
    until(game, 6, game.day + CAMPAIGNS.tv.days - 1);
    expect(game.campaign).not.toBeNull();
    until(game, 6, game.day + 1);
    expect(game.campaign).toBeNull();
  }, 60000);
});

describe('staying, hiring and learning', () => {
  it('puts hotel guests to bed, wakes them for first chair and frees the room after their last night', () => {
    const game = demo();
    const chalet = game.buildings.find((b) => b.type.beds)!;
    expect(chalet).toBeTruthy();
    expect(game.beds).toBe(chalet.type.beds);
    until(game, 14);
    const guestsOf = () => game.skiers.pool.filter((s) => s.alive && s.hotelId === chalet.id);
    let booked = guestsOf();
    expect(booked.length).toBeGreaterThan(8);
    expect(booked.length).toBeLessThanOrEqual(chalet.type.beds!);
    expect(booked.every((s) => s.nights >= 1 && s.nights <= 3)).toBe(true);
    expect(game.ledger.lodging).toBe(0);
    // By late evening they are all tucked up, the rooms are paid for, and the night can fast-forward.
    // Anyone who came back to the room in the afternoon was only resting: nobody has paid for a night yet.
    expect(booked.filter((s) => s.state === St.Sleep).every((s) => s.napping)).toBe(true);
    until(game, 22.5);
    booked = guestsOf();
    const asleep = game.skiers.pool.filter((s) => s.alive && s.state === St.Sleep);
    expect(asleep.length).toBe(booked.length);
    expect(asleep.some((s) => s.napping)).toBe(false);
    expect(asleep.every((s) => s.hidden)).toBe(true);
    expect(game.skiers.asleep).toBe(asleep.length);
    // Besides the sleepers, only anyone ski patrol's sweep has yet to find, or has just sent on their way.
    const others = game.skiers.pool.filter((s) => s.alive && s.state !== St.Sleep);
    expect(others.length).toBeLessThanOrEqual(2);
    expect(others.every((s) => s.state === St.Stuck || s.mode === 'home')).toBe(true);
    expect(chalet.asleep).toBe(asleep.length);
    expect(game.history.length).toBe(1);
    // In the small hours there is nobody about.
    until(game, 2, 2);
    expect(game.skiers.count).toBe(asleep.length);
    expect(game.skiers.awake).toBe(0);
    expect(game.idle).toBe(true);
    const lastNight = asleep.filter((s) => s.nights === 0).length;

    // Morning: up before the lifts open, lift pass on the bill, straight to the snow with no ticket queue.
    const cash = game.ledger.tickets;
    until(game, game.openHour + 0.05, 2);
    expect(game.skiers.asleep).toBe(0);
    expect(asleep.every((s) => s.alive && s.resident && s.state !== St.Ticket && s.state !== St.Sleep)).toBe(true);
    expect(game.skiers.residents).toBe(asleep.length);
    expect(game.ledger.tickets - cash).toBeGreaterThanOrEqual(asleep.length * game.ticketFor(true));
    // Those on their last day have given up the room, and it is let again by lunchtime.
    expect(asleep.filter((s) => s.hotelId < 0).length).toBe(lastNight);
    until(game, 14, 2);
    expect(chalet.booked).toBeGreaterThan(chalet.type.beds! - 4);
    expect(chalet.booked).toBeLessThanOrEqual(chalet.type.beds!);
    // Hotel guests let the resort hold more people than the road alone can bring.
    expect(game.targetGuests).toBeLessThanOrEqual(game.arrivalCapacity + game.skiers.residents);
  }, 60000);

  it('charges for the room each night, and an overpriced one stays empty', () => {
    const fair = demo(), dear = demo();
    const room = (g: Game) => g.buildings.find((b) => b.type.beds)!;
    room(dear).price = room(dear).type.price * 3;
    for (const g of [fair, dear]) until(g, 22.5);
    expect(fair.history[0]).toBeTruthy();
    expect(room(fair).incomeToday).toBe(0); // the day has been closed off...
    expect(fair.skiers.asleep).toBeGreaterThan(8);
    expect(dear.skiers.asleep).toBeLessThan(fair.skiers.asleep / 2);
    // ...and the takings went through the books as lodging.
    until(fair, 12, 2);
    until(fair, 22.5, 2);
    expect(fair.history[1].income).toBeGreaterThan(fair.skiers.asleep * room(fair).price);
  }, 60000);

  it('sends those without gear to the hire shop and beginners to ski school', () => {
    const game = demo();
    const hire = game.buildings.find((b) => b.type.hire)!, school = game.buildings.find((b) => b.type.school)!;
    until(game, 13);
    expect(hire.visitsToday).toBeGreaterThan(30);
    expect(school.visitsToday).toBeGreaterThan(10);
    expect(game.ledger.services).toBe(hire.incomeToday + school.incomeToday);
    expect(hire.incomeToday).toBe(hire.visitsToday * hire.price);
    // Nobody hires twice, and lessons go to those who need them and make most of them better skiers.
    const guests = game.skiers.pool.filter((s) => s.alive);
    const taught = guests.filter((s) => s.lessoned);
    expect(taught.length).toBeGreaterThan(8);
    // (The steeps clinic takes a few black-run skiers, so one or two may come out as experts.)
    expect(taught.filter((s) => s.skill <= 2).length).toBeGreaterThan(taught.length * 0.8);
    const better = [...game.thoughts.values()].filter((t) => t.text.includes('lesson') && t.mood > 0).reduce((n, t) => n + t.count, 0);
    expect(better).toBeGreaterThan(taught.length * 0.4);
    expect(guests.filter((s) => s.hired).length).toBeGreaterThan(20);
    // Experts bring their own skis, mostly.
    const share = (skill: number) => guests.filter((s) => s.hired && s.skill === skill).length / Math.max(1, guests.filter((s) => s.skill === skill).length);
    expect(share(3)).toBeLessThan(0.25);
  }, 60000);

  it('gives fewer lessons when they cost too much', () => {
    const fair = demo(), dear = demo();
    const school = (g: Game) => g.buildings.find((b) => b.type.school)!;
    school(dear).price = school(dear).type.price * 2;
    for (const g of [fair, dear]) until(g, 12.5);
    expect(school(dear).visitsToday).toBeLessThan(school(fair).visitsToday * 0.6);
  }, 60000);
});
