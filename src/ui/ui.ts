import { TOILET_FAIR, TOILET_MAX, SCHOOL_CLASSES } from '../sim/buildings';
import { MAX_GUESTS } from '../config';
import { ROAD_COST_PER_UNIT } from '../sim/roads';
import { BUS_COST_PER_DAY, CAR_SEATS, GUESTS_PER_BUS, MAX_BUSES, PARKING_FAIR, PARKING_MAX } from '../sim/traffic';
import { LOT_COST_PER_BAY } from '../sim/lots';
import { DIFF_NAMES, DIFFICULTIES, DIFFICULTY_ORDER, M_PER_UNIT, SKILL_NAMES, type Difficulty } from '../config';
import { BASE_LEVELS, BUILDING_ORDER, BUILDING_TYPES } from '../sim/buildings';
import { FINE_ABANDONED, FINE_NIGHT } from '../sim/patrol';
import { FINE_BURIED } from '../sim/avalanche';
import type { Game } from '../sim/game';
import { AFTERNOON, CAMPAIGN_ORDER, CAMPAIGNS, GOALS, LOAN_RATE, LOAN_STEP, RED_DAYS, SAFE_RATE, type SeasonReport, type Notice, demolitionCost } from '../sim/game';
import { LIFT_ORDER, LIFT_TYPES, LIFT_UPGRADE_ORDER, LIFT_UPGRADES } from '../sim/lifts';
import { runCost, RUN_KIND_ORDER, RUN_KINDS } from '../sim/runs';
import { St, type Skier } from '../sim/skiers';
import { STAFF_MAX, WAGES, type StaffRole } from '../sim/game';
import type { RunUpgrade } from '../sim/runs';
import { PHASE_NAMES, SEASON_DAYS, SKY_NAMES, THIN_COVER, type DayWeather, type Sky } from '../sim/weather';
import { SLOPE_OVERLAY } from '../render/ground';
import type { World } from '../render/world';
import type { CameraRig } from '../input/camera';
import type { Selection, Tools } from '../input/tools';

type Child = Node | string | null | undefined | false;
type Props = Record<string, any>;

/** Minimal DOM helper: h('div.card', { onclick }, child, child). */
export function h(spec: string, props: Props | Child = {}, ...kids: Child[]): HTMLElement {
  const [tag, ...classes] = spec.split('.');
  const el = document.createElement(tag || 'div');
  if (classes.length) el.className = classes.join(' ');
  if (props instanceof Node || typeof props === 'string' || !props) kids.unshift(props as Child);
  else {
    for (const [k, v] of Object.entries(props)) {
      if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
      else if (k === 'style') el.style.cssText = v;
      else if (k === 'html') el.innerHTML = v;
      else if (v !== false && v != null) (el as any)[k] = v;
    }
  }
  for (const kid of kids) if (kid) el.append(kid);
  return el;
}

const ICONS: Record<string, string> = {
  lift: '<path d="M3 6l18-3"/><path d="M12 4.5V10"/><path d="M7 10h10v6a2 2 0 0 1-2 2H9a2 2 0 0 1-2-2z"/><path d="M7 13h10"/>',
  run: '<path d="M7 3c6 3 8 5 3 9s-4 6 6 9"/><path d="M12 3c6 3 8 5 3 9s-4 6 6 9" opacity=".45"/>',
  build: '<path d="M3 11l9-7 9 7"/><path d="M5 10v10h14V10"/><path d="M10 20v-6h4v6"/>',
  terrain: '<path d="M2 19c3 0 4-7 7-7s3 4 6 4 3-9 7-9"/><path d="M12 3v5M9.500 5.500L12 8l2.500-2.500"/>',
  bulldoze: '<path d="M4 20h16"/><path d="M6 16l9-11 4 3-9 11z"/><path d="M13 7l4 3"/>',
  slope: '<path d="M2 20l7-12 4 6 3-4 6 10z"/><path d="M7.5 11l1.5 1 1.5-1.4"/>',
  labels: '<path d="M3 5h9l8 7-8 7H3z"/><circle cx="8" cy="12" r="1.4"/>',
  guests: '<circle cx="9" cy="7" r="3"/><path d="M3 20c0-4 3-6 6-6s6 2 6 6"/><circle cx="17" cy="9" r="2.3"/><path d="M16 14c3 0 5 2 5 5"/>',
  money: '<circle cx="12" cy="12" r="9"/><path d="M15 9c-.6-1-1.7-1.5-3-1.5-1.8 0-3 .9-3 2.2 0 3 6 1.500 6 4.600 0 1.300-1.200 2.200-3 2.200-1.400 0-2.500-.600-3.100-1.600"/><path d="M12 5.500v13"/>',
  select: '<path d="M5 3l14 8-6 2-2 6z"/>',
  ops: '<path d="M12 3v3M12 18v3M3 12h3M18 12h3M5.600 5.600l2.100 2.100M16.300 16.300l2.100 2.100M5.600 18.400l2.100-2.100M16.300 7.700l2.100-2.100"/><circle cx="12" cy="12" r="3.500"/>',
};
const icon = (name: string) => {
  const s = h('span', { html: `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">${ICONS[name]}</svg>` });
  return s.firstChild as HTMLElement;
};
const diffIcon = (d: number) => h(`span.diff.d${d}`);
const $ = (v: number) => `${v < 0 ? '-' : ''}$${Math.abs(Math.round(v)).toLocaleString()}`;
const metres = (units: number) => `${Math.round(units * M_PER_UNIT).toLocaleString()} m`;
const SKILL_COLORS = ['#2fa84f', '#2d7dd2', '#1c2230', '#c0392b'];
/** A point on the grade scale in words: 1.8 is "a hard Blue". */
const skisLike = (grade: number) => {
  const band = Math.min(3, Math.max(0, Math.floor(grade))), f = grade - band;
  return `${grade >= 4 ? 'worse than a' : f < 0.34 ? 'an easy' : f < 0.67 ? 'a' : 'a hard'} ${DIFF_NAMES[band]}`;
};

export interface AppHooks {
  save(): void;
  newGame(kind: 'demo' | 'empty' | 'random'): void;
  soundOn: () => boolean;
  setSound: (on: boolean) => void;
}

type PanelKind = 'none' | 'inspect' | 'guests' | 'finance' | 'ops' | 'menu' | 'inbox';
const SKY_ICON: Record<Sky, string> = { clear: '☀', cloudy: '☁', snow: '❄', storm: '🌨', rain: '🌧' };
const temp = (t: number) => `${t > 0 ? '+' : ''}${Math.round(t)}°`;
const STAFF_INFO: Record<StaffRole, [string, string]> = {
  groomers: ['Groomers', 'Each drives one snowcat through the night.'],
  mechanics: ['Lift mechanics', 'Fewer breakdowns, and much faster repairs.'],
  patrol: ['Ski patrol', 'Wait at the top of the lifts, sled the injured down, and sweep every run after last chair. They alternate: one tows a rescue sled, the next works a dog.'],
  operators: ['Operators', 'Run the lifts, ticket windows, lodges and huts. Each rides out by snowmobile to open up.'],
};

export class UI {
  private live: (() => void)[] = [];
  private panelLive: (() => void)[] = [];
  private panelEl: HTMLElement | null = null;
  private panel: PanelKind = 'none';
  private dock = h('div.dock');
  private leftcol = h('div.leftcol');
  private labelsEl = h('div.labels');
  private toasts = h('div.toasts');
  /** The newest notice the player has had the inbox open for. */
  private seenNotice = 0;
  private labelEls = new Map<string, HTMLElement>();
  private slopeKey: HTMLElement | null = null;
  private showLabels = true;
  private submenu: 'none' | 'lift' | 'run' | 'building' | 'terrain' = 'none';
  private acc = 0;
  private lastGoal = -2;
  private lastIssues = '';
  private seasonCard = h('div.card.goal.season');
  private modal: HTMLElement | null = null;

  constructor(private root: HTMLElement, private game: Game, private world: World, private rig: CameraRig, private tools: Tools, private hooks: AppHooks) {
    root.innerHTML = '';
    root.append(this.labelsEl, this.buildTopBar(), this.leftcol, this.dock, this.toasts);
    tools.onChange = () => this.onToolChange();
    game.on('toast', (text: string, kind: string, notice?: Notice) => this.toast(text, kind, notice));
    game.on('structures', () => {
      tools.validate();
      this.syncLabels();
      if (this.panel === 'inspect') this.renderPanel();
    });
    game.on('seasonEnd', (report: SeasonReport) => this.showReport(report));
    game.on('bankrupt', () => this.showBankrupt());
    this.buildSeasonCard();
    this.renderDock();
    this.syncLabels();
    this.tick();
  }

  // ---------------------------------------------------------------- the season

  /** A standing card in the corner: where the winter is up to and how it stands against the board's targets. */
  private buildSeasonCard() {
    const g = this.game;
    const title = h('small'), sub = h('div.sub');
    const row = (label: string) => {
      const bar = h('i'), val = h('span.num');
      return { el: h('div.row', h('span.lbl', label), h('div.bar', bar), val), bar, val };
    };
    const guests = row('Guests'), profit = row('Profit'), rating = row('Rating');
    this.seasonCard.append(title, sub, guests.el, profit.el, rating.el);
    this.seasonCard.title = 'Meet the targets by the end of the season for a bonus';
    this.seasonCard.addEventListener('click', () => this.togglePanel('finance'));
    const k = (v: number) => (Math.abs(v) >= 1000 ? `${v < 0 ? '-' : ''}$${(Math.abs(v) / 1000).toFixed(Math.abs(v) < 10000 ? 1 : 0)}k` : $(v));
    this.live.push(() => {
      const p = g.seasonProgress(), t = p.targets, w = g.weather;
      title.textContent = `Season ${g.seasonNo + 1} · ${PHASE_NAMES[w.phase]}`;
      sub.textContent = `${w.month}, day ${p.day} of ${SEASON_DAYS}${g.stars ? ` · ${'★'.repeat(Math.min(9, g.stars))}` : ''}`;
      const set = (r: typeof guests, cur: number, target: number, text: string) => {
        const done = cur >= target;
        r.bar.style.width = `${target > 0 ? Math.max(0, Math.min(100, (cur / target) * 100)) : done ? 100 : 0}%`;
        r.bar.style.background = done ? 'var(--good)' : '';
        r.val.textContent = text;
        r.val.classList.toggle('pos', done);
      };
      set(guests, p.guests, t.guests, `${p.guests.toLocaleString()} / ${t.guests.toLocaleString()}`);
      set(profit, p.profit, t.profit, t.profit > 0 ? `${k(p.profit)} / ${k(t.profit)}` : `${k(p.profit)} (break even)`);
      set(rating, p.rating, t.rating, `${p.rating}% / ${t.rating}%`);
    });
  }

  private closeModal() {
    this.modal?.remove();
    this.modal = null;
  }

  /** The end-of-season report: what the board asked for, what it got, and what it wants next. */
  private showReport(r: SeasonReport) {
    const g = this.game;
    this.closeModal();
    const speed = g.speed || 1;
    g.speed = 0;
    const next = g.targets;
    const line = (label: string, got: string, want: string, ok: boolean) =>
      h(`div.result.${ok ? 'ok' : 'miss'}`, h('span', ok ? '✓' : '✕'), h('b', label), h('em', got), h('small', `target ${want}`));
    const verdict = ['The board is not impressed. Next winter has to be better.', 'A start. The board expected more.', 'A solid winter. One target got away.', 'A triumph: every target met.'][r.stars];
    const el = h('div.start.modal', h('div.box',
      h('h1', { html: `Season ${r.season} <span>${'★'.repeat(r.stars)}${'☆'.repeat(3 - r.stars)}</span>` }),
      h('p', `${r.outlook}. ${verdict}`),
      line('Guests', r.guests.toLocaleString(), r.targets.guests.toLocaleString(), r.hit[0]),
      line('Operating profit', $(r.profit), r.targets.profit > 0 ? $(r.targets.profit) : 'break even', r.hit[1]),
      line('Average rating', `${r.rating}%`, `${r.targets.rating}%`, r.hit[2]),
      r.bonus ? h('p.bonus', `Bonus paid: ${$(r.bonus)}`) : h('p.bonus', 'No bonus this year.'),
      h('small', `Summer passes. Season ${g.seasonNo + 1}: ${g.weather.outlook(g.weather.season + 1).toLowerCase()} is forecast. The board wants ${next.guests.toLocaleString()} guests, ${next.profit > 0 ? `${$(next.profit)} profit` : 'to break even'} and a ${next.rating}% rating.`),
      h('button.choice.primary', { onclick: () => {
        this.closeModal();
        g.speed = speed;
      } }, h('b', `Open season ${g.seasonNo + 1}`), h('span', 'The snow guns are cold and the lifts are serviced'))));
    this.modal = el;
    this.root.append(el);
  }

  /** Out of money and out of credit: the game is over. */
  private showBankrupt() {
    const g = this.game;
    this.closeModal();
    const el = h('div.start.modal', h('div.box',
      h('h1', { html: 'Sold to <span>Vail Resorts</span>' }),
      h('p', `Nobody will lend to you any more. The resort has been overdrawn for ${RED_DAYS} days with every dollar of credit used, and you have been forced to sell to Vail Resorts.`),
      h('p', `${g.guestsTotal.toLocaleString()} guests skied here over ${g.day} day${g.day === 1 ? '' : 's'}. Lift tickets have already gone up.`),
      h('button.choice.primary', { onclick: () => this.hooks.newGame('empty') }, h('b', 'Start again'), h('span', 'A new empty mountain')),
      h('button.choice', { onclick: () => this.hooks.newGame('demo') }, h('b', 'Load the demo resort'), h('span', 'A small working resort to watch and expand'))));
    this.modal = el;
    this.root.append(el);
  }

  // ---------------------------------------------------------------- top bar

  private buildTopBar(): HTMLElement {
    const g = this.game;
    const stat = (label: string | (() => string), fn: () => string, cls?: () => string) => {
      const b = h('b.num'), small = h('small', typeof label === 'string' ? label : '');
      this.live.push(() => {
        b.textContent = fn();
        if (cls) b.className = 'num ' + cls();
        if (typeof label !== 'string') small.textContent = label();
      });
      return h('div.stat', small, b);
    };
    const today = () => g.operatingProfit;
    const meter = h('i');
    this.live.push(() => {
      meter.style.width = `${Math.round(g.rating)}%`;
      meter.style.background = g.rating > 66 ? 'var(--good)' : g.rating > 45 ? 'var(--warn)' : 'var(--bad)';
    });
    const speeds: [number, string][] = [[0, '❚❚'], [1, '▶'], [2, '▶▶'], [4, '▶▶▶']];
    const speedBtns = speeds.map(([s, label]) => {
      const b = h(`button${s === 2 ? '.hide-s' : ''}`, { title: s ? `${s}x speed` : 'Pause', onclick: () => (g.speed = s) }, label);
      this.live.push(() => b.classList.toggle('on', g.speed === s));
      return b;
    });
    return h('div.topbar',
      h('div.pill', { onclick: () => this.togglePanel('finance'), style: 'cursor:pointer' },
        stat('Cash', () => $(g.money), () => (g.money < 0 ? 'neg' : '')),
        h('div.sep.hide-s'),
        h('div.stat.hide-s', h('small', 'Today'), (() => {
          const b = h('b.num');
          this.live.push(() => {
            const v = today();
            b.textContent = (v >= 0 ? '+' : '') + $(v);
            b.className = 'num ' + (v >= 0 ? 'pos' : 'neg');
          });
          return b;
        })()),
      ),
      h('div.pill',
        stat(() => `${g.weather.month} · day ${g.weather.seasonDay + 1}/${SEASON_DAYS}${g.isOpen ? '' : ' · closed'}`, () => {
          const hr = Math.floor(g.hour), min = Math.floor((g.hour - hr) * 60 / 10) * 10;
          return `${hr}:${String(min).padStart(2, '0')}`;
        }),
      ),
      h('div.pill', { onclick: () => this.togglePanel('guests'), style: 'cursor:pointer' },
        stat('Guests', () => String(g.skiers.count)),
        h('div.sep'),
        h('div.stat', h('small', 'Rating'), h('div', { style: 'display:flex;align-items:center;gap:6px' },
          (() => {
            const b = h('b.num');
            this.live.push(() => (b.textContent = `${Math.round(g.rating)}%`));
            return b;
          })(),
          h('div.meter.hide-s', meter))),
      ),
      h('div.pill.hide-s', { onclick: () => this.togglePanel('ops'), style: 'cursor:pointer', title: 'Weather, snow and staff' },
        stat(() => `${SKY_ICON[g.weather.today.sky]} ${SKY_NAMES[g.weather.today.sky]}`, () => temp(g.weather.tempAt(g.hour))),
        h('div.sep'),
        stat('Snow base', () => `${Math.round(g.weather.base)} cm`, () => (g.weather.base < THIN_COVER + 10 ? 'neg' : '')),
      ),
      h('div.spacer'),
      h('div.pill.speed', ...speedBtns),
      (() => {
        // The inbox: everything that has popped up lately, with a count of what has not been looked at.
        const count = h('span.badge');
        const btn = h('button.pill.iconbtn.bell', { title: 'Notifications', onclick: () => this.togglePanel('inbox') }, '🔔', count);
        this.live.push(() => {
          const last = g.notices[g.notices.length - 1]?.id ?? 0;
          if (this.panel === 'inbox') this.seenNotice = last;
          const unread = g.notices.filter((n) => n.id > this.seenNotice).length;
          count.textContent = unread ? String(Math.min(99, unread)) : '';
          count.style.display = unread ? '' : 'none';
        });
        return btn;
      })(),
      h('button.pill.iconbtn', { title: 'Menu', onclick: () => this.togglePanel('menu') }, '☰'),
    );
  }

  // ---------------------------------------------------------------- dock

  private onToolChange() {
    const t = this.tools;
    if (t.active && this.panel !== 'none') this.setPanel('none');
    if (!t.active && t.selection && this.panel !== 'inspect') this.setPanel('inspect');
    else if (!t.selection && this.panel === 'inspect') this.setPanel('none');
    else if (this.panel === 'inspect') this.renderPanel();
    if (!t.active) this.submenu = 'none';
    this.renderDock();
  }

  private renderDock() {
    const t = this.tools, g = this.game;
    this.dock.innerHTML = '';
    // Labels must not swallow taps while building (lift tops are exactly where runs start).
    this.labelsEl.classList.toggle('passive', t.active);

    // Action bar: what is being placed, what it costs, and confirm / cancel.
    if (t.active) {
      const msg = h('div.msg', t.status);
      if (t.problem) msg.append(h('span.bad', t.problem));
      const btns = h('div.btns');
      if (t.kind === 'run') {
        const widthStep = t.runKind === 'track' ? 2 : t.runKind === 'glade' ? 6 : 4;
        btns.append(h('div.widthctl',
          h('button', { title: 'Narrower', onclick: () => t.setRunWidth(t.runWidth - widthStep) }, '−'),
          h('span', `${Math.round(t.runWidth * M_PER_UNIT)} m wide`),
          h('button', { title: 'Wider', onclick: () => t.setRunWidth(t.runWidth + widthStep) }, '+')));
        if (t.canUndo) btns.append(h('button.btn', { onclick: () => t.undo() }, 'Undo'));
      }
      if (t.kind === 'building') {
        btns.append(h(`button.btn${t.snap ? '.on' : ''}`, { title: 'Line up with roads and neighbouring buildings', onclick: () => t.setSnap(!t.snap) }, t.snap ? 'Snap: on' : 'Snap: off'));
        if (t.hasDraft) btns.append(h('button.btn', { onclick: () => t.rotate() }, 'Rotate'));
      }
      if (t.hasDraft || t.kind === 'bulldoze') {
        const label = t.kind === 'bulldoze' ? t.confirmLabel : `${t.confirmLabel}${t.cost ? ' ' + $(t.cost) : ''}`;
        btns.append(h('button.btn.primary', { disabled: !t.canConfirm, onclick: () => t.confirm() }, label));
      }
      btns.append(h('button.btn', { onclick: () => t.cancel() }, t.hasDraft ? 'Cancel' : 'Done'));
      const bar = h('div.action', msg);
      if (t.chips.length) bar.append(h('div.chips', ...t.chips.map((c) => h(`span.chip.${c.ok ? 'ok' : 'no'}`, c.text))));
      bar.append(btns);
      this.dock.append(bar);
    }

    // Type picker for lifts, runs and buildings.
    if (this.submenu === 'run') {
      this.dock.append(h('div.submenu', ...RUN_KIND_ORDER.map((k) => {
        const def = RUN_KINDS[k];
        return h(`button.option${t.kind === 'run' && t.runKind === k ? '.on' : ''}`, { onclick: () => this.pickType('run', k) },
          h('b', def.name), h('em', `${def.minWidth * M_PER_UNIT}–${def.maxWidth * M_PER_UNIT} m wide`), h('span', def.blurb));
      })));
    } else if (this.submenu === 'lift') {
      this.dock.append(h('div.submenu', ...LIFT_ORDER.map((k) => {
        const lt = LIFT_TYPES[k];
        return h(`button.option${t.kind === 'lift' && t.liftType === k ? '.on' : ''}`, { onclick: () => this.pickType('lift', k) },
          h('b', lt.name), h('em', `from ${$(lt.baseCost + lt.costPerUnit * lt.minLen)}`), h('span', lt.blurb));
      })));
    } else if (this.submenu === 'building') {
      this.dock.append(h('div.submenu', ...BUILDING_ORDER.map((k) => {
        const bt = BUILDING_TYPES[k];
        return h(`button.option${t.kind === 'building' && t.buildingType === k ? '.on' : ''}`, { onclick: () => this.pickType('building', k) },
          h('b', bt.name), h('em', $(bt.cost)), h('span', bt.blurb));
      }), h(`button.option${t.kind === 'lot' ? '.on' : ''}`, { onclick: () => {
        if (matchMedia('(max-width: 760px)').matches) this.submenu = 'none';
        t.setTool('lot');
      } }, h('b', 'Car Park'), h('em', `~${$(LOT_COST_PER_BAY + 70)}/bay`), h('span', 'Clear and seal ground beside a road. Drag it out and the bays, lanes, way in and way out lay themselves out to fit.')),
      h(`button.option${t.kind === 'road' ? '.on' : ''}`, { onclick: () => {
        if (matchMedia('(max-width: 760px)').matches) this.submenu = 'none';
        t.setTool('road');
      } }, h('b', 'Road'), h('em', `${$(ROAD_COST_PER_UNIT * 50)}/100 m`), h('span', 'Branch off the valley road to reach new car parks and base areas.'))));
    }

    if (this.submenu === 'terrain') {
      const modes: [string, string, string][] = [
        ['level', 'Level', 'Pull the ground towards the height where you tap. Makes benches and gentle pitches.'],
        ['smooth', 'Smooth', 'Round off lumps and gullies.'],
        ['raise', 'Raise', 'Push the ground up into a mound or ramp.'],
        ['lower', 'Lower', 'Dig the ground down into a cut or bowl.'],
      ];
      this.dock.append(h('div.submenu', ...modes.map(([k, name, blurb]) =>
        h(`button.option${t.kind === 'terrain' && t.sculptMode === k ? '.on' : ''}`, { onclick: () => {
          if (matchMedia('(max-width: 760px)').matches) this.submenu = 'none';
          t.setTool('terrain', k);
        } }, h('b', name), h('span', blurb)))));
    }

    const tool = (name: string, label: string, on: boolean, fn: () => void, cls = '') =>
      h(`button.tool${on ? '.on' : ''}${cls}`, { onclick: fn, title: label }, icon(name), label);
    this.dock.append(h('div.toolbar',
      tool('lift', 'Lifts', t.kind === 'lift', () => {
        this.submenu = 'lift';
        if (t.kind === 'lift') this.renderDock();
        else t.setTool('lift', t.liftType);
      }),
      tool('run', 'Runs', t.kind === 'run', () => {
        this.submenu = 'run';
        if (t.kind === 'run') this.renderDock();
        else t.setTool('run', t.runKind);
      }),
      tool('build', 'Build', t.kind === 'building' || t.kind === 'road' || t.kind === 'lot', () => {
        this.submenu = 'building';
        if (t.kind === 'building' || t.kind === 'road' || t.kind === 'lot') this.renderDock();
        else t.setTool('building', t.buildingType);
      }),
      tool('terrain', 'Shape', t.kind === 'terrain', () => {
        this.submenu = 'terrain';
        if (t.kind === 'terrain') this.renderDock();
        else t.setTool('terrain', t.sculptMode);
      }),
      tool('bulldoze', 'Demolish', t.kind === 'bulldoze', () => {
        this.submenu = 'none';
        t.setTool(t.kind === 'bulldoze' ? 'select' : 'bulldoze');
      }),
      h('div.sep'),
      tool('slope', 'Slopes', this.world.ground.showSlope, () => this.toggleSlope(), '.toggle'),
      tool('labels', 'Labels', this.showLabels, () => {
        this.showLabels = !this.showLabels;
        this.syncLabels();
        this.renderDock();
      }, '.toggle'),
      h('div.sep.hide-s'),
      tool('guests', 'Guests', this.panel === 'guests', () => this.togglePanel('guests'), '.toggle.hide-s'),
      tool('money', 'Finance', this.panel === 'finance', () => this.togglePanel('finance'), '.toggle.hide-s'),
      tool('ops', 'Mountain', this.panel === 'ops', () => this.togglePanel('ops'), '.toggle'),
    ));
    void g;
  }

  /** Choose a lift or building type. On phones the picker then folds away to free up the screen. */
  private pickType(kind: 'lift' | 'run' | 'building', key: string) {
    if (matchMedia('(max-width: 760px)').matches) this.submenu = 'none';
    this.tools.setTool(kind, key);
  }

  private toggleSlope() {
    const ground = this.world.ground;
    ground.showSlope = !ground.showSlope;
    ground.redraw();
    this.slopeKey?.remove();
    this.slopeKey = null;
    if (ground.showSlope) {
      const names = ['Green: beginners', 'Blue: intermediate', 'Black: advanced', 'Double black: experts'];
      this.slopeKey = h('div.card.slopekey', ...names.map((n, i) => h('div', h('i', { style: `background:${SLOPE_OVERLAY[i]}` }), n)));
      this.root.append(this.slopeKey);
    }
    this.renderDock();
  }

  // ---------------------------------------------------------------- panels

  private togglePanel(kind: PanelKind) {
    if (this.tools.active) this.tools.setTool('select');
    if (this.tools.selection) this.tools.select(null);
    this.setPanel(this.panel === kind ? 'none' : kind);
    this.renderDock();
  }

  private setPanel(kind: PanelKind) {
    this.panel = kind;
    this.renderPanel();
  }

  private renderPanel() {
    this.panelEl?.remove();
    this.panelEl = null;
    this.panelLive = [];
    if (this.panel === 'none') return;
    const body = h('div.panel');
    const close = () => {
      if (this.panel === 'inspect') this.tools.select(null);
      else {
        this.setPanel('none');
        this.renderDock();
      }
    };
    const head = (title: Child, sub?: Child) =>
      h('div.head', h('div.grow', typeof title === 'string' ? h('h2', title) : title, sub ? h('div.sub', sub) : null), h('button.x', { onclick: close, title: 'Close' }, '✕'));
    const kv = (rows: [string, () => string][]) => {
      const grid = h('div.kv');
      for (const [k, fn] of rows) {
        const b = h('b.num');
        this.panelLive.push(() => (b.textContent = fn()));
        grid.append(h('span', k), b);
      }
      return grid;
    };
    const nameInput = (value: string, set: (v: string) => void) =>
      h('input.name', { value, maxLength: 28, spellcheck: false, onchange: (e: Event) => {
        const v = (e.target as HTMLInputElement).value.trim();
        if (v) {
          set(v);
          this.syncLabels();
        }
      } });
    const issues = (kind: string, id: number) => {
      const mine = this.game.issues.filter((i) => i.kind === kind && i.id === id);
      return mine.map((i) => h('div.note', i.text.split(': ').slice(1).join(': ')));
    };

    const g = this.game, sel = this.tools.selection;
    if (this.panel === 'inspect' && sel) {
      if (sel.kind === 'lift') {
        const l = g.liftById(sel.id);
        if (!l) return;
        const toggle = h('button.btn.light.small', { onclick: () => g.setLiftOpen(l.id, !l.open) }, l.open ? 'Switch off' : 'Switch on');
        const status = h('span');
        this.panelLive.push(() => {
          status.textContent = `${l.type.name} · ${!l.open ? 'Switched off' : l.unstaffed ? (g.crew.working ? 'Waiting for its operator' : 'Operator off duty') : l.broken ? 'Broken down' : l.windHold ? 'On wind hold' : l.cycle === 'launching' ? `Bringing the ${l.type.family === 'cabin' ? 'cabins' : 'chairs'} out of the barn` : l.accepting ? (l.closingSoon ? 'Last chair soon' : 'Running') : l.cycle === 'stowing' ? `Putting the ${l.type.family === 'cabin' ? 'cabins' : 'chairs'} away for the night` : l.reserved > 0 && l.running ? 'Turning for ski patrol' : l.running ? 'Clearing the line' : `Closed until ${l.openHour}:00${l.garaged ? ` · ${l.type.family === 'cabin' ? 'cabins' : 'chairs'} in the barn` : ''}`}`;
        });
        const stepper = (label: string, get: () => number, set: (v: number) => void) => {
          const val = h('b.num');
          this.panelLive.push(() => (val.textContent = `${get()}:00`));
          return h('div.stepper', h('span', label),
            h('button', { title: 'Earlier', onclick: () => set(get() - 1) }, '−'), val,
            h('button', { title: 'Later', onclick: () => set(get() + 1) }, '+'));
        };
        const comfortBar = h('i'), comfortVal = h('span.num'), comfortText = h('div.hint');
        this.panelLive.push(() => {
          const c = g.liftComfort(l);
          comfortBar.style.width = `${c}%`;
          comfortBar.className = c > 60 ? '' : c > 35 ? 'mid' : 'low';
          comfortVal.textContent = String(c);
          const exposed = l.shelter < 0.5 && c < l.comfort() - 6;
          comfortText.textContent = l.steep > 0 ? `Built ${Math.round(l.steep)}° steeper than a ${l.type.name} is meant for. ${l.tumblesToday ? `${l.tumblesToday} of today's ${l.ridersToday} riders fell off.` : 'Most riders will fall off.'}`
            : exposed ? 'Riders are out in the cold. Bubbles would shelter them.'
            : c > 75 ? 'A ride guests look forward to.'
              : c > 45 ? 'A decent ride up.'
                : l.type.family === 'surface' ? 'Hard work: guests put up with it for a short hop.' : 'A long, bare ride. Upgrades would help.';
        });
        const upgrades = LIFT_UPGRADE_ORDER.filter((k) => LIFT_UPGRADES[k].fits(l.type)).map((k) => {
          const def = LIFT_UPGRADES[k];
          const btn = h('button.upgrade', { onclick: () => g.setLiftUpgrade(l.id, k) }) as HTMLButtonElement;
          const tag = h('em');
          btn.append(h('b', def.name(l.type)), tag, h('span', def.blurb));
          this.panelLive.push(() => {
            const first = l.has(k) ? null : def.needs?.(l);
            btn.classList.toggle('on', l.has(k));
            tag.textContent = l.has(k) ? 'Fitted' : first ? `Needs ${LIFT_UPGRADES[first].name(l.type).toLowerCase()}` : $(def.cost(l));
            btn.disabled = !!first;
          });
          return btn;
        });
        body.append(head(nameInput(l.name, (v) => (l.name = v)), status),
          ...issues('lift', l.id),
          h('div.gauge', h('span', 'Comfort'), h('div.bar', comfortBar), comfortVal),
          comfortText,
          ...(upgrades.length ? [h('h3', 'Upgrades'), ...upgrades] : []),
          h('h3', 'Operating hours'),
          stepper('Opens', () => l.openHour, (v) => g.setLiftHours(l.id, v, l.closeHour)),
          stepper('Closes', () => l.closeHour, (v) => g.setLiftHours(l.id, l.openHour, v)),
          h('div.hint', 'Every hour it turns costs money. Guests head home after the last lift closes.'),
          h('h3', 'Today'),
          kv([
            ['Running cost', () => `${$(l.runCost)}/hr`],
            ['Spent running it', () => $(l.costToday)],
            ['Riders', () => `${l.ridersToday}`],
            ['In the queue', () => (l.sideLanes ? `${l.queue.length} + ${l.singles.length} singles, ${l.school.length} ski school` : `${l.queue.length}`)],
            ['Typical wait', () => `${Math.round(l.waitAvg)} s`],
          ]),
          h('h3', 'The lift'),
          kv([
            ['Length', () => metres(l.L)],
            ['Vertical rise', () => metres(l.plan.rise)],
            ['Ride time', () => `${Math.round(l.rideTime)} s`],
            ['Seats per carrier', () => `${l.seats}`],
            ['Capacity', () => `${l.capacityPerHour} guests/hr`],
            ['Stops for wind', () => (l.type.surface ? 'Never' : l.topAltitude > l.windLimit ? 'In any storm' : 'Rides storms out')],
          ]),
          h('div.rowbtns', toggle,
            h('button.btn.light.small', { onclick: () => this.rig.focusOn((l.a.x + l.b.x) / 2, (l.a.z + l.b.z) / 2, Math.max(260, l.L * 1.5)) }, 'Show'),
            h('button.btn.danger.small', { onclick: () => this.tools.demolish(sel) }, `Demolish (-${$(demolitionCost(l.plan.cost))})`)));
      } else if (sel.kind === 'run') {
        const r = g.runById(sel.id);
        if (!r) return;
        const snowBar = h('i'), snowVal = h('span.num'), snowText = h('div.hint');
        this.panelLive.push(() => {
          const c = Math.round(r.condition);
          snowBar.style.width = `${c}%`;
          snowBar.className = c > 60 ? '' : c > 30 ? 'mid' : 'low';
          snowVal.textContent = String(c);
          snowText.textContent = r.closed === 'snow' ? 'Closed: there is not enough snow to ski on.'
            : r.shut ? 'Roped off. Nobody skis it until you reopen it.'
            : r.awaitingCat || (r.grooming && g.isOpen) ? 'Closed to guests while the snowcat works on it.'
            : g.avalanches.closedForControl(r) ? (g.avalanches.running(r.id) ? 'Closed: an avalanche is coming down it.' : `Closed for avalanche control: ${Math.round(r.load)} cm of new snow is lying on its steepest pitch. It opens once ski patrol has skied it.`)
            : g.avalanches.danger(r) > 0 ? `Loaded with ${Math.round(r.load)} cm of new snow and open, with no ski patrol to make it safe. A skier could set off an avalanche: rope it off.`
            : r.grooming ? 'A snowcat is grooming it now.'
              : r.rough ? (r.groomable ? `Skied into moguls: it skis like a ${DIFF_NAMES[r.rating]} run until it is groomed.` : 'Skied into moguls. The next good snowfall will fill them in.')
                : r.depth < THIN_COVER ? 'Thin cover: rocks are showing and the snow wears fast.'
                  : c > 85 ? (r.groomable ? 'Fresh corduroy. Guests love it.' : 'Soft and barely tracked. Good skiers love it.')
                    : c > 45 ? 'Skied in, still pleasant.'
                      : 'Chopped up and bumpy. Less skilled guests are not enjoying it.';
        });
        const riskBar = h('i'), riskVal = h('span.num'), riskText = h('div.hint');
        this.panelLive.push(() => {
          const now = g.challenge(r), extra = now - r.plan.grade;
          const v = Math.round(Math.max(0, Math.min(1, (extra + 0.15) / 1.6)) * 100);
          riskBar.style.width = `${v}%`;
          riskBar.className = v < 25 ? '' : v < 55 ? 'mid' : 'low';
          riskVal.textContent = String(v);
          const hz = r.hazards();
          const why = [hz.moguls > 0.2 ? 'moguls' : '', hz.ice > 0.12 ? 'scraped, icy snow' : '', hz.thin > 0.08 ? 'thin cover' : '', hz.crowd > 0.08 ? 'crowding' : '', g.weatherGrades > 0 ? 'the weather' : ''].filter(Boolean);
          riskText.textContent = extra > 0.2
            ? `Graded ${skisLike(r.plan.grade)}, but with ${why.join(', ') || 'the snow as it is'} it skis like ${skisLike(now)} today. Guests of its grade are out of their depth, and that is when they get hurt.`
            : extra < -0.05 ? `Groomed, it skis a touch easier than its grade (${skisLike(r.plan.grade)}).` : `It skis as graded: ${skisLike(r.plan.grade)}.`;
        });
        const shut = h('button.btn.light.small', { onclick: () => g.setRunShut(r.id, !r.shut) });
        this.panelLive.push(() => {
          shut.textContent = r.shut ? 'Reopen the run' : 'Close the run';
          shut.classList.toggle('active', r.shut);
        });
        const nightly = h('button.btn.light.small', { onclick: () => g.setRunGroom(r.id, !r.groom) });
        const now = h('button.btn.light.small', { onclick: () => g.groomNow(r.id) });
        const steep = h('div.hint');
        this.panelLive.push(() => {
          nightly.textContent = r.groom ? 'Groomed every night' : 'Left ungroomed: turn on';
          nightly.classList.toggle('active', r.groom);
          now.textContent = `Send a snowcat now (${$(g.groomNowCost(r))})`;
          (now as HTMLButtonElement).disabled = r.condition > 97 || r.grooming || (r.needsWinch && !r.winch);
          steep.textContent = r.needsWinch && !r.winch ? `With pitches of ${Math.round(r.plan.maxSlope)}° this run is too steep for a snowcat. A winch anchor fixes that; otherwise it stays a bumps run.` : '';
          steep.style.display = steep.textContent ? '' : 'none';
        });
        const upgrade = (key: RunUpgrade, name: string, blurb: string, allowed = true) => {
          const btn = h('button.upgrade', { onclick: () => g.setRunUpgrade(r.id, key, !r[key]) }) as HTMLButtonElement;
          const tag = h('em');
          btn.append(h('b', name), tag, h('span', blurb));
          this.panelLive.push(() => {
            btn.classList.toggle('on', r[key]);
            tag.textContent = r[key] ? 'Installed' : allowed ? $(g.runUpgradeCost(r, key)) : 'Not possible here';
            btn.disabled = !r[key] && !allowed;
          });
          return btn;
        };
        const kindName = r.kind === 'piste' ? 'run' : r.def.name.toLowerCase();
        body.append(head(nameInput(r.name, (v) => (r.name = v)), h('span', diffIcon(r.difficulty), ` ${DIFF_NAMES[r.difficulty]} ${kindName}`)),
          ...issues('run', r.id),
          h('h3', 'Snow'),
          h('div.gauge', h('span', 'Surface'), h('div.bar', snowBar), snowVal),
          snowText,
          kv([['Snow depth', () => `${Math.round(r.depth)} cm${r.madeSnow > 1 ? ` (${Math.round(r.madeSnow)} machine-made)` : ''}`]]),
          ...(r.groomable ? [h('div.rowbtns', nightly, now), steep]
            : [h('div.hint', 'A glade is left as nature made it: no snowcats, no snow guns. Snowfalls fill it back in, and it skis a grade harder than its pitch.')]),
          h('h3', 'Safety'),
          h('div.gauge', h('span', 'Hazard'), h('div.bar', riskBar), riskVal),
          riskText,
          kv([
            ['Falls today', () => `${r.fallsToday}`],
            ['Guests hurt today', () => `${r.injuriesToday}`],
          ]),
          h('div.rowbtns', shut),
          ...(r.groomable ? [
            h('h3', 'Upgrades'),
            upgrade('snowmaking', 'Snowmaking', 'Snow guns build up cover on cold nights.'),
            upgrade('lit', 'Floodlights', 'Stays open after dark for night skiing.'),
            ...(r.kind === 'piste' ? [
              upgrade('winch', 'Winch anchor', 'Lets snowcats groom the steepest pitches.', r.needsWinch || r.winch),
              upgrade('park', 'Terrain park', 'Jumps, rails and boxes. Boarders love it.', r.parkable || r.park)] : [])] : []),
          h('h3', 'The run'),
          kv([
            ['Length', () => metres(r.length)],
            ['Vertical drop', () => metres(r.plan.drop)],
            ['Average pitch', () => `${Math.round(r.plan.avgSlope)}°`],
            ['Steepest pitch', () => `${Math.round(r.plan.maxSlope)}°`],
            ['Width', () => metres(r.width)],
            ['Skiers right now', () => `${r.skiers}`],
            ['Descents today', () => `${r.visitsToday}`],
          ]),
          h('div.rowbtns',
            h('button.btn.light.small', { onclick: () => this.rig.focusOn(r.plan.x[r.plan.n >> 1], r.plan.z[r.plan.n >> 1], Math.max(260, r.length * 1.4)) }, 'Show'),
            h('button.btn.danger.small', { onclick: () => this.tools.demolish(sel) }, `Remove (+${$(runCost(r.plan, r.width, r.kind) * 0.3)})`)));
      } else if (sel.kind === 'building') {
        const b = g.buildingById(sel.id);
        if (!b) return;
        body.append(head(nameInput(b.name, (v) => (b.name = v)), `${b.type.name} · ${!b.open ? 'Closed' : b.staffed ? 'Open' : 'Waiting for staff'}`), h('div.hint', b.type.blurb));
        if (b.type.school) {
          // Which classes it can run depends on what there is to teach on.
          const classes = h('div.hint');
          this.panelLive.push(() => {
            const ok = g.schoolClasses;
            classes.textContent = SCHOOL_CLASSES.map((c, i) => `${ok[i] ? '✓' : '✗'} ${c.name}${ok[i] ? '' : ` (needs ${c.needs})`}`).join(' · ');
          });
          body.append(h('h3', 'Classes'), classes);
        }
        if (b.type.fixed) {
          const desk = () => g.tickets.desk(b.id);
          const val = h('b.num', $(b.price));
          const up = h('button.upgrade', { onclick: () => g.upgradeBase() }) as HTMLButtonElement;
          const tag = h('em'), what = h('span');
          up.append(h('b', 'Extend the lodge'), tag, what);
          this.panelLive.push(() => {
            const next = BASE_LEVELS[b.level];
            tag.textContent = next ? $(next.cost) : 'As big as it gets';
            what.textContent = next ? `${next.windows} ticket windows instead of ${b.windows}, and room for ${next.capacity} in the canteen and toilets instead of ${b.capacity}.` : 'Six ticket windows and a canteen for forty.';
            up.disabled = !next;
            up.classList.toggle('on', !next);
          });
          body.append(...issues('building', b.id),
            h('h3', `Level ${b.level} of ${BASE_LEVELS.length} · ${BASE_LEVELS[b.level - 1].name}`), up,
            h('h3', 'Tickets'), kv([
              ['Windows', () => `${b.windows}`],
              ['In the queue', () => `${desk()?.queue.length ?? 0}`],
              ['Sold today', () => `${desk()?.soldToday ?? 0}`],
              ['Typical wait', () => `${Math.round(g.tickets.waitAvg)} s`],
            ]),
            h('div.hint', 'Every guest buys a ticket before anything else. When the queue here gets long, extend the lodge or build a ticket kiosk where guests arrive.'),
            h('h3', 'Canteen meal'), h('div.slider',
              h('input', { type: 'range', min: 2, max: b.type.price * 3, step: 1, value: b.price, oninput: (e: Event) => {
                b.price = +(e.target as HTMLInputElement).value;
                val.textContent = $(b.price);
              } }), val),
            h('div.hint', `Plain food, and free toilets. Guests grumble above ${$(b.type.price * 1.6)}. A proper lodge or a hut up the hill feeds people better.`),
            h('h3', 'Today'), kv([
              ['Guests inside', () => `${b.occupants} / ${b.capacity}`],
              ['Visits', () => `${b.visitsToday}`],
              ['Canteen income', () => $(b.incomeToday)],
              ['Upkeep', () => `${$(b.type.upkeep)}/hr`],
            ]));
          this.panelEl = body;
          this.root.append(body);
          for (const fn of this.panelLive) fn();
          return;
        }
        if (b.type.toilet) {
          const show = (v: number) => (v === 0 ? 'Free' : `$${v.toFixed(2)}`);
          const val = h('b.num', show(b.price));
          body.append(h('h3', 'Charge per visit'), h('div.slider',
            h('input', { type: 'range', min: 0, max: TOILET_MAX, step: 0.5, value: b.price, oninput: (e: Event) => {
              b.price = +(e.target as HTMLInputElement).value;
              val.textContent = show(b.price);
            } }), val),
            h('div.hint', `Above $${TOILET_FAIR}.00 most guests would rather hold it, until they really cannot.`));
        } else if (b.type.beds) {
          const val = h('b.num', $(b.price));
          const fair = h('div.hint');
          this.panelLive.push(() => {
            const f = g.skiers.fairRoom(b);
            fair.textContent = `Guests reckon about ${$(f)} a night is fair here; a better resort rating lets you charge more. ${b.price > f * 1.5 ? 'At this rate few will book.' : b.price < f * 0.8 ? 'A bargain: it will fill.' : ''}`;
          });
          body.append(h('h3', 'Nightly rate per guest'), h('div.slider',
            h('input', { type: 'range', min: 20, max: b.type.price * 3, step: 5, value: b.price, oninput: (e: Event) => {
              b.price = +(e.target as HTMLInputElement).value;
              val.textContent = $(b.price);
            } }), val), fair);
        } else if (b.type.price > 0) {
          const val = h('b.num', $(b.price));
          body.append(h('h3', b.type.hire ? 'Hire per guest' : b.type.school ? 'Price per lesson' : 'Price per visit'), h('div.slider',
            h('input', { type: 'range', min: 2, max: b.type.price * 3, step: 1, value: b.price, oninput: (e: Event) => {
              b.price = +(e.target as HTMLInputElement).value;
              val.textContent = $(b.price);
            } }), val),
            h('div.hint', `Guests grumble above ${$(b.type.price * 1.6)}.`));
        }
        body.append(...issues('building', b.id), h('h3', 'Today'), kv(b.type.beds ? [
          ['Beds booked tonight', () => `${b.booked} / ${b.type.beds}`],
          ['In bed now', () => `${b.asleep}`],
          ['Check-ins', () => `${b.visitsToday}`],
          ['Room income', () => $(b.incomeToday)],
          ['Upkeep', () => `${$(b.type.upkeep)}/hr`],
        ] : [
          ['Guests inside', () => `${b.occupants} / ${b.capacity}`],
          [b.type.school ? 'Lessons' : b.type.hire ? 'Hires' : 'Visits', () => `${b.visitsToday}`],
          ['Income', () => $(b.incomeToday)],
          ['Upkeep', () => `${$(b.type.upkeep)}/hr`],
        ]),
          h('div.rowbtns',
            h('button.btn.light.small', { onclick: () => g.setBuildingOpen(b.id, !b.open) }, b.open ? 'Close' : 'Open'),
            h('button.btn.danger.small', { onclick: () => this.tools.demolish(sel) }, `Demolish (-${$(demolitionCost(b.type.cost))})`)));
      } else if (sel.kind === 'lot') {
        const l = g.lotById(sel.id);
        if (!l) return;
        body.append(head(nameInput(l.name, (v) => (l.name = v)), `Car park · ${!l.open ? 'Closed' : l.connected ? 'Open' : 'No road'}`),
          h('div.hint', 'Sealed ground beside a road, painted with as many bays as fit. Resize it and the bays repaint. Cars come in one side and leave by the other.'),
          ...issues('lot', l.id), h('h3', 'Today'), kv([
            ['Bays', () => `${l.bays} (${l.layout.rows} row${l.layout.rows === 1 ? '' : 's'} of ${l.layout.perRow})`],
            ['Room for', () => `${l.bays * CAR_SEATS} guests`],
            ['Cars parked', () => `${g.traffic.parkedIn(l.id)} / ${l.bays}`],
            ['Size', () => `${metres(l.w)} × ${metres(l.d)}`],
            ['Road', () => (l.connected ? 'Way in and way out connected' : 'None: nobody can reach it')],
            ['Upkeep', () => `${$(l.upkeep)}/hr`],
          ]),
          h('div.rowbtns',
            h('button.btn.light.small', { onclick: () => this.tools.resizeLot(l.id) }, 'Resize'),
            h('button.btn.light.small', { onclick: () => g.setLotOpen(l.id, !l.open) }, l.open ? 'Close' : 'Open'),
            h('button.btn.danger.small', { onclick: () => this.tools.demolish(sel) }, `Demolish (-${$(demolitionCost(l.cost))})`)));
      } else {
        const sk = g.skiers.get(sel.id);
        const gauge = (label: string, fn: () => number, invert = false) => {
          const bar = h('i'), val = h('span.num');
          this.panelLive.push(() => {
            const v = Math.round(fn());
            bar.style.width = `${v}%`;
            const score = invert ? 100 - v : v;
            bar.className = score > 60 ? '' : score > 30 ? 'mid' : 'low';
            val.textContent = String(v);
          });
          return h('div.gauge', h('span', label), h('div.bar', bar), val);
        };
        const doing = h('div.sub');
        const list = h('ul.thoughts');
        let shown = '';
        this.panelLive.push(() => {
          if (!sk.alive) {
            this.tools.select(null);
            return;
          }
          doing.textContent = this.describe(sk);
          const key = sk.thoughts.map((t) => t.text).join('|');
          if (key !== shown) {
            shown = key;
            list.innerHTML = '';
            for (const t of [...sk.thoughts].reverse()) list.append(h(`li.${t.mood > 0 ? 'good' : t.mood < 0 ? 'bad' : 'meh'}`, `“${t.text}”`));
            if (!sk.thoughts.length) list.append(h('li', 'Nothing on their mind yet.'));
          }
        });
        const follow = h('button.btn.light.small', { onclick: () => {
          this.rig.follow = this.rig.follow === sk ? null : sk;
          if (this.rig.follow) this.rig.focusOn(sk.x, sk.z, Math.min(this.rig.dist, 260));
        } }, 'Follow');
        this.panelLive.push(() => (follow.textContent = this.rig.follow === sk ? 'Stop following' : 'Follow'));
        body.append(head(h('h2', h('span.dot', { style: `background:#${sk.jacket.toString(16).padStart(6, '0')};width:14px;height:14px` }), sk.name),
          (() => {
            const who = h('span');
            this.panelLive.push(() => {
              const hotel = sk.hotelId >= 0 ? g.buildingById(sk.hotelId) : undefined;
              who.textContent = `${SKILL_NAMES[sk.skill]} ${sk.boarder ? 'snowboarder' : 'skier'}${hotel ? ` · staying at ${hotel.name}${sk.nights > 0 ? ` (${sk.nights} more night${sk.nights === 1 ? '' : 's'})` : ''}` : sk.resident ? ' · last day of their stay' : ''}`;
            });
            return who;
          })()), doing,
          h('h3', 'Skiing'), gauge('Ability', () => (sk.ability / 4) * 100),
          (() => {
            const note = h('div.hint');
            this.panelLive.push(() => {
              const run = sk.runId >= 0 ? g.runById(sk.runId) : undefined;
              const m = run ? g.skiers.margin(sk, run) : 0;
              note.textContent = `Comfortable up to ${skisLike(Math.min(sk.skill + 0.99, sk.ability + 0.5))}.${sk.learned > 0.02 ? ` Has improved ${Math.round(sk.learned * 25)}% since arriving.` : ''}${run ? (m > 0.3 ? ` ${run.name} is beyond them right now.` : m > 0 ? ` ${run.name} is stretching them.` : '') : ''}`;
            });
            return note;
          })(),
          h('h3', 'Mood'), gauge('Happy', () => sk.happiness), gauge('Hunger', () => sk.hunger, true), gauge('Toilet', () => sk.bladder, true), gauge('Energy', () => sk.energy),
          kv([['Runs skied', () => `${sk.runCount}`], ['Lift rides', () => `${sk.rideCount}`], ['Spent', () => $(sk.spent)]]),
          h('h3', 'Thoughts'), list, h('div.rowbtns', follow));
      }
    } else if (this.panel === 'guests') {
      const mix = h('div.mix'), legend = h('div.legend'), list = h('ul.thoughts'), away = h('div');
      let shown = '';
      this.panelLive.push(() => {
        const counts = [0, 0, 0, 0];
        for (const s of g.skiers.pool) if (s.alive) counts[s.skill]++;
        const total = Math.max(1, g.skiers.count);
        mix.innerHTML = '';
        legend.innerHTML = '';
        counts.forEach((c, i) => {
          mix.append(h('div', { style: `width:${(c / total) * 100}%;background:${SKILL_COLORS[i]}` }));
          legend.append(h('span', h('span.dot', { style: `background:${SKILL_COLORS[i]}` }), `${SKILL_NAMES[i]} ${c}`));
        });
        const top = [...g.thoughts.values()].sort((a, b) => b.count - a.count).slice(0, 8);
        const key = top.map((t) => t.text + t.count).join('|');
        if (key !== shown) {
          shown = key;
          list.innerHTML = '';
          for (const t of top) list.append(h(`li.${t.mood > 0 ? 'good' : t.mood < 0 ? 'bad' : 'meh'}`, `“${t.text}”`, h('b.num', `×${t.count}`)));
          if (!top.length) list.append(h('li', 'No guests have spoken up yet today.'));
        }
        const missing = g.skiers.viableSkills().map((ok, i) => (ok ? null : SKILL_NAMES[i].toLowerCase() + 's')).filter(Boolean);
        away.innerHTML = '';
        if (g.lifts.length && missing.length) away.append(h('div.note', `Nothing suitable for ${missing.join(', ')}. They need a run of their grade (or easier) that leads back to a lift from the village.`));
      });
      body.append(head('Guests', 'Tap any guest on the mountain to see what they think.'),
        kv([
          ['On the mountain', () => `${g.skiers.count}`],
          ['Resort would attract', () => `${g.targetGuests}`],
          ['Arrived today', () => `${g.guestsToday}`],
          ['Staying the night', () => (g.beds ? `${g.buildings.reduce((n, b) => n + (b.type.beds ? b.booked : 0), 0)} of ${g.beds} beds` : 'Nowhere to stay yet')],
          ['All time', () => g.guestsTotal.toLocaleString()],
          ['Record crowd', () => `${g.peakGuests}`],
        ]),
        h('h3', 'Who is here'), mix, legend, away, h('h3', "What they're saying today"), list);
    } else if (this.panel === 'finance') {
      const val = h('b.num', $(g.ticketPrice));
      const fair = h('div.hint');
      this.panelLive.push(() => {
        const ratio = g.ticketPrice / g.fairPrice;
        fair.textContent = `Guests think about ${$(g.fairPrice)} is fair for this resort. ${ratio > 1.3 ? 'At this price many will stay away.' : ratio < 0.75 ? 'A bargain: expect crowds.' : 'That feels about right.'} Add lifts, runs and lodges to charge more.`;
      });
      const days = h('table.days');
      let shown = -1;
      this.panelLive.push(() => {
        if (shown === g.history.length) return;
        shown = g.history.length;
        days.innerHTML = '';
        days.append(h('tr', h('th', 'Day'), h('th', 'Guests'), h('th', 'Income'), h('th', 'Costs'), h('th', 'Rating')));
        for (const d of [...g.history].reverse().slice(0, 7)) days.append(h('tr', h('td', `${d.day}`), h('td', `${d.guests}`), h('td', $(d.income)), h('td', $(d.expenses)), h('td', `${d.rating}%`)));
        if (!g.history.length) days.append(h('tr', h('td', { colSpan: 5, style: 'text-align:left;color:var(--ink-2)' }, 'The first day is still in progress.')));
      });
      const pct = (label: string, hint: string, min: number, get: () => number, set: (v: number) => void) => {
        const v = h('b.num');
        const show = () => (v.textContent = `${$(Math.max(1, Math.round((g.ticketPrice * get()) / 100)))}`);
        this.panelLive.push(show);
        return [h('div.slider.sub', h('span', label),
          h('input', { type: 'range', min, max: 100, step: 5, value: get(), oninput: (e: Event) => {
            set(+(e.target as HTMLInputElement).value);
            show();
          } }), v), h('div.hint', hint)];
      };
      const loanNote = h('div.hint');
      const borrow = h('button.btn.light.small', { onclick: () => g.borrow() }, `Borrow ${$(LOAN_STEP)}`) as HTMLButtonElement;
      const repay = h('button.btn.light.small', { onclick: () => g.repay() }, `Repay ${$(LOAN_STEP)}`) as HTMLButtonElement;
      this.panelLive.push(() => {
        borrow.disabled = g.loan >= g.loanLimit;
        repay.disabled = g.loan <= 0 || g.money < 1;
        loanNote.textContent = g.money < 0
          ? `Overdrawn. At the end of the day the bank covers it from your loan while there is credit; after ${RED_DAYS} days overdrawn at the limit, it forecloses.`
          : `Interest is ${(LOAN_RATE * 100).toFixed(1)}% a day. The bank lends more as the resort grows.`;
      });
      const ads = CAMPAIGN_ORDER.map((key) => {
        const c = CAMPAIGNS[key];
        const btn = h('button.upgrade', { onclick: () => g.startCampaign(key) }) as HTMLButtonElement;
        const tag = h('em');
        btn.append(h('b', c.name), tag, h('span', `${c.blurb} About ${Math.round(c.boost * 100)}% more people want to come for ${c.days} days.`));
        this.panelLive.push(() => {
          const on = g.campaign?.key === key;
          btn.classList.toggle('on', on);
          tag.textContent = on ? `${g.campaign!.daysLeft} day${g.campaign!.daysLeft === 1 ? '' : 's'} left` : $(c.cost);
          btn.disabled = !!g.campaign;
        });
        return btn;
      });
      const past = h('table.days');
      let shownSeasons = -1;
      this.panelLive.push(() => {
        if (shownSeasons === g.reports.length) return;
        shownSeasons = g.reports.length;
        past.innerHTML = '';
        past.append(h('tr', h('th', 'Season'), h('th', 'Guests'), h('th', 'Profit'), h('th', 'Rating'), h('th', 'Stars')));
        for (const r of [...g.reports].reverse().slice(0, 6)) past.append(h('tr', h('td', `${r.season}`), h('td', r.guests.toLocaleString()), h('td', $(r.profit)), h('td', `${r.rating}%`), h('td', '★'.repeat(r.stars) || '-')));
        if (!g.reports.length) past.append(h('tr', h('td', { colSpan: 5, style: 'text-align:left;color:var(--ink-2)' }, 'The first season is still in progress.')));
      });
      body.append(head('Finance'),
        h('h3', 'Lift ticket'), h('div.slider',
          h('input', { type: 'range', min: 5, max: 150, step: 1, value: g.ticketPrice, oninput: (e: Event) => {
            g.ticketPrice = +(e.target as HTMLInputElement).value;
            val.textContent = $(g.ticketPrice);
          } }), val), fair,
        ...pct('Afternoon', `Sold from ${Math.floor(AFTERNOON)}:30. A cheaper afternoon ticket fills the quiet half of the day.`, 30, () => g.afternoonPct, (v) => (g.afternoonPct = v)),
        ...pct('Hotel guests', 'The daily pass on a room booking. A better deal means more people book a stay.', 50, () => g.stayPct, (v) => (g.stayPct = v)),
        h('h3', 'This season'), kv([
          ['Guests', () => `${g.seasonProgress().guests.toLocaleString()} of ${g.seasonProgress().targets.guests.toLocaleString()}`],
          ['Operating profit', () => `${$(g.seasonProgress().profit)} of ${$(g.seasonProgress().targets.profit)}`],
          ['Average rating', () => `${g.seasonProgress().rating}% of ${g.seasonProgress().targets.rating}%`],
        ]),
        h('div.hint', 'Meet the board\'s targets by the last day of the season: each one is a star and a cash bonus.'),
        h('h3', 'Today so far'), kv([
          ['Lift tickets', () => $(g.ledger.tickets)],
          ['Food and drink', () => $(g.ledger.food)],
          ['Rooms', () => $(g.ledger.lodging)],
          ['Ski hire and lessons', () => $(g.ledger.services)],
          ['Parking', () => $(g.ledger.parking)],
          ['Rewards and bonuses', () => $(g.ledger.rewards)],
          ['Running the lifts', () => $(g.ledger.lifts)],
          ['Staff wages', () => $(g.ledger.wages)],
          ['Power and snowmaking', () => $(g.ledger.energy)],
          ['Grooming', () => $(g.ledger.grooming)],
          ['Building upkeep', () => $(g.ledger.upkeep)],
          ['Marketing', () => $(g.ledger.marketing)],
          ['Loan interest', () => $(g.ledger.interest)],
          ['Fines', () => $(g.ledger.fines)],
          ['Construction', () => $(g.ledger.construction)],
          ['Cash', () => $(g.money)],
        ]),
        h('h3', 'The bank'), kv([
          ['Loan', () => `${$(g.loan)} of ${$(g.loanLimit)}`],
          ['Interest', () => `${$(g.loan * LOAN_RATE)}/day`],
        ]),
        h('div.rowbtns', borrow, repay), loanNote,
        h('h3', 'Marketing'), ...ads,
        h('h3', 'Previous days'), days,
        h('h3', 'Previous seasons'), past);
    } else if (this.panel === 'ops') {
      const now = h('div.sub');
      const days = h('div.forecast');
      let shownDay = -1;
      const dayCard = (label: string, w: DayWeather) => h('div',
        h('small', label), h('b', SKY_ICON[w.sky]), h('span', temp(w.temp)), h('em', w.overnight ? `+${w.overnight} cm` : SKY_NAMES[w.sky]));
      this.panelLive.push(() => {
        const w = g.weather;
        now.textContent = `${SKY_NAMES[w.today.sky]}, ${temp(w.tempAt(g.hour))}C. ${w.raining ? 'Rain is eating the snow. ' : ''}${w.rate(g.hour) > 0 ? 'Snow is falling. ' : ''}${w.storming(g.hour) ? 'Exposed lifts are on wind hold. ' : ''}${w.fresh >= 8 ? `${Math.round(w.fresh)} cm of fresh powder.` : ''}`;
        if (shownDay !== w.dayIndex) {
          shownDay = w.dayIndex;
          days.innerHTML = '';
          days.append(dayCard('Today', w.today), ...w.forecast.map((d, i) => dayCard(i === 0 ? 'Tomorrow' : `In ${i + 1} days`, d)));
        }
      });
      const staffRow = (role: StaffRole) => {
        const val = h('b.num'), who = h('span.who');
        this.panelLive.push(() => {
          val.textContent = String(g.staff[role]);
          const names = g.staffNames(role).join(', ');
          if (who.textContent !== names) who.textContent = names;
        });
        return h('div.staff', h('div', h('b', STAFF_INFO[role][0]), h('span', `${STAFF_INFO[role][1]} ${$(WAGES[role])}/day each.`), who),
          h('div.stepper.tight',
            h('button', { title: 'Let one go', onclick: () => g.setStaff(role, g.staff[role] - 1) }, '−'), val,
            h('button', { title: 'Hire one', onclick: () => g.setStaff(role, Math.min(role === 'operators' ? g.crew.beds : STAFF_MAX, g.staff[role] + 1)) }, '+')));
      };
      const groomNote = h('div.hint'), patrolNote = h('div.hint'), snowNote = h('div.hint');
      this.panelLive.push(() => {
        const load = g.groomingLoad();
        const pct = load.available > 0 ? Math.round((load.needed / load.available) * 100) : load.needed > 0 ? 999 : 0;
        groomNote.textContent = !g.staff.groomers ? 'Nobody to drive the snowcats: runs will turn to moguls.'
          : `Tonight's grooming list needs about ${Math.min(pct, 999)}% of the night.${pct > 100 ? ' Not everything will get done: hire another groomer or groom fewer runs.' : ''}${load.tooSteep ? ` ${load.tooSteep} steep run${load.tooSteep > 1 ? 's need' : ' needs'} a winch anchor.` : ''}`;
        const pt = g.patrol;
        const kit = pt.team.map((p) => (p.kit === 'dog' ? 'dog' : 'sled'));
        const sweep = pt.sweeping ? `Sweeping now: ${pt.sweptCount} of ${pt.sweepTotal} runs clear.`
          : pt.sweepTotal && g.hour >= g.closeHour ? `Tonight's sweep: ${pt.sweptCount} of ${pt.sweepTotal} runs skied${pt.sweptCount < pt.sweepTotal ? ', the rest unchecked' : ''}.`
            : 'After last chair they ski every run, busiest first, looking for anyone left behind.';
        patrolNote.textContent = `${kit.length ? `${kit.filter((k) => k === 'sled').length} with a rescue sled, ${kit.filter((k) => k === 'dog').length} with a dog. ` : 'Nobody to sweep the runs or bring the injured down. '}Today: ${pt.rescuedToday} rescued, ${pt.abandonedToday} left without help (${$(FINE_ABANDONED)} fine each). ${sweep} ${pt.foundToday ? `${pt.foundToday} found on the sweep. ` : ''}${pt.missedToday ? `${pt.missedToday} missed. ` : ''}A guest left out overnight is a ${$(FINE_NIGHT)} fine.${g.avalanches.loaded.length ? ` ${g.avalanches.loaded.length === 1 ? 'One run is' : `${g.avalanches.loaded.length} runs are`} loaded with new snow${kit.length ? ' and shut until patrol has skied ' + (g.avalanches.loaded.length === 1 ? 'it' : 'them') : ': with no patrol, nobody can make ' + (g.avalanches.loaded.length === 1 ? 'it' : 'them') + ' safe'}.` : ''}${g.avalanches.controlledToday ? ` ${g.avalanches.controlledToday} made safe after new snow today.` : ''}${g.avalanches.buriedToday ? ` An avalanche buried ${g.avalanches.buriedToday} today (${$(FINE_BURIED)} fine each).` : ''}`;
        const guns = g.runs.filter((r) => r.snowmaking).length;
        const thin = g.runs.filter((r) => r.depth < THIN_COVER).length;
        snowNote.textContent = `Natural base ${Math.round(g.weather.base)} cm (lower runs hold less). ${thin ? `${thin} run${thin > 1 ? 's have' : ' has'} thin cover. ` : ''}${guns ? `Snow guns on ${guns} run${guns > 1 ? 's' : ''}${g.snowmakingOn ? ', running now.' : ', waiting for a cold night.'}` : 'No runs have snowmaking yet.'}`;
      });
      const busVal = h('b.num'), trafficNote = h('div.hint'), ticketNote = h('div.hint'), crewNote = h('div.hint');
      this.panelLive.push(() => {
        busVal.textContent = String(g.buses);
        const t = g.traffic, delay = Math.round(t.delayAvg);
        const moving = t.vehicles.length;
        trafficNote.textContent = delay > 14 ? `The road is jammed: arrivals are losing about ${delay} s each. Spread car parks over more roads, or add buses.`
          : delay > 5 ? `Traffic is slow (${delay} s lost per arrival). ${moving} vehicles on the road.`
            : moving ? `Traffic is flowing. ${moving} vehicle${moving === 1 ? '' : 's'} on the road.` : 'The roads are quiet.';
        const desks = g.tickets.desks, open = desks.filter((d) => d.staffed).length;
        ticketNote.textContent = `${open} of ${desks.length} ticket office${desks.length === 1 ? '' : 's'} open, ${g.tickets.queued} in the queue${g.tickets.waitAvg > 12 ? `, waiting about ${Math.round(g.tickets.waitAvg)} s. Build a ticket kiosk where guests arrive.` : '.'}`;
        const posts = g.crew.posts().length, out = g.crew.sleds.filter((s) => s.state === 'out').length;
        crewNote.textContent = `${posts} post${posts === 1 ? '' : 's'} to open each morning, housing for ${g.crew.beds}.${g.staff.operators < posts ? ` ${posts - g.staff.operators} will stay shut: hire more.` : ''}${out ? ` ${out} riding out now.` : ''}${g.staff.operators >= g.crew.beds && g.staff.operators < posts ? ' Build a staff base for more beds.' : ''}`;
      });
      const safetyNote = h('div.hint');
      this.panelLive.push(() => {
        const i = g.injuries, n = g.injuriesToday;
        const parts = [i.conditions ? `${i.conditions} on neglected snow` : '', i.collision ? `${i.collision} in collisions` : '', i.terrain ? `${i.terrain} on runs too hard for them` : '', i.weather ? `${i.weather} in bad weather` : '', i.park ? `${i.park} in the park` : '', i.lift ? `${i.lift} falling off a lift too steep to ride` : '', i.avalanche ? `${i.avalanche} buried by an avalanche` : '', i.vehicle ? `${i.vehicle} hit by a snowcat or a snowmobile` : ''].filter(Boolean);
        const worst = [...g.runs].sort((a, b) => b.injuriesToday - a.injuriesToday)[0];
        const rate = g.injuryRate;
        safetyNote.textContent = `${n ? `${n} guest${n === 1 ? '' : 's'} hurt today: ${parts.join(', ')}.` : 'Nobody hurt today.'}${worst && worst.injuriesToday >= 2 ? ` ${worst.name} is the worst (${worst.injuriesToday}).` : ''} Lately ${rate.toFixed(1)} in every 100 guests have been hurt. ${rate > SAFE_RATE + 1.5 ? 'Word has got round: it is keeping people away. Groom the runs they fall on, or close them.' : rate > SAFE_RATE ? 'More than skiers shrug off. Runs that ski harder than their grade are what hurts people.' : 'About what skiers expect.'}`;
      });
      const arriveNote = h('div.hint');
      this.panelLive.push(() => {
        const spare = Math.min(g.arrivalCapacity, MAX_GUESTS) - g.guestDemand;
        arriveNote.textContent = spare < 0 ? `${-spare} more guests would come if they could park. Build a car park beside a road.`
          : g.arrivalCapacity >= MAX_GUESTS ? 'The valley road cannot bring any more guests than this.'
            : 'There is room for everyone who wants to come.';
      });
      const seasonNote = h('div.hint');
      this.panelLive.push(() => {
        const w = g.weather;
        const busy = w.crowds >= 1.15 ? 'School holidays: the busiest days of the winter.' : w.crowds >= 1 ? 'A busy part of the winter.' : w.crowds < 0.8 ? 'A quiet week: fewer people are thinking about skiing.' : 'Crowds are building.';
        seasonNote.textContent = `${PHASE_NAMES[w.phase]}: ${w.month}, day ${w.seasonDay + 1} of ${SEASON_DAYS}. ${w.outlook()}. ${busy} ${w.phase === 'spring' ? 'Warm days are melting the base: low runs go first.' : w.phase === 'early' ? 'Cover is thin until the first big falls.' : ''}`;
      });
      body.append(head('Mountain', now),
        h('h3', 'Season'), seasonNote,
        h('h3', 'Forecast'), days, snowNote,
        h('h3', 'Getting here'),
        kv([
          ['By bus', () => `${g.buses * GUESTS_PER_BUS} guests`],
          ['By car', () => `${g.carParks.length} car park${g.carParks.length === 1 ? '' : 's'} · ${g.parkingCapacity} guests`],
          ['Room for', () => `${Math.min(g.arrivalCapacity, MAX_GUESTS)} guests`],
          ['Would like to come', () => `${g.guestDemand} guests`],
        ]),
        arriveNote,
        h('div.staff', h('div', h('b', 'Shuttle buses'), h('span', `Each brings ${GUESTS_PER_BUS} guests a day, for ${$(BUS_COST_PER_DAY)} a day. The contractor has ${MAX_BUSES} to spare: past that, guests need somewhere to park.`)),
          h('div.stepper.tight',
            h('button', { title: 'One fewer', onclick: () => g.setBuses(g.buses - 1) }, '−'), busVal,
            h('button', { title: 'One more', onclick: () => g.setBuses(g.buses + 1) }, '+'))),
        (() => {
          const val = h('b.num');
          const show = () => (val.textContent = g.parkingFee ? $(g.parkingFee) : 'Free');
          show();
          return h('div.slider.sub', h('span', 'Parking'),
            h('input', { type: 'range', min: 0, max: PARKING_MAX, step: 1, value: g.parkingFee, oninput: (e: Event) => {
              g.setParkingFee(+(e.target as HTMLInputElement).value);
              show();
            } }), val);
        })(),
        h('div.hint', `What each car pays. A car park costs once to build and then earns; drivers grumble above ${$(PARKING_FAIR)}.`),
        trafficNote,
        h('h3', 'Tickets'), ticketNote,
        h('h3', 'Safety'), safetyNote,
        h('h3', 'Staff'), staffRow('operators'), crewNote, staffRow('groomers'), groomNote, staffRow('mechanics'), staffRow('patrol'), patrolNote);
    } else if (this.panel === 'inbox') {
      const list = h('div.inbox');
      let shown = -1;
      const fill = () => {
        const last = g.notices[g.notices.length - 1]?.id ?? 0;
        if (last === shown) return;
        shown = last;
        list.replaceChildren(...(g.notices.length ? [...g.notices].reverse().map((n) => this.noticeRow(n)) : [h('div.hint', 'Nothing yet. Whatever the game tells you will be kept here.')]));
      };
      fill();
      this.panelLive.push(fill);
      body.append(head('Notifications', 'Tap one to go and look'), list);
    } else if (this.panel === 'menu') {
      body.classList.add('menu');
      body.append(head('Menu'),
        h('button.btn.light.wide', { onclick: () => {
          this.hooks.save();
          this.toast('Resort saved on this device', 'good');
        } }, 'Save resort'),
        h('button.btn.light.wide', { onclick: () => this.hooks.newGame('demo') }, 'Load the demo resort'),
        h('button.btn.light.wide', { onclick: () => this.hooks.newGame('empty') }, 'New empty mountain'),
        h('button.btn.light.wide', { onclick: () => this.hooks.newGame('random') }, 'New random mountain'),
        h('h3', 'Display and sound'),
        (() => {
          const b = h('button.btn.light.wide', { onclick: () => {
            this.world.blur = !this.world.blur;
            b.textContent = `Miniature blur: ${this.world.blur ? 'on' : 'off'}`;
          } }, `Miniature blur: ${this.world.blur ? 'on' : 'off'}`);
          return b;
        })(),
        (() => {
          const b = h('button.btn.light.wide', { onclick: () => {
            this.hooks.setSound(!this.hooks.soundOn());
            b.textContent = `Sound: ${this.hooks.soundOn() ? 'on' : 'off'}`;
          } }, `Sound: ${this.hooks.soundOn() ? 'on' : 'off'}`);
          return b;
        })(),
        h('h3', 'Controls'),
        h('div.keys', { html: '<b>Drag</b> to move · <b>right-drag</b> or <b>two-finger twist</b> to rotate · <b>scroll / pinch</b> to zoom<br><b>WASD</b> move · <b>Q E</b> rotate · <b>Space</b> pause · <b>1 2 3</b> speed<br><b>Enter</b> confirm · <b>Esc</b> cancel · <b>Z</b> undo a run point' }),
        h('h3', 'Goals'),
        h('div.keys', `${Math.min(g.goalIndex, GOALS.length)} of ${GOALS.length} complete`));
    }
    this.panelEl = body;
    this.root.append(body);
    for (const fn of this.panelLive) fn();
  }

  private describe(sk: Skier): string {
    const g = this.game;
    const home = sk.mode === 'home' ? ' (heading home)' : sk.mode === 'food' ? ' (looking for food)' : '';
    switch (sk.state) {
      case St.Ski: return `Skiing ${g.runById(sk.runId)?.name ?? ''}${home}`;
      case St.Fallen: return `Picking themselves up on ${g.runById(sk.runId)?.name ?? 'the snow'}`;
      case St.Queue: return `Queueing for ${g.liftById(sk.liftId)?.name ?? 'a lift'} (${Math.round(sk.waited)} s)`;
      case St.Ride: return `Riding ${g.liftById(sk.liftId)?.name ?? 'a lift'}${home}`;
      case St.Inside: {
        const b = g.buildingById(sk.buildingId);
        return b?.type.school ? `Having a lesson at ${b.name}` : b?.type.hire ? `Hiring gear at ${b.name}` : `Inside ${b?.name ?? 'a building'}`;
      }
      case St.Sleep: return `${sk.napping ? 'Resting' : 'Asleep'} at ${g.buildingById(sk.hotelId)?.name ?? 'their hotel'}`;
      case St.Ticket: return 'Queueing for a lift ticket';
      case St.Stuck: return `Stuck on ${g.runById(sk.runId)?.name ?? 'the hill'} after closing, waiting for ski patrol`;
      case St.Hurt: return sk.buried ? `Buried by an avalanche on ${g.runById(sk.runId)?.name ?? 'the hill'}, waiting to be dug out` : `Hurt on ${g.runById(sk.runId)?.name ?? 'the snow'}, waiting for ski patrol`;
      default: return sk.then === 'bed' ? `Heading back to ${g.buildingById(sk.hotelId)?.name ?? 'their room'}` : sk.then === 'leave' ? 'Leaving the resort' : sk.then === 'enter' ? `Walking to ${g.buildingById(sk.buildingId)?.name ?? 'a building'}` : `On the move${home}`;
    }
  }

  // ---------------------------------------------------------------- goal, alerts, labels, toasts

  private renderLeft() {
    const g = this.game;
    const issuesKey = g.issues.map((i) => i.text).join('|');
    if (g.goalIndex === this.lastGoal && issuesKey === this.lastIssues) return;
    this.lastGoal = g.goalIndex;
    this.lastIssues = issuesKey;
    this.leftcol.innerHTML = '';
    const goal = g.goal;
    if (goal) {
      const bar = h('i'), txt = h('span.num');
      this.leftcol.append(h('div.card.goal', { id: 'goalcard' },
        h('small', `Goal ${g.goalIndex + 1} of ${GOALS.length}`), h('p', goal.text),
        h('div.row', h('div.bar', bar), txt, h('span', `+${$(goal.reward)}`))));
      const update = () => {
        if (g.goal !== goal) return;
        const [cur, target] = goal.progress(g);
        bar.style.width = `${Math.min(100, (cur / target) * 100)}%`;
        txt.textContent = target > 1 ? `${Math.min(cur, target)}/${target}` : '';
      };
      this.goalUpdate = update;
      update();
    } else {
      this.goalUpdate = null;
      this.leftcol.append(h('div.card.goal', h('small', 'All goals complete'), h('p', 'You run a proper ski resort. Keep building!')));
    }
    this.leftcol.append(this.seasonCard);
    if (g.issues.length) {
      this.leftcol.append(h('div.card.alerts', ...g.issues.slice(0, 4).map((i) => {
        const [name, ...rest] = i.text.split(': ');
        return h('button', { onclick: () => {
          if (this.tools.active) this.tools.setTool('select');
          this.tools.select({ kind: i.kind, id: i.id });
        } }, h('b', '⚠ ' + name + ' '), rest.join(': '));
      })));
    }
  }
  private goalUpdate: (() => void) | null = null;

  private syncLabels() {
    const g = this.game;
    const want = new Set<string>();
    if (this.showLabels) {
      for (const l of g.lifts) want.add(`lift:${l.id}`);
      for (const r of g.runs) want.add(`run:${r.id}`);
      for (const b of g.buildings) want.add(`building:${b.id}`);
      for (const l of g.lots) want.add(`lot:${l.id}`);
    }
    for (const [key, el] of this.labelEls) {
      el.remove();
      this.labelEls.delete(key);
    }
    for (const key of want) {
      const [kind, idStr] = key.split(':');
      const id = +idStr;
      const el = h('div.label', { onclick: () => {
        if (this.tools.active) return;
        this.tools.select({ kind: kind as Selection['kind'], id });
      } });
      if (kind === 'lift') {
        const l = g.liftById(id)!;
        el.append(h('span.swatch', { style: `background:#${l.color.toString(16).padStart(6, '0')}` }), l.name);
      } else if (kind === 'run') {
        const r = g.runById(id)!;
        el.append(diffIcon(r.difficulty), r.name);
      } else if (kind === 'lot') el.append(g.lotById(id)!.name);
      else el.append(g.buildingById(id)!.name);
      this.labelEls.set(key, el);
      this.labelsEl.append(el);
    }
  }

  private placeLabels() {
    const g = this.game, w = this.world;
    const W = this.root.clientWidth, H = this.root.clientHeight;
    const far = this.rig.dist > 1150;
    for (const [key, el] of this.labelEls) {
      const [kind, idStr] = key.split(':');
      const id = +idStr;
      let p: { x: number; y: number } | null = null;
      let hide = false;
      if (kind === 'lift') {
        const l = g.liftById(id);
        if (l) {
          const s = l.plan.supports[l.plan.supports.length - 1];
          p = w.project(s.x, s.top + 9, s.z, W, H);
          this.chip(el, l.unstaffed && g.isOpen ? 'no operator' : l.broken ? 'broken down' : l.windHold ? 'wind hold' : l.queue.length > 5 ? `${l.queue.length} waiting` : !l.open ? 'off' : !l.accepting && g.isOpen ? 'closed' : '', l.broken || l.windHold || l.queue.length > 5 || (l.unstaffed && g.isOpen));
        }
      } else if (kind === 'run') {
        const r = g.runById(id);
        if (r) {
          const i = Math.floor(r.plan.n * 0.45);
          p = w.project(r.plan.x[i], r.plan.y[i] + 5, r.plan.z[i], W, H);
          this.chip(el, r.closed === 'snow' ? 'closed: no snow' : r.shut ? 'closed' : r.injuriesToday >= 2 ? `${r.injuriesToday} hurt today` : r.rough ? 'needs grooming' : r.depth < THIN_COVER ? 'thin cover' : '', true);
        }
        hide = far;
      } else if (kind === 'lot') {
        const l = g.lotById(id);
        if (l) {
          p = w.project(l.x, g.terrain.heightAt(l.x, l.z) + 6, l.z, W, H);
          this.chip(el, !l.connected ? 'no road' : g.traffic.parkedIn(l.id) >= l.bays ? 'full' : '', true);
        }
        hide = this.rig.dist > 700;
      } else {
        const b = g.buildingById(id);
        if (b) p = w.project(b.x, b.y + 20, b.z, W, H);
        hide = this.rig.dist > 700;
      }
      if (!p || hide || p.x < -50 || p.x > W + 50 || p.y < 40 || p.y > H) el.style.display = 'none';
      else {
        el.style.display = '';
        el.style.transform = `translate(-50%, -100%) translate(${p.x.toFixed(1)}px, ${p.y.toFixed(1)}px)`;
      }
    }
  }

  /** Show, update or remove the little status chip on a label. */
  private chip(el: HTMLElement, text: string, urgent: boolean) {
    const q = el.querySelector('.q') as HTMLElement | null;
    if (!text) {
      q?.remove();
      return;
    }
    const chip = q ?? el.appendChild(h('span.q'));
    if (chip.textContent !== text) chip.textContent = text;
    chip.classList.toggle('quiet', !urgent);
  }

  /** One line of the inbox: when, what, and (if it happened somewhere) a tap to go there. */
  private noticeRow(n: Notice): HTMLElement {
    const day = Math.floor(n.time / 1440) + 1, mins = Math.floor(n.time % 1440);
    const when = `Day ${day} · ${Math.floor(mins / 60)}:${String(mins % 60).padStart(2, '0')}`;
    const there = n.x !== undefined && n.z !== undefined;
    return h(`button.notice.${n.kind}${there ? '.there' : ''}`, {
      title: there ? 'Go there' : '',
      onclick: () => this.goTo(n),
    }, h('small', when, there ? ' · 📍' : ''), h('span', n.text));
  }

  /** Swing the camera round to where a notice happened. */
  private goTo(n: Notice) {
    if (n.x === undefined || n.z === undefined) return;
    this.rig.follow = null;
    this.rig.focusOn(n.x, n.z, Math.min(this.rig.dist, 320));
  }

  toast(text: string, kind = 'info', notice?: Notice) {
    const el = h(`div.toast.${kind}`, text);
    // A toast about somewhere can be tapped while it is up, as well as later from the inbox.
    if (notice && notice.x !== undefined) {
      el.classList.add('there');
      el.onclick = () => this.goTo(notice);
    }
    this.toasts.append(el);
    while (this.toasts.children.length > 3) this.toasts.firstChild!.remove();
    setTimeout(() => el.classList.add('out'), 3800);
    setTimeout(() => el.remove(), 4300);
  }

  private tick() {
    for (const fn of this.live) fn();
    for (const fn of this.panelLive) fn();
    this.renderLeft();
    this.goalUpdate?.();
  }

  /** Called every frame; text refreshes a few times a second, labels follow the camera. */
  update(dt: number) {
    this.acc += dt;
    if (this.acc > 0.2) {
      this.acc = 0;
      this.tick();
    }
    this.placeLabels();
    const sel = this.tools.selection;
    this.world.trackSkier(sel?.kind === 'skier' && this.game.skiers.get(sel.id).alive ? this.game.skiers.get(sel.id) : null);
  }

  /** Title card with the three ways to start. */
  static start(root: HTMLElement, hasSave: boolean, difficulty: Difficulty, setDifficulty: (d: Difficulty) => void, choose: (kind: 'demo' | 'empty' | 'random' | 'continue') => void) {
    const el = h('div.start');
    const blurb = h('small.diffnote', DIFFICULTIES[difficulty].blurb);
    const levels = h('div.levels', ...DIFFICULTY_ORDER.map((d) => {
      const b = h(`button${d === difficulty ? '.on' : ''}`, { onclick: () => {
        setDifficulty(d);
        for (const o of levels.children) o.classList.toggle('on', o === b);
        blurb.textContent = DIFFICULTIES[d].blurb;
      } }, DIFFICULTIES[d].name);
      return b;
    }));
    const pick = (kind: 'demo' | 'empty' | 'random' | 'continue') => () => {
      el.remove();
      choose(kind);
    };
    el.append(h('div.box',
      h('h1', { html: 'Ski <span>Tycoon</span>' }),
      h('p', 'Build lifts up the mountain and runs back down, then watch your guests carve them up. Keep queues short, match runs to every skill level, and feed everyone.'),
      hasSave ? h('button.choice.primary', { onclick: pick('continue') }, h('b', 'Continue'), h('span', 'Pick up your saved resort')) : null,
      h(`button.choice${hasSave ? '' : '.primary'}`, { onclick: pick('demo') }, h('b', 'Demo resort'), h('span', 'A small working resort to watch and expand')),
      h('button.choice', { onclick: pick('empty') }, h('b', 'Empty mountain'), h('span', 'Start from the village with goals to guide you')),
      h('button.choice', { onclick: pick('random') }, h('b', 'Random mountain'), h('span', 'A brand new peak every time')),
      h('div.diffrow', h('span', 'New resorts start on'), levels), blurb,
      h('small', 'Prototype. Drag to move, right-drag or twist to rotate, scroll or pinch to zoom.')));
    root.append(el);
  }
}
