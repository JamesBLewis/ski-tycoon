/** What the game sounds like right now: fed in every frame by the main loop. */
export interface Scene {
  /** 0 calm to 1 howling. */
  wind: number;
  /** Lifts turning near the camera, 0 to 1. */
  lifts: number;
  /** Guests on the snow near the camera, 0 to 1. */
  crowd: number;
  /** Snowcats or traffic working near the camera, 0 to 1. */
  engines: number;
  paused: boolean;
}

export type Cue = 'click' | 'build' | 'demolish' | 'cash' | 'good' | 'bad' | 'info' | 'goal';

const KEY = 'ski-tycoon-sound';

/**
 * Every sound is synthesised with WebAudio: filtered noise for wind and carving skis, a low hum
 * for the lift machinery, and short tones for the interface. No audio files to load, so it works
 * from the single-file build too. Browsers only allow audio after a tap, so nothing starts until
 * the first one.
 */
export class Sound {
  enabled = true;
  private ctx: AudioContext | null = null;
  private master!: GainNode;
  private wind!: GainNode;
  private windTone!: BiquadFilterNode;
  private hum!: GainNode;
  private swish!: GainNode;
  private rumble!: GainNode;
  private lastCue = 0;

  constructor() {
    try {
      this.enabled = localStorage.getItem(KEY) !== 'off';
    } catch {
      /* private browsing: keep the default */
    }
    const wake = () => this.start();
    addEventListener('pointerdown', wake, { passive: true });
    addEventListener('keydown', wake);
  }

  setEnabled(on: boolean) {
    this.enabled = on;
    try {
      localStorage.setItem(KEY, on ? 'on' : 'off');
    } catch {
      /* ignore */
    }
    if (on) this.start();
    if (this.ctx) this.master.gain.setTargetAtTime(on ? 0.9 : 0, this.ctx.currentTime, 0.05);
  }

  private start() {
    if (this.ctx || !this.enabled) {
      if (this.ctx?.state === 'suspended' && this.enabled) void this.ctx.resume();
      return;
    }
    const AC: typeof AudioContext | undefined = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    let ctx: AudioContext;
    try {
      ctx = new AC();
    } catch {
      return;
    }
    this.ctx = ctx;
    this.master = ctx.createGain();
    this.master.gain.value = 0.9;
    this.master.connect(ctx.destination);

    // Two seconds of noise, looped, feeds everything that hisses or roars.
    const buffer = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
    const data = buffer.getChannelData(0);
    let brown = 0;
    for (let i = 0; i < data.length; i++) {
      const white = Math.random() * 2 - 1;
      brown = (brown + 0.04 * white) / 1.04;
      data[i] = white * 0.35 + brown * 2.2;
    }
    const noise = (type: BiquadFilterType, freq: number, q: number): [GainNode, BiquadFilterNode] => {
      const src = ctx.createBufferSource();
      src.buffer = buffer;
      src.loop = true;
      const filter = ctx.createBiquadFilter();
      filter.type = type;
      filter.frequency.value = freq;
      filter.Q.value = q;
      const gain = ctx.createGain();
      gain.gain.value = 0;
      src.connect(filter).connect(gain).connect(this.master);
      src.start(0, Math.random() * 2);
      return [gain, filter];
    };
    [this.wind, this.windTone] = noise('bandpass', 420, 0.7);
    [this.swish] = noise('highpass', 3200, 0.5);
    [this.rumble] = noise('lowpass', 110, 0.8);

    // Gusts: a slow wobble on the wind's pitch.
    const gust = ctx.createOscillator();
    gust.frequency.value = 0.13;
    const depth = ctx.createGain();
    depth.gain.value = 160;
    gust.connect(depth).connect(this.windTone.frequency);
    gust.start();

    // Lift machinery: two detuned low tones with a slow beat.
    this.hum = ctx.createGain();
    this.hum.gain.value = 0;
    const low = ctx.createBiquadFilter();
    low.type = 'lowpass';
    low.frequency.value = 260;
    for (const f of [58, 87.6]) {
      const osc = ctx.createOscillator();
      osc.type = 'sawtooth';
      osc.frequency.value = f;
      osc.connect(low);
      osc.start();
    }
    low.connect(this.hum).connect(this.master);
  }

  /** Ease the ambience towards the scene in front of the camera. */
  update(scene: Scene) {
    const ctx = this.ctx;
    if (!ctx || !this.enabled) return;
    const t = ctx.currentTime;
    const quiet = scene.paused ? 0.35 : 1;
    this.wind.gain.setTargetAtTime((0.035 + scene.wind * 0.2) * quiet, t, 0.6);
    this.windTone.frequency.setTargetAtTime(380 + scene.wind * 420, t, 1.2);
    this.hum.gain.setTargetAtTime(scene.lifts * 0.035 * quiet, t, 0.5);
    this.swish.gain.setTargetAtTime(scene.crowd * 0.03 * quiet, t, 0.4);
    this.rumble.gain.setTargetAtTime(scene.engines * 0.5 * quiet, t, 0.5);
  }

  private tone(freq: number, at: number, len: number, vol: number, type: OscillatorType = 'triangle', slide = 0) {
    const ctx = this.ctx!;
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(freq, at);
    if (slide) osc.frequency.exponentialRampToValueAtTime(Math.max(30, freq * slide), at + len);
    gain.gain.setValueAtTime(0, at);
    gain.gain.linearRampToValueAtTime(vol, at + 0.008);
    gain.gain.exponentialRampToValueAtTime(0.0008, at + len);
    osc.connect(gain).connect(this.master);
    osc.start(at);
    osc.stop(at + len + 0.02);
  }

  private lastGate = 0;

  /**
   * A gate at a lift: the bright blip of a ticket reader accepting a pass, or the soft clunk of the
   * timing gates dropping open. `near` is 0 to 1 for how close the camera is.
   */
  gate(kind: 'scan' | 'time', near: number) {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || ctx.state !== 'running' || near <= 0) return;
    const t = ctx.currentTime;
    // A busy maze reads a pass several times a second: let them overlap a little, not pile up.
    if (t - this.lastGate < 0.07) return;
    this.lastGate = t;
    if (kind === 'scan') {
      this.tone(2093, t, 0.07, 0.035 * near, 'square');
      this.tone(2637, t + 0.06, 0.09, 0.03 * near, 'square');
    } else {
      this.tone(196, t, 0.09, 0.07 * near, 'triangle', 0.6);
    }
  }

  /** A short interface sound. */
  play(cue: Cue) {
    const ctx = this.ctx;
    if (!ctx || !this.enabled || ctx.state !== 'running') return;
    const t = ctx.currentTime;
    // A burst of events (say, loading a resort) should not machine-gun.
    if (cue !== 'click' && t - this.lastCue < 0.12) return;
    if (cue !== 'click') this.lastCue = t;
    switch (cue) {
      case 'click': this.tone(880, t, 0.05, 0.05, 'sine'); break;
      case 'build':
        this.tone(196, t, 0.16, 0.14, 'square', 0.6);
        this.tone(523, t + 0.07, 0.18, 0.09);
        this.tone(784, t + 0.15, 0.22, 0.08);
        break;
      case 'demolish': this.tone(150, t, 0.34, 0.2, 'sawtooth', 0.3); break;
      case 'cash':
        this.tone(1318, t, 0.09, 0.07, 'sine');
        this.tone(1760, t + 0.07, 0.22, 0.07, 'sine');
        break;
      case 'good':
        this.tone(659, t, 0.12, 0.08);
        this.tone(880, t + 0.1, 0.2, 0.08);
        break;
      case 'bad':
        this.tone(330, t, 0.16, 0.1, 'square');
        this.tone(247, t + 0.13, 0.28, 0.1, 'square');
        break;
      case 'info': this.tone(587, t, 0.14, 0.06, 'sine'); break;
      case 'goal':
        [523, 659, 784, 1047].forEach((f, i) => this.tone(f, t + i * 0.1, 0.3, 0.09));
        break;
    }
  }
}
