import * as THREE from 'three/webgpu';
import type { TrackWeather } from '../../race/types';
import { pacer } from '../pace';
import { upload } from '../upload';
import type { Track } from '../Track';
import { crowdMaterial, crowdU, fillRows, flagMesh, glareMesh, treeMesh, type Block } from './crowd';
import { Crews, TEAMS, type Act, type FlagKind, type Size } from './crew';
import { fillFlood } from './flood';
import { Build, frame, setTeam, toWorld, venueMaterial, type Frame } from './kit';
import { far, near, ponds, trees } from './land';
import { SHADOW_LAYER } from '../../render/layers';
import { doorUv, Faces, Lamps, Screens } from './live';
import { paddock, pitBuilding } from './pits';
import { bank, canopyStand, mainStand, openStand, type Row, type Stand } from './stands';
import { bringPictures } from './pictures';
import { board, dropTiles, holdTiles, LAYER } from './tiles';
import { across, bigScreen, bridge, cameraTower, masts, posts, startGantry } from './trackside';

export interface Scenery {
  update(dt: number, camera: THREE.Camera, w: TrackWeather, night: number): void;
  /** 0..5 pairs of red lamps, −1 all out: go. */
  startLights(on: number): void;
  /** The marshals and light panels nearest `s`; 'chequered' is waved at the line. */
  flag(s: number, kind: FlagKind): void;
  /** 'ready' when the car is on its way in, 'work' with the whole stop's length once it stands, 'go' as it leaves, 'none' back inside. */
  crew(box: number, act: Act, seconds: number): void;
  cheer(amount: number): void;
  /** Wheels that are off the car in the box now: bits FL 1, FR 2, RL 4, RR 8. */
  crewWheel(box: number): number;
  /** 0..1: how far it is jacked up (1: 0.11 m). */
  crewLift(box: number): number;
  /** Tyres the crew brings: 0 soft, 1 medium, 2 hard, 3 inter, 4 wet. */
  tyre(box: number, kind: number): void;
  /** Whose garage it is. `size`: the car's wheels, for the crew's places. */
  team(box: number, colour: number, number: number, name: string, bike: boolean, size?: Partial<Size>): void;
  /** Big screens: a title, then up to ten lines '#rrggbb\tposition\tname\tgap'. */
  board(rows: readonly string[]): void;
  dispose(): void;
  readonly stats: { triangles: number; people: number; ms: number };
}

type XZ = readonly [number, number];
/**
 * Stands apart from the main one: front corners, a back corner (local), kind, name, rows. `m`: metres moved along its depth
 * from where the aerial photo has it, the least that puts all of it outside the barriers.
 */
const STANDS: { k: 'canopy' | 'open'; name: string; a: XZ; b: XZ; c: XZ; n?: number; m: number }[] = [
  { k: 'canopy', name: 't1', a: [129, 274], b: [166, 383], c: [189, 377], n: 20, m: 28 },
  { k: 'open', name: 't3', a: [-126, 648], b: [-160, 517], c: [-176, 521], n: 17, m: 23 },
  { k: 'open', name: 't3b', a: [-108, 687], b: [-121, 653], c: [-139, 657], n: 17, m: 27 },
  { k: 'open', name: 't4', a: [-404, -368], b: [-455, -560], c: [-474, -555], n: 19, m: 55 },
  { k: 'open', name: 't4b', a: [-414, -643], b: [-307, -576], c: [-295, -590], n: 17, m: 38 },
  { k: 'open', name: 't4c', a: [-429, -660], b: [-477, -648], c: [-481, -665], n: 15, m: 0 },
  { k: 'canopy', name: 'b1', a: [474, -936], b: [486, -896], c: [506, -903], m: 5 },
  { k: 'canopy', name: 'b2', a: [448, -974], b: [467, -939], c: [487, -952], m: 3 },
  { k: 'canopy', name: 'b3', a: [412, -1000], b: [439, -973], c: [454, -989], m: 5 },
  { k: 'canopy', name: 'b4', a: [371, -1019], b: [403, -1004], c: [414, -1023], m: 6 },
  { k: 'canopy', name: 'b5', a: [328, -1026], b: [359, -1021], c: [369, -1043], m: 8 },
  { k: 'canopy', name: 'b6', a: [283, -1021], b: [322, -1030], c: [319, -1055], m: 5 },
  { k: 'open', name: 't8', a: [339, -289], b: [327, -186], c: [345, -185], n: 17, m: 30 },
  { k: 'open', name: 't15', a: [327, -186], b: [320, -136], c: [337, -132], n: 16, m: 29 },
  { k: 'open', name: 't14', a: [111, -391], b: [132, -579], c: [115, -581], n: 17, m: 11 },
  // (Turned by 8 degrees: as it stands in the photo it would be in the run-off, which is wider here.)
  { k: 'open', name: 't16', a: [10.5, -239.8], b: [95.1, -153.3], c: [83, -141.4], n: 19, m: 0 },
];
const BANKS: [string, 1 | -1, number, number, number][] = [['west', 1, 900, 1180, 4.5], ['t5', 1, 2080, 2320, 5], ['t9', 1, 2960, 3130, 4.5], ['t13', 1, 3630, 3780, 4.5]];
const BRIDGES = [323, 1593, 2152, 3039, 3677, 4090];
/** The lap in pieces that are drawn or left out as one. */
const PARTS = 6;

/** Lamps over the pit boxes, from this one on. */
const BOX_LAMP = 32;

export async function buildScenery(ctx: { track: Track; root: THREE.Group; renderer: THREE.WebGPURenderer; ground: (x: number, z: number) => number; /** On their way already (see Circuit.open). */ pictures?: Promise<THREE.Texture | null>; /** Makes way for a frame now and then (pace.ts). */ rest?: () => Promise<void> | void }): Promise<Scenery> {
  const t0 = performance.now(), { track, ground } = ctx, breathe = ctx.rest ?? pacer(), [OX, OZ] = track.origin, root = new THREE.Group();
  root.name = 'scenery';
  const picture = await (ctx.pictures ?? bringPictures(breathe));
  await upload(ctx.renderer, [holdTiles().array, picture], breathe);
  const solid = venueMaterial(false), cut = venueMaterial(true);
  let triangles = 0, crowdCount = 0, shadeMat: THREE.Material | null = null;
  /** Rails, nets and the like: thinner than a pixel from afar, so not drawn there. */
  const thin: THREE.Mesh[] = [];
  const add = (b: Build, c: Build | null, name: string, shadow = false) => {
    triangles += b.triangles + (c?.triangles ?? 0);
    const fine = c?.mesh(cut, `${name}-cut`);
    for (const m of [b.mesh(solid, name, shadow), fine]) if (m) root.add(m);
    if (fine) {
      fine.geometry.computeBoundingSphere();
      thin.push(fine);
    }
  };
  const parts = Array.from({ length: PARTS }, (_, i) => {
    const p = track.at(((i + 0.5) * track.length) / PARTS);
    return { b: new Build(p.x, p.z), c: new Build(p.x, p.z), rows: [] as Row[] };
  });
  const partAt = (x: number, z: number) => parts[Math.min(PARTS - 1, Math.floor((track.locate(x, z).s / track.length) * PARTS))];
  /** Ground taken by what stands there: [frame, a0, a1, b0, b1]. */
  const taken: [Frame, number, number, number, number][] = [];
  const clear = (x: number, z: number, r: number) => taken.every(([f, a0, a1, b0, b1]) => {
    const dx = x - f.x, dz = z - f.z, a = dx * f.ax + dz * f.az, b = dx * f.bx + dz * f.bz;
    return a < a0 - r || a > a1 + r || b < b0 - r || b > b1 + r;
  });

  // --- Main stand, pits -------------------------------------------------------------------------------
  const m0: XZ = [OX - 43.1, OZ - 190.7], len = 438, mx = 0.339, mz = 0.941;
  let mf = frame(m0[0], 0, m0[1], mx, mz, true), low = Infinity, push = 0;
  for (let a = 0; a <= len; a += 20) {
    const x = m0[0] + mx * a, z = m0[1] + mz * a, q = track.locate(x, z);
    push = Math.max(push, track.wall(q.s, 1) + 3 - q.d);
    low = Math.min(low, ground(x, z));
  }
  const base = track.at(0).y + 0.3;
  mf = { ...mf, x: mf.x + mf.bx * push, z: mf.z + mf.bz * push, y: base };
  const mb = new Build(OX + 60, OZ + 10), mc = new Build(OX + 60, OZ + 10), main = mainStand(mb, mc, mf, len, base - low + 1.5);
  taken.push([mf, -4, len + 4, -2, 66]);
  await breathe();
  const pb = new Build(OX, OZ + 60), pc = new Build(OX, OZ + 60), pits = pitBuilding(pb, pc, track), F = new Faces(OX, OZ + 60), S = new Faces(OX, OZ + 60);
  taken.push([pits.f, -240, 200, -12, 130]);
  for (const s of pits.signs) S.add(s.at, s.a, s.y, s.b, s.w, s.h, s.kind === 'door' ? doorUv(s.box) : [0, 0.5, 1, 1], s.kind === 'door' ? 1 : 0, s.back);
  await breathe();
  startGantry(pb, F, track, 30);
  for (let i = 0; i < 10; i++) {
    F.add({ ...pits.f, ax: -pits.f.bx, az: -pits.f.bz, bx: pits.f.ax, bz: pits.f.az }, 3.3, 2.8, i * 16 + 3.48, 1, 0.65, [0, 0, 1, 1], BOX_LAMP + i);
    setTeam(i, TEAMS[i]);
  }
  // Screens on the pit building's roof, seen from the stand and the grid.
  for (const a of [-60, 34, 118]) bigScreen(pb, S, { ...frame(pits.f.x + pits.f.ax * a, pits.f.y + 12.6, pits.f.z + pits.f.az * a, pits.f.ax, pits.f.az), x: pits.f.x + pits.f.ax * a + pits.f.bx * 2, z: pits.f.z + pits.f.az * a + pits.f.bz * 2 }, 0.8, 13);
  // What throws shadows, as a few plain slabs only the sun sees.
  const sb = new Build(OX, OZ), sk = {};
  // (Not the main stand: its shade would end in a line across the straight where the sun's shadow box does.)
  sb.at(pits.f);
  sb.box(-151, 189, 4.6, 11.8, 0.2, 27, sk);
  sb.box(-154, -83, 14.8, 26.8, -1.2, 23, sk);
  sb.box(129, 191, 14.9, 21.6, -1.8, 23, sk);
  for (let a = -152; a <= 190; a += 8) sb.box(a - 0.4, a + 0.4, 0, 4.6, 0.1, 0.9, sk);
  sb.box(65, 83, 11.8, 18.4, 3.2, 16, sk);
  for (let i = 0; i < 10; i++) sb.box(i * 16 - 2.2, i * 16 + 2.2, 2.77, 2.87, -13.8, -12.2, sk);
  const gf = across(track, 30), gl = track.wall(30, 1) + 0.9, gr = track.wall(30, -1) + 0.25;
  sb.at(gf).box(-gl, gr, 8.8, 10.2, -0.55, 0.55, sk);
  for (const y of [7, 8.5]) sb.box(-gl, gr, y - 0.1, y + 0.1, -0.5, 0.5, sk);
  for (const s of BRIDGES) sb.at(across(track, s)).box(-track.wall(s, 1) - 2, track.wall(s, -1) + 2, 6.45, 7.8, -1.45, 1.45, sk);
  shadeMat = new THREE.MeshBasicMaterial();
  const shade = sb.mesh(shadeMat, 'circuit-shade', true)!;
  shade.receiveShadow = false;
  shade.layers.set(SHADOW_LAYER);
  root.add(shade);
  add(pb, pc, 'pits');
  // Paddock, concourse, car parks and the country beyond are nearly always in sight together: one mesh.
  const hall = new Build(OX, OZ);
  paddock(hall, ground, pits.f);
  // Poles for the flags on its roof.
  const flags: number[] = [];
  mb.at(mf);
  for (let a = 9; a < len; a += 30, crowdCount++) {
    const [x, z] = toWorld(mf, a, 33), y = mf.y + 33.2;
    mb.bar([a, 33, 33], [a, 41.2, 33], 0.07, { c: 0xdfe2e4, rough: 0.35 });
    flags.push(x, y + 6.8, z, 3.6, crowdCount % 3 ? 4 + (crowdCount % 4) : 0, 0);
  }
  crowdCount = 0;
  add(mb, mc, 'main-stand');
  await breathe();

  // Concourse behind the main stand.
  for (let a = -10; a < len + 10; a += 22) for (const [b0, b1] of [[52, 66], [66, 80]]) {
    const P = (a: number, b: number): [number, number, number] => [a, ground(mf.x + mf.ax * a + mf.bx * b, mf.z + mf.az * a + mf.bz * b) - mf.y + 0.12, b];
    hall.at(mf).quad(P(a, b0), P(a + 22, b0), P(a + 22, b1), P(a, b1), [0, 1, 0], { c: 0xb5afa3, l: LAYER.paving, su: 5 });
  }
  // Food and shirt stalls along it.
  for (let i = 0; i < 26; i++) {
    const a = 8 + i * 16.4, [x, z] = toWorld(mf, a, 74), y = ground(x, z) - mf.y, c = [0xd8432f, 0xf2f0ea, 0x1f7a3d, 0xe8851f, 0x2b62b0][i % 5], s = board(i * 5 + 1);
    hall.box(a, a + 5, y, y + 1.05, 71.5, 72, { c: 0xe9e4d8, l: LAYER.plain }, 'y');
    for (const q of [0.1, 4.9]) for (const b of [71.5, 74.5]) hall.bar([a + q, y, b], [a + q, y + 2.5, b], 0.04, { c: 0xb9bdc0 });
    hall.quad([a - 0.3, y + 2.5, 71], [a + 5.3, y + 2.5, 71], [a + 5.3, y + 3.5, 73], [a - 0.3, y + 3.5, 73], [0, 1, -1], { c });
    hall.quad([a - 0.3, y + 3.5, 73], [a + 5.3, y + 3.5, 73], [a + 5.3, y + 2.5, 75], [a - 0.3, y + 2.5, 75], [0, 1, 1], { c });
    hall.quad([a, y, 75], [a + 5, y, 75], [a + 5, y + 2.5, 75], [a, y + 2.5, 75], [0, 0, 1], { c: 0xe6e2d8 });
    hall.quad([a, y + 2, 71.45], [a + 5, y + 2, 71.45], [a + 5, y + 2.6, 71.45], [a, y + 2.6, 71.45], [0, 0, -1], { l: s.l, g: 0.3 }, s.uv);
  }
  await breathe();

  // --- The other stands and the banks -------------------------------------------------------------------
  const stands: Stand[] = [], floods: [number, number, number, number][] = [[55, 20, 250, 0.95], [-40, 60, 170, 0.75], [-287, 171, 70, 0.4]];
  for (const q of STANDS) {
    const [ax, az] = q.a, [bx, bz] = q.b;
    const l = Math.hypot(bx - ax, bz - az), dx = (bx - ax) / l, dz = (bz - az) / l, left = (q.c[0] - ax) * dz - (q.c[1] - az) * dx > 0, f = frame(ax + OX, 0, az + OZ, dx, dz, left);
    let lo = Infinity, hi = -Infinity;
    f.x += f.bx * q.m;
    f.z += f.bz * q.m;
    for (let a = 0; a <= l; a += 8) for (const b of [0, 10, 20]) {
      const y = ground(f.x + dx * a + f.bx * b, f.z + dz * a + f.bz * b);
      lo = Math.min(lo, y);
      if (b < 1) hi = Math.max(hi, y);
    }
    f.y = hi + 0.2;
    const mid = [f.x + (dx * l) / 2, f.z + (dz * l) / 2] as const, p = partAt(...mid), s = (q.k === 'canopy' ? canopyStand : openStand)(p.b, p.c, q.name, f, l, f.y - lo + 1.5, q.n);
    p.rows.push(...s.rows);
    stands.push(s);
    taken.push([f, -4, l + 4, -14, 26]);
    floods.push([mid[0] - OX + f.bx * 8, mid[1] - OZ + f.bz * 8, l / 2 + 12, 0.85]);
  }
  for (const [name, side, s0, s1, h] of BANKS) {
    const p = track.at((s0 + s1) / 2), part = partAt(p.x, p.z), s = bank(part.b, track, ground, name, side, s0, s1, 7, h, 0.3);
    part.rows.push(...s.rows);
    for (let a = s0; a <= s1; a += 30) {
      const w = track.at(a), d = side * (track.wall(a, side) + 26);
      taken.push([frame(w.x + w.dz * d, 0, w.z - w.dx * d, w.dx, w.dz), -16, 16, -26, 26]);
      if ((a - s0) % 60 === 0) floods.push([w.x + w.dz * d - OX, w.z - w.dx * d - OZ, 40, 0.7]);
    }
  }
  await breathe();

  // --- Round the lap --------------------------------------------------------------------------------------
  const places = posts((x, z) => partAt(x, z).b, F, track, ground);
  BRIDGES.forEach((s, i) => {
    const p = track.at(s), q = partAt(p.x, p.z);
    bridge(q.b, q.c, track, s, i * 3 + 2, ground);
  });
  const lights = masts((x, z) => partAt(x, z).b, track, ground, clear);
  for (const [s, side, h] of [[215, 1, 11], [640, 1, 9], [1880, 1, 11], [2560, 1, 9], [3300, -1, 9], [3900, 1, 9], [4650, 1, 9]] as const) {
    const p = track.at(s), d = side * (track.wall(s, side) + 5), x = p.x + p.dz * d, z = p.z - p.dx * d;
    if (clear(x, z, 2)) cameraTower(partAt(x, z).b, x, ground(x, z), z, h);
  }
  // Big screens where stands can see them.
  for (const [s, side] of [[290, -1], [700, -1], [1990, -1], [3330, -1], [4260, -1]] as const) {
    const p = track.at(s), d = side * (track.wall(s, side) + 9), x = p.x + p.dz * d, z = p.z - p.dx * d;
    if (!clear(x, z, 6)) continue;
    // Facing the road.
    bigScreen(partAt(x, z).b, S, frame(x, ground(x, z), z, p.dx, p.dz, side > 0), 4.5, 12);
  }
  await breathe();
  parts.forEach((p, i) => add(p.b, p.c, `lap-${i}`));

  // --- The country ------------------------------------------------------------------------------------------
  // (Nothing parks where the race runs, wherever the car parks are put.)
  near(hall, ground, OZ, (x, z, r) => {
    const q = track.locate(x, z);
    return Math.abs(q.d) > track.wall(q.s, q.d > 0 ? 1 : -1) + r + 2 && clear(x, z, r);
  });
  ponds(hall, ground, OZ);
  far(hall, ground, OZ);
  add(hall, null, 'land');
  await breathe();

  const lamps = new Lamps(), screens = new Screens(), lampMesh = F.mesh(lamps.mat, 'circuit-lamps'), screenMesh = S.mesh(screens.mat, 'circuit-screens');
  root.add(lampMesh, screenMesh);
  fillFlood(track, lights.map((m) => ({ x: m.x - OX, z: m.z - OZ })), floods);

  // --- People and trees ----------------------------------------------------------------------------------------
  const blocks: Block[] = [];
  let crowdMat: THREE.Material | null = null;
  if (picture) {
    crowdMat = crowdMaterial(picture);
    blocks.push(...(await fillRows(main.rows, crowdMat, 'main', 8, breathe)));
    for (let i = 0; i < PARTS; i++) if (parts[i].rows.length) blocks.push(...(await fillRows(parts[i].rows, crowdMat, `lap-${i}`, 1, breathe)));
    for (const b of blocks) {
      root.add(b.mesh);
      crowdCount += b.full;
    }
    // One in ninety has brought a flag, mostly the country's own.
    let k = 0;
    for (const q of [main.rows, ...parts.map((p) => p.rows)]) for (const w of q) for (let a = w.a0 + 2; a < w.a1; a += 1) {
      if ((k = (k * 16807 + 11) % 2147483647) % 1000 > 14 * w.fill) continue;
      const [x, z] = toWorld(w.f, a, w.b - 0.1);
      flags.push(x, w.f.y + w.y + 2.05, z, 0.85 + (k % 7) * 0.08, k % 13 < 10 ? 0 : 1 + (k % 7), 1);
    }
    root.add(flagMesh(flags));
    await breathe();
    root.add(treeMesh(trees(track, ground, OZ, clear), picture, 'circuit-trees'));
  }
  // Glare of the lamps: masts, and those under the main roof.
  const lampsAt = lights.flatMap((m) => [m.x, m.y, m.z, 9]);
  for (let a = 4; a < len; a += 7.6) lampsAt.push(...((p) => [p[0], mf.y + 29.3, p[1], 3.4])(toWorld(mf, a, 0.7)));
  const glare = glareMesh(lampsAt);
  root.add(glare);
  const crews = new Crews(track, places);
  root.add(crews.root);
  ctx.root.add(root);

  const ms = performance.now() - t0, at = new THREE.Vector3(), was = new THREE.Vector3(NaN, 0, 0), blink = { t: 0, on: false };
  let cheerTo = 0, lit = 0;
  const RED = [7, 0.12, 0.05] as const, COLOUR: Record<FlagKind, readonly [number, number, number]> = { none: [0, 0, 0], yellow: [5, 3.2, 0.1], green: [0.15, 4.5, 0.5], blue: [0.15, 0.6, 6], chequered: [3.5, 3.5, 3.5] };
  const panels = () => {
    for (let i = 0; i < places.length; i++) {
      const k = crews.flags[i], c = COLOUR[k], on = k === 'none' || k === 'green' || blink.on ? 1 : 0.06;
      lamps.set(places[i].lamp, c[0] * on, c[1] * on, c[2] * on);
    }
  };
  panels();

  return {
    stats: { triangles, people: crowdCount, ms },
    update(dt, camera, w, night) {
      camera.getWorldPosition(at);
      const v = was.x === was.x && dt > 0 ? at.distanceTo(was) / dt : 0;
      was.copy(at);
      crowdU.pass.value += (Math.min(1, v / 35) - (crowdU.pass.value as number)) * Math.min(1, dt * 2);
      cheerTo = Math.max(0, cheerTo - dt * 0.12);
      crowdU.cheer.value += (cheerTo - (crowdU.cheer.value as number)) * Math.min(1, dt * 3);
      crowdU.rain.value += (Math.min(1, w.rain * 1.6) - (crowdU.rain.value as number)) * Math.min(1, dt * 0.4);
      crowdU.flash.value = night;
      // Far stands are drawn with fewer (they overlap there anyway).
      for (const b of blocks) {
        const d = Math.max(0, Math.hypot(b.x - at.x, b.z - at.z) - b.r), keep = d < 60 ? 1 : d > 440 ? 0.32 : 1 - ((d - 60) / 380) * 0.68;
        (b.mesh.geometry as THREE.InstancedBufferGeometry).instanceCount = Math.ceil(b.full * keep);
      }
      for (const m of thin) {
        const q = m.geometry.boundingSphere!;
        m.visible = Math.hypot(q.center.x + m.position.x - at.x, q.center.z + m.position.z - at.z) - q.radius < 350;
      }
      glare.visible = night > 0.02;
      blink.t += dt;
      const on = blink.t % 0.5 < 0.27;
      if (on !== blink.on) {
        blink.on = on;
        panels();
      }
      crews.update(dt, camera);
    },
    startLights(on) {
      if (on === lit) return;
      lit = on;
      for (let i = 0; i < 5; i++) {
        const c = on > i ? RED : COLOUR.none;
        lamps.set(i, c[0], c[1], c[2]);
      }
    },
    flag(s, kind) {
      let best = 0, d = Infinity;
      for (let i = 0; i < places.length; i++) {
        const q = Math.abs(track.delta(places[i].s, kind === 'chequered' ? 20 : s));
        if (q < d) {
          d = q;
          best = i;
        }
      }
      crews.flags[best] = kind;
      // Yellow is shown one post earlier as well.
      if (kind === 'yellow' || kind === 'none') {
        const b = (best + places.length - 1) % places.length;
        if (kind === 'yellow' ? crews.flags[b] === 'none' : crews.flags[b] === 'yellow') crews.flags[b] = kind;
      }
      panels();
    },
    crew(box, act, seconds) {
      crews.act(box, act, seconds);
      const c = act === 'go' ? COLOUR.green : act === 'none' ? COLOUR.none : RED;
      lamps.set(BOX_LAMP + box, c[0], c[1], c[2]);
    },
    crewWheel: (box) => crews.wheels(box),
    crewLift: (box) => crews.lift(box),
    tyre: (box, kind) => crews.tyre(box, kind),
    team(box, colour, number, name, bike, size) {
      setTeam(box, colour);
      crews.team(box, colour, bike, size, number, name);
      screens.door(box, { colour, number, name });
    },
    board: (rows) => screens.board(rows),
    cheer(amount) {
      cheerTo = Math.max(cheerTo, Math.min(1, amount));
    },
    dispose() {
      root.removeFromParent();
      for (const o of root.children) if ((o as THREE.Mesh).isMesh) {
        (o as THREE.Mesh).geometry.dispose();
        ((o as THREE.Mesh).material as THREE.Material).dispose();
      }
      crews.dispose();
      lamps.dispose();
      screens.dispose();
      picture?.dispose();
      dropTiles();
    },
  };
}
