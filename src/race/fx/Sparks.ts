import * as THREE from 'three/webgpu';
import { Fn, abs, attribute, cameraPosition, cross, exp, float, length, max, mix, normalize, positionGeometry, smoothstep, uniform, uv, varying, vec3, vec4 } from 'three/tsl';
import { Ring } from './ring';

/* eslint-disable @typescript-eslint/no-explicit-any */

const CAP = 1100, F = 12;

/**
 * Sparks: titanium off an F1 floor (white, long, in sheets), steel off a rim or a wall (orange, short).
 * Each is a bright streak along its flight that skips off the road; one additive draw, on the graphics chip alone.
 */
export class Sparks {
  readonly mesh: THREE.Mesh;
  readonly ring = new Ring(CAP, F, new THREE.PlaneGeometry(1, 1));
  private clock = 0;
  private now = uniform(0);

  constructor() {
    const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending, fog: false });
    const a: any = attribute('a0', 'vec4'), b: any = attribute('a1', 'vec4'), c: any = attribute('a2', 'vec4');
    const t = (this.now as any).sub(a.w), age = t.div(b.w), k = float(1.5), G = float(9.8);
    const flight = (s: any) => {
      const e = exp(k.mul(s).negate()), run = float(1).sub(e).div(k), y = a.y.add(b.y.mul(run)).sub(G.mul(s).mul(s).mul(0.42)).sub(c.y);
      // Skipping: whatever would lie under the road comes up again, lower each time.
      return vec3(a.x.add(b.x.mul(run)), c.y.add(y.lessThan(0).select(abs(y.mul(0.32)).min(0.35), y)).add(0.015), a.z.add(b.z.mul(run)));
    };
    const at: any = flight(t).toVar(), was: any = flight(max(t.sub(c.x), 0)).toVar();
    const dir = at.sub(was).add(vec3(0, 0.0005, 0)), mid = at.add(was).mul(0.5), eye = cameraPosition.sub(mid), far = length(eye);
    const side = normalize(cross(dir, eye)), wide = max(c.z, far.mul(0.0011));
    const q: any = positionGeometry.xy, dead = age.greaterThan(1).or(age.lessThan(0));
    m.positionNode = dead.select(a.xyz, mid.add(dir.mul(q.y)).add(side.mul(q.x.mul(wide))));
    const v: any = varying(vec4(age, c.w, c.z.div(wide), 0));
    m.colorNode = Fn(() => {
      const p = uv(), across = float(1).sub(abs(p.x.mul(2).sub(1))), along = smoothstep(0, 0.9, p.y);
      // White-hot, then through yellow and orange to red as it cools; titanium stays white far longer.
      const hot = float(1).sub(v.x.mul(mix(1, 0.45, v.y)));
      const col = mix(vec3(3, 0.35, 0.03), mix(vec3(9, 3.6, 0.7), vec3(14, 12, 9.5), smoothstep(0.55, 0.95, hot)), smoothstep(0.2, 0.6, hot));
      return vec4(col.mul(across).mul(along).mul(smoothstep(1, 0.7, v.x)).mul(v.z.sqrt()), 1);
    })();
    this.mesh = new THREE.Mesh(this.ring.geo, m);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 7;
    this.mesh.visible = false;
    this.mesh.name = 'race-sparks';
  }

  /** `white`: 0 steel, 1 titanium. */
  add(x: number, y: number, z: number, vx: number, vy: number, vz: number, life: number, white: number, ground: number) {
    const o = this.ring.take(this.clock + life), d = this.ring.data;
    d[o] = x;
    d[o + 1] = y;
    d[o + 2] = z;
    // (Born a little apart, or a frame's worth would fly in ranks.)
    d[o + 3] = this.clock - Math.random() * 0.016;
    d[o + 4] = vx;
    d[o + 5] = vy;
    d[o + 6] = vz;
    d[o + 7] = life;
    d[o + 8] = 0.012 + Math.random() * 0.012;
    d[o + 9] = ground;
    d[o + 10] = 0.006 + Math.random() * Math.random() * 0.012;
    d[o + 11] = white;
  }

  /** A spray of `n` from a point: along v, `spread` m/s to all sides, `up` m/s upwards at most. */
  burst(n: number, x: number, y: number, z: number, vx: number, vy: number, vz: number, spread: number, up: number, white: number, ground: number, wide = 0.1) {
    for (let i = 0; i < n; i++) {
      const k = 0.55 + Math.random() * 0.55;
      this.add(x + r(wide), y + Math.random() * 0.04, z + r(wide), vx * k + r(spread), vy + Math.random() ** 2 * up, vz * k + r(spread), 0.25 + Math.random() ** 2 * 1.1, white, ground);
    }
  }

  tick(dt: number) {
    this.clock += dt;
    this.now.value = this.clock;
  }

  flush(force = false) {
    this.ring.flush();
    this.mesh.visible = force || this.clock < this.ring.until;
  }

  dispose() {
    this.ring.dispose();
    (this.mesh.material as THREE.Material).dispose();
  }
}
const r = (k: number) => (Math.random() * 2 - 1) * k;
