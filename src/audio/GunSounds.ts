import { getFile } from '../util/files.ts';
import type * as THREE from 'three/webgpu';
import { GUN_CLIPS } from './gunSprite';

type Clip = keyof typeof GUN_CLIPS;
/** Every sound a gun makes: the takes to pick from, loudness, how far it carries (m to half), the least gap (s) between two. */
const SOUNDS = {
  hmg: { clips: ['hmg1', 'hmg2', 'hmg3'], vol: 0.8, half: 60, gap: 0 },
  coax: { clips: ['hmg1', 'hmg2', 'hmg3'], vol: 0.5, half: 50, gap: 0 },
  pistol: { clips: ['pistol1', 'pistol2', 'pistol3'], vol: 0.8, half: 26, gap: 0 },
  katta: { clips: ['katta'], vol: 0.85, half: 30, gap: 0 },
  cannon: { clips: ['cannon1', 'cannon2'], vol: 1, half: 90, gap: 0 },
  boom: { clips: ['boom'], vol: 1.1, half: 60, gap: 0 },
  missile: { clips: ['missile'], vol: 0.9, half: 60, gap: 0 },
  ricochet: { clips: ['ric1', 'ric2', 'ric3'], vol: 0.34, half: 22, gap: 0.22 },
  brass: { clips: ['brass1', 'brass2', 'brass3', 'brass4'], vol: 0.2, half: 6, gap: 0.09 },
  whip: { clips: ['whip'], vol: 0.6, half: 8, gap: 0.05 },
  dirt: { clips: ['dirt1', 'dirt2', 'dirt3', 'dirt4', 'dirt5'], vol: 0.4, half: 14, gap: 0.07 },
  metal: { clips: ['metal1', 'metal2', 'metal3'], vol: 0.45, half: 18, gap: 0.05 },
} satisfies Record<string, { clips: Clip[]; vol: number; half: number; gap: number }>;
export type GunSound = keyof typeof SOUNDS;

/** Sounds at once; past it, small ones are skipped. */
const VOICES = 26;
/** Slap back off the buildings across the street. */
const ECHO = { delay: 0.19, back: 0.32, send: 0.24, dull: 1500 };

/**
 * Recorded gunfire (CC0, public/audio/CREDITS.md), all in one small file fetched the first time a
 * gun is about. Each shot is placed: panned to its side, late by the speed of sound, duller and
 * softer far off, with an echo from across the street. A limiter keeps a long burst from clipping.
 */
export class GunSounds {
  private buf: AudioBuffer | null = null;
  private loading = false;
  private bus: GainNode | null = null;
  private echo: GainNode | null = null;
  private last: Partial<Record<GunSound, number>> = {};
  private take = 0;
  private live = 0;

  /** `audio` is where sound goes once it runs: the context and the game's master volume. */
  constructor(private audio: { ctx: AudioContext | null; out: AudioNode | null }, private camera: THREE.Camera) {}

  /** The gun bus, once audio is running (made on first use). */
  out() {
    const ctx = this.audio.ctx;
    if (!ctx || !this.audio.out || ctx.state !== 'running') return null;
    if (!this.bus) {
      const limit = ctx.createDynamicsCompressor();
      limit.threshold.value = -7;
      limit.knee.value = 5;
      limit.ratio.value = 14;
      limit.attack.value = 0.002;
      limit.release.value = 0.12;
      this.bus = ctx.createGain();
      this.bus.connect(limit).connect(this.audio.out);
      const send = ctx.createGain(), late = ctx.createDelay(0.5), dull = ctx.createBiquadFilter(), back = ctx.createGain();
      send.gain.value = ECHO.send;
      late.delayTime.value = ECHO.delay;
      dull.type = 'lowpass';
      dull.frequency.value = ECHO.dull;
      back.gain.value = ECHO.back;
      send.connect(late).connect(dull).connect(this.bus);
      dull.connect(back).connect(late);
      this.echo = send;
    }
    return this.bus;
  }

  /** Fetches the clips ahead of the first shot. */
  prepare() {
    const ctx = this.audio.ctx;
    if (this.loading || !ctx) return;
    this.loading = true;
    getFile(`${import.meta.env.BASE_URL}audio/guns.ogg`)
      .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(String(r.status)))))
      .then((b) => ctx.decodeAudioData(b))
      .then((b) => (this.buf = b))
      .catch((e: Error) => {
        console.warn(`audio: gun sounds unavailable (${e.message})`);
        // Another go in a while.
        setTimeout(() => (this.loading = false), 15000);
      });
  }

  /** Plays one at (x, y, z). `rate` pitches it, `vol` scales it. */
  play(name: GunSound, x: number, y: number, z: number, vol = 1, rate = 1) {
    this.prepare();
    const bus = this.out(), ctx = this.audio.ctx;
    if (!bus || !ctx || !this.buf) return;
    const s = SOUNDS[name], t = ctx.currentTime, e = this.camera.matrixWorld.elements;
    if (s.gap && t - (this.last[name] ?? -9) < s.gap) return;
    const dx = x - e[12], dy = y - e[13], dz = z - e[14], d = Math.hypot(dx, dy, dz) || 1;
    // The camera rides behind the car: its own gun counts as close by.
    const near = Math.max(0, d - 9), v = (s.vol * vol) / (1 + near / s.half);
    if (v < 0.015 || (this.live >= VOICES && s.gap)) return;
    this.last[name] = t;
    const [at, len] = GUN_CLIPS[s.clips[this.take++ % s.clips.length]];
    const src = ctx.createBufferSource(), g = ctx.createGain(), pan = ctx.createStereoPanner();
    src.buffer = this.buf;
    src.playbackRate.value = rate * (0.97 + Math.random() * 0.06);
    g.gain.value = v;
    pan.pan.value = ((dx * e[0] + dy * e[1] + dz * e[2]) / d) * Math.min(0.75, near / 12);
    if (near > 12) {
      const f = ctx.createBiquadFilter();
      f.type = 'lowpass';
      f.frequency.value = Math.max(650, 15000 / (1 + near / 26));
      src.connect(f).connect(g);
    } else src.connect(g);
    g.connect(pan).connect(bus);
    // Small close sounds have no echo worth hearing.
    if (s.half > 20) pan.connect(this.echo!);
    this.live++;
    src.onended = () => {
      this.live--;
      pan.disconnect();
    };
    src.start(t + near / 343, at, len);
  }
}
