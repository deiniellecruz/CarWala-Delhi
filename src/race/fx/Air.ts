import * as THREE from 'three/webgpu';
import {
  Fn, abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cos, dot, exp, float, instanceIndex, length, max, min, mix, normalize, perspectiveDepthToViewZ,
  positionGeometry, pow, screenUV, select, sin, smoothstep, texture, uniform, uv, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { airlight, hazeAt } from '../../env/Air';
import { wetU } from '../../env/Wet';
import type { Mist } from '../../render/MistPass';
import { Ring } from './ring';

/* eslint-disable @typescript-eslint/no-explicit-any */

/** What a puff is made of: billowing smoke and dust; water flung off a tyre; flame; a bare glow; fine spray hanging in the air. */
export const Puff = { Smoke: 0, Water: 1, Flame: 2, Glow: 3, Spray: 4 } as const;
export type PuffKind = (typeof Puff)[keyof typeof Puff];

const CAP = 2400;
const F = 20;
/** Slots of glows that sit on a car (rain light, fire): two for each of ten. */
export const GLOWS = 20;
/** Which of them is the rear light of the car the mirror is in: left out of its picture. */
export const ownLamp = uniform(new THREE.Vector4(-1, 0, 0, 0));

/**
 * Everything soft in the air of a race: spray, tyre smoke, dust, fire and the black smoke over it.
 * One draw into the small picture of MistPass. Each puff flies by itself on the graphics chip: thrown,
 * held back by the air, carried off by the wind, rising or sinking, spreading, tearing apart.
 */
export class RaceAir implements Mist {
  readonly scene = new THREE.Scene();
  readonly plain = new THREE.Scene();
  private bare: THREE.Mesh | null = null;
  readonly ring: Ring;
  clock = 0;
  private mesh: THREE.Mesh;
  private atlas = puffAtlas();
  private range = uniform(new THREE.Vector2(0.1, 2200));
  readonly u = {
    now: uniform(0),
    /** Light from all round, the sun's, and where it is. */
    sky: uniform(new THREE.Color(1, 1, 1)),
    sun: uniform(new THREE.Color()),
    sunDir: uniform(new THREE.Vector3(0, 1, 0)),
    wind: uniform(new THREE.Vector3()),
    /** The headlamps behind the camera: water ahead of them lights up. */
    lamp: uniform(new THREE.Vector3()),
    lampDir: uniform(new THREE.Vector3(0, 0, 1)),
    lamps: uniform(0),
  };

  constructor() {
    this.ring = new Ring(CAP, F, new THREE.PlaneGeometry(1, 1), GLOWS);
    this.mesh = new THREE.Mesh(this.ring.geo, new THREE.MeshBasicNodeMaterial());
    this.mesh.frustumCulled = false;
    this.mesh.visible = false;
    this.scene.add(this.mesh);
  }

  live() {
    return this.mesh.visible;
  }

  attach(depth: THREE.DepthTexture, camera: THREE.PerspectiveCamera) {
    (this.mesh.material as THREE.Material).dispose();
    (this.range.value as THREE.Vector2).set(camera.near, camera.far);
    this.mesh.material = this.material(depth);
  }

  /** What the mirror draws: the same puffs, hidden behind things by the depth of its own picture. */
  mirrored() {
    if (this.bare) return;
    this.bare = new THREE.Mesh(this.ring.geo, this.material(null));
    this.bare.frustumCulled = false;
    this.plain.add(this.bare);
  }

  private material(depth: THREE.DepthTexture | null) {
    const u: any = this.u, m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthTest: !depth, depthWrite: false, fog: false, side: THREE.DoubleSide });
    m.premultipliedAlpha = true;
    m.toneMapped = false;
    const a: any = attribute('a0', 'vec4'), b: any = attribute('a1', 'vec4'), c: any = attribute('a2', 'vec4'), d: any = attribute('a3', 'vec4'), e: any = attribute('a4', 'vec4');
    const kind = c.z, water = smoothstep(0.4, 0.6, kind).mul(smoothstep(1.6, 1.4, kind)), glow = smoothstep(2.4, 2.6, kind).mul(smoothstep(3.6, 3.4, kind)), wet: any = max(water, smoothstep(3.4, 3.6, kind));
    const t = u.now.sub(a.w).toVar(), age = t.div(b.w).toVar(), k = max(e.x, 0.01), fall = exp(k.mul(t).negate()), run = float(1).sub(fall).div(k).toVar();
    // Thrown, slowed to the wind's pace, and rising (or sinking) at a pace of its own.
    const free: any = a.xyz.add(b.xyz.mul(run)).add(vec3(u.wind.x, e.y.div(k), u.wind.z).mul(t.sub(run))).toVar();
    const dead = age.greaterThan(1).or(age.lessThan(0));
    const size: any = mix(c.x, c.y, float(1).sub(float(1).sub(age).pow(2))).toVar();
    // It rolls over the ground instead of sinking into it.
    const at: any = vec3(free.x, max(free.y, e.w.add(size.mul(0.3))), free.z);
    const eye = cameraPosition.sub(at), dist = length(eye).toVar();
    // Water near the wheels is drawn out along its flight; the rest turns slowly.
    const vel = b.xyz.mul(fall).add(vec3(0, 0.001, 0)), vv: any = cameraViewMatrix.mul(vec4(vel, 0)).xy, along = length(vv);
    const spin = c.w.mul(6.28).add(t.mul(c.w.sub(0.5)).mul(0.9)), turned = vec2(cos(spin), sin(spin));
    const axis: any = mix(turned, vv.div(max(along, 0.001)), water.mul(smoothstep(0.5, 4, along)));
    const long = float(1).add(water.mul(min(along.mul(0.05), 0.9)));
    const q: any = positionGeometry.xy, half = dead.select(float(0), size);
    const off: any = axis.mul(q.x.mul(half).mul(long)).add(vec2(axis.y.negate(), axis.x).mul(q.y.mul(half)));
    const view: any = cameraViewMatrix.mul(vec4(at, 1)).add(vec4(off, 0, 0));
    m.vertexNode = cameraProjectionMatrix.mul(view);
    const V = eye.div(max(dist, 0.01));
    // Water passes the light on: bright against the sun, grey with it.
    const through = pow(max(dot(V.negate(), u.sunDir), 0), 4), to = at.sub(u.lamp), far = length(to);
    const beam = smoothstep(0.75, 0.96, dot(to.div(max(far, 0.1)), u.lampDir)).mul(smoothstep(60, 4, far)).mul(u.lamps);
    const lit: any = vec3(u.sky).add(vec3(u.sun).mul(mix(0.45, through.mul(1.5).add(0.2), wet))).add(vec3(1, 0.93, 0.8).mul(beam.mul(0.9))).mul(float(1).add(wetU.flash.mul(1.5)));
    const haze: any = varying(hazeAt(at)), air: any = varying(airlight(normalize(at.sub(cameraPosition))));
    // (Fine water is as bright as the misty air it becomes: it only shows where it is thicker.)
    const col: any = varying(vec4(mix(d.xyz.mul(lit), airlight(normalize(at.sub(cameraPosition))).mul(1.06).add(vec3(1, 0.93, 0.8).mul(beam.mul(0.3))).add(vec3(u.sun).mul(through.mul(0.3))), wet.mul(0.85)).mul(float(1).sub(glow)).add(d.xyz.mul(glow)), d.w)), vAge: any = varying(age), vz: any = varying(view.z), soft: any = varying(min(size.mul(0.35), 1.2).add(0.05));
    const look: any = varying(vec4(c.w, wet, smoothstep(1.4, 1.6, kind).mul(smoothstep(2.6, 2.4, kind)), glow));
    const hot: any = varying(max(e.z.sub(t.mul(1.1).div(b.w.mul(0.7))), 0));
    // Thin close to the eye: a puff over the whole lens hides everything and costs the most.
    const near: any = varying(smoothstep(float(1).add(wetU.inside), float(3).add(size.mul(0.45)), dist).mul(depth ? 1 : select(abs(float(instanceIndex).sub(ownLamp.x)).lessThan(0.5), 0, 1) as any));
    const pic: any = texture(this.atlas), behind: any = depth && texture(depth);
    const range: any = this.range;
    m.colorNode = Fn(() => {
      const cell = look.z.greaterThan(0.5).select(vec2(0.5, 0.5), look.y.greaterThan(0.5).select(vec2(0, 0.5), vec2(look.x.mul(7).fract().greaterThan(0.5).select(0.5, 0), 0)));
      const p = uv(), s = pic.sample(p.mul(0.485).add(0.0075).add(cell)).toVar();
      // It tears: thin parts go first.
      const wear = vAge.mul(0.55), body = smoothstep(wear, wear.add(0.55), s.g);
      const near1: any = max(float(1).sub(length(p.sub(0.5)).mul(2)), 0), round = pow(near1, 7).add(pow(near1, 2.4).mul(0.12));
      const fade = min(vAge.mul(9).add(look.y.mul(0.4)).add(0.25), 1).mul(pow(float(1).sub(vAge), 0.9));
      const clear: any = behind ? smoothstep(0, 1, vz.sub(perspectiveDepthToViewZ(behind.sample(screenUV).r, range.x, range.y)).div(soft)) : float(1);
      const alpha = mix(body.mul(fade), round, look.w).mul(col.a).mul(clear).mul(near).toVar();
      const base = mix(col.rgb.mul(mix(s.r.mul(0.75).add(0.42), s.r.mul(0.3).add(0.8), look.y)), air, haze);
      // Fire shows where the puff is densest and dies back into the smoke as it cools.
      const f: any = smoothstep(0, 0.45, hot.sub(float(1).sub(s.r).mul(0.95))).mul(smoothstep(0.02, 0.1, hot)), core = hot.mul(s.r);
      const flame = mix(vec3(1.5, 0.17, 0.012), mix(vec3(3.4, 0.95, 0.09), vec3(5.6, 3.1, 0.85), smoothstep(0.8, 1.35, core)), smoothstep(0.15, 0.75, core));
      return vec4(mix(mix(base, flame, f) as any, col.rgb, look.w), alpha.min(1)) as any;
    })();
    return m;
  }

  /**
   * One puff. Velocity in m/s, `life` s, sizes at birth and death (m), colour and opacity, `drag` (1/s),
   * `rise` (m/s²: + buoyant, − heavy), `heat` (> 0.2 burns), `ground` height under it, `ago`: born that long before now.
   */
  add(kind: PuffKind, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    r: number, g: number, b: number, alpha: number, drag: number, rise: number, ground: number, heat = 0, ago = 0) {
    this.write(this.ring.take(this.clock + life), kind, x, y, z, vx, vy, vz, life, s0, s1, r, g, b, alpha, drag, rise, ground, heat, ago);
  }

  /** A glow that stays with a car: written again every frame (alpha 0: off). */
  glow(slot: number, x: number, y: number, z: number, size: number, r: number, g: number, b: number, alpha: number) {
    const o = this.ring.pin(slot);
    this.write(o, Puff.Glow, x, y, z, 0, 0, 0, alpha > 0 ? 0.6 : 0.001, size, size, r, g, b, alpha, 1, 0, -999, 0, 0.0005);
    if (alpha > 0) this.ring.until = Math.max(this.ring.until, this.clock + 0.1);
  }

  private write(o: number, kind: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, s0: number, s1: number,
    r: number, g: number, b: number, alpha: number, drag: number, rise: number, ground: number, heat: number, ago: number) {
    const d = this.ring.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    d[o + 3] = this.clock - ago;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = life;
    d[o + 8] = s0;
    d[o + 9] = s1;
    d[o + 10] = kind;
    d[o + 11] = Math.random();
    d[o + 12] = r;
    d[o + 13] = g;
    d[o + 14] = b;
    d[o + 15] = alpha;
    d[o + 16] = drag;
    d[o + 17] = rise;
    d[o + 18] = heat;
    d[o + 19] = ground;
  }

  /** Before anything is added this frame. */
  tick(dt: number) {
    this.clock += dt;
    this.u.now.value = this.clock;
  }

  /** After. `force`: draw it even though empty (to build the shader). */
  flush(force = false) {
    this.ring.flush();
    this.mesh.visible = force || this.clock < this.ring.until;
  }

  dispose() {
    this.ring.dispose();
    (this.mesh.material as THREE.Material).dispose();
    (this.bare?.material as THREE.Material | undefined)?.dispose();
    this.atlas.dispose();
  }
}

/** Four pictures (2 × 2, 512 px): two billows, strands of water, a flame. Red: light and shade; green: density. */
function puffAtlas() {
  const N = 512, H = N / 2, px = new Uint8Array(N * N * 4);
  let s = 4211;
  const rnd = () => ((s = (Math.imul(s, 1664525) + 1013904223) >>> 0) / 4294967296);
  const G = new Float32Array(64 * 64).map(rnd), ease = (v: number) => v * v * (3 - 2 * v);
  const noise = (x: number, y: number) => {
    const ix = Math.floor(x), iy = Math.floor(y), fx = ease(x - ix), fy = ease(y - iy), l = (a: number, b: number) => G[((b & 63) << 6) | (a & 63)];
    return (l(ix, iy) * (1 - fx) + l(ix + 1, iy) * fx) * (1 - fy) + (l(ix, iy + 1) * (1 - fx) + l(ix + 1, iy + 1) * fx) * fy;
  };
  const fbm = (x: number, y: number, n: number) => {
    let v = 0, a = 0.5;
    for (let i = 0; i < n; i++, a *= 0.5, x = x * 2.03 + 11.3, y = y * 2.03 + 5.7) v += noise(x, y) * a;
    return v / (1 - a * 2 + 1e-6);
  };
  // Billows: rounded heaps (1 − |2n − 1|) on several scales.
  const heap = (x: number, y: number) => {
    let v = 0, a = 0.55, w = 0;
    for (let i = 0; i < 4; i++, a *= 0.5, x = x * 2.1 + 3.1, y = y * 2.1 + 9.2) (v += Math.abs(2 * noise(x, y) - 1) * a), (w += a);
    return 1 - v / w;
  };
  const cell = (ox: number, oy: number, f: (x: number, y: number) => [number, number]) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) {
      const o = ((y + oy) * N + x + ox) * 4, [l, d] = f(((x + 0.5) / H) * 2 - 1, ((y + 0.5) / H) * 2 - 1);
      px[o] = Math.max(0, Math.min(1, l)) * 255;
      px[o + 1] = Math.max(0, Math.min(1, d)) * 255;
      px[o + 3] = 255;
    }
  };
  for (const [i, k] of [[0, 2.3], [1, 23.7]]) cell(i * H, 0, (x, y) => {
    const wx = fbm(x * 1.6 + k, y * 1.6, 3) - 0.5, wy = fbm(x * 1.6, y * 1.6 + k, 3) - 0.5, r = Math.hypot(x + wx * 0.5, y + wy * 0.5);
    const h = heap(x * 2.2 + wx + k, y * 2.2 + wy), edge = Math.max(0, 1 - r * 1.08) ** 0.75;
    return [0.25 + h * 0.6 + y * 0.16, edge * (0.35 + h * 0.95) * Math.min(1, (1 - Math.max(Math.abs(x), Math.abs(y))) * 8)];
  });
  // Spray: soft and even, finely grained, a little ragged at the edge.
  cell(0, H, (x, y) => {
    const w = (fbm(x * 1.7, y * 1.7 + 4, 3) - 0.5) * 0.5, r = Math.hypot(x + w, y + w * 0.7), soft = fbm(x * 2.6 + 5, y * 2.6, 5), fine = noise(x * 21 + 3, y * 21);
    return [0.35 + soft * 0.4 + fine * 0.15, Math.max(0, 1 - r * 1.05) ** 1.35 * (0.75 + soft * 0.6 + fine * 0.2) * Math.min(1, (1 - Math.max(Math.abs(x), Math.abs(y))) * 8)];
  });
  cell(H, H, (x, y) => {
    const w = fbm(x * 2 + 1, y * 1.6 + 8, 4) - 0.5, r = Math.hypot(x + w * 0.9, y * 0.85 + w * 0.7), h = heap(x * 2.6 + w * 2 + 5, y * 1.9 + w);
    return [0.3 + h * 0.8 - r * 0.2, Math.max(0, 1 - r * 1.05) ** 0.6 * (0.4 + h * 0.8) * Math.min(1, (1 - Math.max(Math.abs(x), Math.abs(y))) * 8)];
  });
  const t = new THREE.DataTexture(px, N, N);
  t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}
