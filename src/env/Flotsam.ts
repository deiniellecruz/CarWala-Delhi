import * as THREE from 'three/webgpu';
import { Discard, Fn, attribute, cos, float, positionGeometry, sin, smoothstep, texture, uv, varying, vec2, vec3, vec4 } from 'three/tsl';
import { SIM, waterU } from './Water';
import { Kind, type WaterMap } from './WaterMap';
import type { Hull } from './WaterSim';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MOST = 56;
/** They live in a ring this far round the car (m). */
const OUT = 34;

/**
 * What floats on the water round the car: marigolds and petals, leaves, tufts of weed. They go with the
 * current (or the breeze), ride the ripples, and a car pushes them aside. One draw, and none away from water.
 */
export class Flotsam {
  readonly mesh: THREE.InstancedMesh;
  /** x, z, turn, size | kind, seed. */
  private data = new Float32Array(MOST * 4);
  private kind = new Float32Array(MOST * 2);
  private a = new THREE.InstancedBufferAttribute(this.data, 4);
  private b = new THREE.InstancedBufferAttribute(this.kind, 2);
  private turn = new Float32Array(MOST);
  private w = { sd: 0, kind: 0 };
  private u = { x: 0, z: 0 };
  private vel = new Float32Array(MOST * 2);
  private at = 0;

  constructor() {
    const geo = new THREE.PlaneGeometry(1, 1).rotateX(-Math.PI / 2);
    this.a.setUsage(THREE.DynamicDrawUsage);
    this.b.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute('spot', this.a);
    geo.setAttribute('sort', this.b);
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.75, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
    const s: any = attribute('spot', 'vec4'), k: any = varying(attribute('sort', 'vec2') as any);
    const c = cos(s.z), n = sin(s.z), g = positionGeometry.xz.mul(s.w), at = s.xy.add(vec2(g.x.mul(c).add(g.y.mul(n)), g.y.mul(c).sub(g.x.mul(n))));
    // On the crests, as the sheet of water is drawn.
    const h = (texture(waterU.waves.texture) as any).sample(s.xy.sub(waterU.carried).div(SIM.size), 0).w.mul(waterU.live), q = s.xy.sub(waterU.centre).abs();
    const rim = q.x.max(q.y), up = (waterU.rise as any).mul(smoothstep(SIM.sheet, SIM.sheet * 0.3, rim)).mul(waterU.live);
    m.positionNode = vec3(at.x, h.max(0).mul(smoothstep(SIM.sheet, SIM.sheet - 3, rim)).add(0.036).add(up), at.y);
    const pic: any = texture(picture());
    m.colorNode = Fn(() => {
      const cell = vec2(k.x.mod(2).mul(0.5), k.x.div(2).floor().mul(0.5)), t = pic.sample(uv().mul(0.48).add(0.01).add(cell)).toVar();
      Discard(t.a.lessThan(0.5));
      return vec4(t.rgb.mul(t.rgb).mul(float(0.7).add(k.y.mul(0.5))), 1);
    })();
    this.mesh = new THREE.InstancedMesh(geo, m, MOST);
    const id = new THREE.Matrix4();
    for (let i = 0; i < MOST; i++) this.mesh.setMatrixAt(i, id);
    this.mesh.name = 'water-flotsam';
    this.mesh.frustumCulled = false;
    this.mesh.castShadow = false;
    this.mesh.receiveShadow = true;
    this.mesh.visible = false;
    this.mesh.count = 0;
  }

  /** Once a frame. `home`: there is water some way off at most; `fine`: quality 0 to 2. */
  update(dt: number, x: number, z: number, home: boolean, map: WaterMap, hull: Hull, speed: number, fine: number) {
    const most = home && fine ? (fine > 1 ? MOST : MOST / 2) : 0, d = this.data;
    if (!most) {
      if (this.mesh.visible) {
        this.mesh.visible = false;
        this.mesh.count = 0;
        d.fill(0);
      }
      return;
    }
    // A few a frame are looked at: gone ashore or left behind, they come back somewhere on the water.
    for (let i = 0; i < 6; i++) {
      this.at = (this.at + 1) % most;
      this.place(this.at, x, z, map);
    }
    const sy = Math.sin(hull.yaw), cy = Math.cos(hull.yaw);
    let live = 0;
    for (let i = 0; i < most; i++) {
      const o = i * 4;
      if (d[o + 3] <= 0) continue;
      live++;
      d[o] += this.vel[i * 2] * dt;
      d[o + 1] += this.vel[i * 2 + 1] * dt;
      d[o + 2] += this.turn[i] * dt;
      if (hull.depth < 0.05) continue;
      // Out of the car's way.
      const dx = d[o] - x, dz = d[o + 1] - z, a = dx * cy - dz * sy, b = dx * sy + dz * cy, out = hull.hw + 0.25 - Math.abs(a);
      if (out > 0 && Math.abs(b) < hull.hl + 0.3) {
        const push = Math.sign(a || 1) * Math.min(out, dt * (1.5 + speed));
        d[o] += cy * push;
        d[o + 1] -= sy * push;
        this.turn[i] += (Math.random() - 0.5) * 2;
      }
    }
    this.mesh.visible = live > 0;
    this.mesh.count = live ? most : 0;
    if (live) this.a.needsUpdate = true;
  }

  private place(i: number, x: number, z: number, map: WaterMap) {
    const d = this.data, o = i * 4, w = this.w, u = this.u;
    if (d[o + 3] > 0 && Math.abs(d[o] - x) < OUT && Math.abs(d[o + 1] - z) < OUT) map.at(d[o], d[o + 1], w);
    else w.sd = -1;
    if (w.sd < 0.9) {
      const px = x + (Math.random() * 2 - 1) * OUT, pz = z + (Math.random() * 2 - 1) * OUT;
      map.at(px, pz, w);
      // Fewer out in the middle; not in swimming pools, and not under the eyes of whoever watches the spot.
      if (w.sd < 1.2 || w.kind === Kind.Pool || (w.sd > 14 && Math.random() < 0.5) || Math.hypot(px - x, pz - z) < 9) {
        d[o + 3] = 0;
        return;
      }
      const k = Math.random(), sort = k < 0.38 ? 0 : k < 0.7 ? 1 : k < 0.9 ? 2 : 3;
      d[o] = px;
      d[o + 1] = pz;
      d[o + 2] = Math.random() * 6.283;
      d[o + 3] = [0.1, 0.13, 0.2, 0.5][sort] * (0.8 + Math.random() * 0.5);
      this.kind[i * 2] = sort;
      this.kind[i * 2 + 1] = Math.random();
      this.b.needsUpdate = true;
    }
    map.flow(d[o], d[o + 1], w.sd, w.kind, u);
    const still = w.kind !== Kind.River;
    this.vel[i * 2] = u.x + (still ? 0.05 : 0);
    this.vel[i * 2 + 1] = u.z + (still ? 0.03 : 0);
    this.turn[i] = this.turn[i] * 0.7 + (Math.random() - 0.5) * (still ? 0.1 : 0.5);
  }
}

/** Four pictures in one (128 px): a marigold, a leaf, a cluster of petals and a tuft of water weed. */
function picture() {
  const N = 128, H = 64, px = new Uint8Array(N * N * 4), t = new THREE.DataTexture(px, N, N);
  const cell = (ox: number, oy: number, f: (x: number, y: number) => [number, number, number, number]) => {
    for (let y = 0; y < H; y++) for (let x = 0; x < H; x++) px.set(f((x + 0.5) / 32 - 1, (y + 0.5) / 32 - 1).map((v) => Math.max(0, Math.min(255, v * 255))), ((y + oy) * N + x + ox) * 4);
  };
  cell(0, 0, (x, y) => {
    const r = Math.hypot(x, y), a = Math.atan2(y, x), ruff = 0.86 + 0.1 * Math.sin(a * 13), ring = 0.72 + 0.28 * Math.sin(r * 22 + Math.sin(a * 11) * 1.4);
    return [1 * ring, (0.62 - r * 0.2) * ring, 0.06, r < ruff ? 1 : 0];
  });
  cell(H, 0, (x, y) => {
    const wide = 0.42 * Math.sqrt(Math.max(0, 1 - y * y)) * (1 - y * 0.3), vein = Math.abs(x) < 0.03 || Math.abs(((y * 5 + Math.abs(x) * 5) % 1) - 0.5) < 0.07 ? 1.25 : 1;
    return [0.55 * vein, 0.47 * vein, 0.2, Math.abs(x) < wide ? 1 : 0];
  });
  cell(0, H, (x, y) => {
    for (const [cx, cy, r, c] of [[-0.4, -0.3, 0.3, 0], [0.35, -0.45, 0.24, 1], [0.1, 0.3, 0.32, 0], [-0.5, 0.5, 0.2, 1], [0.65, 0.4, 0.2, 0]]) {
      if (((x - cx) / r) ** 2 + ((y - cy) / (r * 0.6)) ** 2 < 1) return c ? [0.85, 0.2, 0.32, 1] : [1, 0.68, 0.12, 1];
    }
    return [0.9, 0.5, 0.2, 0];
  });
  cell(H, H, (x, y) => {
    for (let i = 0; i < 11; i++) {
      const a = i * 2.4, r = 0.18 + (i % 4) * 0.2, cx = Math.cos(a) * r, cy = Math.sin(a) * r, q = Math.hypot(x - cx, y - cy);
      if (q < 0.2) return [0.3 + 0.12 * (i % 3) - q * 0.5, 0.5 + 0.08 * (i % 2) - q * 0.6, 0.2, 1];
    }
    return [0.3, 0.45, 0.2, 0];
  });
  t.generateMipmaps = true;
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.needsUpdate = true;
  return t;
}
