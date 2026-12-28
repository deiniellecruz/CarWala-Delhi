import * as THREE from 'three/webgpu';
import {
  abs, attribute, cameraPosition, cameraProjectionMatrix, cameraViewMatrix, cross, float, floor, fract, int, max, mix, normalize, positionGeometry, positionWorld, select, sin, smoothstep, step, time, texture, uniform, varying, vec2, vec3, vec4,
} from 'three/tsl';
import { airU } from '../../env/Air';
import { wetU } from '../../env/Wet';
import { CARD_H, CARD_W, CH, LOOKS, POSE, POSES, SHEET_H, TH, TREES, TREE_H, TREE_W } from './sheet';
import { floodMask } from './flood';
import { place } from './kit';
import type { Row } from './stands';
import { LAYER, tiles } from './tiles';

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/**
 * Spectators: a card each, turned to the camera, showing one of the pictures of sheet.ts. Who sits, claps, films, waves or
 * jumps is worked out in the vertex shader from the clock and the person's own number; nothing is sent per frame but
 * four numbers.
 */
export const crowdU = { /** How worked up everybody is, 0..1. */ cheer: uniform(0), /** Speed of what passes (the camera), 0..1. */ pass: uniform(0), rain: uniform(0), flash: uniform(0) };

const hash = (n: N): N => fract(sin(n.mul(91.345)).mul(47453.545));

export function crowdMaterial(sheet: THREE.Texture) {
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  m.name = 'spectators';
  const at: N = attribute('at', 'vec4'), who: N = attribute('who', 'vec4');
  const seed: N = at.w, look: N = floor(who.x.mul(255).add(0.5)), shade: N = who.y, open: N = who.z, size: N = who.w.mul(0.25).add(0.86);
  const base: N = vec3(at.xyz).toVar(), world: N = base.add(vec3(MESH.x, 0, MESH.z)).toVar();
  // The nearer the car goes by, the more get up; each has their own mark for that.
  const near: N = float(1).sub(smoothstep(18, 120, world.distance(cameraPosition))).mul(crowdU.pass);
  const up: N = max(crowdU.cheer, near.mul(0.75)).toVar();
  const mood: N = hash(seed.mul(7.13).add(1.7)), stands: N = step(mood, up.mul(0.9).add(0.05)).toVar();
  // Every few seconds somebody does something else.
  const slot: N = floor(time.mul(0.3).add(seed.mul(17))), now: N = hash(seed.add(slot.mul(0.071))).toVar();
  const beat: N = step(0.5, fract(time.mul(mix(float(1.1), float(2.1), hash(seed.mul(3.1)))).add(seed.mul(9)))).toVar();
  const seated: N = select(now.lessThan(0.1), beat.mul(POSE.clap), select(now.greaterThan(0.93), float(POSE.film), float(POSE.sit)));
  const risen: N = select(now.lessThan(float(0.3).sub(up.mul(0.2))), float(POSE.stand), select(now.lessThan(0.55), beat.add(POSE.waveA), select(now.greaterThan(0.92), float(POSE.stand), beat.add(POSE.cheerA))));
  // In the rain, on the open stands: umbrellas and ponchos.
  const under: N = open.mul(step(hash(seed.mul(5.7)), crowdU.rain.mul(1.15).sub(0.1))), covered: N = select(hash(seed.mul(2.9)).lessThan(0.55), float(POSE.umbrella), float(POSE.poncho));
  const pose: N = select(under.greaterThan(0.5), covered, select(stands.greaterThan(0.5), risen, seated)).toVar();
  const hop: N = stands.mul(float(1).sub(under)).mul(step(0.55, now)).mul(up).mul(abs(sin(time.mul(7).add(seed.mul(40)))).mul(0.12));
  const g: N = positionGeometry;
  const toward: N = vec3(cameraPosition.x.sub(world.x), 0, cameraPosition.z.sub(world.z)).toVar(), face: N = normalize(toward), right: N = normalize(cross(vec3(0, 1, 0), face));
  // (Beyond 250 m they are drawn a little bigger: single pixels would come and go.)
  const grow: N = float(1).add(smoothstep(160, 500, world.distance(cameraPosition)).mul(0.22));
  m.positionNode = base.add(right.mul(g.x.mul(CARD_W).mul(size).mul(grow))).add(vec3(0, g.y.mul(CARD_H).mul(size).mul(grow).add(hop), 0)) as N;
  const mirror: N = select(hash(seed.mul(1.9)).lessThan(0.5), float(1), float(-1));
  const vUv: N = varying(vec2(look.add(0.5).add(g.x.mul(mirror).mul(0.96)).div(LOOKS), v0(pose.add(0.012).add(g.y.mul(0.976)).mul(CH)))), vAt: N = varying(g.xy);
  const tint: N = varying(mix(vec3(1), vec3(hash(seed.mul(11.1)), hash(seed.mul(12.3)), hash(seed.mul(13.7))).mul(0.75).add(0.55), 0.3).mul(mix(float(0.74), float(1.14), hash(seed.mul(8.3)))).mul(shade)) as N;
  const spark: N = varying(step(0.9985, hash(seed.add(floor(time.mul(5).add(seed.mul(3))).mul(0.0137)))).mul(crowdU.flash)) as N;
  const pic: N = texture(sheet, vUv).toVar(), far: N = positionWorld.distance(cameraPosition);
  // The picture's edges are mixed with nothing: divided out again.
  const full: N = pic.rgb.div(max(pic.a, 0.05)).toVar(), pale: N = varying(hash(seed.mul(4.7)).mul(0.5).add(0.12)) as N;
  // (Washed and dusty: no crowd is as bright as its dye.)
  const colour: N = mix(full, vec3(full.dot(vec3(0.3, 0.55, 0.15))), pale).mul(mix(float(1), float(0.5), airU.night));
  const dot2: N = vAt.sub(vec2(0, 0.68) as N).mul(vec2(CARD_W, CARD_H) as N).length();
  m.colorNode = vec4(colour.mul(tint).mul(floodMask(positionWorld)).mul(float(1).sub(wetU.wet.mul((varying(open) as N)).mul(0.25))), 1) as N;
  m.emissiveNode = vec3(0.9, 0.95, 1).mul(smoothstep(0.34, 0, dot2).pow(2).mul(26).mul(spark)) as N;
  m.maskNode = max(pic.a, spark.mul(step(dot2, 0.3))).greaterThan(mix(float(0.5), float(0.24), smoothstep(40, 260, far))) as N;
  // Lit as round things are: half towards the camera, half from above.
  m.normalNode = cameraViewMatrix.mul(vec4(normalize((varying(face) as N).mul(0.7).add(vec3(0, 0.6, 0))) as N, 0)).xyz as N;
  return m;
}
/** Up from the sheet's lower edge, in pixels, to v (a render target's first row is its top). */
const v0 = (px: N): N => float(1).sub(px.div(SHEET_H));
/** Where all the card meshes stand (their numbers are from here). */
export const MESH = { x: 0, z: 11000 };

function card() {
  const g = new THREE.InstancedBufferGeometry();
  g.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-0.5, 0, 0, 0.5, 0, 0, 0.5, 1, 0, -0.5, 1, 0]), 3));
  g.setAttribute('normal', new THREE.BufferAttribute(new Float32Array([0, 0, 1, 0, 0, 1, 0, 0, 1, 0, 0, 1]), 3));
  g.setIndex([0, 1, 2, 0, 2, 3]);
  return g;
}

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}

export interface Block { mesh: THREE.Mesh; full: number; x: number; z: number; r: number }
/** Fills rows with people, `split` pieces along, in no order, so that drawing fewer of them thins the block evenly. */
export async function fillRows(rows: Row[], mat: THREE.Material, name: string, split: number, rest: () => Promise<void> | void): Promise<Block[]> {
  const r = rng(name.length * 977 + rows.length), cells: number[][] = Array.from({ length: split }, () => []), most = Math.max(...rows.map((q) => q.a1));
  for (const q of rows) for (let a = q.a0 + r() * q.gap; a < q.a1; a += q.gap) {
    // Friends sit together, and there are gaps.
    if (r() > q.fill * (0.85 + 0.25 * Math.sin(a * 0.35 + q.b * 1.7 + q.f.y * 9))) continue;
    const s = a + (r() - 0.5) * 0.12, b = q.b + (r() - 0.5) * 0.1;
    cells[Math.min(split - 1, Math.floor((a / most) * split))].push(q.f.x + s * q.f.ax + b * q.f.bx - MESH.x, q.f.y + q.y, q.f.z + s * q.f.az + b * q.f.bz - MESH.z, r(), Math.floor(r() * LOOKS), q.shade, +q.open, r());
  }
  const out: Block[] = [];
  for (const [k, c] of cells.entries()) {
    if (!c.length) continue;
    await rest();
    const n = c.length / 8, order = Array.from({ length: n }, (_, i) => i);
    for (let i = n - 1; i > 0; i--) { const o = Math.floor(r() * (i + 1)); [order[i], order[o]] = [order[o], order[i]]; }
    const at = new Float32Array(n * 4), who = new Uint8Array(n * 4), box = new THREE.Box3(), v = new THREE.Vector3();
    order.forEach((i, o) => {
      at.set([c[i * 8], c[i * 8 + 1], c[i * 8 + 2], c[i * 8 + 3]], o * 4);
      who.set([c[i * 8 + 4], Math.round(c[i * 8 + 5] * 255), c[i * 8 + 6] * 255, Math.round(c[i * 8 + 7] * 255)], o * 4);
      box.expandByPoint(v.set(c[i * 8], c[i * 8 + 1] + 1, c[i * 8 + 2]));
    });
    const g = card();
    g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
    g.setAttribute('who', new THREE.InstancedBufferAttribute(who, 4, true));
    g.instanceCount = n;
    const ball = (g.boundingSphere = box.getBoundingSphere(new THREE.Sphere()));
    ball.radius += 1.5;
    const mesh = place(new THREE.Mesh(g, mat), MESH.x, MESH.z, `crowd-${name}-${k}`);
    mesh.receiveShadow = false;
    (mesh as unknown as { still: boolean }).still = false;
    out.push({ mesh, full: n, x: ball.center.x + MESH.x, z: ball.center.z + MESH.z, r: ball.radius });
  }
  return out;
}

/** Flags: [x, y, z (world), width, kind, held 0/1] each; kind 0 the tricolour, 1 cheques, 2 yellow, 3 green, 4.. plain. Those held swing with the arm. */
export function flagMesh(list: number[]): THREE.Mesh {
  const n = list.length / 6, plane = new THREE.PlaneGeometry(1, 1, 7, 1), g = new THREE.InstancedBufferGeometry(), at = new Float32Array(n * 4), who = new Float32Array(n * 4), r = rng(n + 9), box = new THREE.Box3(), v = new THREE.Vector3();
  for (const k of ['position', 'normal', 'uv']) g.setAttribute(k, plane.getAttribute(k));
  g.setIndex(plane.index);
  for (let i = 0; i < n; i++) {
    const o = i * 6;
    at.set([list[o] - MESH.x, list[o + 1], list[o + 2] - MESH.z, list[o + 3]], i * 4);
    who.set([list[o + 4] % 4, Math.floor(list[o + 4] / 4), list[o + 5], r()], i * 4);
    box.expandByPoint(v.set(at[i * 4], at[i * 4 + 1], at[i * 4 + 2]));
  }
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
  g.setAttribute('who', new THREE.InstancedBufferAttribute(who, 4));
  g.instanceCount = n;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  g.boundingSphere.radius += 5;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.8, side: THREE.DoubleSide }), a: N = attribute('at', 'vec4'), w: N = attribute('who', 'vec4'), u: N = positionGeometry.x.add(0.5), h: N = positionGeometry.y;
  m.name = 'circuit-flags';
  const face: N = normalize(vec3(cameraPosition.x.sub(a.x.add(MESH.x)), 0, cameraPosition.z.sub(a.z.add(MESH.z)))), right: N = normalize(cross(vec3(0, 1, 0), face)), held: N = w.z;
  const beat: N = sin(time.mul(mix(float(2.2), float(5), crowdU.cheer)).add(w.w.mul(40))), along: N = normalize(mix(vec3(0.82, 0, 0.57), right.mul(select(beat.greaterThan(0), float(1), float(-1))).mul(0.9).add(vec3(0, 0.25, 0)), held));
  const wave: N = sin(time.mul(6.5).add(w.w.mul(20)).sub(u.mul(7))).mul(u).mul(0.13);
  m.positionNode = a.xyz.add(right.mul(beat).mul(held).mul(0.45)).add(along.mul(u).mul(a.w)).add(vec3(0, h.mul(a.w).mul(0.66).add(wave.mul(0.5).mul(a.w)).sub(u.mul(u).mul(0.12).mul(a.w)), 0)).add(vec3(-0.57, 0, 0.82).mul(wave).mul(a.w)) as N;
  const spot: N = varying(vec2(w.x.add(0.02).add(u.mul(0.96)).div(4), float(0.75).sub(w.y.mul(0.25)).add(h.add(0.5).mul(0.24)).add(0.005)));
  m.colorNode = vec4((texture(tiles().array, spot).depth(int(LAYER.cloth)) as N).rgb.mul(floodMask(positionWorld)).mul((varying(wave) as N).mul(1.6).add(0.92)), 1) as N;
  m.normalNode = cameraViewMatrix.mul(vec4(normalize((varying(face) as N).add(vec3(0, 0.5, 0))) as N, 0)).xyz as N;
  const mesh = place(new THREE.Mesh(g, m), MESH.x, MESH.z, 'circuit-flags');
  mesh.receiveShadow = false;
  return mesh;
}

/** Glare round the floodlights at night: [x, y, z (world), size] each. */
export function glareMesh(list: number[]): THREE.Mesh {
  const n = list.length / 4, g = card(), at = new Float32Array(n * 4), box = new THREE.Box3(), v = new THREE.Vector3();
  for (let i = 0; i < n; i++) {
    at.set([list[i * 4] - MESH.x, list[i * 4 + 1], list[i * 4 + 2] - MESH.z, list[i * 4 + 3]], i * 4);
    box.expandByPoint(v.set(at[i * 4], at[i * 4 + 1], at[i * 4 + 2]));
  }
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
  g.instanceCount = n;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  g.boundingSphere.radius += 8;
  const m = new THREE.MeshBasicNodeMaterial({ transparent: true, depthWrite: false, blending: THREE.AdditiveBlending, fog: false }), a: N = attribute('at', 'vec4'), p: N = positionGeometry;
  m.name = 'circuit-glare';
  const view: N = cameraViewMatrix.mul(vec4(a.xyz.add(vec3(MESH.x, 0, MESH.z)), 1)).toVar(), size: N = a.w.mul(wetU.rain.mul(0.8).add(1));
  // (Towards the camera a little, clear of the lamp itself.)
  m.vertexNode = cameraProjectionMatrix.mul(vec4(view.xyz.mul(float(1).sub(float(1.5).div(max(view.xyz.length(), 3)))).add(vec3(p.x.mul(size), p.y.sub(0.5).mul(size), 0)), 1)) as N;
  const q: N = varying(vec2(p.x, p.y.sub(0.5))) as N, d: N = q.length().mul(2), dim: N = varying(view.z.div(700).exp()) as N;
  const glow: N = smoothstep(1, 0, d).pow(3).mul(0.5).add(smoothstep(0.16, 0.05, d).mul(2.4));
  m.colorNode = vec4(vec3(1, 0.96, 0.86).mul(glow).mul(dim).mul(airU.night), 1) as N;
  const mesh = place(new THREE.Mesh(g, m), MESH.x, MESH.z, 'circuit-glare');
  mesh.receiveShadow = false;
  mesh.renderOrder = 8;
  return mesh;
}

/** Trees as cards: [x, y, z, height] in world metres. */
export function treeMesh(list: number[], sheet: THREE.Texture, name: string): THREE.Mesh {
  const mat = treeMaterial(sheet), n = list.length / 4, at = new Float32Array(n * 4), g = card(), r = rng(n + 5), box = new THREE.Box3(), v = new THREE.Vector3(), who = new Uint8Array(n * 4);
  for (let i = 0; i < n; i++) {
    at.set([list[i * 4] - MESH.x, list[i * 4 + 1], list[i * 4 + 2] - MESH.z, list[i * 4 + 3]], i * 4);
    who.set([Math.floor(r() * TREES), r() * 255, r() * 255, r() * 255], i * 4);
    box.expandByPoint(v.set(at[i * 4], at[i * 4 + 1] + 4, at[i * 4 + 2]));
  }
  g.setAttribute('at', new THREE.InstancedBufferAttribute(at, 4));
  g.setAttribute('who', new THREE.InstancedBufferAttribute(who, 4, true));
  g.instanceCount = n;
  g.boundingSphere = box.getBoundingSphere(new THREE.Sphere());
  g.boundingSphere.radius += 10;
  const mesh = place(new THREE.Mesh(g, mat), MESH.x, MESH.z, name);
  mesh.receiveShadow = false;
  return mesh;
}
const treeMats = new WeakMap<THREE.Texture, THREE.Material>();
function treeMaterial(sheet: THREE.Texture) {
  const had = treeMats.get(sheet);
  if (had) return had;
  const m = new THREE.MeshStandardNodeMaterial({ roughness: 1 });
  m.name = 'circuit-trees';
  const at: N = attribute('at', 'vec4'), who: N = attribute('who', 'vec4'), g: N = positionGeometry, h: N = at.w;
  const world: N = at.xyz.add(vec3(MESH.x, 0, MESH.z)), face: N = normalize(vec3(cameraPosition.x.sub(world.x), 0, cameraPosition.z.sub(world.z))), right: N = normalize(cross(vec3(0, 1, 0), face));
  const sway: N = sin(time.mul(0.9).add(who.y.mul(30))).mul(g.y.mul(g.y)).mul(0.012);
  m.positionNode = at.xyz.add(right.mul(g.x.add(sway).mul(h).mul(TREE_W / TREE_H))).add(vec3(0, g.y.mul(h).sub(0.15), 0)) as N;
  const mirror: N = select(who.z.lessThan(0.5), float(1), float(-1));
  const vUv: N = varying(vec2(floor(who.x.mul(255).add(0.5)).add(0.5).add(g.x.mul(mirror).mul(0.985)).div(TREES), v0(float(POSES * CH).add(g.y.mul(0.985).mul(TH)))));
  const tint: N = varying(vec3(0.82, 0.86, 0.74).mul(mix(float(0.72), float(1.12), who.w)).mul(mix(vec3(1), vec3(1.16, 1.02, 0.78), who.y)));
  const pic: N = texture(sheet, vUv).toVar();
  m.colorNode = vec4(pic.rgb.div(max(pic.a, 0.05)).mul(tint).mul(floodMask(positionWorld)), 1) as N;
  m.maskNode = pic.a.greaterThan(mix(float(0.45), float(0.25), smoothstep(60, 400, positionWorld.distance(cameraPosition)))) as N;
  const side: N = varying(right.mul(g.x.mul(1.3)).add(face.mul(0.45)).add(vec3(0, g.y.mul(1.1).add(0.1), 0)));
  m.normalNode = cameraViewMatrix.mul(vec4(normalize(side) as N, 0)).xyz as N;
  treeMats.set(sheet, m);
  return m;
}
