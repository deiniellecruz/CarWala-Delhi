import * as THREE from 'three/webgpu';
import { instancedDynamicBufferAttribute, mix, positionGeometry, smoothstep, texture, uniform, uv, vec3, vec4 } from 'three/tsl';
import { flushInstances } from '../render/instancing';
import type { Blast } from './Blast';

/**
 * What a gun looks like going off and what its rounds do where they land: a textured flash that
 * lights the muzzle smoke and the road, tracers, sparks, chips and holes. Fixed pools, one draw
 * each, hidden and untouched while nothing is alive. Smoke, dust and rubble come from Blast.
 */
const FLASHES = 10, CARDS = 5, TRACERS = 32, SPARKS = 140, HOLES = 56;
/** Per tracer: x y z | dx dy dz | dist head speed width. */
const T = 10;
const TRACER_SPEED = 460;
/** Seconds a bullet hole stays. */
const HOLE_LIFE = 45;
/** Cells in the flash picture, 4 across and 2 down: 0-3 flames seen from the side, 4-6 head on, 7 a soft pool of light. */
const CELL = 128, POOL = 7;

export type Surface = 'metal' | 'wall' | 'ground';

interface Flash { t: number; age: number; size: number; node: THREE.Object3D | null; p: THREE.Vector3; d: THREE.Vector3; roll: number; cell: number; ground: number }

const rnd = (r: number) => (Math.random() * 2 - 1) * r;

export class Gunfire {
  readonly root = new THREE.Group();
  /** Things alive. */
  live = 0;
  private flashes: Flash[] = Array.from({ length: FLASHES }, () => ({ t: 0, age: 0, size: 1, node: null, p: new THREE.Vector3(), d: new THREE.Vector3(0, 0, 1), roll: 0, cell: 0, ground: 0 }));
  private next = { flash: 0, tracer: 0, spark: 0, hole: 0 };
  private cards: THREE.InstancedMesh;
  private aux: THREE.InstancedBufferAttribute; // cell u, v, brightness, –
  private tracers: THREE.InstancedMesh;
  private tr = new Float32Array(TRACERS * T).fill(-1);
  private trLive = false;
  private sparks: THREE.InstancedMesh;
  private sp = new Float32Array(SPARKS * 7);
  private spLive = false;
  private holes: THREE.InstancedMesh;
  private holeT = new Float32Array(HOLES).fill(-1);
  private holeLive = 0;
  private light = uniform(1);
  private frames = 0;

  private m = new THREE.Matrix4();
  private q = new THREE.Quaternion();
  private q2 = new THREE.Quaternion();
  private v = new THREE.Vector3();
  private v2 = new THREE.Vector3();
  private sc = new THREE.Vector3();
  private fwd = new THREE.Vector3(0, 0, 1);
  private zero = new THREE.Matrix4().makeScale(0, 0, 0);

  constructor(private fx: Blast) {
    this.root.name = 'gunfire-fx';
    const quad = new THREE.PlaneGeometry(1, 1);
    this.aux = new THREE.InstancedBufferAttribute(new Float32Array(FLASHES * CARDS * 4), 4);
    this.aux.setUsage(THREE.DynamicDrawUsage);
    const a = instancedDynamicBufferAttribute(this.aux, 'vec4') as unknown as THREE.Node<'vec4'>;
    const fm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, side: THREE.DoubleSide, fog: false, blending: THREE.AdditiveBlending });
    const i = texture(flashPicture(), uv().mul(vec3(0.25, 0.5, 0).xy).add(a.xy)).r;
    // Deep orange at the edges, yellow, then white where it is hottest.
    const tint = mix(mix(vec3(1, 0.24, 0.03), vec3(1, 0.62, 0.2), smoothstep(0.1, 0.5, i)), vec3(1, 0.93, 0.78), smoothstep(0.45, 0.9, i));
    fm.colorNode = vec4(tint.mul(i).mul(a.z), 1);
    this.cards = new THREE.InstancedMesh(quad, fm, FLASHES * CARDS);

    // A tracer burns brightest at its head and trails off behind.
    const tm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    const z = positionGeometry.z.add(0.5), hot = smoothstep(0.7, 1, z);
    tm.colorNode = vec4(mix(vec3(3.2, 0.85, 0.12), vec3(9, 6.2, 3), hot).mul(z.mul(z)), 1);
    this.tracers = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), tm, TRACERS);

    const sm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, fog: false, blending: THREE.AdditiveBlending });
    sm.colorNode = vec4(mix(vec3(3, 0.7, 0.08), vec3(7, 4.4, 1.7), positionGeometry.z.add(0.5)), 1);
    this.sparks = new THREE.InstancedMesh(new THREE.BoxGeometry(0.016, 0.016, 1), sm, SPARKS);

    const hm = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -4, polygonOffsetUnits: -4 });
    const h = texture(holePicture(), uv());
    hm.colorNode = vec4(vec3(h.r, h.r.mul(0.95), h.r.mul(0.87)).mul(this.light), h.a);
    this.holes = new THREE.InstancedMesh(quad, hm, HOLES);

    for (const im of this.meshes()) {
      im.frustumCulled = false;
      im.castShadow = im.receiveShadow = false;
      im.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      // Drawn at zero size for the first frames, so the start-up compile builds their shaders.
      for (let k = 0; k < im.count; k++) im.setMatrixAt(k, this.zero);
      this.root.add(im);
    }
    this.cards.renderOrder = 7;
  }

  private meshes() {
    return [this.cards, this.tracers, this.sparks, this.holes];
  }

  /**
   * A muzzle flash, `size` 1 for a heavy machine gun, pointing along d. With `node` it rides on
   * that gun: p is then in the node's own frame and the gun points along the node's +z.
   */
  flash(p: THREE.Vector3, d: THREE.Vector3, size: number, ground: number, node: THREE.Object3D | null = null) {
    // A gun already flashing uses its own slot again.
    let i = node ? this.flashes.findIndex((f) => f.node === node) : -1;
    if (i < 0) this.next.flash = ((i = this.next.flash) + 1) % FLASHES;
    const f = this.flashes[i];
    f.p.copy(p);
    f.d.copy(d);
    f.node = node;
    // No two rounds burn alike, and now and then one hardly shows.
    f.size = size * (Math.random() < 0.15 ? 0.45 : 0.75 + Math.random() * 0.55);
    f.t = 0.03 + Math.random() * 0.015 + size * 0.006;
    f.age = 0;
    f.roll = Math.random() * Math.PI;
    f.cell = Math.floor(Math.random() * 12);
    f.ground = ground;
  }

  tracer(o: THREE.Vector3, d: THREE.Vector3, dist: number, speed = TRACER_SPEED, width = 1) {
    const b = this.next.tracer * T, a = this.tr;
    this.next.tracer = (this.next.tracer + 1) % TRACERS;
    a[b] = o.x;
    a[b + 1] = o.y;
    a[b + 2] = o.z;
    a[b + 3] = d.x;
    a[b + 4] = d.y;
    a[b + 5] = d.z;
    a[b + 6] = dist;
    a[b + 7] = 0;
    a[b + 8] = speed;
    a[b + 9] = width;
    this.trLive = true;
  }

  private spark(x: number, y: number, z: number, nx: number, ny: number, nz: number, n: number, speed: number) {
    const s = this.sp;
    for (let k = 0; k < n; k++) {
      const b = this.next.spark * 7, v = speed * (0.35 + Math.random() * Math.random() * 1.5);
      this.next.spark = (this.next.spark + 1) % SPARKS;
      s[b] = x;
      s[b + 1] = y;
      s[b + 2] = z;
      s[b + 3] = (nx + rnd(0.85)) * v;
      s[b + 4] = (ny + rnd(0.7) + 0.3) * v;
      s[b + 5] = (nz + rnd(0.85)) * v;
      s[b + 6] = 0.12 + Math.random() * 0.3;
    }
    this.spLive = true;
  }

  /** A round landing on something, `k` 1 for a heavy one. (dx, dy, dz) is the way it was going. */
  impact(x: number, y: number, z: number, nx: number, ny: number, nz: number, on: Surface, k: number, ground: number) {
    const fx = this.fx;
    if (on === 'metal') {
      this.spark(x, y, z, nx, ny, nz, Math.round(5 + 8 * k), 11);
      fx.flare(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, 0.05, 0.7 * k, 6, 3.6, 1.5, 0.9);
      fx.puff(x, y, z, nx * 1.6 + rnd(0.3), ny + 0.5, nz * 1.6 + rnd(0.3), 0.45, 0.07, 0.5 * k, 0.36, 0.36, 0.36, 0.26, 4, 0.4);
      return;
    }
    if (on === 'ground' && y < 0.12 && fx.water?.(x, y, z, 0.05 + 0.1 * k)) return;
    // A hard round kicks up a narrow jet that hangs a moment: straight up off the road, straight out of a wall.
    const flat = on === 'ground', c = flat ? [0.34, 0.3, 0.25] : [0.5, 0.47, 0.42], jets = Math.round(3 + 3 * k);
    for (let i = 0; i < jets; i++) {
      const t = i / jets, v = (1.4 + t * (flat ? 6.2 : 4.4)) * (0.6 + 0.4 * k), w = 0.25 + 0.35 * t;
      fx.puff(x + nx * 0.05, y + ny * 0.05, z + nz * 0.05, nx * v + rnd(w), ny * v + rnd(w * 0.4) + 0.3, nz * v + rnd(w), 0.5 + Math.random() * 0.5 + (1 - t) * 0.35,
        0.07 + 0.05 * k, (0.35 + (1 - t) * 0.45 + Math.random() * 0.2) * (0.5 + 0.5 * k), c[0], c[1], c[2], 0.5 - t * 0.14, 4.6, flat ? -0.9 : -0.3);
    }
    for (let i = 0, n = k > 0.6 ? 3 : 1; i < n; i++) {
      const v = 1.5 + Math.random() * 3.5;
      fx.chunk(x + nx * 0.06, y + ny * 0.06, z + nz * 0.06, nx * v + rnd(1.4), ny * v + 0.8 + Math.random() * 1.6, nz * v + rnd(1.4), 0.018 + Math.random() * 0.035 * k, ground, 0.9 + Math.random() * 0.8);
    }
    if (Math.random() < 0.35) this.spark(x, y, z, nx, ny, nz, 3, 8);
    this.hole(x, y, z, nx, ny, nz, (0.12 + Math.random() * 0.06) * (0.4 + 0.75 * k));
  }

  private hole(x: number, y: number, z: number, nx: number, ny: number, nz: number, size: number) {
    const i = this.next.hole;
    this.next.hole = (i + 1) % HOLES;
    if (this.holeT[i] < 0) this.holeLive++;
    this.holeT[i] = HOLE_LIFE;
    this.q.setFromUnitVectors(this.fwd, this.v.set(nx, ny, nz).normalize()).multiply(this.q2.setFromAxisAngle(this.fwd, Math.random() * 6.28));
    this.holes.setMatrixAt(i, this.m.compose(this.v2.set(x + nx * 0.015, y + ny * 0.015, z + nz * 0.015), this.q, this.sc.set(size, size, 1)));
    this.holes.instanceMatrix.needsUpdate = true;
  }

  /** The world's origin moved. */
  shift(dx: number, dz: number) {
    for (let i = 0; i < TRACERS; i++) {
      this.tr[i * T] += dx;
      this.tr[i * T + 2] += dz;
    }
    for (let i = 0; i < SPARKS; i++) {
      this.sp[i * 7] += dx;
      this.sp[i * 7 + 2] += dz;
    }
    const a = this.holes.instanceMatrix.array;
    for (let i = 0; i < HOLES; i++) {
      a[i * 16 + 12] += dx;
      a[i * 16 + 14] += dz;
    }
    this.holes.instanceMatrix.needsUpdate = true;
  }

  update(dt: number, camera: THREE.Camera, night: number) {
    if (this.frames < 3) {
      this.frames++;
      return;
    }
    this.light.value = 1.1 - night * 0.95;
    this.live = this.drawFlashes(dt, camera, night) + (this.trLive || this.tracers.visible ? this.drawTracers(dt, camera) : 0) + (this.spLive || this.sparks.visible ? this.drawSparks(dt) : 0);
    if (this.holeLive > 0) {
      for (let i = 0; i < HOLES; i++) {
        if (this.holeT[i] < 0 || (this.holeT[i] -= dt) > 0) continue;
        this.holeT[i] = -1;
        this.holeLive--;
        this.holes.setMatrixAt(i, this.zero);
        this.holes.instanceMatrix.needsUpdate = true;
      }
    }
    this.holes.visible = this.holeLive > 0;
  }

  private card(n: number, cell: number, bright: number) {
    const a = this.aux.array as Float32Array;
    a[n * 4] = (cell % 4) * 0.25;
    // (The picture's first row is its lower half: textures count up from the bottom.)
    a[n * 4 + 1] = cell < 4 ? 0 : 0.5;
    a[n * 4 + 2] = bright;
    this.cards.setMatrixAt(n, this.m);
    return n + 1;
  }

  private drawFlashes(dt: number, camera: THREE.Camera, night: number) {
    let n = 0;
    for (const f of this.flashes) {
      // Always on screen for a frame, however long the frame.
      if (f.t <= 0 || (f.age > 0 && f.age >= f.t)) {
        f.t = 0;
        f.node = null;
        continue;
      }
      f.age += Math.max(dt, 1e-4);
      const p = this.v, d = this.v2, s = f.size;
      if (f.node) {
        f.node.updateWorldMatrix(true, false);
        p.copy(f.p).applyMatrix4(f.node.matrixWorld);
        d.copy(this.fwd).transformDirection(f.node.matrixWorld);
      } else {
        p.copy(f.p);
        d.copy(f.d);
      }
      const x = p.x, y = p.y, z = p.z, dx = d.x, dy = d.y, dz = d.z;
      // Two flames crossed along the bore (the picture runs along its u, so x is turned to z)…
      this.q.setFromUnitVectors(X, d);
      const len = 1.15 * s, wide = 0.62 * s;
      for (let k = 0; k < 2; k++) {
        this.q2.setFromAxisAngle(X, f.roll + (k * Math.PI) / 2);
        this.m.compose(p.set(x + dx * len * 0.47, y + dy * len * 0.47, z + dz * len * 0.47), this.q2.premultiply(this.q), this.sc.set(len, wide, 1));
        n = this.card(n, (f.cell + k) % 4, 9);
      }
      // …a star across it…
      this.q.setFromUnitVectors(this.fwd, d).multiply(this.q2.setFromAxisAngle(this.fwd, f.roll * 2));
      this.m.compose(p.set(x + dx * 0.1 * s, y + dy * 0.1 * s, z + dz * 0.1 * s), this.q, this.sc.setScalar(0.95 * s));
      n = this.card(n, 4 + (f.cell % 3), 8);
      // …the glow round it, and at night its light on the road.
      this.m.compose(p.set(x + dx * 0.3 * s, y + dy * 0.3 * s, z + dz * 0.3 * s), camera.quaternion, this.sc.setScalar((1.5 + 2.6 * night) * s));
      n = this.card(n, POOL, 0.8 + 0.5 * night);
      const up = y - f.ground;
      if (night > 0.2 && up < 4) {
        this.m.compose(p.set(x + dx, f.ground + 0.05, z + dz), DOWN, this.sc.setScalar(9 * Math.sqrt(s)));
        n = this.card(n, POOL, (0.5 * night) / (1 + up * 0.3));
      }
    }
    this.cards.visible = n > 0;
    if (!n) return 0;
    this.cards.count = n;
    flushInstances(this.cards, n, false);
    this.aux.clearUpdateRanges();
    this.aux.addUpdateRange(0, n * 4);
    this.aux.needsUpdate = true;
    return n;
  }

  private drawTracers(dt: number, camera: THREE.Camera) {
    const a = this.tr, e = camera.matrixWorld.elements;
    let n = 0;
    for (let i = 0; i < TRACERS; i++) {
      const b = i * T;
      if (a[b + 7] < 0) continue;
      const dist = a[b + 6], run = a[b + 8] * dt, head = (a[b + 7] += run), len = Math.max(5, run * 0.8);
      // (The first frame shows it leaving the barrel, even if it has already arrived.)
      const s1 = Math.min(dist, head), s0 = Math.max(0, Math.min(head - len, dist - 0.5));
      if (head - len >= dist && head - run > 0) {
        a[b + 7] = -1;
        continue;
      }
      const mid = (s0 + s1) / 2, x = a[b] + a[b + 3] * mid, y = a[b + 1] + a[b + 4] * mid, z = a[b + 2] + a[b + 5] * mid;
      // Never thinner than about a pixel and a half.
      const w = Math.max(0.03, Math.hypot(x - e[12], y - e[13], z - e[14]) * 0.0017) * a[b + 9];
      this.q.setFromUnitVectors(this.fwd, this.v.set(a[b + 3], a[b + 4], a[b + 5]));
      this.tracers.setMatrixAt(n++, this.m.compose(this.v.set(x, y, z), this.q, this.sc.set(w, w, Math.max(0.05, s1 - s0))));
    }
    return this.done(this.tracers, n, (this.trLive = n > 0));
  }

  private drawSparks(dt: number) {
    const s = this.sp, v = this.v;
    let n = 0;
    for (let i = 0; i < SPARKS; i++) {
      const b = i * 7;
      if (s[b + 6] <= 0 || (s[b + 6] -= dt) <= 0) continue;
      s[b + 4] -= 9.8 * dt;
      for (let k = 0; k < 3; k++) s[b + k] += s[b + 3 + k] * dt;
      const speed = v.set(s[b + 3], s[b + 4], s[b + 5]).length() || 1;
      this.q.setFromUnitVectors(this.fwd, v.divideScalar(speed));
      const k = Math.min(1, s[b + 6] * 9);
      this.sparks.setMatrixAt(n++, this.m.compose(this.v2.set(s[b], s[b + 1], s[b + 2]), this.q, this.sc.set(k, k, Math.min(0.55, speed * 0.032))));
    }
    return this.done(this.sparks, n, (this.spLive = n > 0));
  }

  private done(mesh: THREE.InstancedMesh, n: number, on: boolean) {
    mesh.visible = on;
    if (!on) return 0;
    mesh.count = n;
    flushInstances(mesh, n, false);
    return n;
  }
}

const X = new THREE.Vector3(1, 0, 0);
/** A quad lying face up. */
const DOWN = new THREE.Quaternion().setFromAxisAngle(X, -Math.PI / 2);

/** Smooth value noise, 0..1. */
function noise(x: number, y: number) {
  const h = (i: number, j: number) => {
    const s = Math.sin(i * 127.1 + j * 311.7) * 43758.5453;
    return s - Math.floor(s);
  };
  const i = Math.floor(x), j = Math.floor(y), f = x - i, g = y - j, u = f * f * (3 - 2 * f), w = g * g * (3 - 2 * g);
  return (h(i, j) * (1 - u) + h(i + 1, j) * u) * (1 - w) + (h(i, j + 1) * (1 - u) + h(i + 1, j + 1) * u) * w;
}

function flashPicture() {
  const W = CELL * 4, H = CELL * 2, d = new Uint8Array(W * H * 4);
  for (let y = 0; y < H; y++)
    for (let x = 0; x < W; x++) {
      const cell = Math.floor(x / CELL) + (y >= CELL ? 4 : 0), u = ((x % CELL) + 0.5) / CELL, v = (((y % CELL) + 0.5) / CELL) * 2 - 1, k = cell * 17.3;
      let i = 0;
      if (cell < 4) {
        // A tongue of burning gas: narrow at the muzzle, a bulge, then torn to a point.
        const len = 0.72 + 0.26 * noise(k, 3), t = u / len;
        if (t < 1) {
          const off = (noise(u * 3 + k, 1.7) - 0.5) * 0.5 * t, torn = noise(u * 9 + k, v * 5 + k) * 0.75 + noise(u * 21 + k, v * 12) * 0.25;
          const w = (0.13 + 0.62 * Math.pow(Math.sin(Math.PI * Math.pow(t, 0.62)), 1.3)) * (0.55 + 0.75 * torn);
          i = Math.pow(Math.max(0, 1 - Math.abs(v - off) / w), 0.9) * Math.pow(1 - t, 0.55) * (0.7 + 0.6 * torn);
          i = Math.max(i, Math.exp(-(((u - 0.06) / 0.13) ** 2) - (v / 0.16) ** 2));
        }
      } else if (cell < POOL) {
        // Head on: jets out of the flash hider's slots round a white-hot middle.
        const px = u * 2 - 1, r = Math.hypot(px, v), a = Math.atan2(v, px), spikes = 4 + (cell - 4);
        const n = Math.abs(Math.cos((a * spikes) / 2 + k)), reach = 0.3 + 0.66 * Math.pow(n, 5) * (0.45 + 0.75 * noise(Math.cos(a) * 3 + k, Math.sin(a) * 3)) + 0.1 * noise(a * 6, k);
        i = Math.pow(Math.max(0, 1 - r / reach), 1.15) * (0.75 + 0.5 * noise(px * 8 + k, v * 8)) + Math.exp(-((r / 0.17) ** 2)) * 0.6;
      } else {
        const r = Math.hypot(u * 2 - 1, v);
        i = 0.42 * Math.pow(Math.max(0, 1 - r), 2.4);
      }
      // Clear of the next cell.
      if (cell !== POOL) i *= Math.min(1, Math.min(v + 1, 1 - v, (1 - u) * 2) * 9);
      const o = (y * W + x) * 4;
      d[o] = d[o + 1] = d[o + 2] = Math.min(255, Math.max(0, i) * 255);
      d[o + 3] = 255;
    }
  return picture(d, W, H);
}

/** A hole knocked in plaster or tar: black in the middle, a ragged pale crater round it, dust on the rest. */
function holePicture() {
  const N = 64, d = new Uint8Array(N * N * 4);
  for (let y = 0; y < N; y++)
    for (let x = 0; x < N; x++) {
      const px = ((x + 0.5) / N) * 2 - 1, py = ((y + 0.5) / N) * 2 - 1, a = Math.atan2(py, px), r = Math.hypot(px, py);
      const rag = 0.62 + 0.34 * noise(Math.cos(a) * 2.2 + 7, Math.sin(a) * 2.2 + 3), o = (y * N + x) * 4;
      const pit = Math.max(0, Math.min(1, (0.36 * rag - r) * 14 + 0.5));
      d[o] = d[o + 1] = d[o + 2] = (1 - pit) * (26 + 30 * noise(px * 7 + 9, py * 7 + 4)) + pit * 2;
      d[o + 3] = Math.max(pit, Math.max(0, Math.min(1, (rag * 0.88 - r) * 5)) * 0.75) * 255;
    }
  return picture(d, N, N);
}

function picture(d: Uint8Array, w: number, h: number) {
  const t = new THREE.DataTexture(d as Uint8Array<ArrayBuffer>, w, h);
  t.magFilter = THREE.LinearFilter;
  t.minFilter = THREE.LinearMipmapLinearFilter;
  t.generateMipmaps = true;
  t.needsUpdate = true;
  return t;
}
