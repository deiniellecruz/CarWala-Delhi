import * as THREE from 'three/webgpu';
import { attribute, vec4 } from 'three/tsl';

/* eslint-disable @typescript-eslint/no-explicit-any */

const MAX = 18, G = 9.81;

/** Ground height at a point; and the nearest thing in the way along a ray: metres, or −1. */
export interface Lie {
  ground(x: number, z: number, y: number): number;
  ray(ox: number, oy: number, oz: number, dx: number, dy: number, dz: number, max: number, n: { x: number; y: number; z: number }): number;
}

/** Everything torn off cars, one shader: colour (and in a: roughness) in the points. */
export const looseMaterial = (() => {
  let m: THREE.MeshStandardNodeMaterial | null = null;
  return () => {
    if (m) return m;
    m = new THREE.MeshStandardNodeMaterial({ side: THREE.DoubleSide, metalness: 0.05 });
    const c: any = attribute('tint', 'vec4');
    m.colorNode = vec4(c.xyz, 1);
    m.roughnessNode = c.w;
    return m;
  };
})();

interface Part {
  mesh: THREE.Mesh;
  v: THREE.Vector3;
  /** Turning, world, rad/s. */
  w: THREE.Vector3;
  half: THREE.Vector3;
  rest: number;
  life: number;
}

const _r = new THREE.Vector3(), _u = new THREE.Vector3(), _i = new THREE.Vector3(), _t = new THREE.Vector3(), _q = new THREE.Quaternion(), _iq = new THREE.Quaternion(), _n = { x: 0, y: 0, z: 0 };
const Y = new THREE.Vector3(0, 1, 0);

/**
 * Doors, wings and bonnets that have come off, as bodies of their own: a box that tumbles, scrapes, hits the
 * barrier and comes to rest.
 */
export class Loose {
  readonly root = new THREE.Group();
  readonly parts: Part[] = [];
  /** A part struck the ground or a wall this hard (m/s): for sparks and dust. */
  onHit: (x: number, y: number, z: number, v: number) => void = () => {};

  constructor(private lie: Lie) {
    this.root.name = 'race-loose';
  }

  /** `geo` is about its own middle. */
  add(geo: THREE.BufferGeometry, p: THREE.Vector3, q: THREE.Quaternion, v: THREE.Vector3Like, spin: number) {
    if (this.parts.length >= MAX) this.remove(0);
    geo.computeBoundingBox();
    const mesh = new THREE.Mesh(geo, looseMaterial()), half = geo.boundingBox!.getSize(new THREE.Vector3()).multiplyScalar(0.5).max(_t.set(0.02, 0.02, 0.02));
    geo.computeBoundingSphere();
    mesh.position.copy(p);
    mesh.quaternion.copy(q);
    mesh.castShadow = mesh.receiveShadow = true;
    this.root.add(mesh);
    const r = () => (Math.random() * 2 - 1) * spin;
    this.parts.push({ mesh, v: new THREE.Vector3(v.x, v.y, v.z), w: new THREE.Vector3(r(), r() * 0.6, r()), half, rest: 0, life: 0 });
  }

  private remove(i: number) {
    const p = this.parts[i];
    this.root.remove(p.mesh);
    p.mesh.geometry.dispose();
    p.mesh.dispatchEvent({ type: 'dispose' } as never);
    this.parts.splice(i, 1);
  }

  update(dt: number) {
    if (dt <= 0) return;
    const n = Math.min(4, Math.ceil(dt / 0.009)), h = dt / n;
    for (let i = this.parts.length - 1; i >= 0; i--) {
      const p = this.parts[i];
      p.life += dt;
      if (p.rest > 0.6) continue;
      for (let k = 0; k < n; k++) this.step(p, h);
      if (p.mesh.position.y < -200) this.remove(i);
    }
  }

  private step(p: Part, h: number) {
    const m = p.mesh, x = m.position, v = p.v, w = p.w, e = p.half, sp = v.length();
    v.y -= G * h;
    // Panels are light and wide: the air holds them back and lifts them about.
    const drag = 0.012 * sp * h;
    v.multiplyScalar(1 - Math.min(0.2, drag));
    if (sp > 9 && x.y > 0) v.y += Math.sin(p.life * 13 + e.x * 40) * sp * 0.12 * h * 4;
    if (sp > 4) {
      const t = this.lie.ray(x.x, x.y + 0.05, x.z, v.x / sp, v.y / sp, v.z / sp, sp * h + 0.3, _n);
      if (t >= 0 && _n.y < 0.5) {
        const into = v.x * _n.x + v.y * _n.y + v.z * _n.z;
        if (into < 0) {
          v.x -= _n.x * into * 1.35;
          v.y -= _n.y * into * 1.35;
          v.z -= _n.z * into * 1.35;
          v.multiplyScalar(0.8);
          w.multiplyScalar(0.7);
          w.x += _n.z * into * 0.6;
          w.z -= _n.x * into * 0.6;
          this.onHit(x.x, x.y, x.z, -into);
        }
      }
    }
    x.addScaledVector(v, h);
    const a = w.length();
    if (a > 1e-4) m.quaternion.premultiply(_q.setFromAxisAngle(_t.copy(w).divideScalar(a), a * h)).normalize();
    // Corners against the ground (a plane under the middle is enough).
    const g = this.lie.ground(x.x, x.z, x.y), reach = e.length();
    if (x.y - reach > g) return;
    _iq.copy(m.quaternion).invert();
    // Inverse inertia of a box of unit mass.
    const ix = 3 / (e.y * e.y + e.z * e.z + 0.01), iy = 3 / (e.x * e.x + e.z * e.z + 0.01), iz = 3 / (e.x * e.x + e.y * e.y + 0.01);
    let deep = 0, touch = 0, blow = 0;
    for (let c = 0; c < 8; c++) {
      _r.set(c & 1 ? e.x : -e.x, c & 2 ? e.y : -e.y, c & 4 ? e.z : -e.z).applyQuaternion(m.quaternion);
      const y = x.y + _r.y - g;
      if (y > 0) continue;
      deep = Math.max(deep, -y);
      touch++;
      _u.copy(w).cross(_r).add(v);
      if (_u.y >= 0) continue;
      const turn = (dir: THREE.Vector3) => {
        _i.copy(_r).cross(dir).applyQuaternion(_iq);
        _i.set(_i.x * ix, _i.y * iy, _i.z * iz).applyQuaternion(m.quaternion);
        return _i;
      };
      const kn = 1 + _t.copy(turn(Y)).cross(_r).y, j = (-_u.y * (_u.y < -1.2 ? 1.3 : 1)) / kn;
      blow = Math.max(blow, -_u.y);
      v.y += j;
      w.addScaledVector(turn(Y), j);
      // Scraping along.
      const slip = Math.hypot(_u.x, _u.z);
      if (slip > 0.02) {
        const f = new_.set(-_u.x / slip, 0, -_u.z / slip), kt = 1 + _t.copy(turn(f)).cross(_r).dot(f), jt = Math.min(0.42 * j, slip / kt);
        v.addScaledVector(f, jt);
        w.addScaledVector(turn(f), jt);
      }
    }
    if (blow > 3) this.onHit(x.x, g, x.z, blow);
    x.y += deep * 0.7;
    if (touch) w.multiplyScalar(1 - Math.min(0.5, 2.2 * h));
    if (touch && v.lengthSq() < 0.05 && w.lengthSq() < 0.2) p.rest += h;
    else p.rest = 0;
  }

  clear() {
    while (this.parts.length) this.remove(0);
  }
}
const new_ = new THREE.Vector3();
