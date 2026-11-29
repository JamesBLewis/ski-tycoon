import { Rng } from '../core/rng';

export type Sky = 'clear' | 'cloudy' | 'snow' | 'storm';
export const SKY_NAMES: Record<Sky, string> = { clear: 'Clear', cloudy: 'Cloudy', snow: 'Snowing', storm: 'Storm' };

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
/** A storm blows hardest in the middle of the day. */
const STORM_HOURS = [9.5, 15] as const;

/**
 * Day-by-day mountain weather and the natural snowpack. Each day's weather is a pure function
 * of the seed and the day number, so forecasts are honest and saves need almost no state.
 */
export class Weather {
  /** Natural snow depth at mid-mountain, in cm. */
  base = 90;
  /** Snow that has fallen in roughly the last day, in cm. */
  fresh = 0;
  dayIndex = 0;
  today: DayWeather;
  forecast: DayWeather[] = [];

  constructor(private seed: number) {
    this.today = this.roll(0);
    this.refreshForecast();
  }

  private roll(day: number): DayWeather {
    // The first day is always a calm one, so a new resort opens in good conditions.
    if (day === 0) return { sky: 'clear', temp: -4, overnight: 0 };
    const rng = new Rng(this.seed * 131 + day * 977 + 5);
    // Cold snaps and thaws that last several days.
    const season = -4.5 + 5.5 * Math.sin(day / 4.6 + (this.seed % 7));
    const temp = Math.round(season + rng.range(-2.5, 2.5));
    const r = rng.next();
    let sky: Sky;
    if (temp > 1) sky = r < 0.55 ? 'clear' : r < 0.93 ? 'cloudy' : 'snow';
    else sky = r < 0.36 ? 'clear' : r < 0.62 ? 'cloudy' : r < 0.92 ? 'snow' : 'storm';
    let overnight = 0;
    if (temp <= 1) {
      if (sky === 'snow') overnight = rng.range(5, 16);
      else if (sky === 'storm') overnight = rng.range(14, 28);
      else if (rng.chance(0.18)) overnight = rng.range(2, 9);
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

  /** 0 = blue sky, 1 = whiteout. Drives the lighting and the falling-snow effect. */
  cloud(hour: number): number {
    switch (this.today.sky) {
      case 'clear': return 0;
      case 'cloudy': return 0.55;
      case 'snow': return 0.78;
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
      case 'clear': return (this.today.temp > 3 ? 0.92 : 1.05) + powder;
      case 'cloudy': return 0.97 + powder;
      case 'snow': return 0.86 + powder;
      default: return 0.5;
    }
  }

  /** Snowpack lost per game hour to melt (when above freezing) or settling. */
  meltRate(hour: number): number {
    const t = this.tempAt(hour);
    return t > 0 ? 0.11 * t : 0.025;
  }

  update(hours: number, hour: number) {
    const fall = this.rate(hour) * hours;
    this.base = Math.max(0, this.base + fall - this.meltRate(hour) * hours);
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
