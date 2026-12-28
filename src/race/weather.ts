/**
 * The weather over the circuit, worked out from the race's seed alone, so that every computer in a race has the same
 * sky, the same rain and the same puddles without a word about it on the wire.
 *
 * Rain is a list of showers (or one long one). Water on the road follows from it: it fills with the rain, runs off in
 * minutes, and dries with the warmth of the track; where the cars drive it is squeezed out sooner, which is the dry line.
 * The whole race day is worked out once, a value every 5 s, and read back in between. Only + - * / and square roots are
 * used, whose results are the same in every browser (sines and powers are not).
 */
import type { RaceSettings, TrackWeather } from './types';

type Kind = RaceSettings['weather'];

const STEP = 5, FROM = -600, N = 1801; // until 2 h 20 after the start
const FIELDS = 7;

const clamp01 = (v: number) => (v < 0 ? 0 : v > 1 ? 1 : v);
const ease = (x: number) => {
  const t = clamp01(x);
  return t * t * (3 - 2 * t);
};

/** A run of random numbers from a seed. */
function dice(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Smooth ups and downs, −1..1, turning about every `period` seconds. */
function drift(seed: number, period: number) {
  const r = dice(seed), n = Math.ceil((N * STEP) / period) + 3, v = Array.from({ length: n }, () => r() * 2 - 1);
  return (t: number) => {
    const x = (t - FROM) / period, i = Math.min(n - 2, Math.max(0, Math.floor(x)));
    return v[i] + (v[i + 1] - v[i]) * ease(x - i);
  };
}

/** Air and sunshine by hour: °C, and how much warmer than the air the sun makes the tarmac. A Delhi October. */
const DAY: Record<number, [number, number]> = { 10: [27, 13], 16: [33, 15], 18.5: [29, 5], 21: [25, 1] };

interface Shower {
  at: number;
  rise: number;
  hold: number;
  fall: number;
  peak: number;
}

function build(seed: number, kind: Kind, hour: number): Float32Array {
  const r = dice(seed ^ 0x5eed), out = new Float32Array(N * FIELDS);
  const slow = drift(seed ^ 0x11, 140), gust = drift(seed ^ 0x22, 35), sky = drift(seed ^ 0x33, 260);
  const [air0, sun] = DAY[hour] ?? DAY[16];

  const showers: Shower[] = [];
  if (kind === 'changeable') {
    // The first one comes within the first laps, the next a good while after it.
    for (let t = 40 + r() * 150; t < 8000; ) {
      const s = { at: t, rise: 35 + r() * 45, hold: 60 + r() * 130, fall: 50 + r() * 60, peak: 0.38 + r() * 0.37 };
      showers.push(s);
      t += s.rise + s.hold + s.fall + 280 + r() * 480;
    }
  }
  const rainAt = (t: number) => {
    if (kind === 'dry') return 0;
    if (kind === 'rain') return clamp01(0.45 + 0.2 * slow(t) + 0.05 * gust(t));
    if (kind === 'storm') return clamp01(0.86 + 0.13 * slow(t) + 0.06 * gust(t));
    let v = 0;
    for (const s of showers) {
      const x = t - s.at;
      if (x > 0 && x < s.rise + s.hold + s.fall) v = Math.max(v, s.peak * ease(x / s.rise) * ease((s.rise + s.hold + s.fall - x) / s.fall));
    }
    return clamp01(v * (1 + 0.15 * gust(t)));
  };
  // Clouds come up before a shower and stay a little after it.
  const cloudAt = (t: number) => {
    if (kind === 'dry') return clamp01(0.18 + 0.14 * sky(t));
    if (kind === 'rain') return clamp01(0.88 + 0.08 * sky(t));
    if (kind === 'storm') return 1;
    let v = 0.42 + 0.14 * sky(t);
    for (const s of showers) v = Math.max(v, 0.95 * ease((t - s.at + 150) / 130) * ease((s.at + s.rise + s.hold + s.fall + 120 - t) / 130));
    return clamp01(v);
  };
  const cool = (c: number, rain: number) => air0 - 3.5 * c * (kind === 'dry' ? 0.3 : 1) - 3 * rain;

  // Before the race it has been like this for a while.
  let water = kind === 'storm' ? 2.6 : kind === 'rain' ? 1.1 : 0, line = water;
  let track = cool(cloudAt(FROM), rainAt(FROM)) + sun * (1 - 0.75 * cloudAt(FROM)) * (water > 0 ? 0 : 1);
  for (let i = 0; i < N; i++) {
    const t = FROM + i * STEP, rain = rainAt(t), cloud = cloudAt(t), air = cool(cloud, rain);
    const fill = 0.0172 * rain * Math.sqrt(rain) * STEP, dry = (0.0004 + 0.00003 * Math.max(0, track - 20)) * STEP;
    water = Math.max(0, Math.min(4, water + fill - water * 0.0049 * STEP - dry));
    // The cars only run from the start on (the lap to the grid wipes a little).
    const wipe = t < 0 ? 0.0055 : 0.0085;
    line = Math.max(0, Math.min(water, line + fill - line * wipe * STEP - dry * (t < 0 ? 1 : 2.6)));
    const aim = air + sun * (1 - 0.75 * cloud) * (1 - Math.min(1, water / 0.25)) - 1.5 * Math.min(1, water / 0.25);
    track += (aim - track) * (rain > 0 ? 0.03 : 0.015);
    const o = i * FIELDS;
    out[o] = rain;
    out[o + 1] = water;
    out[o + 2] = line;
    out[o + 3] = air;
    out[o + 4] = track;
    out[o + 5] = cloud;
    const base = kind === 'dry' ? 2 : kind === 'changeable' ? 2.5 + 3 * cloud : kind === 'rain' ? 5 : 9;
    out[o + 6] = Math.max(0, base * (1 + 0.35 * gust(t)));
  }
  return out;
}

const days = new Map<string, Float32Array>();
let last: { seed: number; kind: Kind; hour: number; day: Float32Array } | null = null;
function day(seed: number, kind: Kind, hour: number) {
  if (last && last.seed === seed && last.kind === kind && last.hour === hour) return last.day;
  const key = `${seed}/${kind}/${hour}`;
  let d = days.get(key);
  if (!d) {
    if (days.size > 5) days.clear();
    days.set(key, (d = build(seed, kind, hour)));
  }
  last = { seed, kind, hour, day: d };
  return d;
}

/** The weather `t` seconds after lights out (before it: negative). `out` is filled and returned if given. */
export function weatherAt(seed: number, kind: Kind, hour: number, t: number, out?: TrackWeather): TrackWeather {
  const d = day(seed, kind, hour), w = out ?? { rain: 0, water: 0, line: 0, airTemp: 0, trackTemp: 0, cloud: 0, wind: 0 };
  const x = Math.min(N - 1.001, Math.max(0, (t - FROM) / STEP)), i = Math.floor(x), k = x - i, a = i * FIELDS, b = a + FIELDS;
  w.rain = d[a] + (d[b] - d[a]) * k;
  w.water = d[a + 1] + (d[b + 1] - d[a + 1]) * k;
  w.line = d[a + 2] + (d[b + 2] - d[a + 2]) * k;
  w.airTemp = d[a + 3] + (d[b + 3] - d[a + 3]) * k;
  w.trackTemp = d[a + 4] + (d[b + 4] - d[a + 4]) * k;
  w.cloud = d[a + 5] + (d[b + 5] - d[a + 5]) * k;
  w.wind = d[a + 6] + (d[b + 6] - d[a + 6]) * k;
  return w;
}

/** Rain for the next ten minutes, a value a minute: `in` seconds from now. */
export function forecast(seed: number, kind: Kind, hour: number, t: number): { in: number; rain: number }[] {
  const w = {} as TrackWeather;
  return Array.from({ length: 11 }, (_, i) => ({ in: i * 60, rain: weatherAt(seed, kind, hour, t + i * 60, w).rain }));
}

/** Where the wind blows to over the circuit: a unit vector (x, z). Times `wind` it is what `sim.setAir` takes. */
export function windDirection(seed: number): { x: number; z: number } {
  const r = dice(seed ^ 0x77);
  let x = r() * 2 - 1, z = r() * 2 - 1;
  const l = Math.sqrt(x * x + z * z) || 1;
  x /= l;
  z /= l;
  return { x, z };
}

/** Water under a car `off` metres from the racing line: the dried line is a good car wide and blends into the wet. */
export function waterUnder(w: TrackWeather, off: number): number {
  return w.line + (w.water - w.line) * ease((Math.abs(off) - 1.6) / 2.2);
}
