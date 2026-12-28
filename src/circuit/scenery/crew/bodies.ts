import { getFile } from '../../../util/files.ts';
import * as THREE from 'three/webgpu';
import { attribute, bool, dot, float, floor, Fn, fract, int, ivec2, mix, mod, normalLocal, normalMap, positionPrevious, positionWorld, screenCoordinate, select, smoothstep, texture, textureLoad, uv, varyingProperty, vec2, vec3, vec4 } from 'three/tsl';
import { SHADOW_LAYER } from '../../../render/layers';
import { floodMask } from '../flood';
import { FONT_LATIN } from '../tiles';
import { BONES, type Build } from './skeleton';

/**
 * Draws the people of the pits: public/crew.bin (scripts/people/bake-crew.ts), skinned on the GPU from a texture that
 * holds every person's 37 bones, colours and build. Three levels of detail and a shadow: four draw calls for everybody.
 * Folds of the cloth are two normal maps, hanging and bent: each part goes from one to the other as its joint bends.
 */
/** Parts not everyone has. */
export const WEAR = { helmet: 1, open: 2, goggles: 4, headset: 8, cap: 16, man: 32, woman: 64, hair: 128, bun: 256, beard: 512 } as const;
export interface Outfit { first: number; second: number; trim: number; skin: number; hair: number; wear: number; face: number; /** Which of the two cuts of overalls. */ cut: 1 | 2; /** Which tile of names. */ tile: number }

const ACROSS = 4, STRIDE = BONES * 3 + 6, LINES = 24;
export const PEOPLE = ACROSS * LINES;
const FLOATS = STRIDE * 4, TILES = 12;

interface Head { q: number; mq: number; faces: { n: number; step: number }; charts: Record<string, [number, number, number, number]>; pad: number; lods: { at: number; v: number; i: number }[]; pictures: { at: number; size: number }[] }
export interface Baked { geo: THREE.InstancedBufferGeometry[]; maps: THREE.Texture[]; head: Head; triangles: number[] }

async function parse(buf: ArrayBuffer): Promise<Baked> {
  const n = new DataView(buf).getUint32(0, true), head = JSON.parse(new TextDecoder().decode(new Uint8Array(buf, 4, n))) as Head, o = 4 + n;
  const geo = head.lods.map(({ at, v, i }) => {
    const g = new THREE.InstancedBufferGeometry(), a = o + at, add = (name: string, array: THREE.TypedArray, size: number) => g.setAttribute(name, new THREE.BufferAttribute(array, size, true));
    add('position', new Int16Array(buf, a, v * 4), 4);
    add('uv', new Uint16Array(buf, a + v * 32, v * 2), 2);
    // (A GPU may take no more than eight buffers of vertices: the rest go together, by kind of number.)
    const weave = (names: string[], from: number[], out: Uint8Array | Int8Array) => {
      const src = new Uint8Array(buf), to = new Uint8Array(out.buffer), k = names.length * 4;
      for (let q = 0; q < names.length; q++) for (let p = 0; p < v; p++) for (let c = 0; c < 4; c++) to[p * k + q * 4 + c] = src[a + v * from[q] + p * 4 + c];
      const both = new THREE.InterleavedBuffer(out, k);
      names.forEach((name, q) => g.setAttribute(name, new THREE.InterleavedBufferAttribute(both, 4, q * 4, true)));
    };
    weave(['normal', 'stocky', 'woman'], [8, 20, 24], new Int8Array(v * 12));
    weave(['bones', 'share', 'paint', 'extra'], [12, 16, 28, 36], new Uint8Array(v * 16));
    g.setIndex(new THREE.BufferAttribute(new Uint16Array(buf, a + v * 40, i), 1));
    return g;
  });
  const maps = await Promise.all(head.pictures.map(async ({ at, size }) => {
    const t = new THREE.Texture(await createImageBitmap(new Blob([new Uint8Array(buf, o + at, size)], { type: 'image/webp' }), { premultiplyAlpha: 'none', colorSpaceConversion: 'none' }));
    t.flipY = false;
    t.anisotropy = 4;
    t.needsUpdate = true;
    return t;
  }));
  return { geo, maps, head, triangles: head.lods.map((l) => l.i / 3) };
}
let loading: Promise<Baked | null> | null = null;
/** Fetched when the first race opens, and kept. */
export function loadCrew(): Promise<Baked | null> {
  loading ??= (async () => {
    for (let n = 0; ; n++) {
      try {
        const r = await getFile(`${import.meta.env.BASE_URL}crew.bin`);
        if (!r.ok) throw new Error(`crew.bin: ${r.status}`);
        return await parse(await r.arrayBuffer());
      } catch (e) {
        if (n >= 3) {
          console.warn('crew.bin could not be loaded: the pits stay empty', e);
          loading = null;
          return null;
        }
        await new Promise((res) => setTimeout(res, 700 * (n + 1)));
      }
    }
  })();
  return loading;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** The picture of names and numbers, a tile (back | chest) for each team: how much ink there is. */
class Names {
  readonly texture: THREE.CanvasTexture;
  private g: CanvasRenderingContext2D;
  private was: string[] = [];
  constructor() {
    const c = document.createElement('canvas');
    c.width = 512;
    c.height = 640;
    this.g = c.getContext('2d')!;
    this.g.fillStyle = '#000';
    this.g.fillRect(0, 0, 512, 640);
    this.texture = new THREE.CanvasTexture(c);
    this.texture.flipY = false;
    this.texture.anisotropy = 8;
  }
  set(i: number, brand: string, number: string) {
    const key = `${brand}/${number}`, g = this.g, x = (i % 2) * 256, y = Math.floor(i / 2) * 106;
    if (this.was[i] === key) return;
    this.was[i] = key;
    g.save();
    g.beginPath();
    g.rect(x, y, 256, 106);
    g.clip();
    g.fillStyle = '#000';
    g.fillRect(x, y, 256, 106);
    g.fillStyle = '#fff';
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    // The back: brand in a line, the number under it. The chest: the brand in two lines.
    const fit = (t: string, w: number, size: number, cx: number, cy: number) => { g.font = `700 ${size}px ${FONT_LATIN}`; const k = Math.min(1, w / g.measureText(t).width); g.font = `700 ${size * k}px ${FONT_LATIN}`; g.fillText(t, cx, cy); };
    fit(brand, 158, 38, x + 84, y + 21);
    if (number) fit(number, 120, 70, x + 84, y + 71);
    const [a, ...b] = brand.split(' ');
    fit(a, 72, 30, x + 212, b.length ? y + 38 : y + 53);
    if (b.length) fit(b.join(' '), 72, 30, x + 212, y + 68);
    g.restore();
    this.texture.needsUpdate = true;
  }
}

function material(tex: THREE.DataTexture, { maps, head }: Baked, names: THREE.Texture) {
  const vTint: N = varyingProperty('vec3', 'cTint'), vSecond: N = varyingProperty('vec3', 'cSecond'), vTrim: N = varyingProperty('vec3', 'cTrim');
  /** Cloth or helmet; a face; how bent here; roughness. */
  const vSort: N = varyingProperty('vec4', 'cSort'), vAt: N = varyingProperty('vec2', 'cAt'), vShare: N = varyingProperty('vec2', 'cShare'), vCut: N = varyingProperty('vec3', 'cCut');
  const pose = Fn((_: N, builder: N) => {
    const me: N = attribute('row', 'vec4'), slotAt: N = int(me.x.add(0.5)).toVar();
    const col: N = slotAt.mod(int(ACROSS)).mul(int(STRIDE)).toVar(), line: N = slotAt.div(int(ACROSS)).toVar();
    const T = (i: N): N => textureLoad(tex, ivec2(col.add(i), line)) as N, own = (i: number): N => (T(int(BONES * 3 + i)) as N).toVar();
    const e0 = own(0), e1 = own(1), e2 = own(2), e3 = own(3), e4 = own(4), e5 = own(5);
    const bones: N = attribute('bones', 'vec4').mul(255).add(0.5), share: N = attribute('share', 'vec4'), paint: N = attribute('paint', 'vec4'), extra: N = attribute('extra', 'vec4'), n0: N = attribute('normal', 'vec4');
    const p0: N = (attribute('position', 'vec3') as N).mul(32767 / head.q).add((attribute('stocky', 'vec4') as N).xyz.mul(e3.x.mul(127 / head.mq))).add((attribute('woman', 'vec4') as N).xyz.mul(e3.y.mul(127 / head.mq))).toVar();
    // Bones' rows, mixed by their shares.
    let r0: N = vec4(0), r1: N = vec4(0), r2: N = vec4(0);
    for (const c of ['x', 'y', 'z', 'w'] as const) {
      const b: N = int(bones[c]).mul(3).toVar(), w: N = share[c];
      r0 = r0.add(T(b).mul(w));
      r1 = r1.add(T(b.add(int(1))).mul(w));
      r2 = r2.add(T(b.add(int(2))).mul(w));
    }
    r0 = r0.toVar(); r1 = r1.toVar(); r2 = r2.toVar();
    const part: N = floor(extra.x.mul(255).add(0.5)).toVar(), has: N = part.lessThan(0.5).or(int(e2.y).shiftRight(int(part.sub(1).max(0))).bitAnd(int(1)).equal(int(1)));
    // (Parts he does not wear shrink to a point inside of him.)
    const p: N = vec4(select(has, p0, vec3(0, 1.2, 0)), 1).toVar(), q: N = vec3(dot(r0, p), dot(r1, p), dot(r2, p)).toVar(), m: N = vec3(dot(r0.xyz, n0.xyz), dot(r1.xyz, n0.xyz), dot(r2.xyz, n0.xyz)).toVar();
    const s: N = e0.w.sin().toVar(), c: N = e0.w.cos().toVar(), turn = (v: N) => vec3(v.x.mul(c).add(v.z.mul(s)), v.y, v.z.mul(c).sub(v.x.mul(s)));
    const place: N = turn(q).add(e0.xyz).toVar();
    normalLocal.assign(turn(m).normalize());
    // Colours.
    const slot: N = floor(paint.w.mul(255).add(0.5)).toVar(), face: N = slot.greaterThan(6.5), cloth: N = slot.sub(1).abs().lessThan(0.5), helmet: N = slot.sub(6).abs().lessThan(0.5);
    const rgb = (v: N) => vec3(floor(v.div(65536)), floor(mod(v.div(256), 256)), mod(v, 256)).div(255).pow(vec3(2.2));
    const base: N = select(face.or(slot.lessThan(0.5)), e1.w, select(slot.sub(3).abs().lessThan(0.5), e1.y, select(slot.sub(4).abs().lessThan(0.5), float(0xffffff), select(slot.sub(5).abs().lessThan(0.5), e2.x, e1.x)))).toVar();
    vTint.assign(rgb(base).mul(paint.xyz.pow(vec3(2.2))));
    vSecond.assign(select(face, rgb(e2.x), rgb(e1.y)));
    vTrim.assign(rgb(e1.z));
    const at: N = uv();
    vAt.assign(at.add(vec2(select(face, e2.z.mul(head.faces.step), float(0)), 0)));
    // How far the joint nearest to here is bent: elbow; hip above and knee below; waist and hips on the trunk.
    const right: N = p0.x.lessThan(0), arm: N = at.x.greaterThan(570 / 1024).and(at.y.lessThan(350 / 1024)), leg: N = at.y.greaterThan(344 / 1024), bent: N = select(arm, select(right, e4.y, e4.x), select(leg, mix(select(right, e4.w, e4.z), select(right, e5.y, e5.x), smoothstep(0.6, 0.74, p0.y)), mix(e5.x.max(e5.y), e5.z, smoothstep(0.92, 1.04, p0.y))));
    vSort.assign(vec4(select(cloth.or(helmet), 1, 0), select(face, 1, 0), select(cloth, bent, float(0)), extra.y));
    vCut.assign(vec3(e2.w, e3.w, select(cloth, 1, 0)));
    vShare.assign(me.yz);
    if (builder.needsPreviousData()) positionPrevious.assign(place);
    return place;
  });
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8 });
  m.name = 'pit-crew';
  m.positionNode = (pose as N)();
  const shade: N = texture(maps[0], vAt), hang: N = texture(maps[1], vAt), bend: N = texture(maps[2], vAt);
  const dress: N = vSort.x, face: N = vSort.y;
  // Two colours of cloth, a thin line of a third where they meet (the picture holds how far that is).
  const cut: N = select(vCut.x.greaterThan(1.5), shade.z, shade.y), two: N = smoothstep(0.46, 0.54, cut).mul(dress).toVar(), line: N = smoothstep(0.27, 0.35, cut).mul(dress).toVar();
  let ink: N = mix(mix(vTint, vTrim, line), vSecond, two);
  // Hair on a face: brows and stubble.
  ink = mix(ink, vSecond, hang.z.mul(face));
  // Names: across the back, and on the chest; of the overalls' own round chart.
  const [cx, cy, cw, ch] = head.charts.trunk, u: N = vAt.x.sub(cx).div(cw).mul(1 + 2 * head.pad).sub(head.pad), v: N = vAt.y.sub(cy).div(ch);
  const patch = (u0: number, u1: number, v0: number, v1: number, a0: number, a1: number) => {
    // (The chart runs from his right round the front to the left: letters read the right way from outside.)
    const x: N = u.sub(u0).div(u1 - u0), y: N = v.sub(v0).div(v1 - v0), inside: N = x.greaterThan(0).and(x.lessThan(1)).and(y.greaterThan(0)).and(y.lessThan(1)), tx: N = vCut.y.mod(2).mul(0.5), ty: N = floor(vCut.y.div(2)).mul(106 / 640);
    return (texture(names, vec2(tx.add(mix(float(a0), float(a1), x.clamp(0, 1)).div(512)), ty.add(y.clamp(0, 1).mul(0.96).add(0.02).mul(106 / 640)))) as N).x.mul(select(inside, vCut.z, float(0)));
  };
  const ground: N = dot(mix(vTint, vSecond, two) as N, vec3(0.3, 0.6, 0.1));
  const letters: N = patch(0.61, 0.89, 0.24, 0.55, 0, 168).max(patch(0.29, 0.4, 0.3, 0.42, 170, 254));
  ink = mix(ink, select(ground.greaterThan(0.3), vec3(0.012, 0.014, 0.02), vec3(0.86)), letters.mul(0.94));
  const lit: N = mix(float(1), shade.x.div(200 / 255), dress), skin: N = mix(vec3(lit), shade.xyz.div(200 / 255), face).pow(vec3(2.2));
  m.colorNode = vec4(ink.mul(skin).mul(floodMask(positionWorld)), 1);
  const flat: N = vec2(0.5), way: N = mix(flat, mix(hang.xy, bend.xy, vSort.z), vCut.z.max(face)), nx: N = way.x.mul(2).sub(1), ny: N = way.y.mul(2).sub(1);
  m.normalNode = normalMap(vec3(way, float(1).sub(nx.mul(nx)).sub(ny.mul(ny)).max(0.05).sqrt().mul(0.5).add(0.5)) as N);
  m.roughnessNode = vSort.w;
  // Levels of detail change over by a pattern of dots, as the city's people do.
  const noise: N = fract(float(52.9829189).mul(fract(dot(screenCoordinate.xy, vec2(0.06711056, 0.00583715)))));
  m.maskNode = bool(noise.greaterThanEqual(vShare.x).and(noise.lessThan(vShare.y)));
  return m;
}

export class Bodies {
  readonly root = new THREE.Group();
  /** Bone rows, one person after another across and down the texture. */
  private data = new Float32Array(FLOATS * PEOPLE);
  private tex = new THREE.DataTexture(this.data, ACROSS * STRIDE, LINES, THREE.RGBAFormat, THREE.FloatType);
  private rows: { a: THREE.InstancedBufferAttribute; mesh: THREE.Mesh; n: number }[] = [];
  private names = new Names();
  private mat: THREE.Material | null = null;
  private free: number[] = [];
  private gone = false;
  private dirty = false;
  triangles = [0, 0, 0];
  drawn = 0;

  constructor() {
    this.tex.needsUpdate = true;
    for (let i = PEOPLE - 1; i >= 0; i--) this.free.push(i);
    void loadCrew().then((b) => b && !this.gone && this.build(b));
  }
  get ready() { return this.mat !== null; }

  private build(b: Baked) {
    this.triangles = b.triangles;
    const mat = (this.mat = material(this.tex, b, this.names.texture));
    for (let level = 0; level < 4; level++) {
      const from = b.geo[Math.min(level, 2)], g = new THREE.InstancedBufferGeometry(), a = new THREE.InstancedBufferAttribute(new Float32Array(PEOPLE * 4), 4);
      for (const k in from.attributes) g.setAttribute(k, from.attributes[k]);
      g.setIndex(from.index);
      a.setUsage(THREE.DynamicDrawUsage);
      g.setAttribute('row', a);
      // (One that shows nothing, until somebody comes: the shaders are ready before the race.)
      g.instanceCount = 1;
      const mesh = new THREE.Mesh(g, mat);
      mesh.name = `pit-crew ${level}`;
      mesh.frustumCulled = false;
      mesh.castShadow = level === 3;
      mesh.receiveShadow = level < 3;
      if (level === 3) mesh.layers.set(SHADOW_LAYER);
      this.root.add(mesh);
      this.rows.push({ a, mesh, n: 0 });
    }
  }

  /** A row of the texture for somebody who comes into view (−1: all taken), and back. */
  take() { return this.free.pop() ?? -1; }
  give(row: number) { this.free.push(row); }
  name(tile: number, brand: string, number: string) { if (tile < TILES) this.names.set(tile, brand, number); }

  /** Where his bones go: `bones` of moves.ts writes them there. */
  get matrices() { return this.data; }
  offset(row: number) { return row * FLOATS; }
  dress(row: number, b: Build, o: Outfit) {
    const d = this.data, k = row * FLOATS + BONES * 12;
    d[k + 4] = o.first; d[k + 5] = o.second; d[k + 6] = o.trim; d[k + 7] = o.skin;
    d[k + 8] = o.hair; d[k + 9] = o.wear; d[k + 10] = o.face; d[k + 11] = o.cut;
    d[k + 12] = b.stocky; d[k + 13] = b.woman; d[k + 14] = 0; d[k + 15] = o.tile;
  }
  /** Joints, 0 straight to 1 well bent. */
  bend(row: number, elL: number, elR: number, knL: number, knR: number, hipL: number, hipR: number, waist: number) {
    const d = this.data, k = row * FLOATS + BONES * 12 + 16;
    d[k] = elL; d[k + 1] = elR; d[k + 2] = knL; d[k + 3] = knR; d[k + 4] = hipL; d[k + 5] = hipR; d[k + 6] = waist;
    this.dirty = true;
  }

  begin() { for (const r of this.rows) r.n = 0; this.drawn = 0; }
  /** Draws the one in `row` at (x, y, z) turned by yaw. `lod` 0..2, between two for both; `shadow` 0..1; `seen`: in the picture. */
  put(row: number, x: number, y: number, z: number, yaw: number, lod: number, shadow: number, seen: boolean) {
    if (!this.rows.length) return;
    const d = this.data, k = row * FLOATS + BONES * 12;
    if (d[k] !== x || d[k + 1] !== y || d[k + 2] !== z || d[k + 3] !== yaw) { d[k] = x; d[k + 1] = y; d[k + 2] = z; d[k + 3] = yaw; this.dirty = true; }
    if (seen) {
      const a = Math.floor(lod), f = lod - a;
      this.one(a, row, 0, f > 0 ? 1 - f : 1);
      if (f > 0) this.one(a + 1, row, 1 - f, 1);
      this.drawn++;
    }
    if (shadow > 0) this.one(3, row, 0, shadow);
  }
  private one(level: number, row: number, lo: number, hi: number) {
    const r = this.rows[level], o = r.n++ * 4, a = r.a.array as Float32Array;
    a[o] = row; a[o + 1] = lo; a[o + 2] = hi;
  }
  end() {
    if (this.dirty) this.tex.needsUpdate = true;
    this.dirty = false;
    for (const r of this.rows) {
      (r.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = r.n;
      r.mesh.visible = r.n > 0;
      if (!r.n) continue;
      r.a.clearUpdateRanges();
      r.a.addUpdateRange(0, r.n * 4);
      r.a.needsUpdate = true;
    }
  }
  dispose() {
    this.gone = true;
    this.tex.dispose();
    this.names.texture.dispose();
    this.mat?.dispose();
    for (const r of this.rows) r.mesh.geometry.dispose();
  }
}
