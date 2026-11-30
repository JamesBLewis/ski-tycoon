import { Rng } from '../core/rng';

export type Sky = 'clear' | 'cloudy' | 'snow' | 'storm' | 'rain';
export const SKY_NAMES: Record<Sky, string> = { clear: 'Clear', cloudy: 'Cloudy', snow: 'Snowing', storm: 'Storm', rain: 'Rain' };

export interface DayWeather {
  sky: Sky;
  /** Daytime temperature in °C. */
  temp: number;
  /** Snow that falls the night before, in cm. */
  overnight: number;
}

export interface WeatherData {
  base: number;
  fresh: number;
  dayIndex: number;
}

/** Runs with less cover than this are thin (rocks showing); below CLOSED they shut. */
export const THIN_COVER = 30;
export const CLOSED_COVER = 10;
/** New snow packs down as it lands: this much of a fall ends up as depth in the base. */
const PACKING = 0.55;
/** A storm blows hardest in the middle of the day. */
const STORM_HOURS = [9.5, 15] as const;

/** A winter is this many game days, from the opening weekend in June to the closing one in October. */
export const SEASON_DAYS = 14;
export type Phase = 'early' | 'peak' | 'spring';
const MONTHS = ['June', 'June', 'July', 'July', 'July', 'July', 'August', 'August', 'August', 'August', 'September', 'September', 'September', 'October'];
/**
 * How keen people are to come, by day of the season: a rush for the opening weekend, a lull while
 * the cover builds, the school holidays in July, a long busy August, then spring tailing away.
 */
const CROWDS = [0.95, 0.8, 0.88, 1.0, 1.15, 1.25, 1.2, 1.1, 1.15, 1.05, 0.95, 0.85, 0.78, 0.72];

export const phaseOf = (seasonDay: number): Phase => (seasonDay < 3 ? 'early' : seasonDay < 10 ? 'peak' : 'spring');
export const PHASE_NAMES: Record<Phase, string> = { early: 'Early season', peak: 'Peak season', spring: 'Spring' };

/**
 * Day-by-day mountain weather and the natural snowpack. Each day's weather is a pure function
 * of the seed and the day number, so forecasts are honest and saves need almost no state.
 *
 * Days are grouped into winters of SEASON_DAYS. A winter opens mild with thin cover, turns cold and
 * snowy through July and August, and thaws in September; some winters are bumper years and some lean.
 */
export class Weather {
  /** Natural snow depth at mid-mountain, in cm. */
  base = 50;
  /** Snow that has fallen in roughly the last day, in cm. */
  fresh = 0;
  dayIndex = 0;
  today: DayWeather;
  forecast: DayWeather[] = [];

  constructor(private seed: number) {
    this.today = this.roll(0);
    this.base = this.openingBase(0);
    this.refreshForecast();
  }

  /** Which winter this is, counting from 0. */
  get season(): number { return Math.floor(this.dayIndex / SEASON_DAYS); }
  /** Day of the winter, 0 to SEASON_DAYS - 1. */
  get seasonDay(): number { return this.dayIndex % SEASON_DAYS; }
  get phase(): Phase { return phaseOf(this.seasonDay); }
  get month(): string { return MONTHS[this.seasonDay]; }
  /** How busy this part of the winter is (1 = an ordinary day). */
  get crowds(): number { return CROWDS[this.seasonDay]; }

  /** What sort of winter it is, from -1 (warm and lean) to 1 (cold and deep). The first is always kind. */
  vintage(season = this.season): number {
    if (season === 0) return 0.35;
    return new Rng(this.seed * 53 + season * 7919 + 11).range(-1, 1);
  }

  /** The long-range outlook the papers print before the season. */
  outlook(season = this.season): string {
    const v = this.vintage(season);
    return v > 0.4 ? 'A bumper snow year' : v < -0.4 ? 'A lean snow year' : 'An average winter';
  }

  /** Cover on the ground for the opening weekend. */
  openingBase(season: number): number {
    return season === 0 ? 50 : Math.round(36 + 11 * (this.vintage(season) + 1));
  }

  private roll(day: number): DayWeather {
    // The very first day is always a calm one, so a new resort opens in good conditions.
    if (day === 0) return { sky: 'clear', temp: -2, overnight: 0 };
    const rng = new Rng(this.seed * 131 + day * 977 + 5);
    const d = day % SEASON_DAYS, v = this.vintage(Math.floor(day / SEASON_DAYS));
    // The shape of a winter: mild at the opening, coldest in early August, warm by the end of September.
    const curve = d <= 6 ? -4.5 + 4.6 * Math.pow((6 - d) / 6, 1.3) : -4.5 + 10 * Math.pow((d - 6) / 7, 1.4);
    // Cold snaps and thaws that last a few days.
    const wobble = 1.8 * Math.sin(day / 2.1 + (this.seed % 7));
    const temp = Math.round(curve + wobble - 1.1 * v + rng.range(-1.8, 1.8));
    const r = rng.next();
    let sky: Sky;
    if (temp > 2) sky = r < 0.5 ? 'clear' : r < 0.78 ? 'cloudy' : 'rain';
    else if (temp > 0) sky = r < 0.4 ? 'clear' : r < 0.67 ? 'cloudy' : r < 0.87 ? 'snow' : r < 0.95 ? 'rain' : 'storm';
    else sky = r < 0.32 ? 'clear' : r < 0.56 ? 'cloudy' : r < 0.92 ? 'snow' : 'storm';
    let overnight = 0;
    if (temp <= 2) {
      if (sky === 'snow') overnight = rng.range(4, 12);
      else if (sky === 'storm') overnight = rng.range(12, 22);
      else if (sky !== 'rain' && rng.chance(0.3)) overnight = rng.range(2, 8);
    }
    return { sky, temp, overnight: Math.round(overnight) };
  }

  private refreshForecast() {
    this.forecast = [1, 2, 3].map((d) => this.roll(this.dayIndex + d));
  }

  /** Move on to the next day (called early each morning). Returns the new day's weather. */
  nextDay(): DayWeather {
    this.dayIndex++;
    this.today = this.roll(this.dayIndex);
    if (this.seasonDay === 0) {
      // A summer has gone by: last winter's snow is long gone and the first falls are on the ground.
      this.base = this.openingBase(this.season);
      this.fresh = 0;
    }
    this.base += this.today.overnight;
    this.fresh = this.today.overnight;
    this.refreshForecast();
    return this.today;
  }

  /** Snowfall right now, in cm per game hour. */
  rate(hour: number): number {
    if (this.today.sky === 'snow') return 0.8;
    if (this.today.sky === 'storm') return this.storming(hour) ? 2.4 : 1.1;
    return 0;
  }

  storming(hour: number): boolean {
    return this.today.sky === 'storm' && hour >= STORM_HOURS[0] && hour < STORM_HOURS[1];
  }

  /** Rain, the enemy: it eats the snowpack and sends everyone indoors. */
  get raining(): boolean {
    return this.today.sky === 'rain';
  }

  /** 0 = blue sky, 1 = whiteout. Drives the lighting and the falling-snow effect. */
  cloud(hour: number): number {
    switch (this.today.sky) {
      case 'clear': return 0;
      case 'cloudy': return 0.55;
      case 'snow': return 0.78;
      case 'rain': return 0.82;
      default: return this.storming(hour) ? 1 : 0.85;
    }
  }

  /** Temperature at this time of day: coldest before dawn, warmest mid-afternoon. */
  tempAt(hour: number): number {
    return this.today.temp + 3 * Math.sin(((hour - 9) / 24) * Math.PI * 2);
  }

  /** How much the weather helps or hurts the turnout (1 = neutral). */
  get demand(): number {
    const powder = this.fresh >= 8 ? 0.28 : 0;
    switch (this.today.sky) {
      case 'clear': return (this.today.temp > 3 ? 0.97 : 1.05) + powder;
      case 'cloudy': return 0.97 + powder;
      case 'snow': return 0.86 + powder;
      case 'rain': return 0.45;
      default: return 0.5;
    }
  }

  /** Snowpack lost per game hour: melt when above freezing, rain, and the pack settling under its own weight. */
  meltRate(hour: number): number {
    const t = this.tempAt(hour);
    const settle = 0.01 + this.base * 0.0005;
    return settle + (t > 0 ? 0.09 * t : 0) + (this.raining ? 0.3 : 0);
  }

  update(hours: number, hour: number) {
    const fall = this.rate(hour) * hours;
    this.base = Math.max(0, this.base + fall * PACKING - this.meltRate(hour) * hours);
    this.fresh = Math.max(0, this.fresh + fall - (this.fresh * hours) / 16);
  }

  toData(): WeatherData {
    return { base: Math.round(this.base * 10) / 10, fresh: Math.round(this.fresh * 10) / 10, dayIndex: this.dayIndex };
  }

  load(data: WeatherData) {
    this.base = data.base;
    this.fresh = data.fresh;
    this.dayIndex = data.dayIndex;
    this.today = this.roll(this.dayIndex);
    this.refreshForecast();
  }
}
