import type { RaceNews } from '../types';
import type { SessionLike } from '../ui/need';
import { RACE, S } from '../../sim/SimBridge';

/**
 * The sounds of a race day, made in Web Audio: the start lights, the stands, wheel guns and jacks, rubber
 * scrubbing over asphalt, rain on the visor. All of it runs into the car sound's master gain, so volume and
 * mute hold for it too. No radio and no voices: what race control has to say is written on the screen.
 */
export class RaceSound {
  private ctx: AudioContext | null = null;
  private out!: GainNode;
  private crowd!: GainNode;
  private crowdTone!: BiquadFilterNode;
  private scrub!: GainNode;
  private scrubTone!: BiquadFilterNode;
  private rain!: GainNode;
  private nodes: AudioScheduledSourceNode[] = [];
  private off: () => void;
  private lit = 0;
  private stage = 'none';
  /** The stands on their feet, 0..1, settling again over a few seconds. */
  private cheer = 0;
  private slow = 0;
  private drops = 0;

  constructor(private s: SessionLike) {
    this.off = s.on((n) => this.news(n));
  }

  dispose() {
    this.off();
    if (!this.ctx) return;
    const t = this.ctx.currentTime;
    this.out.gain.setTargetAtTime(0, t, 0.08);
    for (const n of this.nodes) n.stop(t + 0.6);
    const out = this.out;
    setTimeout(() => out.disconnect(), 800);
    this.ctx = null;
  }

  /** Sound exists from the first key press on: until then there is nothing to build on. */
  private wake() {
    const a = this.s.game.audio;
    if (this.ctx || !a.ctx) return !!this.ctx;
    const ctx = (this.ctx = a.ctx);
    this.out = ctx.createGain();
    this.out.gain.value = 0;
    this.out.connect(a.master);
    const loop = (rate: number) => {
      const src = ctx.createBufferSource();
      src.buffer = a.noise(ctx);
      src.loop = true;
      src.playbackRate.value = rate;
      src.start(0, Math.random());
      this.nodes.push(src);
      return src;
    };
    const filter = (type: BiquadFilterType, hz: number, q = 0.7) => {
      const f = ctx.createBiquadFilter();
      f.type = type;
      f.frequency.value = hz;
      f.Q.value = q;
      return f;
    };
    const gain = (v = 0) => {
      const g = ctx.createGain();
      g.gain.value = v;
      return g;
    };
    // The stands: thousands of voices are noise with the vowels' bands in it, never still.
    this.crowd = gain();
    this.crowdTone = filter('bandpass', 620, 0.8);
    const upper = filter('bandpass', 1250, 1.3), upperG = gain(0.5), sway = gain(0.8);
    const a1 = loop(0.7);
    a1.connect(this.crowdTone).connect(sway);
    a1.connect(upper).connect(upperG).connect(sway);
    for (const [hz, depth] of [[0.23, 0.16], [0.61, 0.09]]) {
      const lfo = ctx.createOscillator(), d = gain(depth);
      lfo.frequency.value = hz;
      lfo.connect(d).connect(sway.gain);
      lfo.start();
      this.nodes.push(lfo);
    }
    sway.connect(this.crowd).connect(this.out);
    // Slicks at their limit growl more than they squeal.
    this.scrub = gain();
    this.scrubTone = filter('bandpass', 420, 1.1);
    loop(0.45).connect(this.scrubTone).connect(this.scrub).connect(this.out);
    // Rain: a hiss, with single drops on top (see update).
    this.rain = gain();
    loop(1.3).connect(filter('highpass', 2600)).connect(this.rain).connect(this.out);
    return true;
  }

  // ---------- One-shots ----------

  private tone(at: number, hz: number, dur: number, vol: number, type: OscillatorType = 'sine') {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain();
    o.type = type;
    o.frequency.value = hz;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.008);
    g.gain.setValueAtTime(vol, at + Math.max(0.01, dur - 0.05));
    g.gain.exponentialRampToValueAtTime(0.0006, at + dur);
    o.connect(g).connect(this.out);
    o.start(at);
    o.stop(at + dur + 0.02);
  }

  private hiss(at: number, dur: number, hz: number, q: number, vol: number, type: BiquadFilterType = 'bandpass') {
    const ctx = this.ctx!, src = ctx.createBufferSource(), f = ctx.createBiquadFilter(), g = ctx.createGain();
    src.buffer = this.s.game.audio.noise(ctx);
    f.type = type;
    f.frequency.value = hz;
    f.Q.value = q;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol, at + 0.003);
    g.gain.exponentialRampToValueAtTime(0.0006, at + dur);
    src.connect(f).connect(g).connect(this.out);
    src.start(at, Math.random() * 0.4, dur + 0.02);
  }

  /** A switch on the steering wheel: picking tyres, a message arriving. */
  click() {
    if (!this.wake()) return;
    const t = this.ctx!.currentTime;
    this.hiss(t, 0.02, 3200, 2, 0.3);
    this.hiss(t + 0.045, 0.015, 2100, 2, 0.18);
  }

  /** An air-driven wheel gun: the motor runs up, hammers, and lets go of the nut. */
  private gun(at: number, dur: number, vol: number) {
    const ctx = this.ctx!, o = ctx.createOscillator(), g = ctx.createGain(), f = ctx.createBiquadFilter(), hit = ctx.createOscillator(), hg = ctx.createGain();
    o.type = 'sawtooth';
    o.frequency.setValueAtTime(140, at);
    o.frequency.exponentialRampToValueAtTime(610, at + dur * 0.35);
    o.frequency.setValueAtTime(520, at + dur * 0.5);
    f.type = 'bandpass';
    f.frequency.value = 1500;
    f.Q.value = 0.8;
    hit.type = 'square';
    hit.frequency.value = 38;
    hg.gain.value = vol * 0.45;
    g.gain.setValueAtTime(0, at);
    g.gain.linearRampToValueAtTime(vol * 0.55, at + 0.02);
    g.gain.setValueAtTime(vol * 0.55, at + dur - 0.04);
    g.gain.linearRampToValueAtTime(0, at + dur);
    hit.connect(hg).connect(g.gain);
    o.connect(f).connect(g).connect(this.out);
    for (const x of [o, hit]) {
      x.start(at);
      x.stop(at + dur + 0.02);
    }
    this.hiss(at, dur, 4200, 0.6, vol * 0.5, 'highpass');
  }

  /** The stop, laid out over its length: car up, nuts off, wheels on, nuts tight, car down. */
  private stop(seconds: number) {
    const t = this.ctx!.currentTime + 0.03, end = t + Math.max(1.6, seconds);
    this.hiss(t, 0.16, 240, 0.8, 0.8, 'lowpass');
    this.tone(t, 74, 0.14, 0.3);
    for (let i = 0; i < 4; i++) {
      this.gun(t + 0.16 + i * 0.05 + Math.random() * 0.05, 0.34, 0.16);
      this.gun(end - 0.95 + i * 0.06 + Math.random() * 0.06, 0.4, 0.18);
    }
    this.hiss(end - 0.2, 0.2, 180, 0.8, 0.9, 'lowpass');
    this.tone(end - 0.2, 60, 0.18, 0.35);
  }

  private news(n: RaceNews) {
    if (!this.wake()) return;
    const me = 'id' in n && n.id === this.s.link.me, t = this.ctx!.currentTime;
    if (n.t === 'go') this.cheer = 1;
    else if (n.t === 'finish') {
      this.cheer = Math.max(this.cheer, n.place <= 3 || me ? 1 : 0.5);
      if (me) [0, 0.13, 0.26].forEach((d, i) => this.tone(t + d, [523, 659, 784][i], i === 2 ? 0.5 : 0.12, 0.13, 'triangle'));
    } else if (n.t === 'lap' && (n.fastest || me)) this.cheer = Math.max(this.cheer, n.fastest ? 0.7 : 0.3);
    else if (n.t === 'out') this.cheer = Math.max(this.cheer, 0.6);
    if (me && (n.t === 'penalty' || n.t === 'out')) {
      this.click();
      this.tone(t + 0.1, 340, 0.12, 0.12, 'triangle');
      this.tone(t + 0.25, 260, 0.2, 0.12, 'triangle');
    }
  }

  // ---------- Every frame ----------

  update(dt: number) {
    if (!this.wake()) return;
    const { s } = this, ctx = this.ctx!, t = ctx.currentTime, lit = s.link.lights();
    if (lit !== this.lit) {
      if (lit > 0) this.tone(t, 466, 0.2, 0.16);
      else if (lit === -1 && this.lit > 0) this.tone(t, 932, 0.55, 0.18);
      this.lit = lit;
    }
    if (s.pit.stage !== this.stage) {
      if (s.pit.stage === 'box') this.stop(s.pit.seconds);
      this.stage = s.pit.stage;
    }
    this.cheer = Math.max(0, this.cheer - dt / 7);
    const rain = s.game.paused ? 0 : s.mine.weather.rain;
    // Single drops, on the visor or the roof.
    if (rain > 0.05 && s.watching === null && (this.drops -= dt) <= 0) {
      this.drops = (0.05 + Math.random() * 0.22) / (0.3 + rain);
      const open = s.game.rig.inside;
      this.hiss(t, 0.018 + Math.random() * 0.02, 1400 + Math.random() * 2600, 3, (open ? 0.16 : 0.07) * (0.4 + Math.random() * 0.6));
    }
    if ((this.slow -= dt) > 0) return;
    this.slow = 0.1;
    this.out.gain.setTargetAtTime(s.game.paused && !s.link.online ? 0 : 1, t, 0.12);
    // The big stand is along the start and finish straight; elsewhere only the banks murmur.
    const L = s.circuit.track.length, x = s.mine.standing.s, far = Math.min(x, L - x), near = Math.max(0, 1 - far / 480);
    this.crowd.gain.setTargetAtTime((0.012 + 0.075 * near * near) * (1 - rain * 0.4) + this.cheer * (0.04 + 0.2 * near), t, 0.35);
    this.crowdTone.frequency.setTargetAtTime(560 + this.cheer * 420, t, 0.4);
    const race = s.game.sim.race;
    let heat = 0;
    for (let i = 0; i < 4; i++) heat = Math.max(heat, race[i * RACE.stride + RACE.slipHeat]);
    const v = Math.abs(s.game.sim.curr[S.speed]), driving = s.watching === null && s.mine.standing.state === 'racing';
    const dry = 1 - Math.min(0.85, s.mine.weather.water * 1.5);
    this.scrub.gain.setTargetAtTime(driving && v > 5 ? Math.min(1, heat) * 0.24 * dry : 0, t, 0.06);
    this.scrubTone.frequency.setTargetAtTime(300 + Math.min(80, v) * 5, t, 0.1);
    this.rain.gain.setTargetAtTime(rain * (s.game.rig.inside ? 0.1 : 0.06), t, 0.5);
  }
}
