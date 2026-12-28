import * as THREE from 'three/webgpu';
import { attribute, cameraPosition, float, floor, int, ivec2, mix, positionWorld, smoothstep, texture, textureLoad, uv, varying, vec3, vec4 } from 'three/tsl';
import { airU } from '../../env/Air';
import { FONT_LATIN } from './tiles';
import { floodMask } from './flood';
import { place, toWorld, type Frame } from './kit';

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** Faces that change: lamps (start lights, flag panels) and screens. Two small meshes, each with one picture. */
export class Faces {
  pos: number[] = [];
  nor: number[] = [];
  uv: number[] = [];
  id: number[] = [];
  idx: number[] = [];
  constructor(readonly ox: number, readonly oz: number) {}
  /** A rectangle at (a, y, b) of a frame, `w` along a, facing -b (or +b: `back`). */
  add(f: Frame, a: number, y: number, b: number, w: number, h: number, uvs: readonly [number, number, number, number], id: number, back = false, tilt = 0) {
    const e = this.pos.length / 3, [u0, v0, u1, v1] = uvs;
    // Seen from the front, u runs from its reader's left to right.
    const flip = (f.ax * f.bz - f.az * f.bx > 0) !== back;
    for (const [i, j] of [[0, 0], [1, 0], [1, 1], [0, 1]]) {
      const [x, z] = toWorld(f, a + i * w, b + (back ? -1 : 1) * (1 - j) * tilt);
      this.pos.push(x - this.ox, f.y + y + j * h, z - this.oz);
      const s = back ? 1 : -1;
      this.nor.push(f.bx * s, 0, f.bz * s);
      const u = flip ? 1 - i : i;
      this.uv.push(u0 + (u1 - u0) * u, v0 + (v1 - v0) * j);
      this.id.push(id);
    }
    if (flip) this.idx.push(e, e + 2, e + 1, e, e + 3, e + 2);
    else this.idx.push(e, e + 1, e + 2, e, e + 2, e + 3);
  }
  mesh(mat: THREE.Material, name: string) {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.BufferAttribute(new Float32Array(this.pos), 3));
    g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array(this.nor), 3));
    g.setAttribute('uv', new THREE.BufferAttribute(new Float32Array(this.uv), 2));
    g.setAttribute('lamp', new THREE.BufferAttribute(new Float32Array(this.id), 1));
    g.setIndex(this.idx);
    g.computeBoundingSphere();
    const m = place(new THREE.Mesh(g, mat), this.ox, this.oz, name);
    m.receiveShadow = false;
    return m;
  }
}

export const LAMPS = 64;
/** Colour of each lamp, linear, as bright as it shines. */
export class Lamps {
  private data = new Float32Array(LAMPS * 4);
  private tex = new THREE.DataTexture(this.data, LAMPS, 1, THREE.RGBAFormat, THREE.FloatType);
  readonly mat: THREE.MeshStandardNodeMaterial;
  constructor() {
    this.tex.needsUpdate = true;
    const m = (this.mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.4 })), id: N = varying(attribute('lamp', 'float') as N);
    m.name = 'circuit-lamps';
    const c: N = (textureLoad(this.tex, ivec2(int(id.add(0.5)), int(0))) as N).toVar(), q: N = uv();
    // Panels are a grid of LEDs, start lights one round lens: `a` says which (0 or 1).
    const cell: N = q.mul(14).fract().sub(0.5).length(), led: N = smoothstep(0.46, 0.3, cell), lens: N = smoothstep(0.5, 0.44, q.sub(0.5).length());
    const round: N = id.lessThan(7.5).select(float(1), float(0)), near: N = smoothstep(60, 25, positionWorld.distance(cameraPosition));
    const shape: N = mix(mix(float(0.62), led, near), lens, round);
    m.colorNode = vec4(vec3(mix(float(0.018), float(0.045), shape)), 1) as N;
    m.emissiveNode = c.rgb.mul(shape).mul(mix(float(1), float(0.75), airU.night)) as N;
  }
  set(i: number, r: number, g: number, b: number) {
    const d = this.data, o = i * 4;
    if (d[o] === r && d[o + 1] === g && d[o + 2] === b) return;
    d[o] = r;
    d[o + 1] = g;
    d[o + 2] = b;
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.tex.dispose();
    this.mat.dispose();
  }
}

/** Where things are on the screens' picture (1024 x 1024): the timing list on top, the ten name boards below. */
const LIST: [number, number, number, number] = [0, 0.5, 1, 1];
export const listUv = LIST;
export const doorUv = (i: number): [number, number, number, number] => { const c = i % 2, r = Math.floor(i / 2), h = 100 / 1024; return [c * 0.5 + 0.002, 0.5 - (r + 1) * h + 0.002, c * 0.5 + 0.498, 0.5 - r * h - 0.002]; };

export interface TeamInfo { colour: number; name: string; number: number }
/** One picture for all screens and name boards; painted again only when something on it changed. */
export class Screens {
  private c = document.createElement('canvas');
  private g: CanvasRenderingContext2D;
  readonly tex: THREE.CanvasTexture;
  readonly mat: THREE.MeshStandardNodeMaterial;
  private shown = '';
  constructor() {
    this.c.width = this.c.height = 1024;
    // (Kept in ordinary memory: handing a picture painted by the graphics chip to WebGPU holds up the page for much longer.)
    this.g = this.c.getContext('2d', { willReadFrequently: true })!;
    this.tex = new THREE.CanvasTexture(this.c);
    this.tex.colorSpace = THREE.SRGBColorSpace;
    this.tex.anisotropy = 4;
    const m = (this.mat = new THREE.MeshStandardNodeMaterial({ roughness: 0.3 }));
    m.name = 'circuit-screens';
    const pic: N = texture(this.tex, uv()), id: N = varying(attribute('lamp', 'float') as N), lit: N = floor(id.add(0.5)).lessThan(0.5).select(float(1), float(0));
    m.colorNode = vec4(pic.rgb.mul(mix(float(0.7), float(0.12), lit)).mul(floodMask(positionWorld)), 1) as N;
    m.emissiveNode = pic.rgb.mul(mix(airU.night.mul(0.75), mix(float(0.95), float(1.3), airU.night), lit)) as N;
    this.board([]);
    for (let i = 0; i < 10; i++) this.door(i, null);
  }
  /** Lines for the big screens: the title first, then up to ten rows, columns split by tabs, a colour (#rrggbb) in front. */
  board(rows: readonly string[]) {
    const key = rows.join('\n');
    if (key === this.shown && key) return;
    this.shown = key;
    const g = this.g, title = rows[0] ?? 'BUDDH INTERNATIONAL CIRCUIT';
    g.fillStyle = '#0a0d12';
    g.fillRect(0, 0, 1024, 512);
    g.fillStyle = '#b01a28';
    g.fillRect(0, 0, 1024, 62);
    g.fillStyle = '#ffffff';
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    g.font = `800 46px ${FONT_LATIN}`;
    g.fillText(title, 24, 33, 976);
    if (rows.length < 2) {
      g.textAlign = 'center';
      g.font = `800 120px ${FONT_LATIN}`;
      g.fillText('GREATER NOIDA', 512, 230, 960);
      g.font = "700 74px 'Noto Sans Devanagari', 'Noto Sans Devanagari Sign', sans-serif";
      g.fillStyle = '#ffb15c';
      g.fillText('बुद्ध इंटरनेशनल सर्किट', 512, 380, 960);
    } else {
      for (let i = 1; i < Math.min(11, rows.length); i++) {
        const y = 62 + (i - 1) * 45, [colour, ...cols] = rows[i].split('\t');
        g.fillStyle = i % 2 ? '#141922' : '#0d1118';
        g.fillRect(0, y, 1024, 45);
        g.fillStyle = /^#[0-9a-f]{6}$/i.test(colour) ? colour : '#8a929c';
        g.fillRect(78, y + 7, 12, 31);
        g.fillStyle = '#f4f6f8';
        g.font = `800 38px ${FONT_LATIN}`;
        g.textAlign = 'right';
        g.fillText(cols[0] ?? '', 62, y + 25);
        g.textAlign = 'left';
        g.fillText(cols[1] ?? '', 112, y + 25, 520);
        g.textAlign = 'right';
        g.fillText(cols[2] ?? '', 1000, y + 25, 330);
      }
    }
    this.tex.needsUpdate = true;
  }
  door(i: number, t: TeamInfo | null) {
    const g = this.g, x = (i % 2) * 512, y = 512 + Math.floor(i / 2) * 100;
    g.fillStyle = '#2b6cb4';
    g.fillRect(x, y, 512, 100);
    g.fillStyle = t ? `#${t.colour.toString(16).padStart(6, '0')}` : '#e8ebee';
    g.fillRect(x, y, 104, 100);
    const l = t ? new THREE.Color(t.colour).getHSL({ h: 0, s: 0, l: 0 }).l : 1;
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    g.fillStyle = l > 0.55 ? '#14181e' : '#ffffff';
    g.font = `800 74px ${FONT_LATIN}`;
    g.fillText(String(t ? t.number : i + 1), x + 52, y + 54, 92);
    g.fillStyle = '#ffffff';
    g.textAlign = 'left';
    g.font = `800 66px ${FONT_LATIN}`;
    g.fillText((t?.name ?? 'BUDDH CIRCUIT').toUpperCase(), x + 126, y + 54, 372);
    this.tex.needsUpdate = true;
  }
  dispose() {
    this.tex.dispose();
    this.mat.dispose();
  }
}

