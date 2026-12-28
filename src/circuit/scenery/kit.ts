import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, int, ivec2, mix, normalWorldGeometry, positionWorld, select, smoothstep, step, texture, textureLoad, uv, varying, vec3, vec4 } from 'three/tsl';
import { airU } from '../../env/Air';
import { wetU } from '../../env/Wet';
import { floodMask } from './flood';
import { LAYER, tiles } from './tiles';

/**
 * Everything solid round the circuit goes into a few merged meshes with one shader: plain shapes whose vertices say
 * which picture of the tile set they show, their tint, how dark their corner is, and whether they glow.
 */

/** How a face looks. */
export interface Look {
  /** Tint, 0xrrggbb (the picture is multiplied by it). */
  c?: number;
  /** Picture, and metres one repeat of it covers across and up. */
  l?: number;
  su?: number;
  sv?: number;
  /** 0..1: lit at night (windows, lamps); 1..2: always lit (screens, signal lamps). */
  g?: number;
  rough?: number;
  /** 0..1 light that reaches it (under a roof, in a corner). */
  ao?: number;
  /** Under cover: stays dry. */
  dry?: boolean;
  /** 0..9: tinted with the colour of the team in that box as well (and dry). */
  team?: number;
}

/** A place to build in: `a` along, `y` up, `b` across. */
export interface Frame { x: number; y: number; z: number; ax: number; az: number; bx: number; bz: number }
export type P3 = readonly [number, number, number];

/** `a` runs along the unit vector (ax, az); `b` points to its right, or to its left when `left`. */
export const frame = (x: number, y: number, z: number, ax: number, az: number, left = false): Frame => ({ x, y, z, ax, az, bx: left ? az : -az, bz: left ? -ax : ax });
export const toWorld = (f: Frame, a: number, b: number): [number, number] => [f.x + a * f.ax + b * f.bx, f.z + a * f.az + b * f.bz];

/** The colours of the ten teams in their boxes. */
const teams = new Float32Array(16 * 4).fill(1);
export const teamTex = new THREE.DataTexture(teams, 16, 1, THREE.RGBAFormat, THREE.FloatType);
teamTex.needsUpdate = true;
const mixC = new THREE.Color();
export function setTeam(box: number, hex: number) {
  mixC.setHex(hex).toArray(teams, box * 4);
  teamTex.needsUpdate = true;
}

const cube = (v: number) => Math.round(Math.sqrt(Math.max(0, Math.min(1, v))) * 255);

export class Build {
  private pos: number[] = [];
  private nor: number[] = [];
  private col: number[] = [];
  private uv: number[] = [];
  private mat: number[] = [];
  private idx: number[] = [];
  private tint = new THREE.Color();
  f: Frame = { x: 0, y: 0, z: 0, ax: 1, az: 0, bx: 0, bz: 1 };

  /** `ox`, `oz`: the mesh's own origin, so that its numbers stay small. */
  constructor(readonly ox: number, readonly oz: number) {}

  at(f: Frame) {
    this.f = f;
    return this;
  }

  get triangles() {
    return this.idx.length / 3;
  }

  private vert(p: P3, n: P3, u: number, v: number, k: Look, ao: number) {
    const f = this.f, c = this.tint;
    this.pos.push(f.x - this.ox + p[0] * f.ax + p[2] * f.bx, f.y + p[1], f.z - this.oz + p[0] * f.az + p[2] * f.bz);
    this.nor.push(Math.round((n[0] * f.ax + n[2] * f.bx) * 127), Math.round(n[1] * 127), Math.round((n[0] * f.az + n[2] * f.bz) * 127), 0);
    this.col.push(cube(c.r), cube(c.g), cube(c.b), Math.round(ao * 255));
    this.uv.push(u, v);
    this.mat.push(k.l ?? 0, Math.round((k.g ?? 0) * 127), Math.round((k.rough ?? 0.85) * 255), k.team !== undefined ? k.team + 1 : k.dry ? 255 : 0);
    return this.pos.length / 3 - 1;
  }

  /**
   * Four corners in a ring, seen from the side `n` points to. The picture's first repeat starts at p0, across towards p1
   * and up towards p3; `uv` [u0, v0, u1, v1] places a part of it instead. `ao`: light at the corners, if not even.
   */
  quad(p0: P3, p1: P3, p2: P3, p3: P3, n: P3, k: Look, uvs?: readonly [number, number, number, number], ao?: readonly [number, number, number, number]) {
    this.tint.setHex(k.c ?? 0xffffff);
    const w = Math.hypot(p1[0] - p0[0], p1[1] - p0[1], p1[2] - p0[2]), h = Math.hypot(p3[0] - p0[0], p3[1] - p0[1], p3[2] - p0[2]);
    const [u0, v0, u1, v1] = uvs ?? [0, 0, w / (k.su ?? 4), h / (k.sv ?? k.su ?? 4)], q = k.ao ?? 1, e = this.pos.length / 3;
    const l = Math.hypot(n[0], n[1], n[2]) || 1, m: P3 = [n[0] / l, n[1] / l, n[2] / l], o = ao ?? [q, q, q, q];
    // Lettering reads left to right from the side it faces, whichever way the frame lies.
    const f = this.f, turn = f.ax * f.bz - f.az * f.bx > 0 ? -1 : 1, text = uvs && (k.l === LAYER.boards || k.l === LAYER.boards2 || k.l === LAYER.misc);
    const ux = p1[0] - p0[0], uy = p1[1] - p0[1], uz = p1[2] - p0[2], vx = p3[0] - p0[0], vy = p3[1] - p0[1], vz = p3[2] - p0[2];
    const swap = text && ((uy * vz - uz * vy) * m[0] + (uz * vx - ux * vz) * m[1] + (ux * vy - uy * vx) * m[2]) * turn > 0, a = swap ? u1 : u0, b = swap ? u0 : u1;
    this.vert(p0, m, a, v0, k, o[0]);
    this.vert(p1, m, b, v0, k, o[1]);
    this.vert(p2, m, b, v1, k, o[2]);
    this.vert(p3, m, a, v1, k, o[3]);
    this.face(e, e + 1, e + 2, m);
    this.face(e, e + 2, e + 3, m);
  }

  /** Turned so that it is seen from the side of `n` (in the frame). */
  private face(a: number, b: number, c: number, n: P3) {
    const p = this.pos, f = this.f, ux = p[b * 3] - p[a * 3], uy = p[b * 3 + 1] - p[a * 3 + 1], uz = p[b * 3 + 2] - p[a * 3 + 2], vx = p[c * 3] - p[a * 3], vy = p[c * 3 + 1] - p[a * 3 + 1], vz = p[c * 3 + 2] - p[a * 3 + 2];
    const nx = n[0] * f.ax + n[2] * f.bx, nz = n[0] * f.az + n[2] * f.bz;
    const s = (uy * vz - uz * vy) * nx + (uz * vx - ux * vz) * n[1] + (ux * vy - uy * vx) * nz;
    if (s >= 0) this.idx.push(a, b, c);
    else this.idx.push(a, c, b);
  }

  /** A box between two corners. `skip`: faces nobody sees, of 'a' 'A' 'y' 'Y' 'b' 'B' (low and high end of each axis). */
  box(a0: number, a1: number, y0: number, y1: number, b0: number, b1: number, k: Look, skip = '', top?: Look) {
    const has = (c: string) => !skip.includes(c);
    if (has('b')) this.quad([a0, y0, b0], [a1, y0, b0], [a1, y1, b0], [a0, y1, b0], [0, 0, -1], k);
    if (has('B')) this.quad([a1, y0, b1], [a0, y0, b1], [a0, y1, b1], [a1, y1, b1], [0, 0, 1], k);
    if (has('a')) this.quad([a0, y0, b1], [a0, y0, b0], [a0, y1, b0], [a0, y1, b1], [-1, 0, 0], k);
    if (has('A')) this.quad([a1, y0, b0], [a1, y0, b1], [a1, y1, b1], [a1, y1, b0], [1, 0, 0], k);
    if (has('Y')) this.quad([a0, y1, b0], [a1, y1, b0], [a1, y1, b1], [a0, y1, b1], [0, 1, 0], top ?? k);
    if (has('y')) this.quad([a0, y0, b0], [a1, y0, b0], [a1, y0, b1], [a0, y0, b1], [0, -1, 0], { ...k, ao: (k.ao ?? 1) * 0.55 });
  }

  /** A bar from p to q, `r` thick (half), four-sided. */
  bar(p: P3, q: P3, r: number, k: Look) {
    const d = [q[0] - p[0], q[1] - p[1], q[2] - p[2]], l = Math.hypot(d[0], d[1], d[2]) || 1, up = Math.abs(d[1]) > l * 0.95 ? [1, 0, 0] : [0, 1, 0];
    const cross = (u: number[], v: number[]) => [u[1] * v[2] - u[2] * v[1], u[2] * v[0] - u[0] * v[2], u[0] * v[1] - u[1] * v[0]];
    const s = cross(d, up), sl = Math.hypot(s[0], s[1], s[2]), S = s.map((v) => v / sl), t = cross(S, d), T = t.map((v) => v / l);
    const at = (o: P3, i: number, j: number): P3 => [o[0] + (S[0] * i + T[0] * j) * r, o[1] + (S[1] * i + T[1] * j) * r, o[2] + (S[2] * i + T[2] * j) * r];
    for (const [i0, j0, i1, j1] of [[-1, -1, 1, -1], [1, -1, 1, 1], [1, 1, -1, 1], [-1, 1, -1, -1]]) {
      const ni = (i0 + i1) / 2, nj = (j0 + j1) / 2;
      this.quad(at(p, i0, j0), at(p, i1, j1), at(q, i1, j1), at(q, i0, j0), [S[0] * ni + T[0] * nj, S[1] * ni + T[1] * nj, S[2] * ni + T[2] * nj], k);
    }
  }

  /** Any triangle. */
  tri(p0: P3, p1: P3, p2: P3, n: P3, k: Look, s = 0.25) {
    this.tint.setHex(k.c ?? 0xffffff);
    const e = this.pos.length / 3, q = k.ao ?? 1;
    for (const p of [p0, p1, p2]) this.vert(p, n, (p[0] + p[2]) * s, p[1] * s, k, q);
    this.face(e, e + 1, e + 2, n);
  }

  mesh(mat: THREE.Material, name: string, shadow = false): THREE.Mesh | null {
    const n = this.pos.length / 3;
    if (!n) return null;
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Int8Array(this.nor), 4, true));
    g.setAttribute('color', new THREE.BufferAttribute(new Uint8Array(this.col), 4, true));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('look', new THREE.BufferAttribute(new Uint8Array(this.mat), 4, true));
    g.setIndex(new THREE.BufferAttribute(n > 65535 ? new Uint32Array(this.idx) : new Uint16Array(this.idx), 1));
    g.computeBoundingSphere();
    this.pos = this.nor = this.col = this.uv = this.mat = this.idx = [];
    return place(new THREE.Mesh(g, mat), this.ox, this.oz, name, shadow);
  }
}

/** Puts something that never moves where it belongs. */
export function place<T extends THREE.Mesh>(m: T, x: number, z: number, name: string, shadow = false): T {
  m.name = name;
  m.position.set(x, 0, z);
  m.updateMatrix();
  m.matrixAutoUpdate = false;
  m.castShadow = shadow;
  m.receiveShadow = true;
  (m as unknown as { still: boolean }).still = true;
  return m;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** The shader of all that is built here. `cut`: pictures with holes (railings, fences, flags), seen from both sides. */
export function venueMaterial(cut: boolean) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.85, side: cut ? THREE.DoubleSide : THREE.FrontSide });
  m.name = cut ? 'venue-cut' : 'venue';
  const tint: N = varying(attribute('color', 'vec4') as N), look: N = varying(attribute('look', 'vec4') as N);
  const slot: N = look.w.mul(255).add(0.5).floor().toVar(), painted: N = slot.greaterThan(0.5).and(slot.lessThan(20));
  const pic: N = texture(tiles().array, uv()).depth(look.x.mul(255).add(0.5).floor() as N).toVar();
  const up: N = normalWorldGeometry.y;
  // Rain darkens and glosses what lies open to the sky; walls less, and in streaks.
  const wet: N = wetU.wet.mul(step(slot, float(0.5))).mul(mix(float(0.45), float(1), smoothstep(0.3, 0.9, up))).toVar();
  const team: N = select(painted, (textureLoad(teamTex, ivec2(int(slot.sub(1).max(0)), int(0))) as N).rgb, vec3(1));
  const base: N = tint.rgb.mul(tint.rgb).mul(pic.rgb).mul(team).toVar();
  const lit: N = floodMask(positionWorld);
  m.colorNode = vec4(base.mul(tint.a).mul(lit).mul(float(1).sub(wet.mul(0.5))), 1) as N;
  const g: N = look.y.mul(255 / 127).toVar(), always: N = step(1.002, g);
  m.emissiveNode = base.mul(select(always.greaterThan(0.5), g.sub(1).mul(mix(float(1.5), float(2.4), airU.night)), g.mul(airU.night).mul(2.2))) as N;
  m.roughnessNode = mix(look.z, look.z.min(0.2), wet) as N;
  if (cut) {
    // (Thin things thin out with distance instead of flickering.)
    m.maskNode = pic.a.greaterThan(mix(float(0.45), float(0.22), smoothstep(30, 160, positionWorld.distance(cameraPosition)))) as N;
  }
  return m;
}
