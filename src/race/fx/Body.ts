import * as THREE from 'three/webgpu';
import { Fn, If, attribute, float, floor, fract, materialClearcoat, materialColor, materialRoughness, max, mix, positionLocal, sin, smoothstep, uniform, vec2, vec3 } from 'three/tsl';
import type { BuiltCar } from '../../cars/CarModel';
import { SHADOW_LAYER } from '../../render/layers';
import { PART } from '../types';
import { looseMaterial } from './Loose';
import { partOf, partsOf, type Sizes, type Skin } from './seams';

/* eslint-disable @typescript-eslint/no-explicit-any */

interface Piece {
  mesh: THREE.Mesh;
  geo: THREE.BufferGeometry;
  /** From the mesh's space to the car's. */
  ox: number;
  oy: number;
  oz: number;
  skin: Skin;
  /** Factory state, kept from the first hit on. */
  was: { pos: Float32Array; nor: Float32Array | null; idx: ArrayLike<number> & { slice(): any } } | null;
  mat: THREE.Material | THREE.Material[];
}

/** One blow, still being worked into the metal. */
interface Blow {
  x: number; y: number; z: number;
  dx: number; dy: number; dz: number;
  /** How deep, how far in it is felt, how wide. */
  deep: number;
  zone: number;
  wide: number;
  hurt: number;
  seed: number;
  /** Next piece to do. */
  k: number;
}

export const PARTS = [PART.frontWing, PART.rearWing, PART.bonnet, PART.bumperF, PART.bumperR, PART.doorL, PART.doorR, PART.mirrorL, PART.mirrorR];
const noise1 = (x: number, y: number, z: number, h: number) => Math.sin(x * 7 + z * 6.3 + y * 4 + h) * 0.6 + Math.sin(z * 15.1 - y * 11 + x * 9.7 - h * 1.7) * 0.4;

/**
 * A car's own bodywork giving way: it is pushed in where it was hit, folds, loses its paint, its lamps and
 * windows, and whole parts of it. Works on the points of the drawn model, on the processor, only when hit
 * and a little a frame; a car that isn't hit costs nothing.
 */
export class Body {
  readonly size: Sizes;
  readonly parts: number;
  private pieces: Piece[] = [];
  private blows: Blow[] = [];
  /** How far each side has gone in (m): front, rear, left, right. */
  readonly bent = [0, 0, 0, 0];
  /** PART bits already gone. */
  gone = 0;
  private guts: THREE.Mesh | null = null;
  private lampsOut = 0;
  private screenGone = 0;
  readonly soot = uniform(0);
  private zMax = 0;
  private stiff: number;
  dirty = false;

  constructor(readonly car: BuiltCar, id: string, style: string, W: number, H: number, L: number) {
    const root = car.root, skip = new Set<THREE.Object3D>([...car.pivots, ...(car.rider ? [car.rider] : []), ...(car.glow ? [car.glow] : [])]);
    // A bike's frame hardly bends, an armoured truck not at all to speak of.
    this.stiff = style === 'bike' ? 0.18 : id === 'armado' || id === 'arjun' ? 0.12 : id === 'f1' ? 0.55 : style === 'auto' ? 0.8 : 1;
    root.updateMatrixWorld(true);
    const inv = new THREE.Matrix4().copy(root.matrixWorld).invert(), M = new THREE.Matrix4(), box = new THREE.Box3(), tmp = new THREE.Box3(), mir = new THREE.Box3();
    let screen = 9;
    const walk = (o: THREE.Object3D) => {
      if (skip.has(o) || o.name === 'contact-shadow' || o.name === 'race-tyres') return;
      const m = o as THREE.Mesh;
      if (m.isMesh && !(m as THREE.InstancedMesh).isInstancedMesh && m.geometry.attributes.position) {
        M.multiplyMatrices(inv, m.matrixWorld);
        const e = M.elements;
        // (Anything turned or scaled within the car is a small extra: left as it is.)
        if (Math.abs(e[0] - 1) + Math.abs(e[5] - 1) + Math.abs(e[10] - 1) < 1e-3) {
          const mt = m.material as THREE.MeshPhysicalMaterial, one = !Array.isArray(m.material);
          const lamp = one && (mt === car.headLamp || mt === car.tailLamp || mt === car.stopLamp || mt === car.reverseLamp || mt === car.indL || mt === car.indR || m.name === 'drl' || m.name.startsWith('lens'));
          const skin: Skin = one && mt === (car.paint as unknown) ? 'paint' : m.name === 'gap' ? 'gap' : m.name === 'screen' ? 'screen' : m.name === 'glass' ? 'glass' : m.name === 'mirror' ? 'mirror' : lamp ? 'lamp' : 'other';
          let geo = m.geometry;
          // Some bodies share their shapes between cars.
          if (!m.name || style === 'auto' || style === 'bike') m.geometry = geo = geo.clone();
          if (!geo.index) geo.setIndex(Array.from({ length: geo.attributes.position.count }, (_, i) => i));
          this.pieces.push({ mesh: m, geo, ox: e[12], oy: e[13] - car.groundY, oz: e[14], skin, was: null, mat: m.material });
          geo.computeBoundingBox();
          tmp.copy(geo.boundingBox!).translate(new THREE.Vector3(e[12], e[13] - car.groundY, e[14]));
          if (skin === 'paint' || skin === 'other') box.union(tmp);
          if (skin === 'screen') screen = tmp.max.z;
          if (skin === 'mirror') mir.union(tmp);
        }
      }
      for (const c of o.children) walk(c);
    };
    walk(root);
    // (Paint first: it is what one looks at.)
    this.pieces.sort((a, b) => +(b.skin === 'paint') - +(a.skin === 'paint'));
    this.zMax = box.isEmpty() ? L / 2 : box.max.z;
    const s = (z: number) => this.zMax - z, head = car.headPos[0];
    this.size = {
      id, f1: id === 'f1', W, H, L, fo: s(car.pivots[0].position.z), ro: s(car.pivots[car.pivots.length - 1].position.z), r: car.pivots[0].position.y - car.groundY || 0.32,
      headY: head ? head.y - car.groundY : 0.65, screen: screen < 9 ? s(screen) : L * 0.28,
      mirror: mir.isEmpty() ? null : { x: (Math.abs(mir.max.x) + Math.abs(mir.min.x)) / 2 - 0.06, y: (mir.min.y + mir.max.y) / 2, s: s((mir.min.z + mir.max.z) / 2) },
    };
    this.parts = partsOf(this.size);
    this.skin(id === 'f1');
  }

  /** From the middle of the car back to its rear lamp (m). */
  get tail() {
    const { f1, fo, L } = this.size;
    return (f1 ? fo + 4.09 : L) - this.zMax;
  }

  /** The paint learns to be scraped off and scorched. Done as the car joins, so that its shader is ready before the race. */
  private skin(carbon: boolean) {
    const paint = this.car.paint as unknown as THREE.MeshPhysicalNodeMaterial;
    for (const p of this.pieces) if (p.skin === 'paint' && !p.geo.attributes.hurt) p.geo.setAttribute('hurt', new THREE.BufferAttribute(new Float32Array(p.geo.attributes.position.count), 1));
    // (Painted things that don't dent, like wheel covers, are read for scratches too.)
    this.car.root.traverse((o) => {
      const g = (o as THREE.Mesh).isMesh && (o as THREE.Mesh).material === (paint as unknown) ? (o as THREE.Mesh).geometry : null;
      if (g && !g.attributes.hurt) g.setAttribute('hurt', new THREE.BufferAttribute(new Float32Array(g.attributes.position.count), 1));
    });
    if (paint.userData.race || !paint.isNodeMaterial) return;
    paint.userData.race = this.soot;
    const h: any = attribute('hurt', 'float'), p: any = positionLocal, base: any = paint.colorNode ?? materialColor;
    const hash = (q: any) => fract(sin(q.dot(vec2(127.1, 311.7))).mul(43758.5));
    const noise: any = Fn(([q]: any) => {
      const i = floor(q), f = fract(q), w: any = f.mul(f).mul(float(3).sub(f.mul(2)));
      return mix(mix(hash(i), hash(i.add(vec2(1, 0))), w.x), mix(hash(i.add(vec2(0, 1))), hash(i.add(vec2(1, 1))), w.x), w.y);
    }) as any;
    const out: any = Fn(() => {
      const c = base.rgb.toVar(), bare = float(0).toVar();
      If(h.greaterThan(0.01).or(this.soot.greaterThan(0.01)), () => {
        // Long scratches along the car, blotches where it was crushed.
        const a = noise(vec2(p.y.mul(95).add(p.x.mul(20)), p.z.mul(5))), b = noise(vec2(p.z.mul(17).add(p.x.mul(9)), p.y.mul(19))), n = a.mul(0.6).add(b.mul(0.4));
        bare.assign(smoothstep(0.52, 0.6, h.mul(0.46).add(n.mul(0.5))));
        const metal = carbon ? vec3(0.012).add(a.mul(0.03)) : mix(vec3(0.09, 0.088, 0.086), vec3(0.42, 0.42, 0.43), smoothstep(0.35, 0.7, a.mul(0.5).add(b.mul(0.5))));
        // A rim of primer round the bare metal, rubber and dirt around that.
        const primer = smoothstep(0.44, 0.5, h.mul(0.46).add(n.mul(0.5)));
        c.assign(mix(c, vec3(0.23, 0.22, 0.21), primer.mul(carbon ? 0 : 0.75)));
        c.mulAssign(float(1).sub(h.mul(0.35)));
        c.assign(mix(c, metal, bare));
        const burnt = smoothstep(0.1, 0.75, this.soot.mul(1.25).sub(b.mul(0.35)).add(this.soot.mul(p.z.mul(0.12))));
        c.assign(mix(c, mix(vec3(0.007), vec3(0.075, 0.06, 0.05), smoothstep(0.6, 0.9, b).mul(this.soot)), burnt));
      });
      return c;
    })();
    paint.colorNode = out;
    const dull = max(smoothstep(0.35, 0.75, h), this.soot);
    paint.roughnessNode = mix(materialRoughness, float(0.62), dull);
    paint.clearcoatNode = (materialClearcoat as any).mul(float(1).sub(dull.mul(0.94)));
    paint.needsUpdate = true;
  }

  /**
   * A blow at a point of the car (its own space), pushing along `d` (unit), `dv` m/s hard. The work is done
   * by `work`, over the next frames.
   */
  hit(x: number, y: number, z: number, dx: number, dy: number, dz: number, dv: number) {
    if (dv < 0.8) return;
    const front = dz < -0.7, back = dz > 0.7, side = front ? 0 : back ? 1 : dx < 0 ? 2 : 3;
    // Crushing goes with the energy; a car has only so much to give (0.75 m of nose, 0.35 m of door).
    const max = (side < 2 ? 0.78 : 0.36) * this.stiff, want = Math.min(max, (dv * dv * 0.0021 + 0.012) * this.stiff), deep = Math.min(want, Math.max(0.015, max - this.bent[side]) * 0.85);
    this.bent[side] += deep * 0.8;
    const square = Math.max(Math.abs(dx), Math.abs(dz)) > 0.93 && dv > 14;
    if (this.blows.length < 6) this.blows.push({ x, y, z, dx, dy, dz, deep, zone: 0.3 + deep * 2.3, wide: (square ? 1.1 : 0.42) + deep * 1.3, hurt: Math.min(1, 0.35 + dv * 0.06), seed: Math.random() * 40, k: 0 });
    this.dirty = true;
    // Lamps at that corner, the screen, the side windows.
    if (dv > 5) for (const sx of [1, -1]) if (square || Math.sign(x) === sx || Math.abs(x) < 0.25) this.lamps(front ? sx : back ? sx * 2 : 0);
    if (dv > (front ? 11 : 14)) this.crack();
    if (side > 1 && dv > 7) this.shatter(side === 2 ? 1 : -1);
  }

  /** Works the blows into the metal for up to `ms`; true while there is more to do. */
  work(ms: number) {
    const b = this.blows[0];
    if (!b) return false;
    const end = performance.now() + ms;
    while (b.k < this.pieces.length) {
      this.bend(this.pieces[b.k++], b);
      if (performance.now() > end) return true;
    }
    this.blows.shift();
    return this.blows.length > 0;
  }

  private keep(p: Piece) {
    p.was ??= { pos: (p.geo.attributes.position.array as Float32Array).slice(), nor: (p.geo.attributes.normal?.array as Float32Array | undefined)?.slice() ?? null, idx: p.geo.index!.array.slice() as never };
  }

  private bend(p: Piece, b: Blow) {
    const bb = p.geo.boundingBox!, reach = b.zone + b.deep;
    // Is any of it near enough?
    const cx = Math.max(bb.min.x, Math.min(bb.max.x, b.x - p.ox)) + p.ox - b.x, cy = Math.max(bb.min.y, Math.min(bb.max.y, b.y - p.oy)) + p.oy - b.y, cz = Math.max(bb.min.z, Math.min(bb.max.z, b.z - p.oz)) + p.oz - b.z;
    if (cx * cx + cy * cy + cz * cz > (Math.max(b.wide, 0.6) + reach) ** 2) return;
    this.keep(p);
    const pa = p.geo.attributes.position as THREE.BufferAttribute, na = p.geo.attributes.normal as THREE.BufferAttribute | undefined, P = pa.array as Float32Array, N = na?.array as Float32Array | undefined;
    const hu = p.geo.attributes.hurt?.array as Float32Array | undefined, { dx, dy, dz, deep, zone, wide, seed } = b, H = this.size.H, sIn = this.zMax - this.size.screen, sOut = this.zMax - this.size.L * 0.86, tall = 0.75 + deep * 1.2;
    // How far a point goes in: most at the face, less and less inwards, in folds; the passengers' cell holds.
    const f = (x: number, y: number, z: number) => {
      const rx = x - b.x, ry = y - b.y, rz = z - b.z, q = rx * dx + ry * dy + rz * dz;
      if (q > zone || q < -1.3) return 0;
      const lx = rx - dx * q, ly = (ry - dy * q) * (0.8 / tall), lz = rz - dz * q, l = Math.sqrt(lx * lx + ly * ly + lz * lz) / wide;
      if (l >= 1) return 0;
      const k = q > 0 ? 1 - q / zone : 1, g = l < 0.45 ? 1 : 1 - ((l - 0.45) / 0.55) ** 2 * (3 - 2 * ((l - 0.45) / 0.55));
      const cell = z < sIn + 0.1 && z > sOut && Math.abs(x) < this.size.W * 0.36 ? 0.3 : 1;
      return (deep * k * Math.sqrt(k) + (q < 0 ? Math.min(0.5, -q) * 0.8 : 0)) * g * cell * (1 + 0.42 * noise1(x, y, z, seed) * (0.35 + k));
    };
    // Bonnet and boot buckle upwards behind the crushed edge.
    const lift = (x: number, y: number, z: number) => {
      if (deep < 0.12 || Math.abs(dz) < 0.6) return 0;
      const q = (x - b.x) * dx + (z - b.z) * dz, t = q / (zone * 1.35), u = (y / H - 0.36) / 0.12;
      if (t <= 0 || t >= 1 || u <= 0) return 0;
      const w = Math.abs(x - b.x) / (wide * 1.3);
      return w >= 1 ? 0 : deep * 0.5 * Math.sin(t * Math.PI) ** 2 * Math.min(1, u) * (1 - w * w) * (0.75 + 0.25 * Math.sin(x * 5 + seed));
    };
    const e = 0.018, n = pa.count;
    let any = false;
    for (let i = 0, j = 0; i < n; i++, j += 3) {
      const x = P[j] + p.ox, y = P[j + 1] + p.oy, z = P[j + 2] + p.oz, a = f(x, y, z), u = lift(x, y, z);
      if (a === 0 && u === 0) continue;
      any = true;
      P[j] += dx * a;
      P[j + 1] += dy * a + u;
      P[j + 2] += dz * a;
      if (hu) hu[i] = Math.min(0.85, hu[i] + Math.min(1, a / 0.05) * b.hurt * (0.55 + 0.45 * noise1(x * 0.7, y * 0.9, z * 0.7, seed + 3)));
      if (!N) continue;
      // The normal turns with the slope of the dent (exactly: the inverse transpose of the push).
      const g = dx * N[j] + dy * N[j + 1] + dz * N[j + 2], v = N[j + 1];
      let nx = N[j], ny = N[j + 1], nz = N[j + 2];
      nx -= (((f(x + e, y, z) - a) * g + (lift(x + e, y, z) - u) * v) / e) * 0.8;
      ny -= (((f(x, y + e, z) - a) * g) / e) * 0.8;
      nz -= (((f(x, y, z + e) - a) * g + (lift(x, y, z + e) - u) * v) / e) * 0.8;
      const l = Math.sqrt(nx * nx + ny * ny + nz * nz) || 1;
      N[j] = nx / l;
      N[j + 1] = ny / l;
      N[j + 2] = nz / l;
    }
    if (!any) return;
    pa.needsUpdate = true;
    if (na) na.needsUpdate = true;
    if (hu) p.geo.attributes.hurt.needsUpdate = true;
  }

  /** Scratches along a side without bending it (`side` +1 left): from a wall or another car. */
  scrape(side: 1 | -1, y: number, z: number, len: number, k: number) {
    for (const p of this.pieces) {
      const hu = p.geo.attributes.hurt?.array as Float32Array | undefined;
      if (!hu) continue;
      const P = p.geo.attributes.position.array as Float32Array, edge = this.size.W * 0.4;
      let any = false;
      for (let i = 0, j = 0; i < hu.length; i++, j += 3) {
        if ((P[j] + p.ox) * side < edge) continue;
        const dy = Math.abs(P[j + 1] + p.oy - y), dz = Math.abs(P[j + 2] + p.oz - z);
        if (dy > 0.2 || dz > len) continue;
        hu[i] = Math.min(0.85, hu[i] + k * (1 - dy / 0.2) * (1 - (dz / len) ** 2));
        any = true;
      }
      if (any) p.geo.attributes.hurt.needsUpdate = true;
    }
    this.dirty = true;
  }

  /** Takes triangles out of a piece; what `take` gets is each one's middle in the car's space. */
  private cut(p: Piece, test: (x: number, y: number, s: number, up: number) => boolean, take?: (a: number, b: number, c: number) => void) {
    const ix = p.geo.index!, I = ix.array as Uint32Array, P = p.geo.attributes.position.array, n = I.length;
    // Judged by where the triangle was at the factory: seams move with the dents.
    const F = p.was?.pos ?? P;
    let any = false;
    for (let i = 0; i < n; i += 3) {
      const a = I[i], b = I[i + 1], c = I[i + 2];
      if (a === b) continue;
      const A = a * 3, B = b * 3, C = c * 3;
      const x = (F[A] + F[B] + F[C]) / 3 + p.ox, y = (F[A + 1] + F[B + 1] + F[C + 1]) / 3 + p.oy, z = (F[A + 2] + F[B + 2] + F[C + 2]) / 3 + p.oz;
      const ux = F[B] - F[A], uy = F[B + 1] - F[A + 1], uz = F[B + 2] - F[A + 2], vx = F[C] - F[A], vy = F[C + 1] - F[A + 1], vz = F[C + 2] - F[A + 2], cx = uy * vz - uz * vy, cy = uz * vx - ux * vz, cz = ux * vy - uy * vx;
      if (test(x, y, this.zMax - z, cy / (Math.sqrt(cx * cx + cy * cy + cz * cz) || 1))) {
        if (!any) this.keep(p);
        any = true;
        take?.(a, b, c);
        // (Closed to nothing in its place: the driver's triangles stay last, as the view from the seat needs them.)
        I[i] = I[i + 1] = I[i + 2] = 0;
      }
    }
    if (!any) return;
    ix.needsUpdate = true;
    this.dirty = true;
  }

  /**
   * Takes a part off and hands it over as a shape of its own, about its middle (`at`: that middle in the car's space).
   * Null if this body has no such part, or it is gone already.
   */
  take(bit: number, at: THREE.Vector3): THREE.BufferGeometry | null {
    if (this.gone & bit || !(this.parts & bit)) return null;
    this.gone |= bit;
    // (Everything still being bent is finished first: the part leaves in the shape the crash gave it.)
    while (this.work(50));
    const pos: number[] = [], nor: number[] = [], tint: number[] = [], idx: number[] = [], C = new THREE.Color();
    for (const p of this.pieces) {
      if (p.mesh.layers.mask === 1 << SHADOW_LAYER) {
        this.cut(p, (x, y, s, up) => partOf(this.size, bit, 'other', x, y, s, up));
        continue;
      }
      if (p.skin === 'glass' || p.skin === 'screen') {
        // Windows burst; they don't fly off with the door.
        this.cut(p, (x, y, s, up) => partOf(this.size, bit, p.skin, x, y, s, up));
        continue;
      }
      const P = p.geo.attributes.position.array, N = p.geo.attributes.normal?.array, K = p.geo.attributes.color?.array, m = (Array.isArray(p.mat) ? p.mat[0] : p.mat) as THREE.MeshStandardMaterial, map = new Map<number, number>();
      // (Without the lacquer's sheen over it plain colour would look washed out.)
      const base = C.copy(p.skin === 'gap' ? BLACK : (m.color ?? BLACK)).multiplyScalar(p.skin === 'paint' ? 0.5 : 1), rough = m.roughness ?? 0.6;
      const v = (i: number) => {
        let k = map.get(i);
        if (k === undefined) {
          map.set(i, (k = pos.length / 3));
          pos.push(P[i * 3] + p.ox, P[i * 3 + 1] + p.oy, P[i * 3 + 2] + p.oz);
          if (N) nor.push(N[i * 3], N[i * 3 + 1], N[i * 3 + 2]);
          else nor.push(0, 1, 0);
          tint.push(base.r * (K ? K[i * 3] : 1), base.g * (K ? K[i * 3 + 1] : 1), base.b * (K ? K[i * 3 + 2] : 1), Math.max(0.12, rough));
        }
        return k;
      };
      this.cut(p, (x, y, s, up) => partOf(this.size, bit, p.skin, x, y, s, up), (a, b, c) => idx.push(v(a), v(b), v(c)));
    }
    if (idx.length < 9) return null;
    const g = new THREE.BufferGeometry(), arr = new Float32Array(pos), box = new THREE.Box3().setFromArray(arr);
    box.getCenter(at);
    for (let i = 0; i < arr.length; i += 3) (arr[i] -= at.x), (arr[i + 1] -= at.y), (arr[i + 2] -= at.z);
    at.y += this.car.groundY;
    g.setAttribute('position', new THREE.BufferAttribute(arr, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
    g.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 4));
    g.setIndex(idx);
    if (bit & (PART.bonnet | PART.bumperF | PART.frontWing)) this.open();
    return g;
  }

  /** What is behind the bonnet and the bumper, now that one can see it. */
  private open() {
    if (this.guts || this.size.f1) return;
    const z = this.size, g = engineBay(), m = (this.guts = new THREE.Mesh(g, looseMaterial()));
    const front = this.zMax - Math.min(0.5, this.bent[0]) - 0.16, back = this.zMax - z.screen - 0.05;
    m.scale.set(z.W * 0.74, Math.max(0.3, z.headY + 0.02 - 0.2), Math.max(0.25, front - back));
    m.position.set(0, this.car.groundY + 0.2, back);
    m.receiveShadow = true;
    this.car.root.add(m);
  }

  /** Lamps smashed: ±1 the front left/right, ±2 the rear. */
  private lamps(which: number) {
    const bit = which === 1 ? 1 : which === -1 ? 2 : which === 2 ? 4 : which === -2 ? 8 : 0;
    if (!bit || this.lampsOut & bit) return;
    this.lampsOut |= bit;
    const front = bit < 4, sx = bit & 5 ? 1 : -1, mid = (this.size.fo + this.size.ro) / 2;
    for (const p of this.pieces) if (p.skin === 'lamp') this.cut(p, (x, _y, s) => x * sx > 0.12 && s < mid === front);
  }

  /** The windscreen cracks (it is laminated: it stays in). */
  crack() {
    if (this.screenGone) return;
    this.screenGone = 1;
    for (const p of this.pieces) if (p.skin === 'screen') p.mesh.material = crackedGlass();
    this.dirty = true;
  }

  /** Side windows burst (+1 left). */
  private shatter(side: 1 | -1) {
    for (const p of this.pieces) if (p.skin === 'glass') this.cut(p, (x, _y, s) => x * side > this.size.W * 0.24 && s > this.size.screen && s < this.size.L * 0.86);
  }

  /** The driver has climbed out: the seat is empty. */
  leave() {
    const f1 = this.size.f1;
    for (const p of this.pieces) {
      const tail = p.mesh.userData.tail as number | undefined;
      if (f1) this.cut(p, (x, y, s) => Math.abs(x) < 0.155 && y > 0.53 && y < 0.9 && s - this.size.fo > 1.2 && s - this.size.fo < 1.58);
      else if (tail === Infinity) (p.mesh.visible = false), (this.dirty = true);
      else if (tail) {
        this.keep(p);
        const I = p.geo.index!;
        (I.array as Uint32Array).fill(0, Math.max(0, I.count - tail));
        I.needsUpdate = true;
        this.dirty = true;
      }
    }
  }

  /** As it left the factory. */
  repair() {
    this.blows.length = 0;
    this.bent.fill(0);
    this.gone = this.lampsOut = this.screenGone = 0;
    this.soot.value = 0;
    if (this.guts) {
      this.guts.removeFromParent();
      this.guts.dispatchEvent({ type: 'dispose' } as never);
      this.guts = null;
    }
    if (!this.dirty) return;
    this.dirty = false;
    for (const p of this.pieces) {
      p.mesh.material = p.mat;
      p.mesh.visible = true;
      const h = p.geo.attributes.hurt;
      if (h) (h.array as Float32Array).fill(0), (h.needsUpdate = true);
      if (!p.was) continue;
      (p.geo.attributes.position.array as Float32Array).set(p.was.pos);
      p.geo.attributes.position.needsUpdate = true;
      if (p.was.nor) (p.geo.attributes.normal.array as Float32Array).set(p.was.nor), (p.geo.attributes.normal.needsUpdate = true);
      (p.geo.index!.array as Uint32Array).set(p.was.idx as never);
      p.geo.index!.needsUpdate = true;
      p.was = null;
    }
  }
}
const BLACK = new THREE.Color(0.004, 0.004, 0.004);

let crackedMat: THREE.MeshPhysicalNodeMaterial | null = null;
/** Crazed safety glass: a white web of cracks, denser round where it was struck. */
export function crackedGlass() {
  if (crackedMat) return crackedMat;
  const m = (crackedMat = new THREE.MeshPhysicalNodeMaterial({ transparent: true, depthWrite: false, roughness: 0.15 })), p: any = positionLocal;
  const hash2 = (q: any) => fract(sin(vec2(q.dot(vec2(127.1, 311.7)), q.dot(vec2(269.5, 183.3)))).mul(43758.5));
  const web = (q0: any, thin: number) => {
    // Distance to the nearest edge between random cells.
    const q = q0.toVar(), i = floor(q), f = fract(q), a = float(9).toVar(), b = float(9).toVar();
    for (let y = -1; y <= 1; y++) for (let x = -1; x <= 1; x++) {
      const g = vec2(x, y), r = g.add(hash2(i.add(g))).sub(f), d = r.dot(r);
      b.assign(max(a, d).min(b));
      a.assign(a.min(d));
    }
    return smoothstep(thin, 0, b.sqrt().sub(a.sqrt()));
  };
  const node: any = Fn(() => {
    const q = vec2(p.x, p.y.mul(1.3).add(p.z.mul(0.6))), hit = q.sub(vec2(0.32, 0.9)).length();
    const w = max(web(q.mul(5), 0.07), web(q.mul(15), 0.11).mul(smoothstep(0.75, 0.1, hit)));
    return max(w.mul(0.8), smoothstep(0.28, 0, hit).mul(0.4));
  })();
  m.colorNode = mix(vec3(0.03, 0.045, 0.04), vec3(0.85, 0.9, 0.9), node);
  m.opacityNode = mix(float(0.36), float(0.92), node);
  return m;
}

let bay: THREE.BufferGeometry | null = null;
/** An engine bay in the unit box (x −.5 .. .5, y 0 .. 1, z 0 bulkhead .. 1 crash beam). */
function engineBay() {
  if (bay) return bay;
  const pos: number[] = [], nor: number[] = [], tint: number[] = [], idx: number[] = [];
  const box = (x: number, y: number, z: number, w: number, h: number, d: number, c: number, r = 0.7) => {
    const g = new THREE.BoxGeometry(w, h, d).translate(x, y, z), o = pos.length / 3, C = new THREE.Color(c);
    pos.push(...g.attributes.position.array);
    nor.push(...g.attributes.normal.array);
    for (let i = 0; i < g.attributes.position.count; i++) tint.push(C.r, C.g, C.b, r);
    for (const i of g.index!.array) idx.push(i + o);
  };
  box(0, 0.55, 0.02, 0.98, 0.8, 0.03, 0x1a1a1b);
  box(0, 0.2, 0.5, 0.98, 0.04, 0.96, 0x0d0d0e);
  for (const s of [1, -1]) {
    box(s * 0.47, 0.42, 0.5, 0.06, 0.2, 0.96, 0x232426);
    box(s * 0.4, 0.62, 0.3, 0.17, 0.22, 0.22, 0x2a2b2d);
    box(s * 0.4, 0.75, 0.3, 0.08, 0.05, 0.1, 0x777a7d, 0.35);
  }
  // Crash beam, radiator with its fan shroud, engine with cam cover, intake, battery, bottles, hoses.
  box(0, 0.36, 0.985, 0.94, 0.15, 0.04, 0x8a8d90, 0.4);
  box(0, 0.5, 0.9, 0.7, 0.62, 0.05, 0x0a0a0b, 0.9);
  box(0, 0.83, 0.9, 0.74, 0.05, 0.08, 0x202123);
  box(0.02, 0.48, 0.45, 0.42, 0.5, 0.42, 0x3a3c3e, 0.5);
  box(0.02, 0.78, 0.45, 0.36, 0.12, 0.34, 0x151516, 0.45);
  for (let i = 0; i < 4; i++) box(-0.1 + i * 0.08, 0.855, 0.45, 0.04, 0.04, 0.2, 0x55585b, 0.4);
  box(-0.06, 0.72, 0.7, 0.34, 0.08, 0.1, 0x1d1e20);
  box(0.36, 0.66, 0.62, 0.17, 0.26, 0.2, 0x101113);
  box(0.36, 0.8, 0.62, 0.15, 0.03, 0.18, 0x7e2a20);
  box(-0.36, 0.64, 0.66, 0.14, 0.24, 0.16, 0xb9b7a8, 0.5);
  box(0.12, 0.64, 0.78, 0.05, 0.05, 0.22, 0x0a0a0a);
  box(-0.2, 0.42, 0.76, 0.05, 0.05, 0.26, 0x0a0a0a);
  const g = (bay = new THREE.BufferGeometry());
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('normal', new THREE.Float32BufferAttribute(nor, 3));
  g.setAttribute('tint', new THREE.Float32BufferAttribute(tint, 4));
  g.setIndex(idx);
  return g;
}
