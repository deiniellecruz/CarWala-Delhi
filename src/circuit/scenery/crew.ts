import * as THREE from 'three/webgpu';
import type { Track } from '../Track';
import { Bodies, WEAR, type Outfit } from './crew/bodies';
import { BLANKET, bones, clamp, clock, HOMES, JOB, K, live, man, marshal, MEN, works, type Act, type Man, type Size, type Stop } from './crew/moves';
import { Props } from './crew/props';
import { at, P, type Build } from './crew/skeleton';
import { toWorld } from './kit';
import { FLOOR, pitFrame } from './pits';
import { BRANDS } from './tiles';
import type { Post } from './trackside';

/**
 * The people of the pits and at the marshals' posts. What a body is and what it can do is in crew/skeleton.ts, what each
 * man does when is in crew/moves.ts, how they are drawn in crew/bodies.ts and their tools in crew/props.ts; here are the
 * teams, who wears what, and who is worth the time: those near are worked out every frame, others every few.
 */
export type { Act, Size };
const CAR: Size = { base: 2.75, half: 0.62, r: 0.34, w: 0.24, nose: 2.25, tail: 2.2 }, BIKE: Size = { base: 1.44, half: -0.07, r: 0.31, w: 0.14, nose: 1.05, tail: 1.05 };
/** Until the grid is known. */
export const TEAMS = [0xc4202a, 0x1f5fb8, 0xf08a1e, 0x0f7a5a, 0xd9dde2, 0x5b3a8c, 0xf2cc2a, 0x24272c, 0x1f9bb0, 0xb81f5a];
/** Bands of the tyres by compound; the last is a used one's. */
const TYRE = [0xe5352b, 0xf3c623, 0xf2f2f2, 0x39a845, 0x2f73d9, 0x6d6f70];
const SKINS = [0xa56f4b, 0x8d5a3c, 0xb98560, 0x74472d, 0xc09068], HAIR = [0x14100e, 0x1b1613, 0x2a211b, 0x6b655f];
/**
 * Lean, stocky, a woman, tall, short: heights and weights round the middle of Indian adults, from about the smallest
 * twentieth to the largest.
 */
const BUILDS: Build[] = [
  { height: 1.72, stocky: 0, woman: 0, mass: 64 }, { height: 1.68, stocky: 1, woman: 0, mass: 82 }, { height: 1.76, stocky: 0.25, woman: 0, mass: 72 }, { height: 1.6, stocky: 0, woman: 1, mass: 55 },
  { height: 1.81, stocky: 0.4, woman: 0, mass: 81 }, { height: 1.64, stocky: 0.35, woman: 0, mass: 65 }, { height: 1.7, stocky: 0.75, woman: 0, mass: 77 }, { height: 1.66, stocky: 0.2, woman: 1, mass: 62 }, { height: 1.74, stocky: 0.1, woman: 0, mass: 68 },
];
/** The stools' line at the pit wall, m out from the garages' doors (pits.ts). */
const STOOLS = -12.4;
const HELD = 3, HELD_F = 12;

interface Worker {
  m: Man; outfit: Outfit;
  /** His row of the bones' texture, −1 none; time since he was last worked out; what he held then. */
  row: number; lag: number; seen: boolean; held: Float32Array; nHeld: number; wheels: Float32Array; nWheels: number; hose: Float64Array;
}
interface Box extends Stop { x: number; y: number; z: number; sin: number; cos: number; yaw: number; men: Worker[]; tyre: number; colour: THREE.Color; near: boolean }

export type FlagKind = 'none' | 'yellow' | 'green' | 'blue' | 'chequered';
const FLAG: Record<FlagKind, number> = { none: 0, yellow: 0xf7d417, green: 0x1fa04a, blue: 0x2257c9, chequered: 0xffffff };

const worker = (m: Man): Worker => ({ m, outfit: { first: 0xffffff, second: 0x20242c, trim: 0xf2f2f2, skin: SKINS[Math.floor(m.seed * 97) % SKINS.length], hair: HAIR[Math.floor(m.seed * 61) % HAIR.length], wear: 0, face: 0, cut: 1, tile: 0 }, row: -1, lag: 9, seen: true, held: new Float32Array(HELD * HELD_F), nHeld: 0, wheels: new Float32Array(2 * 8), nWheels: 0, hose: new Float64Array(4) });
const bright = (hex: number) => ((hex >> 16) & 255) * 0.3 + ((hex >> 8) & 255) * 0.6 + (hex & 255) * 0.1;
/** A bare head: man or woman, hair, now and then a beard. */
const bare = (w: Worker) => (w.m.build.woman ? WEAR.woman | WEAR.bun : WEAR.man | (w.m.seed > 0.8 ? WEAR.beard : 0));

export class Crews {
  readonly root = new THREE.Group();
  /** What each post shows. */
  readonly flags: FlagKind[];
  private people = new Bodies();
  private props = new Props();
  private boxes: Box[] = [];
  private marshals: { p: Post; w: Worker }[];
  private c = new THREE.Color();
  private ball = new THREE.Sphere();
  private frustum = new THREE.Frustum();
  private pv = new THREE.Matrix4();
  /** Whose tools `hold` and `roll` take down just now. */
  private busy!: Worker;
  /** How near one has to be for the finest body, so that only the nearest few get it; the five nearest of this frame. */
  private fine = 9;
  private nearest = new Float64Array(5);
  /** Poses worked out this frame, and how much longer everybody waits so that they are not more than `most`. */
  private done = 0;
  private gate = 1;
  /** Poses a frame, about: a pose is some 20 to 40 µs on a slow laptop, and all of it must stay under 0.3 ms. */
  most = 8;
  /** ms spent in update(), a running mean. */
  ms = 0;

  constructor(track: Track, posts: Post[]) {
    this.root.name = 'pit-crews';
    this.root.add(this.people.root, this.props.root);
    // (Everything in the pits is worked out from here: numbers small enough for the GPU to be exact.)
    const o = track.pit.box(4), wall = pitFrame(track);
    this.root.position.set(o.x, o.y, o.z);
    for (let i = 0; i < 10; i++) {
      const p = track.pit.box(i), men: Worker[] = [];
      for (let k = 0; k < MEN; k++) {
        const seed = (k * 0.618034 + i * 0.37) % 1, home = [...HOMES[k]] as [number, number, number, number];
        // (No two garages alike.)
        if (k < JOB.staff) { home[0] += 0.5 * (((seed * 7) % 1) - 0.5); home[1] += 0.5 * (((seed * 13) % 1) - 0.5); home[3] = [0, 1, 4, 5, 0, 1][Math.floor(seed * 29) % 6]; }
        // (The stools at the wall stand along the garages' line, the boxes along the lane, which bends.)
        if (k >= JOB.wall) { const [x, z] = toWorld(wall, i * 16 + home[1], STOOLS), dx = x - p.x, dz = z - p.z; home[0] = dx * Math.cos(p.yaw) - dz * Math.sin(p.yaw); home[1] = dx * Math.sin(p.yaw) + dz * Math.cos(p.yaw); home[2] = Math.atan2(-wall.bx, -wall.bz) - p.yaw; }
        const m = man(k, BUILDS[(k * 5 + i * 2) % BUILDS.length], seed, home);
        if (k >= JOB.wall) m.rise = wall.y - p.y;
        men.push(worker(m));
      }
      this.boxes.push({ x: p.x - o.x, y: p.y - o.y, z: p.z - o.z, sin: Math.sin(p.yaw), cos: Math.cos(p.yaw), yaw: p.yaw, act: 'none', t: 0, seconds: 3, bike: false, size: CAR, lift: 0, off: 0, k: 0, pace: 3, men, tyre: 1, colour: new THREE.Color(), near: false });
      this.team(i, TEAMS[i], false);
    }
    this.flags = posts.map(() => 'none');
    this.people.name(10, 'MARSHAL', '');
    this.marshals = posts.map((p, i) => {
      const w = worker(man(i % 3 === 1 ? 1 : 0, BUILDS[(i * 4 + 1) % BUILDS.length], (i * 0.618034) % 1, [0, 0, 0, [0, 1, 4][i % 3]])), f = w.outfit;
      f.first = 0xe8641c; f.second = 0x23272d; f.trim = 0xe9ecd8; f.cut = 2; f.tile = 10; f.face = i % 3;
      f.wear = bare(w) | (i % 2 ? WEAR.cap : w.m.build.woman ? 0 : WEAR.hair) | (i % 4 === 0 ? WEAR.headset : 0);
      return { p: { ...p, x: p.x - o.x, y: p.y - o.y, z: p.z - o.z }, w };
    });
  }

  team(i: number, colour: number, bike: boolean, size?: Partial<Size>, number?: number, _name?: string) {
    const b = this.boxes[i];
    if (!b) return;
    b.colour.setHex(colour);
    b.bike = bike;
    b.size = { ...(bike ? BIKE : CAR), ...size };
    // (Until the field says otherwise the number of the box.)
    this.people.name(i, BRANDS[(i * 3 + 1) % BRANDS.length][0], String(number ?? i + 1));
    const light = bright(colour) > 96, dark = bright(colour) < 50;
    for (const w of b.men) {
      const o = w.outfit, m = w.m, k = m.job;
      o.first = colour;
      o.second = light ? 0x1d2127 : dark ? 0xb9bec4 : 0xf0f0ec;
      o.trim = light ? 0xf3f3ef : dark ? 0xc4202a : 0x1d2127;
      o.cut = i % 2 ? 2 : 1;
      o.tile = i;
      o.face = m.build.woman ? 3 + (k % 2) : Math.floor(m.seed * 17) % 3;
      // Those who go near the car wear helmets, closed or open with goggles; the rest a cap or a headset.
      if (k >= JOB.staff || k === JOB.board) o.wear = bare(w) | WEAR.headset | (m.build.woman ? 0 : k % 2 ? WEAR.cap : WEAR.hair);
      else o.wear = (k * 7 + i) % 5 < 2 ? WEAR.open | WEAR.goggles | (m.build.woman ? WEAR.woman : WEAR.man) : WEAR.helmet;
      if (k === JOB.board) o.wear |= m.build.woman ? 0 : WEAR.cap;
      if (w.row >= 0) this.people.dress(w.row, m.build, o);
      m.fresh = true;
    }
  }
  tyre(i: number, kind: number) {
    if (this.boxes[i]) this.boxes[i].tyre = Math.max(0, kind);
  }
  act(i: number, act: Act, seconds: number) {
    const b = this.boxes[i];
    if (!b || (b.act === act && act !== 'work')) return;
    const was = b.act;
    b.act = act;
    b.t = 0;
    b.seconds = Math.max(0.5, seconds || 0.5);
    // (Called without a warning: they are there already.)
    if (act === 'work' && was !== 'ready') for (const w of b.men) if (works(b.bike, b.size, w.m.job)) w.m.fresh = true;
  }
  wheels(i: number) { return this.boxes[i]?.off ?? 0; }
  lift(i: number) { return this.boxes[i]?.lift ?? 0; }

  /** What somebody takes in his hands, in the frame he moves in. */
  private hold = (kind: number, x: number, y: number, z: number, yaw: number, pitch: number, roll: number, sx: number, sy: number, sz: number, tint: number) => {
    const w = this.busy, a = w.held, o = w.nHeld * HELD_F;
    if (w.nHeld >= HELD) return;
    w.nHeld++;
    a[o] = kind; a[o + 1] = x; a[o + 2] = y; a[o + 3] = z; a[o + 4] = yaw; a[o + 5] = pitch; a[o + 6] = roll; a[o + 7] = sx; a[o + 8] = sy; a[o + 9] = sz; a[o + 10] = tint;
  };
  private roll = (x: number, y: number, z: number, yaw: number, roll: number, r: number, wide: number, kind: number) => {
    const w = this.busy, a = w.wheels, o = w.nWheels * 8;
    if (w.nWheels >= 2) return;
    w.nWheels++;
    a[o] = x; a[o + 1] = y; a[o + 2] = z; a[o + 3] = yaw; a[o + 4] = roll; a[o + 5] = r; a[o + 6] = wide; a[o + 7] = kind;
  };

  /** `cam`: its frustum decides who is worked out and drawn. */
  update(dt: number, cam: THREE.Camera) {
    const t0 = performance.now(), c = cam.matrixWorld.elements, o = this.root.position, cx = c[12] - o.x, cy = c[13] - o.y, cz = c[14] - o.z;
    this.frustum.setFromProjectionMatrix(this.pv.multiplyMatrices(cam.projectionMatrix, cam.matrixWorldInverse), cam.coordinateSystem, cam.reversedDepth);
    this.people.begin();
    this.props.begin();
    this.nearest.fill(1e9);
    for (const b of this.boxes) {
      b.t += dt;
      clock(b);
      const d = Math.hypot(b.x - cx, b.z - cz), near = d < 140 && this.people.ready && this.sees(b.x - b.cos * 2, b.y + 1.2, b.z + b.sin * 2, 14);
      if (!near) {
        // Nobody looks: whoever does next finds them where they should be by then.
        if (b.near) for (const w of b.men) { this.leave(w); w.m.fresh = true; w.lag = 9; }
        b.near = false;
        continue;
      }
      b.near = true;
      for (let i = 0; i < b.men.length; i++) this.one(b, b.men[i], i, dt, cx, cy, cz);
    }
    this.marshalsUp(dt, cx, cy, cz);
    // The finest body for four at most, and none farther than 9 m.
    const want = Math.min(9, this.nearest[4]);
    this.fine += clamp(want - this.fine, -6 * dt - 0.02, 3 * dt);
    if (want < this.fine - 2) this.fine = want;
    this.gate = clamp(this.gate * (this.done > this.most ? 1.06 : 0.97), 1, 4);
    this.done = 0;
    this.people.end();
    this.props.end();
    this.ms += (performance.now() - t0 - this.ms) * 0.05;
  }

  private sees(x: number, y: number, z: number, r: number) {
    const o = this.root.position;
    this.ball.center.set(x + o.x, y + o.y, z + o.z);
    this.ball.radius = r;
    return this.frustum.intersectsSphere(this.ball);
  }
  private leave(w: Worker) { if (w.row >= 0) { this.people.give(w.row); w.row = -1; } }

  private one(b: Box, w: Worker, i: number, dt: number, cx: number, cy: number, cz: number) {
    const m = w.m, work = works(b.bike, b.size, m.job), idle = b.act === 'none' || !work;
    let x = b.x + m.x * b.cos + m.z * b.sin, z = b.z - m.x * b.sin + m.z * b.cos, d = Math.hypot(x - cx, b.y + 1 - cy, z - cz);
    // The garage's crowd thins out with distance: from far only a few are at ease there.
    if (idle && d > 28 && i < JOB.staff && (i % 3 || d > 70) && m.seg < 200) { this.leave(w); return; }
    w.lag += dt;
    // How long he can wait for his next pose, in 60ths of a second: the near and the busy have it at once, those behind the camera (only their shadows show) seldom, and so many a frame.
    const wait = (idle && m.seg < 200 ? 5 : 1) * (w.seen ? 1 : 4) * (d < 6 ? 1 : 1 + (d - 6) / 5) * (w.row < 0 ? 3 : 1), due = m.fresh || w.lag * 60 > wait * this.gate - 0.5;
    if (due) {
      this.done++;
      this.busy = w;
      w.nHeld = w.nWheels = 0;
      live(m, b, Math.min(w.lag, 0.25), this.hold, this.roll, b.tyre, w.hose);
      x = b.x + m.x * b.cos + m.z * b.sin; z = b.z - m.x * b.sin + m.z * b.cos; d = Math.hypot(x - cx, b.y + 1 - cy, z - cz);
    }
    const y = b.y + this.floor(m.x), seen = this.sees(x, y + 0.9, z, 1.35), shadow = m.x < -5 ? 0 : clamp((34 - d) / 6);
    w.seen = seen;
    if (seen || shadow > 0) this.draw(w, due, x, y, z, b.yaw, d, shadow, seen);
    else this.leave(w);
    if (due) w.lag = 0;
    this.tools(w, b, d);
  }
  /** The garage's floor is a step up from the lane, over a ramp. */
  private floor(x: number) { return x > 6 ? 0 : 0.02 + FLOOR * clamp((-3.8 - x) / 3); }

  private draw(w: Worker, due: boolean, x: number, y: number, z: number, yaw: number, d: number, shadow: number, seen: boolean) {
    const p = this.people, m = w.m, fresh = w.row < 0;
    if (fresh) {
      w.row = p.take();
      if (w.row < 0) return;
      p.dress(w.row, m.build, w.outfit);
    }
    if (due || fresh) {
      bones(m, Math.min(w.lag, 0.1), p.matrices, p.offset(w.row));
      const k = at.kneeBend, e = at.elbowBend, h = at.hipBend;
      p.bend(w.row, clamp(e[0] / 1.7), clamp(e[1] / 1.7), clamp(k[0] / 1.8), clamp(k[1] / 1.8), clamp(h[0] / 1.5), clamp(h[1] / 1.5), clamp((m.p[P.low] + m.p[P.high]) / 0.55));
    }
    const n = this.nearest;
    if (seen && d < n[4]) { let i = 4; while (i && n[i - 1] > d) { n[i] = n[i - 1]; i--; } n[i] = d; }
    const f = this.fine, lod = d < f - 1.2 ? 0 : d < f ? (d - f + 1.2) / 1.2 : d < 21 ? 1 : d < 23 ? 1 + (d - 21) / 2 : 2;
    // (The bones are in metres of his box, turned with it.)
    const c = Math.cos(yaw), s = Math.sin(yaw);
    p.put(w.row, x - m.x * c - m.z * s, y, z + m.x * s - m.z * c, yaw, lod, shadow, seen);
  }

  private tools(w: Worker, b: Box, d: number) {
    const t = this.props.tools, c = this.c;
    if (d < (w.m.job >= JOB.staff ? 24 : 90)) for (let i = 0; i < w.nHeld; i++) {
      const a = w.held, o = i * HELD_F, x = a[o + 1], z = a[o + 3];
      if (a[o + 10] < 0) c.copy(b.colour); else c.setHex(a[o + 10]);
      t.put(b.x + x * b.cos + z * b.sin, b.y + a[o + 2] + (x < -4 ? this.floor(x) : 0), b.z - x * b.sin + z * b.cos, b.yaw + a[o + 4], a[o + 5], a[o + 6], a[o + 7], a[o + 8], a[o + 9], c.r, c.g, c.b, a[o]);
    }
    for (let i = 0; i < w.nWheels; i++) {
      const a = w.wheels, o = i * 8, x = a[o], z = a[o + 2], warm = a[o + 7] >= BLANKET, kind = warm ? a[o + 7] - BLANKET : a[o + 7];
      if (warm) c.copy(b.colour); else c.setHex(TYRE[kind] ?? TYRE[1]);
      this.props.wheels.put(b.x + x * b.cos + z * b.sin, b.y + a[o + 1] + (x < -4 ? this.floor(x) : 0), b.z - x * b.sin + z * b.cos, b.yaw + a[o + 3], 0, a[o + 4], a[o + 5], a[o + 5], a[o + 6], c.r, c.g, c.b, warm ? 2 : kind === 5 ? 1 : 0);
    }
    // The gun's hose, by the ground, to the arm over the box (pits.ts).
    if (w.hose[3] && d < 40) {
      const h = w.hose, side = h[0] > 0 ? 1 : -1, ex = side > 0 ? 1.15 : -1.55, ez = 3.6 + (w.m.job < 2 ? 0.3 : -0.3), mx = h[0] + side * 0.45 + (ex - h[0]) * 0.3, mz = h[2] + (ez - h[2]) * 0.45, X = (x: number, z: number) => b.x + x * b.cos + z * b.sin, Z = (x: number, z: number) => b.z - x * b.sin + z * b.cos;
      c.setHex(side > 0 ? 0xe0a020 : 0x2f73d9);
      this.props.hose(X(h[0], h[2]), b.y + h[1], Z(h[0], h[2]), X(mx, mz), b.y - 0.15, Z(mx, mz), X(ex, ez), b.y + 2.34, Z(ex, ez), c.r, c.g, c.b);
    }
  }

  private marshalsUp(dt: number, cx: number, cy: number, cz: number) {
    if (!this.people.ready) return;
    for (let i = 0; i < this.marshals.length; i++) {
      const { p, w } = this.marshals[i], d = Math.hypot(p.x - cx, p.y - cy, p.z - cz), kind = this.flags[i];
      w.lag += dt;
      if (d > (kind === 'none' ? 110 : 220) || !this.sees(p.x, p.y + 1.1, p.z, 1.9)) { this.leave(w); w.m.fresh = true; continue; }
      const due = w.m.fresh || w.lag * 60 > (d < 30 ? (kind === 'none' ? 2 : 1) : kind === 'none' ? 6 : 2) - 0.5;
      if (due) {
        this.busy = w;
        w.nHeld = 0;
        marshal(w.m, kind === 'none' ? 0 : kind === 'chequered' ? K.cheque : K.flag, Math.min(w.lag, 0.1), this.hold);
      }
      this.draw(w, due, p.x + w.m.x * Math.cos(p.yaw) + w.m.z * Math.sin(p.yaw), p.y, p.z - w.m.x * Math.sin(p.yaw) + w.m.z * Math.cos(p.yaw), p.yaw, d, clamp((45 - d) / 7), true);
      if (due) w.lag = 0;
      const c = this.c.setHex(FLAG[kind]), a = w.held, sn = Math.sin(p.yaw), cs = Math.cos(p.yaw);
      for (let k = 0; k < w.nHeld; k++) { const o = k * HELD_F; this.props.tools.put(p.x + a[o + 1] * cs + a[o + 3] * sn, p.y + a[o + 2], p.z - a[o + 1] * sn + a[o + 3] * cs, p.yaw + a[o + 4], a[o + 5], a[o + 6], a[o + 7], a[o + 8], a[o + 9], c.r, c.g, c.b, a[o]); }
    }
  }

  dispose() {
    this.people.dispose();
    this.props.dispose();
  }
}
