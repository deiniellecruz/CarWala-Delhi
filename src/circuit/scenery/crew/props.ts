import * as THREE from 'three/webgpu';
import { abs, attribute, float, floor, fract, length, mix, mod, positionGeometry, positionLocal, positionWorld, select, sin, step, time, uv, varying, vec3, vec4 } from 'three/tsl';
import { floodMask } from '../flood';
import { K, PIVOT } from './moves';

/**
 * The tools of the pits, to scale: wheel gun, lever jack, paddock stand, the board on its pole, flags, fire bottle, stool,
 * clipboard, air hoses. One mesh of all of them, of which every instance shows only its own kind; wheels and hoses are two others.
 */
const MAX = 160, WHEELS = 90, HOSES = 96;

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

const M = (x: number, y: number, z: number, rx = 0, ry = 0, rz = 0, sx = 1, sy = 1, sz = 1) => new THREE.Matrix4().compose(new THREE.Vector3(x, y, z), new THREE.Quaternion().setFromEuler(new THREE.Euler(rx, ry, rz)), new THREE.Vector3(sx, sy, sz));
const tube = (r: number, l: number, n = 6, r2 = r, open = false) => new THREE.CylinderGeometry(r2, r, l, n, 1, open);
/** A tube from a to b. */
const bar = (a: [number, number, number], b: [number, number, number], r: number, n = 6) => {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), d = B.clone().sub(A), l = d.length();
  return tube(r, l, n, r, true).applyMatrix4(new THREE.Matrix4().compose(A.add(B).multiplyScalar(0.5), new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), d.divideScalar(l)), new THREE.Vector3(1, 1, 1)));
};
const box = (w: number, h: number, d: number) => new THREE.BoxGeometry(w, h, d);

class Merge {
  pos: number[] = []; nor: number[] = []; col: number[] = []; kind: number[] = []; uvs: number[] = []; idx: number[] = [];
  private c = new THREE.Color();
  /** `tint`: how much of the instance's colour it takes; `gloss`: roughness. */
  add(g: THREE.BufferGeometry, k: number, hex: number, tint: number, gloss: number, m?: THREE.Matrix4) {
    if (m) g.applyMatrix4(m);
    const e = this.pos.length / 3, p = g.getAttribute('position'), n = g.getAttribute('normal'), u = g.getAttribute('uv');
    this.c.setHex(hex);
    for (let i = 0; i < p.count; i++) {
      this.pos.push(p.getX(i), p.getY(i), p.getZ(i));
      this.nor.push(n.getX(i), n.getY(i), n.getZ(i));
      this.uvs.push(u.getX(i), u.getY(i));
      this.col.push(this.c.r, this.c.g, this.c.b, tint);
      this.kind.push(k, gloss);
    }
    const x = g.index!;
    for (let i = 0; i < x.count; i++) this.idx.push(e + x.getX(i));
    g.dispose();
  }
  geometry() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uvs), 2));
    g.setAttribute('shade', new THREE.BufferAttribute(new Float32Array(this.col), 4));
    g.setAttribute('kind', new THREE.BufferAttribute(new Float32Array(this.kind), 2));
    g.setIndex(this.idx);
    return g;
  }
}

function tools() {
  const a = new Merge(), X = Math.PI / 2, black = 0x17191c, steel = 0xb9bdc2;
  // Wheel gun: socket at z = 0, body behind it, the grip hanging from its back end with the hose under it.
  a.add(tube(0.031, 0.085, 8, 0.027), K.gun, 0x8d9196, 0, 0.3, M(0, 0, -0.045, X));
  a.add(tube(0.047, 0.05, 10, 0.036), K.gun, steel, 0, 0.3, M(0, 0, -0.108, X));
  a.add(tube(0.047, 0.15, 10), K.gun, 0xffffff, 1, 0.35, M(0, 0, -0.205, X));
  a.add(tube(0.034, 0.04, 10, 0.045), K.gun, black, 0, 0.5, M(0, 0, -0.298, X));
  a.add(box(0.03, 0.155, 0.044), K.gun, black, 0, 0.8, M(0, -0.115, -0.266, 0.12));
  a.add(box(0.012, 0.012, 0.075), K.gun, black, 0, 0.6, M(0, -0.095, -0.21, -0.1));
  a.add(tube(0.017, 0.05, 6), K.gun, 0xc9a227, 0, 0.3, M(0, -0.21, -0.276, 0.12));
  a.add(box(0.034, 0.022, 0.07), K.gun, black, 0, 0.6, M(0, 0.05, -0.2));
  // Lever jack, its axle at the origin: the bar back along +z to a cross handle, the lug that lifts out in front.
  const lug: [number, number, number] = [0, 0.211, -0.151];
  for (const s of [-1, 1]) {
    a.add(bar([s * 0.115, 0, 0], [s * 0.035, 0, 0.62], 0.017), K.jack, 0xffffff, 1, 0.4);
    a.add(bar([s * 0.115, 0, 0], [s * 0.1, lug[1], lug[2]], 0.02), K.jack, 0xffffff, 1, 0.4);
    a.add(bar([s * 0.1, lug[1], lug[2]], [s * 0.05, 0, 0.36], 0.012, 5), K.jack, 0xffffff, 1, 0.4);
    a.add(tube(PIVOT, 0.04, 12), K.jack, black, 0, 0.9, M(s * 0.17, 0, 0, 0, 0, X));
    a.add(tube(0.045, 0.044, 8), K.jack, steel, 0, 0.3, M(s * 0.17, 0, 0, 0, 0, X));
    a.add(bar([s * 0.08, 0, 1.32], [s * 0.255, 0, 1.32], 0.0185, 8), K.jack, black, 0, 0.9);
  }
  a.add(bar([0, 0, 0.6], [0, 0, 1.32], 0.021, 8), K.jack, 0xd5d8db, 0, 0.3);
  a.add(bar([-0.2, 0, 0], [0.2, 0, 0], 0.014), K.jack, steel, 0, 0.3);
  a.add(bar([-0.09, 0, 1.32], [0.09, 0, 1.32], 0.015), K.jack, 0xd5d8db, 0, 0.3);
  a.add(box(0.34, 0.03, 0.07), K.jack, black, 0, 0.9, M(0, lug[1], lug[2]));
  // The board: a pole through both fists along +z, a round sign at its end, STOP side to the driver.
  a.add(bar([0, 0, -0.12], [0, 0, 1.36], 0.0145, 8), K.board, 0xe3e6e8, 0, 0.35);
  a.add(tube(0.25, 0.022, 22), K.board, 0xffffff, 1, 0.45, M(0, 0, 1.6));
  a.add(tube(0.268, 0.014, 22), K.board, 0xf4f4f4, 0, 0.45, M(0, 0, 1.6));
  a.add(box(0.3, 0.026, 0.06), K.board, 0xf4f4f4, 0, 0.45, M(0, 0, 1.6));
  // Flag: a stick up from the fist, the cloth to +x of it (chequered: the same, painted in the shader).
  a.add(new THREE.PlaneGeometry(0.8, 0.62, 7, 2), K.flag, 0xc4c4c4, 1, 0.9, M(0.41, 0.5, 0));
  a.add(bar([0, -0.14, 0], [0, 0.84, 0], 0.0125, 6), K.flag, 0xcfc6b0, 0, 0.7);
  // Paddock stand: like the jack, for a motorcycle's axle.
  for (const s of [-1, 1]) {
    a.add(bar([s * 0.17, 0, 0], [s * 0.2, 0, 0.9], 0.016), K.stand, 0xffffff, 1, 0.4);
    a.add(bar([s * 0.17, 0, 0], [s * 0.13, 0.225, -0.13], 0.018), K.stand, 0xffffff, 1, 0.4);
    a.add(tube(PIVOT * 0.8, 0.03, 10), K.stand, black, 0, 0.9, M(s * 0.19, 0, 0, 0, 0, X));
    a.add(bar([s * 0.2, 0, 0.9], [s * 0.2, 0, 1.32], 0.016), K.stand, 0xffffff, 1, 0.4);
  }
  a.add(bar([-0.26, 0, 1.32], [0.26, 0, 1.32], 0.018, 8), K.stand, black, 0, 0.8);
  a.add(bar([-0.18, 0, 0], [0.18, 0, 0], 0.013), K.stand, steel, 0, 0.3);
  // Fire bottle, carried by its top.
  a.add(tube(0.066, 0.4, 12), K.bottle, 0xc41f1a, 0, 0.3, M(0, -0.29, 0));
  a.add(tube(0.03, 0.05, 8, 0.02), K.bottle, black, 0, 0.5, M(0, -0.065, 0));
  a.add(box(0.026, 0.016, 0.15), K.bottle, black, 0, 0.5, M(0, 0.0, 0.015));
  a.add(bar([0.02, -0.06, 0.03], [0.074, -0.32, 0.03], 0.011, 5), K.bottle, black, 0, 0.8);
  a.add(tube(0.0665, 0.12, 12), K.bottle, 0xf2f2ee, 0, 0.5, M(0, -0.27, 0));
  // Stool, a round seat on a post (scaled in height by the instance).
  a.add(tube(0.17, 0.05, 14), K.stool, black, 0, 0.7, M(0, 0.445, 0));
  a.add(bar([0, 0.02, 0], [0, 0.42, 0], 0.022, 6), K.stool, steel, 0, 0.3);
  a.add(tube(0.19, 0.025, 14, 0.16), K.stool, 0x33373c, 0, 0.5, M(0, 0.0125, 0));
  // Clipboard.
  a.add(box(0.225, 0.007, 0.31), K.pad, 0x3a2f25, 0, 0.7);
  a.add(box(0.205, 0.003, 0.28), K.pad, 0xb9b9b2, 0, 0.9, M(0, 0.005, -0.008));
  a.add(box(0.09, 0.012, 0.025), K.pad, steel, 0, 0.3, M(0, 0.008, 0.142));
  return a.geometry();
}

/** Hose: a ribbon; the instance's columns bend it (see hose()). Apart from the tools: there are many, and of few triangles. */
function ribbon() {
  const a = new Merge();
  const strip: number[] = [], near: number[] = [], tri: number[] = [], n = 14;
  for (let i = 0; i <= n; i++) { const t = i / n; for (const s of [-1, 1]) { strip.push(t, t * t, s); near.push(0, 0, 1); } if (i < n) tri.push(i * 2, i * 2 + 1, i * 2 + 3, i * 2, i * 2 + 3, i * 2 + 2); }
  const h = new THREE.BufferGeometry();
  h.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
  h.setAttribute('normal', new THREE.Float32BufferAttribute(near, 3));
  h.setAttribute('uv', new THREE.Float32BufferAttribute(new Array((n + 1) * 4).fill(0), 2));
  h.setIndex(tri);
  a.add(h, K.hose, 0xffffff, 1, 0.6);
  return a.geometry();
}

/** A racing wheel of radius and width 1, its axle along z (+z outwards): tyre with rounded shoulders, coloured band, ten-spoke rim. */
function wheel() {
  const a = new Merge(), n = 20, turn = (pts: [number, number][], hex: number, tint: number, gloss: number, seg = n, m?: THREE.Matrix4) => a.add(new THREE.LatheGeometry(pts.map(([r, z]) => new THREE.Vector2(r, z)), seg).rotateX(Math.PI / 2), 0, hex, tint, gloss, m);
  // (After the turn the profile's height is along the axle, outside at +z.)
  turn([[0.66, -0.47], [0.8, -0.5], [0.92, -0.49], [0.975, -0.43], [0.997, -0.3], [1, 0], [0.997, 0.3], [0.975, 0.43], [0.92, 0.49], [0.8, 0.5], [0.66, 0.47]], 0x141517, 0, 0.85);
  for (const s of [-1, 1]) {
    a.add(new THREE.RingGeometry(0.735, 0.83, n, 1), 0, 0xffffff, 1, 0.8, M(0, 0, s * 0.506, 0, s < 0 ? Math.PI : 0));
    turn(s > 0 ? [[0.665, 0.475], [0.63, 0.48], [0.605, 0.4], [0.59, 0.1]] : [[0.59, 0.1], [0.605, -0.4], [0.63, -0.48], [0.665, -0.475]], 0x5b5f65, 0, 0.32);
  }
  for (let i = 0; i < 10; i++) a.add(box(0.075, 0.55, 0.13), 0, 0x43474d, 0, 0.35, M(0, 0, 0, 0, 0, (i * Math.PI) / 5).multiply(M(0, 0.33, 0.25, 0.16)));
  a.add(new THREE.CircleGeometry(0.6, 20), 0, 0x08090a, 0, 0.9, M(0, 0, 0.09));
  a.add(new THREE.CircleGeometry(0.6, 20), 0, 0x08090a, 0, 0.9, M(0, 0, 0.08, 0, Math.PI));
  a.add(tube(0.15, 0.16, 12, 0.12), 0, 0x6c7177, 0, 0.3, M(0, 0, 0.3, Math.PI / 2));
  a.add(tube(0.075, 0.12, 6), 0, 0xc9a227, 0, 0.3, M(0, 0, 0.36, Math.PI / 2));
  return a.geometry();
}

class Lot {
  readonly mesh: THREE.InstancedMesh;
  readonly tint: THREE.InstancedBufferAttribute;
  n = 0;
  constructor(g: THREE.BufferGeometry, m: THREE.Material, max: number, name: string) {
    this.tint = new THREE.InstancedBufferAttribute(new Float32Array(max * 4), 4);
    this.tint.setUsage(THREE.DynamicDrawUsage);
    g.setAttribute('tint', this.tint);
    this.mesh = new THREE.InstancedMesh(g, m, max);
    this.mesh.name = m.name = name;
    this.mesh.frustumCulled = false;
    this.mesh.receiveShadow = true;
    this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.mesh.count = 1;
  }
  /** Turned by yaw, then pitch, then roll. */
  put(x: number, y: number, z: number, yaw: number, pitch: number, roll: number, sx: number, sy: number, sz: number, r: number, g: number, b: number, k: number) {
    if (this.n >= this.tint.count) return;
    const cy = Math.cos(yaw), sy1 = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch), cr = Math.cos(roll), sr = Math.sin(roll), a = this.mesh.instanceMatrix.array as Float32Array, o = this.n * 16;
    a[o] = (cy * cr + sy1 * sp * sr) * sx; a[o + 1] = cp * sr * sx; a[o + 2] = (-sy1 * cr + cy * sp * sr) * sx; a[o + 3] = 0;
    a[o + 4] = (-cy * sr + sy1 * sp * cr) * sy; a[o + 5] = cp * cr * sy; a[o + 6] = (sy1 * sr + cy * sp * cr) * sy; a[o + 7] = 0;
    a[o + 8] = sy1 * cp * sz; a[o + 9] = -sp * sz; a[o + 10] = cy * cp * sz; a[o + 11] = 0;
    a[o + 12] = x; a[o + 13] = y; a[o + 14] = z; a[o + 15] = 1;
    this.ink(r, g, b, k);
  }
  ink(r: number, g: number, b: number, k: number) {
    const t = this.tint.array as Float32Array, o = this.n++ * 4;
    t[o] = r; t[o + 1] = g; t[o + 2] = b; t[o + 3] = k;
  }
  end() {
    this.mesh.count = this.n;
    this.mesh.visible = this.n > 0;
    if (!this.n) return;
    this.mesh.instanceMatrix.clearUpdateRanges();
    this.mesh.instanceMatrix.addUpdateRange(0, this.n * 16);
    this.mesh.instanceMatrix.needsUpdate = true;
    this.tint.clearUpdateRanges();
    this.tint.addUpdateRange(0, this.n * 4);
    this.tint.needsUpdate = true;
  }
  dispose() {
    this.mesh.geometry.dispose();
    (this.mesh.material as THREE.Material).dispose();
    this.mesh.dispose();
  }
}

export class Props {
  readonly root = new THREE.Group();
  readonly tools: Lot;
  readonly wheels: Lot;
  readonly hoses: Lot;
  constructor() {
    const shade: N = attribute('shade', 'vec4'), tint: N = attribute('tint', 'vec4'), mine: N = attribute('kind', 'vec2');
    const m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide }), u: N = uv();
    // The cloth: what is further from the stick follows later and wilder.
    const flag: N = step(K.flag - 0.5, mine.x).mul(step(mine.x, K.flag + 0.5)).mul(step(0.5, shade.w)), wave: N = sin(time.mul(12).sub(u.x.mul(7)).add(u.y.mul(1.5))).mul(u.x).mul(0.09).mul(flag);
    const shows: N = mine.x.sub(tint.w).abs().lessThan(0.5).or(mine.x.sub(K.flag).abs().lessThan(0.5).and(tint.w.sub(K.cheque).abs().lessThan(0.5)));
    m.positionNode = select(shows, positionLocal.add(vec3(wave.mul(0.7), wave.mul(0.35), wave.mul(0.8))), vec3(0, -1000, 0)) as N;
    const paint: N = varying(shade.rgb.mul(mix(vec3(1), tint.rgb, shade.w))) as N, cheque: N = varying(select(tint.w.sub(K.cheque).abs().lessThan(0.5), flag, float(0))) as N;
    const squares: N = mod(floor(u.x.mul(8)).add(floor(u.y.mul(6))), 2);
    m.colorNode = vec4(mix(paint, mix(vec3(0.01), vec3(0.88), squares), cheque).mul(floodMask(positionWorld)), 1) as N;
    m.roughnessNode = varying(mine.y) as N;
    this.tools = new Lot(tools(), m, MAX, 'pit-tools');
    this.hoses = new Lot(ribbon(), m, HOSES, 'pit-hoses');
    const w = new THREE.MeshStandardNodeMaterial(), p: N = varying(shade.rgb.mul(mix(vec3(1), tint.rgb, shade.w))) as N, old: N = varying(tint.w) as N;
    // (A used one is grey with rubber and dust; one in its blanket is wrapped in dark quilted cloth with a strap of the
    // team's colour, only the rim open. Its own shape: positionLocal is already the world's here.)
    const g: N = positionGeometry, wrap: N = step(1.5, old).mul(step(0.64, length(g.xy))), quilt: N = abs(fract(g.z.mul(4)).sub(0.5)).mul(2).smoothstep(0, 0.35).mul(0.4).add(0.6), strap: N = step(abs(g.z), 0.11).mul(step(0.95, length(g.xy)));
    const cloth: N = mix(vec3(0.03, 0.032, 0.037).mul(quilt), (varying(tint.rgb) as N).mul(0.85), strap);
    w.colorNode = vec4(mix(mix(p, vec3(0.055, 0.052, 0.048), step(0.5, old).mul(step(old, 1.5)).mul(0.45)), cloth, wrap).mul(floodMask(positionWorld)), 1) as N;
    w.roughnessNode = mix(varying(mine.y) as N, float(0.95), wrap) as N;
    this.wheels = new Lot(wheel(), w, WHEELS, 'pit-wheels');
    this.root.add(this.tools.mesh, this.hoses.mesh, this.wheels.mesh);
  }
  begin() { this.tools.n = this.wheels.n = this.hoses.n = 0; }
  end() { this.tools.end(); this.wheels.end(); this.hoses.end(); }
  /**
   * An air hose from (ax, ay, az) by way of c to b, two crossed ribbons. A point of it is a + 2t(c - a) + t²(a - 2c + b):
   * the ribbon holds t and t² where others hold x and y, so the instance's matrix is the curve.
   */
  hose(ax: number, ay: number, az: number, cx: number, cy: number, cz: number, bx: number, by: number, bz: number, r: number, g: number, b: number) {
    const dx = bx - ax, dz = bz - az, l = Math.hypot(dx, dz) || 1, R = 0.0125;
    for (let i = 0; i < 2 && this.hoses.n < HOSES; i++) {
      const a = this.hoses.mesh.instanceMatrix.array as Float32Array, o = this.hoses.n * 16;
      a[o] = 2 * (cx - ax); a[o + 1] = 2 * (cy - ay); a[o + 2] = 2 * (cz - az); a[o + 3] = 0;
      a[o + 4] = ax - 2 * cx + bx; a[o + 5] = ay - 2 * cy + by; a[o + 6] = az - 2 * cz + bz; a[o + 7] = 0;
      a[o + 8] = i ? (dx / l) * R * 0.7 : (dz / l) * R; a[o + 9] = i ? R * 0.7 : 0; a[o + 10] = i ? (dz / l) * R * 0.7 : (-dx / l) * R; a[o + 11] = 0;
      a[o + 12] = ax; a[o + 13] = ay; a[o + 14] = az; a[o + 15] = 1;
      this.hoses.ink(r, g, b, K.hose);
    }
  }
  dispose() { this.tools.dispose(); this.wheels.dispose(); this.hoses.dispose(); }
}
