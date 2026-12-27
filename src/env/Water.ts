import * as THREE from 'three/webgpu';
import {
  Discard, Fn, If, abs, cameraPosition, cameraViewMatrix, exp, float, floor, fract, length, max, min, mix, normalize, output, positionLocal, positionWorld, sin, smoothstep, step, texture, time,
  uniform, vec2, vec3, vec4, vertexStage,
} from 'three/tsl';
import { BED, FAR, REACH, RIM, type WaterMap } from './WaterMap';
import { ripples, wetU } from './Wet';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** Wind ripples as one repeating picture of slopes: a few dozen waves, all of whole periods so it tiles. */
function rippleTexture() {
  const N = 256, waves: [number, number, number, number][] = [];
  let s = 4711;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  for (let i = 0; i < 34; i++) {
    const k = 2 + Math.floor(rnd() ** 1.6 * 22), a = (rnd() - 0.5) * 2.4 + 0.6;
    waves.push([Math.round(Math.cos(a) * k), Math.round(Math.sin(a) * k), rnd() * 6.283, 1 / (1 + k * 0.55)]);
  }
  const px = new Uint8Array(N * N * 4);
  // Blue: plain cloudy noise that tiles too, for foam and patches (the waves would show as rows).
  const dots = Float32Array.from({ length: 64 * 64 }, rnd), ease = (v: number) => v * v * (3 - 2 * v);
  const cloud = (u: number, v: number, c: number) => {
    const x = u * c, y = v * c, i = Math.floor(x), j = Math.floor(y), a = ease(x - i), b = ease(y - j), l = (m: number, n: number) => dots[(n % c) * 64 + (m % c)];
    return (l(i, j) * (1 - a) + l(i + 1, j) * a) * (1 - b) + (l(i, j + 1) * (1 - a) + l(i + 1, j + 1) * a) * b;
  };
  for (let y = 0, o = 0; y < N; y++)
    for (let x = 0; x < N; x++, o += 4) {
      let dx = 0, dy = 0;
      for (const [kx, ky, p, amp] of waves) {
        const c = Math.cos(((kx * x + ky * y) / N) * 6.283185 + p) * amp;
        dx += c * kx;
        dy += c * ky;
      }
      px[o] = 128 + Math.max(-127, Math.min(127, dx * 9));
      px[o + 1] = 128 + Math.max(-127, Math.min(127, dy * 9));
      px[o + 2] = 255 * (cloud(x / N, y / N, 21) * 0.65 + cloud(x / N, y / N, 47) * 0.35);
      px[o + 3] = 255;
    }
  const t = new THREE.DataTexture(px, N, N);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.magFilter = THREE.LinearFilter;
  t.generateMipmaps = true;
  t.anisotropy = 4;
  t.needsUpdate = true;
  return t;
}

const slopes: any = texture(rippleTexture());

/** The live ripples: a window of this many metres round the car, of N × N cells (WaterSim.ts). */
export const SIM = { size: 48, n: 192, /** Half the side of the finer sheet that rises and falls with them. */ sheet: 21 };
const FIELD_N = 256, FIELD_M = 2, FIELD = FIELD_N * FIELD_M;

/** What the water's shaders share with the ripples and the bank (written by WaterSim and Shore). */
export const waterU = {
  /** 1 while ripples are being worked out: their sheet stands in for the flat one inside its window. */
  live: uniform(0),
  /** Middle of the window (world x, z). */
  centre: uniform(new THREE.Vector2()),
  /** Slope x, slope z, foam, height (repeats every SIM.size metres: each cell stays where it is in the world). */
  /** Fraction of a cell (m) that the current has carried the ripples since they last moved on by a whole one, and how far in all. */
  carried: uniform(new THREE.Vector2()),
  drift: uniform(new THREE.Vector2()),
  /** The car in the water: x, z, sine and cosine of its heading; half its width and length, 0..1 how much it is in, 1 while the camera is in it. */
  hull: uniform(new THREE.Vector4(0, 0, 0, 1)),
  half: uniform(new THREE.Vector4(0.8, 1.9, 0, 0)),
  /** Its cabin, where there is no lake: from this far behind the middle to this far ahead, half its width, and 1 if it is closed. */
  cabin: uniform(new THREE.Vector4(-1, 1, 0.7, 1)),
  /** From the driver's seat: how much higher (m) the water stands round the car. */
  rise: uniform(0),
  /** 0 low, 1 medium, 2 high and ultra: what the shader spends on it. */
  fine: uniform(2),
  waves: new THREE.RenderTarget(SIM.n, SIM.n, { type: THREE.HalfFloatType, depthBuffer: false, wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping }),
};
waterU.waves.texture.name = 'water-waves';
const waves: any = texture(waterU.waves.texture);

/** Fastest current the picture can hold (m/s). */
const FASTEST = 1.6;
const bank = new Uint8Array(FIELD_N * FIELD_N * 4);
for (let i = 0; i < bank.length; i += 4) bank.set([255, 0, 128, 128], i);
const bankTex = new THREE.DataTexture(bank, FIELD_N, FIELD_N);
bankTex.wrapS = bankTex.wrapT = THREE.RepeatWrapping;
bankTex.minFilter = bankTex.magFilter = THREE.LinearFilter;
bankTex.needsUpdate = true;
const bankNode: any = texture(bankTex);
/** Metres of land in the picture; the share of its range that goes to them and the first REACH metres of water. */
const LAND = 4, FINE = 0.8;

const unpack = (v: any): any => v.mul((REACH + LAND) / FINE).sub(LAND).add(max(v.sub(FINE), 0).mul((FAR - REACH) / (1 - FINE) - (REACH + LAND) / FINE));
/** Metres from the bank (−4 on land to 44 out in the water), the kind of water, and the current (m/s, x and z), at a world xz position. */
export const bankAt = (p: any): any => {
  const t = bankNode.sample(p.div(FIELD));
  return vec4(unpack(t.x), t.y.mul(3), t.zw.mul(255).sub(128).mul(FASTEST / 127));
};

/**
 * Keeps the distance to the bank round the car in a small repeating picture (512 m across, 2 m a pixel) for
 * the shaders: only the strips that come into reach are worked out, a few at a time.
 */
export class Shore {
  private cols = new Int32Array(FIELD_N).fill(1e9);
  private rows = new Int32Array(FIELD_N).fill(1e9);
  private dueCols: number[] = [];
  private dueRows: number[] = [];
  private cx = 1e9;
  private cz = 1e9;
  private w = { sd: 0, kind: 0 };
  private u = { x: 0, z: 0 };

  constructor(private map: WaterMap) {}

  update(x: number, z: number) {
    // (Steps of 16 m, so it is seldom sent.)
    const cx = Math.round(x / 16) * 8, cz = Math.round(z / 16) * 8;
    if (cx !== this.cx || cz !== this.cz) {
      if (!this.map.wide(x, z)) return;
      this.cx = cx;
      this.cz = cz;
      this.moved(this.cols, this.dueCols, cx, 4, FIELD_N * 4);
      this.moved(this.rows, this.dueRows, cz, FIELD_N * 4, 4);
    }
    if (!this.dueCols.length && !this.dueRows.length) return;
    // (The whole of it on arriving, some hundred metres off; then the odd strip as the car goes along.)
    const few = this.dueCols.length + this.dueRows.length > 40 ? 12 : 3;
    for (let k = 0; k < few && this.dueCols.length; k++) {
      const i = this.dueCols.pop()!;
      for (let j = 0; j < FIELD_N; j++) this.put(i, j);
    }
    for (let k = 0; k < few && this.dueRows.length; k++) {
      const j = this.dueRows.pop()!;
      for (let i = 0; i < FIELD_N; i++) this.put(i, j);
    }
    bankTex.needsUpdate = true;
  }

  /** Lines of the picture that now stand for another strip of the world: open water until they are worked out. */
  private moved(have: Int32Array, due: number[], c: number, across: number, along: number) {
    for (let g = c - FIELD_N / 2; g < c + FIELD_N / 2; g++) {
      const i = g & (FIELD_N - 1);
      if (have[i] === g) continue;
      have[i] = g;
      if (!due.includes(i)) due.push(i);
      for (let j = 0; j < FIELD_N; j++) {
        const o = i * across + j * along;
        bank[o] = 255;
        bank[o + 1] = 0;
        bank[o + 2] = bank[o + 3] = 128;
      }
    }
  }

  private put(i: number, j: number) {
    const x = (this.cols[i] + 0.5) * FIELD_M, z = (this.rows[j] + 0.5) * FIELD_M, w = this.map.at(x, z, this.w), u = this.map.flow(x, z, w.sd, w.kind, this.u), o = (j * FIELD_N + i) * 4;
    const v = w.sd < REACH ? ((w.sd + LAND) / (REACH + LAND)) * FINE : FINE + ((w.sd - REACH) / (FAR - REACH)) * (1 - FINE);
    bank[o] = Math.max(0, Math.min(255, Math.round(v * 255)));
    bank[o + 1] = w.kind * 85;
    bank[o + 2] = 128 + Math.round((Math.max(-FASTEST, Math.min(FASTEST, u.x)) / FASTEST) * 127);
    bank[o + 3] = 128 + Math.round((Math.max(-FASTEST, Math.min(FASTEST, u.z)) / FASTEST) * 127);
  }
}

/** The water's slope (world x, z) that the wind makes: small ripples over a slow swell, drifting apart, darker where a gust lies on it. */
const windSlope = Fn(([p]: [any]) => {
  const at = (q: any) => slopes.sample(q).xy.sub(0.502);
  const a = at(p.div(3.4).add(vec2(time.mul(0.031), time.mul(0.022))));
  const b = at(vec2(p.y, p.x).div(8.7).sub(vec2(time.mul(0.016), time.mul(-0.012))));
  const c = at(p.div(27).add(vec2(time.mul(-0.006), time.mul(0.007))));
  const gust = smoothstep(0.38, 0.68, slopes.sample(p.div(97).add(vec2(time.mul(0.013), time.mul(0.004)))).y);
  return a.mul(gust.mul(0.13).add(0.045)).add(vec2(b.y, b.x).mul(0.09)).add(c.mul(0.07));
}) as unknown as (p: any) => any;

/**
 * What runs with the current `u`: two copies of the picture, each carried along for a few seconds and then set
 * back while the other one shows. Returns their slopes (x, z) and, in z, foam drawn out into streaks.
 */
const RESET = 5;
const runs = Fn(([p, u, far]: [any, any, any]) => {
  const at = (q: any) => slopes.sample(q).xy.sub(0.502), fast = length(u).toVar(), dir = u.div(max(fast, 0.01)).toVar();
  const out = vec3(0).toVar();
  for (const half of [0, 0.5]) {
    const ph = time.div(RESET).add(half), k = fract(ph).toVar(), show = float(1).sub(abs(k.mul(2).sub(1)));
    // (Set back somewhere else each time, or the same picture would keep coming round.)
    const q = p.sub(u.mul(k.sub(0.5).mul(RESET))).add(fract(floor(ph).mul(0.618).add(half)).mul(37)).toVar();
    const chop = at(q.div(2.3)).mul(0.11).add(at(vec2(q.y, q.x).div(6.1)).yx.mul(0.12)).toVar();
    const streak = float(0).toVar();
    If(waterU.fine.greaterThan(1.5).and(far.lessThan(110)), () => {
      // Smeared along the current.
      for (const s of [-2, -1, 0, 1, 2]) streak.addAssign(slopes.sample(q.add(dir.mul(s * 1.05)).div(17)).z.mul(0.2));
    });
    out.addAssign(vec3(chop.mul(smoothstep(0, 0.5, fast)), streak).mul(show));
  }
  return out;
}) as unknown as (p: any, u: any, far: any) => any;

/** Slope (x, z), foam and height of the live ripples at a world xz position: 0 outside their window. */
const liveWaves = Fn(([p]: [any]) => {
  const w = vec4(0).toVar();
  const q: any = abs(p.sub(waterU.centre));
  If(waterU.live.greaterThan(0.5).and(max(q.x, q.y).lessThan(SIM.size / 2)), () => {
    w.assign(waves.sample(p.sub(waterU.carried).div(SIM.size)));
  });
  return w;
}) as unknown as (p: any) => any;

/** All of the water's slope at a world xz position (for the mirror in Post.ts). */
export const waterSlope = Fn(([p]: [any]) => windSlope(p).add(liveWaves(p).xy)) as unknown as (p: any) => any;

/** One value for each kind of water (Kind), blended where two meet. */
const byKind = (k: any, v: readonly any[]): any => {
  const n = v.map((x) => (typeof x === 'number' ? float(x) : x));
  return mix(mix(mix(n[0], n[1], k.x), n[2], k.y), n[3], k.z);
};

/** 1 in the car's cabin at a world xz position. */
const cabinAt = (p: any): any => {
  const h: any = waterU.hull, c: any = waterU.cabin, d = p.sub(h.xy), x = abs(d.x.mul(h.w).sub(d.y.mul(h.z))), z = d.x.mul(h.z).add(d.y.mul(h.w));
  return smoothstep(0.03, -0.03, max(x.sub(c.z), max(c.x.sub(z), z.sub(c.y))));
};
/** Metres from the edge of the car's outline at a world xz position (negative inside), its corners rounded. */
const hullAt = (p: any): any => {
  const h: any = waterU.hull, s: any = waterU.half, d = p.sub(h.xy), q = abs(vec2(d.x.mul(h.w).sub(d.y.mul(h.z)), d.x.mul(h.z).add(d.y.mul(h.w)))).sub(s.xy).add(0.35);
  return length(max(q, 0)).add(min(max(q.x, q.y), 0)).sub(0.35);
};

/**
 * Makes a plain material into water. The eye looks through it, bent by the surface, at a bed that falls away
 * from the bank: clear shallows over sand and mud, then green-brown and darker the more water there is in
 * between. On top a mirror of the sky at a slant, rippled by wind, current and cars, with the sun glittering
 * on it. It ends in a ragged edge of wet mud (or a stone rim). It writes an alpha of 0, which is how the picture
 * pass (Post.ts) knows where to mirror the trees and buildings round it.
 *
 * `sheet`: the finer sheet round the car, which rises with the ripples; the flat one leaves room for it.
 */
export function applyWaterNodes(m: THREE.MeshStandardMaterial, sheet = false) {
  const n = m as unknown as { positionNode: unknown; colorNode: unknown; roughnessNode: unknown; normalNode: unknown; outputNode: unknown };
  if (sheet) {
    // (Only the crests: a trough would dip under the ground, which is flat. And none over the bonnet.)
    const at = positionLocal.xz.add(waterU.centre), q: any = abs(positionLocal.xz), rim = max(q.x, q.y);
    const h = waves.sample(at.sub(waterU.carried).div(SIM.size), 0).w.mul(smoothstep(SIM.sheet, SIM.sheet - 3, rim)).mul(max(smoothstep(-0.3, 0.25, hullAt(at)), float(1).sub(waterU.half.z)));
    const up = (waterU.rise as any).mul(smoothstep(SIM.sheet, SIM.sheet * 0.3, rim)).mul(smoothstep(0.2, 3.5, bankAt(at).x));
    n.positionNode = vec3(positionLocal.x, max(h, h.mul(0.05)).add(0.021).add(up), positionLocal.z);
  }
  const wp = positionWorld, p = wp.xz, toEye = normalize(cameraPosition.sub(wp)).toVar(), far = wp.distance(cameraPosition).toVar();
  // Fountains and tanks stand above the ground, and the puddles of a dirt track lie on it: no bank to look up for those.
  const raised = sheet ? float(0) : step(0.0265, wp.y);
  // What changes over metres only: worked out at the corners of the fine sheet (every 0.4 m), at each pixel of the flat one.
  const keep = (x: any): any => (sheet ? vertexStage(x) : x.toVar());
  const lies = bankAt(sheet ? positionLocal.xz.add(waterU.centre) : p), field = keep(lies), of = sheet ? lies : field;
  const kindOf = mix(of.y, 0, raised), kind = keep(kindOf), stream = field.zw.mul(float(1).sub(raised)).toVar();
  const n1 = slopes.sample(p.div(13)).x.sub(0.5).toVar(), n2 = slopes.sample(p.div(3.1)).y.sub(0.5).toVar();
  const each = sheet ? kindOf : kind, sorts = vec3(smoothstep(0.4, 0.6, each), smoothstep(1.4, 1.6, each), smoothstep(2.4, 2.6, each));
  const kinds = keep(sorts), sort = sheet ? sorts : kinds;
  const stone = kinds.y, soft = float(1).sub(stone);
  // Where the water ends: a wandering line, lapping to and fro.
  const lap = sin(time.mul(0.9).add(n1.mul(14))).mul(0.06);
  const d = mix(field.x.sub(RIM).sub(soft.mul(n1.mul(1.1).add(n2.mul(0.5)).add(0.3).add(lap))), 3, raised).toVar();
  const w = liveWaves(p).toVar();
  const inWater = smoothstep(-0.03, 0.07, d).toVar();
  /** Depth of the bed (m) at a distance from the bank. (A basin is as deep as a hand.) */
  const DEEP = keep(byKind(sort, BED.DEEP)), FALL = keep(byKind(sort, BED.FALL));
  const bedAt = (x: any): any => mix(DEEP.mul(float(1).sub(exp(max(x, 0).negate().div(FALL)))), 0.35, raised);

  const run: any = Fn(() => {
    const o = vec3(0).toVar();
    If(max(abs(stream.x), abs(stream.y)).greaterThan(0.03).and(far.lessThan(260)), () => {
      o.assign(runs(p, stream, far));
      // (Thicker in some reaches than in others.)
      o.z.assign(smoothstep(0.57, 0.7, o.z.add(slopes.sample(p.div(330)).z.mul(0.16).sub(0.08))).mul(smoothstep(0.15, 0.6, length(stream))).mul(smoothstep(110, 50, far)).mul(smoothstep(0.5, 3, d)).mul(0.5));
    });
    return o;
  })().toVar();
  const rough = keep(byKind(sort, [1, 0.8, 0.6, 0.55]));
  const slope = Fn(() => {
    const s = windSlope(p).mul(rough).add(run.xy).mul(smoothstep(0, 0.6, d)).mul(mix(1, 0.4, smoothstep(12, 90, far))).toVar();
    s.addAssign(w.xy);
    If(wetU.rain.greaterThan(0.01).and(far.lessThan(70)), () => {
      s.addAssign(ripples(p).mul(wetU.rain.mul(0.4)).mul(smoothstep(70, 30, far)));
    });
    return s.mul(inWater);
  })().toVar();

  // Down through the surface: the sight line bends towards the vertical, and wobbles with the ripples.
  const flat = toEye.xz.div(-1.33), down = max(float(1).sub(flat.dot(flat)), 0.2).sqrt().toVar();
  const slant = flat.div(down).sub(slope.mul(0.32)).toVar();
  const above = bedAt(d).add(w.w.mul(0.5).mul(smoothstep(0, 1, d))).toVar();
  const under = Fn(() => {
    // The bed there is deeper or shallower than under the surface: one more look, where it can be seen at all.
    const o = vec3(slant, max(above, 0)).toVar();
    If(waterU.fine.greaterThan(0.5).and(above.greaterThan(0.05)).and(above.lessThan(1.5)).and(far.lessThan(60)), () => {
      const there = bedAt(bankAt(p.add(o.xy.mul(above))).x.sub(field.x).add(d));
      o.z.assign(max(mix(above, there, smoothstep(1.5, 0.9, above).mul(smoothstep(60, 40, far)).mul(0.6)), 0.02));
    });
    // Past so much water nothing of the bed comes back up: it is left out there (most of a lake).
    return vec4(p.add(o.xy.mul(o.z)), o.z, smoothstep(2.7, 2.1, above.div(down)));
  })().toVar();
  // (One value, and the branches below ask for its last part: what the shader first needs inside an If, it works out again in
  // every other one, and the wind and the current hang on this.)
  const bedP = under.xy, seen = under.z, clear = under.w, path = seen.div(down).toVar();
  // The water itself: how fast each colour is lost on the way (1/m), and what the silt and weed in it give back.
  const drift = smoothstep(0.3, 0.75, slopes.sample((sheet ? positionLocal.xz.add(waterU.centre) : p).div(140)).x);
  const loss = keep(byKind(sort, [vec3(1.15, 0.95, 1.7), vec3(1.7, 1.6, 2.4), vec3(1.1, 0.8, 1.2), vec3(0.42, 0.1, 0.07)]));
  const through = exp(path.negate().mul(loss)).toVar();
  const shallow = keep(byKind(sort, [mix(vec3(0.058, 0.07, 0.03), vec3(0.082, 0.082, 0.032), drift), mix(vec3(0.092, 0.084, 0.048), vec3(0.115, 0.098, 0.055), drift), vec3(0.04, 0.066, 0.042), vec3(0.03, 0.2, 0.3)]));
  const deepest = keep(byKind(sort, [mix(vec3(0.008, 0.019, 0.011), vec3(0.018, 0.027, 0.011), drift), mix(vec3(0.034, 0.037, 0.02), vec3(0.05, 0.047, 0.026), drift), vec3(0.014, 0.03, 0.02), vec3(0.02, 0.15, 0.25)]));
  const murk = mix(shallow, deepest, float(1).sub(exp(seen.negate().mul(0.75))));
  // The bed: sand by the bank, then mud with its stones and hollows, weed further out; blue tiles in a pool. The sun draws its net on all of it.
  const weed = float(0).toVar();
  const ground: any = Fn(() => {
    const o = vec4(0.1, 0.075, 0.042, 0.5).toVar();
    weed.assign(0);
    If(clear.greaterThan(0).or(d.lessThan(0.1)), () => {
      const g = slopes.sample(bedP.div(1.3)).x.mul(0.8).toVar();
      If(waterU.fine.greaterThan(0.5), () => {
        const big = slopes.sample(bedP.div(7.3));
        g.addAssign(big.x.mul(0.5));
        weed.assign(smoothstep(0.52, 0.66, big.y).mul(smoothstep(0.25, 0.7, seen)).mul(0.8));
      }).Else(() => { g.addAssign(0.25); });
      o.assign(vec4(mix(vec3(0.05, 0.036, 0.02), vec3(0.17, 0.125, 0.075), g), g));
    });
    return o;
  })().toVar();
  const mud = ground.xyz, grain = ground.w;
  const bed = Fn(() => {
    const c = vec3(0).toVar();
    If(clear.greaterThan(0), () => {
      c.assign(mix(mud.mul(1.25).add(vec3(0.05, 0.04, 0.02)), mud, smoothstep(0.05, 0.6, seen)));
      c.assign(mix(c, vec3(0.028, 0.05, 0.014).mul(grain.add(0.5)), weed));
      If(kind.greaterThan(1.5), () => {
        const tile = fract(bedP.div(0.6)), joint = smoothstep(0.03, 0.06, min(min(tile.x, tile.y), min(float(1).sub(tile.x), float(1).sub(tile.y)))), near = smoothstep(60, 15, far);
        c.assign(mix(vec3(0.1, 0.105, 0.08).mul(grain.mul(0.5).add(0.6)), mix(vec3(0.12, 0.4, 0.52), vec3(0.1, 0.33, 0.44).mul(joint.mul(0.5).add(0.75)), near), kinds.z));
      });
      If(waterU.fine.greaterThan(1.5).and(far.lessThan(24)).and(seen.lessThan(1)).and(seen.greaterThan(0.03)), () => {
        // (The bright lines where two patterns cross, from the ripple picture: far cheaper than the sines of Wet.ts.)
        const t = time.mul(0.035), a = slopes.sample(bedP.div(3.7).add(vec2(t, t.mul(0.6)))).x, b = slopes.sample(vec2(bedP.y, bedP.x).div(3.1).sub(vec2(t.mul(0.7), t))).y;
        const line = max(float(1).sub(abs(a.sub(b)).mul(4.5)), 0), sun = line.mul(line).mul(line);
        c.mulAssign(sun.mul(smoothstep(24, 10, far)).mul(smoothstep(1, 0.3, seen)).mul(wetU.caustics).mul(0.13).add(0.9));
      });
      c.mulAssign(clear);
    });
    return c;
  })();
  const afloat: any = (waterU.half as any).z;
  // Foam is a net of cells (where two patterns, one turned across the other, are equal), and breaks up into rags as it thins.
  // Two soft lines of it where the water laps at the bank, one coming in as the other goes.
  const edge: any = Fn(() => {
    const o = float(0).toVar();
    If(d.lessThan(1.5).and(far.lessThan(60)), () => {
      const wash = sin(time.mul(0.9).add(n1.mul(14))).mul(0.5).add(0.5);
      o.assign(max(smoothstep(0.26, 0.02, abs(d.sub(0.1))), smoothstep(0.3, 0.05, abs(d.sub(mix(0.5, 1.1, wash)))).mul(float(1).sub(wash)).mul(0.7)).mul(soft).mul(0.42).mul(smoothstep(60, 14, far)));
    });
    return o;
  })().toVar();
  const streaks: any = run.z;
  const foam: any = Fn(() => {
    const f = float(0).toVar();
    If(w.z.greaterThan(0.02).or(edge.greaterThan(0.01)).or(streaks.greaterThan(0.02)), () => {
      const net = (q: any, r: any) => float(1).sub(abs(slopes.sample(q).x.sub(slopes.sample(r).x)).mul(3.2));
      // (It goes along with the water.)
      const o = p.sub(waterU.drift), across = vec2(o.y.negate(), o.x), rags = slopes.sample(across.div(7.3)).x;
      const lace = net(o.div(4.1).add(w.xy.mul(0.05)), across.div(3.3)).mul(0.6).add(net(across.div(1.7), o.div(1.45)).mul(0.25)).add(rags.sub(0.5).mul(0.7)).add(0.02).toVar();
      f.assign(max(smoothstep(float(0.74).sub(w.z.mul(0.38)), float(0.96).sub(w.z.mul(0.3)), lace).mul(smoothstep(0.02, 0.2, w.z)), smoothstep(0.62, 0.8, lace.add(edge.mul(0.4))).mul(edge)));
      f.assign(max(f, streaks.mul(smoothstep(0, 0.75, lace))).mul(inWater));
    });
    return f;
  })().toVar();
  // Mud stirred up by the wheels.
  const stirred = min(w.z.mul(1.3), 0.75).mul(soft).mul(smoothstep(2.5, 0.8, above));
  // The car keeps the light off the water under it.
  const shade = sheet ? keep(float(1).sub(smoothstep(0.7, -0.25, hullAt(positionLocal.xz.add(waterU.centre))).mul(afloat).mul(0.6))) : float(1);
  const water = mix(bed.mul(through).add(murk.mul(vec3(1).sub(through))), vec3(0.12, 0.095, 0.05), stirred).mul(shade);
  // The bank: soaked by the water, drier away from it; a stone rim is paler.
  const bankCol = mix(mix(mud.mul(0.5), mud.mul(1.25), smoothstep(0, -0.7, d)), vec3(0.36, 0.31, 0.25).mul(grain.mul(0.35).add(0.75)), stone);
  /** Inside the car's body: a dark floor, no lake. */
  const cabin: any = sheet ? Fn(() => {
    const o = float(0).toVar();
    If(afloat.greaterThan(0.01), () => { o.assign(cabinAt(p)); });
    return o;
  })().toVar() : float(0), indoors = sheet ? cabin.mul(smoothstep(0.5, 0.9, afloat)).mul((waterU.cabin as any).w).toVar() : float(0);
  n.colorNode = Fn(() => {
    if (!sheet) {
      // The finer sheet lies here just now.
      const q: any = abs(p.sub(waterU.centre));
      Discard(waterU.live.greaterThan(0.5).and(max(q.x, q.y).lessThan(SIM.sheet - 0.3)).and(wp.y.lessThan(0.0265)));
    } else Discard((waterU.half as any).w.greaterThan(0.5).and(waterU.rise.greaterThan(0.001)).and(cabin.greaterThan(0.5)));
    // Ground and grass show through the ragged outer edge.
    Discard(mix(field.x.sub(n2.mul(0.3).add(n1.mul(0.9)).mul(soft)), 1, raised).lessThan(soft.mul(0.22)));
    return vec4(mix(mix(bankCol, mix(water, vec3(0.5, 0.48, 0.4), foam.mul(0.8)), inWater), vec3(0.012), indoors), 1);
  })();
  n.normalNode = normalize(cameraViewMatrix.mul(vec4(normalize(vec3(slope.x.negate(), 1, slope.y.negate())), 0)).xyz);
  // Far off, ripples too small to draw blur the reflection instead.
  n.roughnessNode = mix(mix(mix(float(0.85), float(0.5), smoothstep(-0.5, 0, d)), mix(mix(float(0.05), float(0.2), smoothstep(20, 220, far)), float(0.75), foam), inWater), 1, indoors);
  n.outputNode = vec4(output.rgb, float(1).sub(inWater.mul(float(1).sub(foam.mul(0.8))).mul(float(1).sub(indoors))));
}
