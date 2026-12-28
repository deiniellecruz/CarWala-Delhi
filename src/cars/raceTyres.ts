import * as THREE from 'three/webgpu';
import { Fn, If, abs, attribute, cameraViewMatrix, cos, cross, dot, float, floor, fract, instanceIndex, length, max, mix, modelWorldMatrix, normalGeometry, positionGeometry, select, sin, smoothstep, step, uniform, varying, vec2, vec3, vec4 } from 'three/tsl';
import { TYRES, TYRE_COLOR, type TyreKind } from '../race/types';
import type { BuiltCar } from './CarModel';

/* eslint-disable @typescript-eslint/no-explicit-any */

const F = 24, TAU = Math.PI * 2;

/** What a tyre looks like now (see TyreSet.put). */
export interface TyreLook {
  /** Index in TYRES. */
  kind: number;
  /** 0 new .. 1 to the canvas. */
  wear: number;
  /** Blisters 0..1 (run too hot), and a flat spot worn into one place 0..1. */
  blister: number;
  spot: number;
  /** Ground under the axle (m), or 0: not touching anything. */
  gap: number;
  /** Turning too fast to read what is on it, 0..1 (see roll.ts). */
  blur: number;
}
export const newTyre = (): TyreLook => ({ kind: 1, wear: 0, blister: 0, spot: 0, gap: 0, blur: 0 });

/** The shape of a car's own tyres, measured from its model. */
export interface TyreFit {
  r: number;
  rim: number;
  /** Per wheel: half width, and which way is out (+1 = +x), and the middle of the tread along the axle. */
  half: number[];
  /** Whether there is a wheel (bikes and autos have places without). */
  has: boolean[];
  mid: number[];
  out: number[];
  /** Motorcycle: how round the tread is (m that the shoulders sit lower). */
  round: number;
  /** The model's own tyres: hidden while race tyres are on. */
  hide: THREE.Object3D[];
}

/** Finds a car's tyres: the wheel parts that reach the tread. Null when it has none (tracks). */
export function measureTyres(car: BuiltCar): TyreFit | null {
  const host = car.pivots[0]?.parent;
  if (!host) return null;
  const fit: TyreFit = { r: 0, rim: 9, half: [0, 0, 0, 0], has: [false, false, false, false], mid: [0, 0, 0, 0], out: [1, -1, 1, -1], round: 0, hide: [] };
  car.root.updateMatrixWorld(true);
  const P = new THREE.Vector3(), M = new THREE.Matrix4(), inv = car.spinners.map((s) => new THREE.Matrix4().copy(s.matrixWorld).invert()), at = new THREE.Vector3(), I = new THREE.Matrix4();
  const parts: { o: THREE.Object3D; geo: THREE.BufferGeometry; w: number; m: THREE.Matrix4; far: number; in: number }[] = [];
  const see = (o: THREE.Mesh, world: THREE.Matrix4, copy = false) => {
    // Whose wheel is it on?
    at.setFromMatrixPosition(world);
    let w = -1, best = 0.2;
    car.spinners.forEach((s, i) => {
      const d = at.distanceTo(P.setFromMatrixPosition(s.matrixWorld));
      if (d < best) (best = d), (w = i);
    });
    if (w < 0) return;
    const m = new THREE.Matrix4().multiplyMatrices(inv[w], world), p = o.geometry.attributes.position;
    // Copies are only put in their wheel's place when the car is first drawn; until then they are off by the springs' travel. They turn round the axle, so that is where they belong.
    if (copy) m.elements[13] = m.elements[14] = 0;
    let far = 0, near = 9;
    for (let i = 0; i < p.count; i += 3) {
      const q = Math.hypot(P.fromBufferAttribute(p, i).applyMatrix4(m).y, P.z);
      far = Math.max(far, q);
      near = Math.min(near, q);
    }
    parts.push({ o, geo: o.geometry, w, m, far, in: near });
  };
  for (const c of host.children) {
    const im = c as THREE.InstancedMesh;
    if (im.isInstancedMesh) for (let i = 0; i < im.count; i++) (im.getMatrixAt(i, I), see(im, M.multiplyMatrices(host.matrixWorld, I), true));
  }
  for (const s of car.spinners) for (const c of s.children) if ((c as THREE.Mesh).isMesh) see(c as THREE.Mesh, c.matrixWorld);
  fit.r = parts.reduce((a, p) => Math.max(a, p.far), 0);
  if (fit.r < 0.15 || fit.r > 0.9) return null;
  car.spinners.forEach((_, w) => {
    const mount = car.pivots[w].position.x;
    fit.out[w] = Math.abs(mount) < 0.05 ? 1 : Math.sign(mount);
    let lo = 9, hi = -9;
    const mine = parts.filter((p) => p.w === w && p.far > fit.r * 0.965);
    for (const { geo, m, o } of mine) {
      if (!fit.hide.includes(o)) fit.hide.push(o);
      const p = geo.attributes.position;
      let a = 9, b = -9;
      for (let i = 0; i < p.count; i++) {
        P.fromBufferAttribute(p, i).applyMatrix4(m);
        if (Math.hypot(P.y, P.z) < 0.05) continue;
        a = Math.min(a, P.x);
        b = Math.max(b, P.x);
      }
      // The bead: the smallest circle near the outer edge.
      const edge = fit.out[w] > 0 ? b : a, wide = b - a;
      for (let i = 0; i < p.count; i++) {
        P.fromBufferAttribute(p, i).applyMatrix4(m);
        const q = Math.hypot(P.y, P.z);
        if (q > 0.05 && Math.abs(P.x - edge) < wide * 0.2) fit.rim = Math.min(fit.rim, q);
      }
      // A round tread: how much lower the shoulder is than the crown.
      let sh = 0;
      for (let i = 0; i < p.count; i++) {
        P.fromBufferAttribute(p, i).applyMatrix4(m);
        if (Math.abs(Math.abs(P.x - (a + b) / 2) / wide - 0.4) < 0.06) sh = Math.max(sh, Math.hypot(P.y, P.z));
      }
      if (wide < 0.16 && sh) fit.round = Math.max(fit.round, fit.r - sh);
      lo = Math.min(lo, a);
      hi = Math.max(hi, b);
    }
    fit.has[w] = hi > lo;
    fit.half[w] = Math.max(0.03, (hi - lo) / 2);
    fit.mid[w] = hi > lo ? (hi + lo) / 2 : 0;
  });
  if (!fit.hide.length) return null;
  // (Rings painted on the model's own tyres go too.)
  for (const p of parts) if (p.in > fit.r * 0.6 && p.in > fit.rim * 1.02 && !fit.hide.includes(p.o)) fit.hide.push(p.o);
  // (One that is made in one piece with the hub can't: the race tyre's wall is put just outside it.)
  for (const { o, geo, w, m, far } of parts) {
    if (!fit.has[w] || fit.hide.includes(o) || far < fit.rim * 1.05) continue;
    const p = geo.attributes.position, out = fit.out[w];
    let e = 0;
    for (let i = 0; i < p.count; i++) {
      P.fromBufferAttribute(p, i).applyMatrix4(m);
      if (Math.hypot(P.y, P.z) > fit.rim * 1.05) e = Math.max(e, (P.x - fit.mid[w]) * out);
    }
    const add = Math.min(0.03, e + 0.005 - fit.half[w]);
    if (add > 0) (fit.half[w] += add / 2), (fit.mid[w] += (add / 2) * out);
  }
  fit.rim = Math.min(fit.r * 0.86, Math.max(fit.r * 0.45, fit.rim > 8 ? fit.r * 0.7 : fit.rim));
  return fit;
}

let geo: THREE.BufferGeometry | null = null, mat: THREE.Material | null = null;

/**
 * Race tyres for any vehicle, in one draw: slicks and grooved wets with their compound's colour on the
 * wall. The shape follows the wheel it is put on; the graphics chip presses it on to the road.
 */
export class TyreSet {
  readonly mesh: THREE.Mesh;
  /** The blur over the spokes of wheels that turn fast. */
  private spokes: THREE.Mesh;
  private data: Float32Array;
  private buf: THREE.InstancedInterleavedBuffer;
  private boxes: (THREE.Object3D | null)[];
  private M = new THREE.Matrix4();
  private stamp = -1;

  constructor(readonly cap: number) {
    this.data = new Float32Array(cap * F);
    this.boxes = new Array(cap).fill(null);
    this.buf = new THREE.InstancedInterleavedBuffer(this.data, F).setUsage(THREE.DynamicDrawUsage) as THREE.InstancedInterleavedBuffer;
    geo ??= tyreShape();
    mat ??= tyreMaterial();
    const g = new THREE.InstancedBufferGeometry();
    g.index = geo.index;
    for (const k of Object.keys(geo.attributes)) g.setAttribute(k, geo.attributes[k]);
    for (let i = 0; i < 6; i++) g.setAttribute(`t${i}`, new THREE.InterleavedBufferAttribute(this.buf, 4, i * 4));
    g.instanceCount = cap;
    this.mesh = new THREE.Mesh(g, mat);
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = this.mesh.receiveShadow = true;
    this.mesh.name = 'race-tyres';
    this.mesh.add(this.spokes = new THREE.Mesh(discOf(g), (discMat ??= discMaterial())));
    this.spokes.frustumCulled = false;
    this.spokes.name = 'race-spokes';
    this.spokes.renderOrder = 1;
    // The wheels' places are only known once the whole scene has been posed.
    this.mesh.onBeforeRender = (r) => {
      const f = (r as unknown as THREE.WebGPURenderer).info.frame;
      if (f === this.stamp) return;
      this.stamp = f;
      this.pose();
    };
  }

  /** Slot `i` sits on this wheel from now on (null: empty). */
  put(i: number, box: THREE.Object3D | null, fit?: TyreFit, w = 0, look?: TyreLook) {
    const o = i * F, d = this.data;
    this.boxes[i] = box;
    if (!box || !fit || !look) {
      d.fill(0, o, o + F);
      return;
    }
    d[o + 12] = fit.r;
    d[o + 13] = fit.rim;
    d[o + 14] = fit.half[w];
    d[o + 15] = fit.mid[w];
    d[o + 16] = look.kind;
    d[o + 17] = look.wear;
    d[o + 18] = look.blister;
    d[o + 19] = look.spot;
    d[o + 20] = look.gap;
    d[o + 21] = look.blur;
    d[o + 23] = fit.out[w] * (1 + fit.round);
  }

  private pose() {
    const d = this.data, M = this.M, p = this.mesh.parent, own = p && p.type !== 'Scene' ? _inv.copy(p.matrixWorld).invert() : null;
    for (let i = 0; i < this.cap; i++) {
      const b = this.boxes[i];
      if (!b) continue;
      const e = (own ? M.multiplyMatrices(own, b.matrixWorld) : M.copy(b.matrixWorld)).elements, o = i * F;
      d[o] = e[0];
      d[o + 1] = e[4];
      d[o + 2] = e[8];
      d[o + 3] = e[12];
      d[o + 4] = e[1];
      d[o + 5] = e[5];
      d[o + 6] = e[9];
      d[o + 7] = e[13];
      d[o + 8] = e[2];
      d[o + 9] = e[6];
      d[o + 10] = e[10];
      d[o + 11] = e[14];
    }
    this.buf.needsUpdate = true;
  }

  dispose() {
    this.mesh.removeFromParent();
    // (Shape and material are shared by all sets.)
    this.mesh.geometry.dispose();
    this.spokes.geometry.dispose();
  }
}
const _inv = new THREE.Matrix4();

let discMat: THREE.Material | null = null;
/** A disc over the outside of each rim, on the same places as the tyres. */
function discOf(tyres: THREE.InstancedBufferGeometry) {
  const g = new THREE.InstancedBufferGeometry(), N = 28, pos = [0, 0, 0], nor = [1, 0, 0], idx: number[] = [];
  for (let i = 0; i <= N; i++) {
    pos.push(1, 1, (i / N) * TAU);
    nor.push(1, 0, 0);
    if (i) idx.push(0, i, i + 1);
  }
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  for (let i = 0; i < 6; i++) g.setAttribute(`t${i}`, tyres.getAttribute(`t${i}`));
  g.instanceCount = tyres.instanceCount;
  return g;
}

/** Spokes at speed: a grey sheen in rings with the brake dark behind it, thin enough to see the wheel's own colour through. */
function discMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, transparent: true, depthWrite: false, metalness: 0.55, roughness: 0.42 });
  const T: any[] = [0, 1, 2, 3, 4, 5].map((i) => attribute(`t${i}`, 'vec4')), g: any = positionGeometry;
  const R = T[3].x, blur: any = T[5].y, out = T[5].w.sign(), r = g.y.mul(T[3].y).mul(0.985);
  // (Just inside the tyre's outer wall.)
  const local: any = vec3(T[3].z.mul(0.93).mul(out).add(T[3].w), (cos(g.z) as any).mul(r), (sin(g.z) as any).mul(r));
  const none: any = R.lessThan(0.01).or(blur.lessThan(0.02)).or(floor(float(instanceIndex).add(0.5).div(4)).equal(tyreless as any));
  m.positionNode = select(none, vec3(T[0].w, T[1].w, T[2].w), vec3(dot(T[0], vec4(local, 1)), dot(T[1], vec4(local, 1)), dot(T[2], vec4(local, 1))));
  m.normalNode = (varying(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(T[0].x.mul(out), T[1].x.mul(out), T[2].x.mul(out), 0))).xyz) as any).normalize();
  const v: any = varying(vec2(g.y, blur)), k: any = v.x;
  const lip = smoothstep(0.86, 0.95, k), hub = smoothstep(0.26, 0.16, k), rings = sin(k.mul(17).add(1)).mul(0.5).add(0.5);
  m.colorNode = (mix as any)(vec3(0.055, 0.056, 0.06), vec3(0.3, 0.305, 0.315), max(lip, hub).mul(0.6).add(rings.mul(0.1)));
  m.opacityNode = v.y.mul((mix as any)(float(0.78), float(0.35), max(lip, hub)));
  return m;
}
/** Unit tyre: position = (across −1..1, how far from rim to tread 0..1, angle), normal = (across, outwards, 0). */
function tyreShape() {
  const prof: [number, number, number, number][] = [
    // across, height, normal across, normal out
    [-0.86, 0, -1, 0], [-1, 0.3, -1, 0], [-1.03, 0.62, -0.97, 0.24], [-0.97, 0.88, -0.75, 0.66], [-0.82, 0.985, -0.3, 0.95], [-0.5, 1, 0, 1], [0, 1, 0, 1],
    [0.5, 1, 0, 1], [0.82, 0.985, 0.3, 0.95], [0.97, 0.88, 0.75, 0.66], [1.03, 0.62, 0.97, 0.24], [1, 0.3, 1, 0], [0.86, 0, 1, 0],
  ], N = 44, pos: number[] = [], nor: number[] = [], idx: number[] = [], K = prof.length;
  for (let i = 0; i <= N; i++) for (const [x, k, nx, nr] of prof) (pos.push(x, k, (i / N) * TAU), nor.push(nx, nr, 0));
  for (let i = 0; i < N; i++) for (let j = 0; j < K - 1; j++) {
    const a = i * K + j, b = a + K;
    idx.push(a, a + 1, b, b, a + 1, b + 1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setIndex(idx);
  return g;
}

/** The four tyres that are left out of what is drawn now (their number / 4), or -1: a mirror doesn't show the car it is in. */
export const tyreless = uniform(-1);

function tyreMaterial() {
  const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide });
  const T: any[] = [0, 1, 2, 3, 4, 5].map((i) => attribute(`t${i}`, 'vec4')), g: any = positionGeometry, n: any = normalGeometry;
  const R = T[3].x, rim = T[3].y, half = T[3].z, kind = T[4].x, spot = T[4].w, gap = T[5].x;
  const out = T[5].w.sign(), round = abs(T[5].w).sub(1);
  const th = g.z, across = g.x.mul(out), k = g.y;
  // The wheel's own axes in the world: which way is down for it, seen along its spokes?
  const up: any = vec2(T[1].y, T[1].z), upl: any = max(length(up), 0.001), a: any = vec2(cos(th), sin(th)), down: any = dot(a, up).div(upl).negate();
  const wall = R.sub(rim), rad0 = rim.add(wall.mul(k)).sub(round.mul(abs(g.x).pow(2.4)).mul(smoothstep(0.5, 1, k)).mul(1.25));
  const rad: any = rad0.sub(spot.mul(smoothstep(0.9, 1, cos(th.sub(1)))).mul(0.006)).toVar();
  // Pressed on the road: what would be under it moves up, and the wall bulges out by as much.
  const below = max(rad.mul(down).sub(gap), 0).mul(step(0.05, gap)).mul(step(0, down)), soft = below.mul(k.mul(float(1).sub(k)).mul(4).add(0.35)).mul(g.x.sign()).mul(0.55);
  const x: any = across.mul(half).add(soft.mul(out)).add(T[3].w);
  const lift: any = up.div(upl).mul(below), local: any = vec3(x, a.x.mul(rad).add(lift.x), a.y.mul(rad).add(lift.y));
  const none: any = R.lessThan(0.01).or(floor(float(instanceIndex).add(0.5).div(4)).equal(tyreless as any));
  const world = vec3(dot(T[0], vec4(local, 1)), dot(T[1], vec4(local, 1)), dot(T[2], vec4(local, 1)));
  m.positionNode = select(none, vec3(T[0].w, T[1].w, T[2].w), world);
  const ln: any = vec3(n.x.mul(out), a.x.mul(n.y), a.y.mul(n.y)), wn: any = vec3(dot(T[0].xyz, ln), dot(T[1].xyz, ln), dot(T[2].xyz, ln));
  m.normalNode = (varying(cameraViewMatrix.mul(modelWorldMatrix.mul(vec4(wn, 0))).xyz) as any).normalize();
  const v: any = varying(vec4(g.x, g.y, th, kind)), w: any = varying(vec4(T[4].y, T[4].z, spot, T[5].y)), size: any = varying(vec2(R, half));
  // Lettering runs clockwise as seen from outside: which way that is round the axle depends on the side that faces out, and on whether the wheel is a mirrored copy.
  const hand: any = varying(out.mul(dot(T[0].xyz, cross(T[1].xyz, T[2].xyz)).sign()).negate());
  const cols: any[] = TYRES.map((q) => new THREE.Color(TYRE_COLOR[q])).map((c) => vec3(c.r, c.g, c.b));
  const hash = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5));
  const noise: any = Fn(([p]: any) => {
    const i = floor(p), f = fract(p), q: any = f.mul(f).mul(float(3).sub(f.mul(2)));
    return mix(mix(hash(i), hash(i.add(vec2(1, 0))), q.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), q.x), q.y);
  }) as any;
  m.colorNode = Fn(() => {
    const u: any = v.z.div(TAU), q: any = v.x, kk: any = v.y, tread: any = smoothstep(0.9, 0.97, kk).toVar();
    const col: any = vec3(0.012, 0.012, 0.013).toVar();
    const grain: any = noise(vec2(u.mul(220), q.mul(9))).toVar(), wet = step(2.5, v.w);
    If(tread.greaterThan(0.01), () => {
      const metres = u.mul(size.x).mul(TAU), y = q.mul(size.y);
      // New rubber is matt and even with a line down the middle; used, it is scrubbed grey, grained at the shoulders, with bits picked up.
      const worn = w.x, scrub = noise(vec2(metres.mul(6), y.mul(130))).mul(0.6).add(grain.mul(0.4));
      const shoulder = smoothstep(0.35, 0.85, abs(q));
      const c: any = mix(vec3(0.022), vec3(0.052, 0.05, 0.048), worn.mul(0.6).add(scrub.mul(0.5)).mul(smoothstep(0, 0.06, worn))).toVar();
      c.mulAssign(float(1).sub(shoulder.mul(smoothstep(0.35, 0.75, noise(vec2(metres.mul(38), y.mul(24))))).mul(smoothstep(0.1, 0.5, worn)).mul(0.55)));
      // Canvas showing through at the very end.
      c.assign(mix(c, vec3(0.19, 0.16, 0.12), smoothstep(0.86, 1, worn).mul(smoothstep(0.42, 0.6, noise(vec2(metres.mul(3), y.mul(20))))).mul(0.8)));
      // Blisters: dark pits in a band.
      const pit = noise(vec2(metres.mul(55), y.mul(55)));
      c.mulAssign(float(1).sub(smoothstep(0.72, 0.8, pit).mul(smoothstep(0.75, 0.3, abs(q.sub(0.35)))).mul(w.y).mul(0.85)));
      // A flat spot: a smooth pale patch.
      c.assign(mix(c, vec3(0.1, 0.095, 0.09), smoothstep(0.9, 0.985, cos(v.z.sub(1))).mul(w.z)));
      // Grooves: chevrons, deep on the full wet, finer on the intermediate.
      const full = step(3.5, v.w), p = metres.mul(mix(11, 8, full)).add(abs(q).mul(mix(1.5, 1.9, full))), g1 = abs(fract(p).sub(0.5)).mul(2), rib = abs(abs(q).sub(0.2));
      const cut = max(smoothstep(mix(0.76, 0.66, full), mix(0.86, 0.76, full), g1).mul(smoothstep(0.12, 0.2, abs(q))), smoothstep(0.05, 0.03, rib)).mul(wet).mul(float(1).sub(worn.mul(0.6)));
      c.mulAssign(float(1).sub(cut.mul(0.88)));
      col.assign(mix(col, c, tread));
    }).Else(() => {
      // The wall: moulded rings, and in the compound's colour two broken arcs with blocks of made-up lettering between them.
      const tone: any = select(v.w.lessThan(0.5), cols[0], select(v.w.lessThan(1.5), cols[1], select(v.w.lessThan(2.5), cols[2], select(v.w.lessThan(3.5), cols[3], cols[4]))));
      const f: any = fract(u.mul(hand.sign()).mul(2)), band = smoothstep(0.56, 0.58, kk).mul(smoothstep(0.7, 0.68, kk)), arc = step(0.03, f).mul(step(f, 0.52));
      const L: any = f.sub(0.58).div(0.36).mul(9), cell = fract(L), id = floor(L), inL = step(0, L).mul(step(L, 9)), y = kk.sub(0.44).div(0.3);
      // Letters: a stem, and bars at heights that differ from one to the next.
      const h0 = hash(vec2(id, 3)), stem = step(0.14, cell).mul(step(cell, 0.36)), end = step(0.62, cell).mul(step(cell, 0.84)).mul(step(0.35, h0)), bar = (c0: any) => step(abs(y.sub(c0)), 0.11).mul(step(0.14, cell)).mul(step(cell, 0.84));
      const letter = max(max(stem, end), max(bar(0.89), bar(mix(0.11, 0.5, step(0.5, hash(vec2(id, 9))))))).mul(step(0, y)).mul(step(y, 1)).mul(inL);
      const sharp = max(band.mul(arc), letter.mul(0.95));
      // At speed the arcs run together into a ring, and the letters into a haze of their colour.
      const ring = max(band.mul(0.62), smoothstep(0.42, 0.5, kk).mul(smoothstep(0.76, 0.68, kk)).mul(0.17));
      const mark = mix(sharp, ring, w.w).mul(step(0, q));
      col.assign(vec3(0.016, 0.016, 0.017).add(smoothstep(0.02, 0, abs(kk.sub(0.8))).mul(0.012)).add(smoothstep(0.02, 0, abs(kk.sub(0.32))).mul(0.012)));
      // (Used tyres are dusty; the paint wears.)
      col.assign(mix(col, tone.mul(0.85), mark.mul(float(1).sub(w.x.mul(grain).mul(0.6)))));
    });
    return vec4(col, 1);
  })();
  m.roughnessNode = float(0.78);
  return m;
}

const fits = new WeakMap<BuiltCar, { fit: TyreFit | null; set: TyreSet | null }>();
const look0 = newTyre();
/**
 * Puts a set of race tyres on a car (null: its own again): for the garage's turntable. Nothing is rebuilt;
 * calling it again only changes the colour. In a race RaceFx does all cars' tyres in one draw instead.
 */
export function setTyreKind(car: BuiltCar, kind: TyreKind | null) {
  let e = fits.get(car);
  if (!e) {
    if (!kind) return;
    fits.set(car, (e = { fit: measureTyres(car), set: null }));
  }
  if (!e.fit) return;
  for (const o of e.fit.hide) o.visible = !kind;
  if (!kind) {
    e.set?.dispose();
    e.set = null;
    return;
  }
  if (!e.set) {
    e.set = new TyreSet(4);
    car.root.add(e.set.mesh);
  }
  look0.kind = TYRES.indexOf(kind);
  for (let i = 0; i < 4; i++) e.set.put(i, e.fit.has[i] ? car.spinners[i] : null, e.fit, i, look0);
}
