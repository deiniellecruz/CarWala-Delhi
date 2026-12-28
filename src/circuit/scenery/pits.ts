import type { Track } from '../Track';
import { board, LAYER, MISC } from './tiles';
import { frame, toWorld, type Build, type Frame, type Look, type P3 } from './kit';
import { rail } from './stands';

/**
 * The pit building and what stands round it. From photos: a long low grey block over the garages, a glazed gallery behind
 * green glass balustrades above their doors, and over that a deep grey band; at the entry end three more decks that jut
 * out, faced green, white and saffron; at the turn 1 end two decks faced in black and white cheques; the podium in a gap
 * between, white hoop and red wall, next to a blank grey tower.
 */
const PIER = 0xb7b8b5, PANEL = 0xb4b7b9, BAND = 0xc3c3bf;
const panel: Look = { c: PANEL, l: LAYER.cladding, su: 5, sv: 6, rough: 0.5 }, glass: Look = { c: 0xd2dede, l: LAYER.glass, su: 12, sv: 6, g: 0.4, rough: 0.08 }, green: Look = { c: 0x9fcfbb, rough: 0.1, ao: 0.95 };

export interface Pits {
  /** Along the garages' doors: a = 0 at the middle of box 0, b = 0 at the doors, + into the building. */
  f: Frame;
  /** Name boards over the doors and the timing screens: [box, corners in the world, normal]. */
  signs: { box: number; kind: 'door' | 'desk'; at: Frame; a: number; y: number; b: number; w: number; h: number; back?: boolean }[];
  /** Where the winners stand. */
  podium: { x: number; y: number; z: number; yaw: number };
}

/** The line of the garages' doors. */
export function pitFrame(track: Track): Frame {
  const p = track.pit.box(0), q = track.pit.box(8), l = Math.hypot(q.x - p.x, q.z - p.z), ax = (q.x - p.x) / l, az = (q.z - p.z) / l;
  // (Boxes are 3.8 m out from the doors.)
  const f = frame(p.x, track.pit.box(4).y, p.z, ax, az);
  const [x, z] = toWorld(f, 0, 4);
  return { ...f, x, z };
}

export function pitBuilding(B: Build, C: Build, track: Track): Pits {
  const f = pitFrame(track), signs: Pits['signs'] = [], A0 = -152, A1 = 190, D = 28;
  B.at(f);
  const dry = true;
  // --- Garages ---------------------------------------------------------------------------------------
  const H = 4.3, bays: number[] = [];
  for (let a = -152; a < 190 - 1; a += 8) bays.push(a);
  for (const a of bays) {
    const open = a >= -8 && a < 152, i = Math.floor((a + 8) / 16);
    // Piers.
    B.box(a - 0.45, a + 0.45, -0.4, H, 0, 0.9, { c: PIER, l: LAYER.concrete, su: 6 }, 'yY');
    if (open) {
      if ((a + 8) % 16 === 0) garage(B, a, i, track.pit.box(i).y - f.y);
    } else {
      B.quad([a + 0.45, -0.1, 0.7], [a + 7.55, -0.1, 0.7], [a + 7.55, H, 0.7], [a + 0.45, H, 0.7], [0, 0, -1], { c: a % 24 === 0 ? 0x8f979e : 0xb9bec2, l: LAYER.misc, rough: 0.5, ao: 0.85 }, MISC.doors);
    }
  }
  B.box(A1 - 0.45, A1 + 0.45, -0.4, H, 0, 0.9, { c: PIER, l: LAYER.concrete }, 'yY');
  // The band over the doors, the gallery floor.
  B.box(A0, A1, H, 5.8, -0.6, 0.4, { c: BAND, l: LAYER.cladding, su: 8, sv: 8, rough: 0.6 }, '');
  B.quad([A0, 5.4, 0.4], [A1, 5.4, 0.4], [A1, 5.4, 4], [A0, 5.4, 4], [0, 1, 0], { c: 0x4f8069, ao: 0.75, dry });
  for (let i = 0; i < 10; i++) signs.push({ box: i, kind: 'door', at: f, a: i * 16 - 4.6, y: 4.5, b: -0.64, w: 9.2, h: 1.15 });
  for (let a = -148, i = 3; a < 190; a += 16, i++) if (a < -14 || a > 154) {
    const s = board(i);
    B.quad([a, 4.55, -0.63], [a + 8, 4.55, -0.63], [a + 8, 5.55, -0.63], [a, 5.55, -0.63], [0, 0, -1], { l: s.l, rough: 0.5, g: 0.25 }, s.uv);
  }
  // Green glass balustrade with a steel rail.
  const guard = (a0: number, a1: number, y: number, b: number) => {
    B.quad([a0, y, b], [a1, y, b], [a1, y + 0.95, b], [a0, y + 0.95, b], [0, 0, -1], green);
    B.quad([a0, y, b + 0.03], [a1, y, b + 0.03], [a1, y + 0.95, b + 0.03], [a0, y + 0.95, b + 0.03], [0, 0, 1], { ...green, ao: 0.7 });
    B.bar([a0, y + 1.02, b], [a1, y + 1.02, b], 0.035, { c: 0xd9dcdc, rough: 0.3 });
  };
  guard(A0, A1, 5.8, -0.5);
  // --- Gallery and the grey band over it (a gap for the podium between the two halves) ----------------
  const P0 = 66, P1 = 82;
  for (const [a0, a1] of [[A0, P0], [P1, A1]] as const) {
    B.quad([a0, 5.4, 4], [a1, 5.4, 4], [a1, 9.4, 4], [a0, 9.4, 4], [0, 0, -1], { ...glass, ao: 0.72, dry }, [0, 0, (a1 - a0) / 12, 1]);
    B.quad([a0, 9.4, -0.3], [a1, 9.4, -0.3], [a1, 9.4, 4], [a0, 9.4, 4], [0, -1, 0], { c: 0xc9cac7, ao: 0.6, dry });
    B.box(a0, a1, 9.4, 12.2, -0.3, D, panel, 'yB', { c: 0xb0aea6, l: LAYER.concrete, su: 10 });
    guard(a0, a1, 12.2, 0.2);
  }
  // Back of the building: gallery windows over service doors.
  B.quad([A1, -0.4, D], [A0, -0.4, D], [A0, 4.6, D], [A1, 4.6, D], [0, 0, 1], { c: 0xcfd0cc, l: LAYER.misc, rough: 0.6 }, [0.5, 0, 0.5 + 0.5 * 60, 0.25]);
  B.quad([A1, 4.6, D], [A0, 4.6, D], [A0, 9.4, D], [A1, 9.4, D], [0, 0, 1], glass);
  B.quad([A1, 9.4, D], [A0, 9.4, D], [A0, 12.2, D], [A1, 12.2, D], [0, 0, 1], panel);
  for (const a of [A0, A1]) {
    const n: P3 = [a > 0 ? 1 : -1, 0, 0];
    B.quad([a, -0.4, 0], [a, -0.4, D], [a, 9.4, D], [a, 9.4, 0], n, { ...panel, c: 0xc4c5c2 });
  }
  // --- Podium ----------------------------------------------------------------------------------------
  const pm = (P0 + P1) / 2;
  B.quad([P0, 5.4, 3], [P1, 5.4, 3], [P1, 12, 3], [P0, 12, 3], [0, 0, -1], { ...panel, ao: 0.9 });
  B.quad([P0, 5.42, -0.4], [P1, 5.42, -0.4], [P1, 5.42, 3], [P0, 5.42, 3], [0, 1, 0], { c: 0x9aa0a4 });
  for (const a of [P0, P1]) B.quad([a, 5.4, -0.3], [a, 5.4, 4], [a, 12.2, 4], [a, 12.2, -0.3], [a === P0 ? 1 : -1, 0, 0], { ...panel, ao: 0.8 });
  B.box(P0, P1, 12, 18.6, 3, 16, panel, 'y');
  B.quad([pm - 3.2, 6, 2.9], [pm + 3.2, 6, 2.9], [pm + 3.2, 9.4, 2.9], [pm - 3.2, 9.4, 2.9], [0, 0, -1], { l: LAYER.misc, g: 0.5, rough: 0.6 }, MISC.podium);
  for (const [o, h] of [[0, 0.75], [-1.7, 0.5], [1.7, 0.35]]) B.box(pm + o - 0.8, pm + o + 0.8, 5.42, 5.42 + h, 0.7, 2, { c: 0xf3f3f0, rough: 0.4 }, 'y');
  // The hoop: two bent white posts and a curved roof.
  for (const s of [-1, 1]) for (let i = 0; i < 4; i++) B.bar([pm + s * (3.9 - Math.sin((i / 4) * 1.4) * 0.5), 5.4 + i * 1.15, 2 - i * 0.12], [pm + s * (3.9 - Math.sin(((i + 1) / 4) * 1.4) * 0.5), 5.4 + (i + 1) * 1.15, 2 - (i + 1) * 0.12], 0.22, { c: 0xf2f4f4, rough: 0.35 });
  for (let i = 0; i < 8; i++) {
    const t0 = (i / 8 - 0.5) * 2, t1 = ((i + 1) / 8 - 0.5) * 2, y = (t: number) => 11 - t * t * 0.9;
    for (const s of [1, -1]) B.quad([pm + t0 * 4.3, y(t0), -0.2], [pm + t1 * 4.3, y(t1), -0.2], [pm + t1 * 4.3, y(t1) - 0.2, 2.9], [pm + t0 * 4.3, y(t0) - 0.2, 2.9], [0, s, 0], { c: 0xf2f4f4, rough: 0.35, ao: s > 0 ? 1 : 0.7 });
  }
  // Small tricolours along its edge (cloth, in the see-through mesh).
  C.at(f);
  for (let i = 0; i < 9; i++) C.quad([pm - 4.2 + i * 0.95, 6.1, -0.56], [pm - 3.6 + i * 0.95, 6.1, -0.56], [pm - 3.6 + i * 0.95, 6.5, -0.56], [pm - 4.2 + i * 0.95, 6.5, -0.56], [0, 0, -1], { l: LAYER.cloth }, [0.002, 0.752, 0.248, 0.998]);
  const [px, pz] = toWorld(f, pm, 1.3);
  // --- Entry end: three decks that jut out, green, white and saffron ------------------------------------
  B.at(f);
  const T0 = A0 - 3, T1 = A0 + 70;
  const deck = (a0: number, a1: number, y: number, h: number, out: number, k: Look) => {
    B.box(a0 - out * 0.4, a1 + out * 0.4, y, y + h, -out, D - 4 + out * 0.5, k, 'y', { c: 0xb0aea6, l: LAYER.concrete, su: 10 });
    B.quad([a0 - out * 0.4, y, -out], [a1 + out * 0.4, y, -out], [a1 + out * 0.4, y, D - 4], [a0 - out * 0.4, y, D - 4], [0, -1, 0], { c: 0xcdd0ce, ao: 0.62, dry });
    guard(a0 - out * 0.4, a1 + out * 0.4, y + h, -out + 0.15);
  };
  const storey = (a0: number, a1: number, y: number, h: number, b: number) => {
    B.box(a0 + 3, a1 - 3, y, y + h, b, D - 7, { ...glass, sv: h, ao: 0.7, dry }, 'yY');
    B.quad([a0 + 1, y, b - 3], [a1 - 1, y, b - 3], [a1 - 1, y, b], [a0 + 1, y, b], [0, 1, 0], { c: 0x8a9591, ao: 0.6, dry });
  };
  storey(T0, T1, 12.2, 2.4, 2.4);
  deck(T0, T1, 14.6, 2.3, 1.6, { c: 0x1f7a55, l: LAYER.cladding, su: 6, sv: 6, rough: 0.5 });
  storey(T0, T1, 16.9, 2.7, 2.6);
  deck(T0, T1, 19.6, 2.4, 2.8, { c: 0xe9eae7, l: LAYER.cladding, su: 6, sv: 6, rough: 0.5 });
  storey(T0, T1, 22, 2.8, 3);
  deck(T0, T1, 24.8, 2.4, 2.8, { c: 0xe2592b, l: LAYER.cladding, su: 6, sv: 6, rough: 0.5 });
  B.box(T0 + 8, T0 + 26, 27.2, 31.4, 6, 16, panel, 'y');
  B.box(T0 + 44, T0 + 54, 27.2, 29.8, 8, 16, panel, 'y');
  B.bar([T0 + 5, 27, 6], [T0 + 5, 36, 6], 0.06, { c: 0xc8cccc });
  // --- Turn 1 end: two decks in cheques -----------------------------------------------------------------
  const Q0 = A1 - 62, Q1 = A1 + 2, chq: Look = { c: 0xffffff, l: LAYER.cheque, su: 8, sv: 8, rough: 0.5 };
  storey(Q0, Q1, 12.2, 2.6, 2.4);
  deck(Q0, Q1, 14.8, 2, 2.2, chq);
  storey(Q0, Q1, 16.8, 3, 2.8);
  deck(Q0, Q1, 19.8, 2, 2.6, chq);
  B.box(Q0 + 20, Q0 + 34, 21.8, 24.2, 8, 16, panel, 'y');
  // The circuit's name on the band by the tower, both scripts.
  for (const [a, m] of [[-70, MISC.name], [-44, MISC.hindi]] as const) B.quad([a, 9.85, -0.33], [a + 22, 9.85, -0.33], [a + 22, 11.75, -0.33], [a, 11.75, -0.33], [0, 0, -1], { l: LAYER.misc, g: 0.3, rough: 0.5 }, m as never);
  // --- Pit wall: a timing stand for each box (the wall itself is the track's) ------------------------------
  const W = -13.3;
  for (let i = 0; i < 10; i++) {
    const a = i * 16, k = { c: 0x24282d, rough: 0.45 };
    B.box(a - 2, a + 2, 0, 1.02, W - 0.1, W + 0.45, { c: 0xffffff, team: i, rough: 0.4 }, 'y');
    B.box(a - 2.1, a + 2.1, 1.02, 1.1, W - 0.35, W + 0.6, k, '');
    for (let s = -1.5; s <= 1.5; s += 1) {
      B.box(a + s - 0.13, a + s + 0.13, 0.5, 0.62, W + 0.75, W + 1.05, k, '');
      B.bar([a + s, 0, W + 0.9], [a + s, 0.5, W + 0.9], 0.03, { c: 0x9ba0a5 });
    }
    for (const s of [-2.05, 2.05]) B.bar([a + s, 1, W - 0.25], [a + s, 2.75, W - 0.1], 0.05, k);
    B.box(a - 2.3, a + 2.3, 2.75, 2.9, W - 0.55, W + 1.2, { c: 0xffffff, team: i, rough: 0.4 }, '');
    B.quad([a - 1.95, 1.5, W - 0.26], [a + 1.95, 1.5, W - 0.26], [a + 1.95, 2.6, W - 0.2], [a - 1.95, 2.6, W - 0.2], [0, 0, -1], { c: 0x1b1f24, rough: 0.5 });
    signs.push({ box: i, kind: 'door', at: f, a: a - 1.9, y: 1.62, b: W - 0.29, w: 3.8, h: 0.85 });
    signs.push({ box: i, kind: 'desk', at: f, a: a - 1.9, y: 1.55, b: W - 0.17, w: 3.8, h: 1, back: true });
  }
  // Over each box an arm from the garage, with the hoses for the guns and the light the driver goes by.
  for (let i = 0; i < 10; i++) {
    const a = i * 16 + 3.6, k = { c: 0x2a2e33, rough: 0.4 };
    B.box(a - 0.14, a + 0.14, 3.5, 3.78, -5.4, 0.2, { c: 0xffffff, team: i, rough: 0.35 }, '');
    B.bar([a, 4.5, 0], [a, 3.78, -3.4], 0.03, k);
    B.box(a - 0.1, a + 0.1, 2.75, 3.5, -4.35, -3.25, k, '');
    for (const b of [-5.1, -2.4]) for (const s of [-0.1, 0.1]) B.bar([a + s, 3.5, b], [a + s * 3, 2.3, b + 0.15], 0.018, { c: s > 0 ? 0xe0a020 : 0x2f73d9 });
  }
  // Starter's cage past the line: a platform on legs, stairs, a mesh roof.
  const ga = lineAt(track, f, 6), gb = W + 0.6, st: Look = { c: 0x8f979c, rough: 0.45 };
  for (const [x, y] of [[-1.1, -0.7], [1.1, -0.7], [-1.1, 0.7], [1.1, 0.7]]) B.bar([ga + x, 0, gb + y], [ga + x, 4.4, gb + y], 0.05, st);
  B.box(ga - 1.2, ga + 1.2, 1.7, 1.8, gb - 0.8, gb + 0.8, st, '');
  B.box(ga - 1.3, ga + 1.3, 4.4, 4.48, gb - 0.9, gb + 0.9, st, '');
  for (let i = 0; i < 7; i++) B.box(ga - 1.4 - i * 0.28, ga - 1.12 - i * 0.28, 1.5 - i * 0.25, 1.56 - i * 0.25, gb - 0.4, gb + 0.4, st, '');
  rail(C, f, ga - 1.2, ga + 1.2, 1.8, gb - 0.8, 1);
  // Marks of the boxes on the lane: a frame in the team's colour, a bar to stop at.
  B.at(f);
  for (let i = 0; i < 10; i++) {
    const p = track.pit.box(i), dx = p.x - f.x, dz = p.z - f.z, a = dx * f.ax + dz * f.az, b = dx * f.bx + dz * f.bz, y = p.y - f.y + 0.03, k: Look = { c: 0xffffff, team: i, rough: 0.7, ao: 0.92 };
    for (const s of [-1, 1]) {
      B.quad([a - 3, y, b + s * 1.35 - 0.06], [a + 3, y, b + s * 1.35 - 0.06], [a + 3, y, b + s * 1.35 + 0.06], [a - 3, y, b + s * 1.35 + 0.06], [0, 1, 0], k);
      B.quad([a + 1.55 - (s > 0 ? 0 : 3.1) - 0.3, y, b + 0.75 * s - 0.05], [a + 1.55 - (s > 0 ? 0 : 3.1) + 0.3, y, b + 0.75 * s - 0.05], [a + 1.55 - (s > 0 ? 0 : 3.1) + 0.3, y, b + 0.75 * s + 0.05], [a + 1.55 - (s > 0 ? 0 : 3.1) - 0.3, y, b + 0.75 * s + 0.05], [0, 1, 0], k);
    }
    B.quad([a + 2.9, y, b - 1.35], [a + 3.05, y, b - 1.35], [a + 3.05, y, b + 1.35], [a + 2.9, y, b + 1.35], [0, 1, 0], k);
  }
  return { f, signs, podium: { x: px, y: f.y + 5.42, z: pz, yaw: Math.atan2(-f.bx, -f.bz) } };
}

/** Where s metres past the line falls along the garages. */
export function lineAt(track: Track, f: Frame, s: number) {
  const p = track.at(s);
  return (p.x - f.x) * f.ax + (p.z - f.z) * f.az;
}

/** One team's garage: 16 m wide, two doors, 11 m deep. */
function garage(B: Build, a: number, i: number, lane: number) {
  // (The lane falls a little along the building: each floor starts at its own height.)
  const f = B.f, up = lane + FLOOR;
  B.at({ ...f, y: f.y + up });
  garageIn(B, a, i, lane - up);
  B.at(f);
}
/** Garage floors are this much higher than the lane at their back; they rise to it over the first 3 m. */
export const FLOOR = 0.15;
function garageIn(B: Build, a: number, i: number, lip: number) {
  const a0 = a + 0.2, a1 = a + 15.8, D = 11, H = 4.15, dry = true, floor: Look = { c: 0xa9aeb2, l: LAYER.plain, su: 8, rough: 0.25, dry };
  B.quad([a0 - 0.2, lip + 0.03, -0.1], [a1 + 0.2, lip + 0.03, -0.1], [a1 + 0.2, 0, 3], [a0 - 0.2, 0, 3], [0, 1, 0], floor, undefined, [0.95, 0.95, 0.85, 0.85]);
  B.quad([a0, 0, 3], [a1, 0, 3], [a1, 0, D], [a0, 0, D], [0, 1, 0], floor, undefined, [0.85, 0.85, 0.65, 0.65]);
  B.quad([a0, H, 0.4], [a1, H, 0.4], [a1, H, D], [a0, H, D], [0, -1, 0], { c: 0x8f959a, ao: 0.5, dry });
  B.quad([a0, 0, D], [a1, 0, D], [a1, H, D], [a0, H, D], [0, 0, -1], { c: 0xe8ebee, l: LAYER.garage, ao: 0.85, g: 0.55, dry }, [0, 0, 2, 1]);
  // Side walls in the team's colour with a white band.
  for (const [x, n] of [[a0, 1], [a1, -1]] as const) {
    B.quad([x, -0.2, 0.9], [x, -0.2, D], [x, 3, D], [x, 3, 0.9], [n, 0, 0], { c: 0xdfe2e4, team: i, ao: 0.8, g: 0.35 });
    B.quad([x, 3, 0.9], [x, 3, D], [x, H, D], [x, H, 0.9], [n, 0, 0], { c: 0xeef0f0, ao: 0.7, g: 0.35, dry });
  }
  // Strip lights, always on.
  for (let k = 0; k < 3; k++) for (const x of [3.9, 11.7]) B.quad([a0 + x - 2.4, H - 0.03, 2 + k * 3], [a0 + x + 2.4, H - 0.03, 2 + k * 3], [a0 + x + 2.4, H - 0.03, 2.25 + k * 3], [a0 + x - 2.4, H - 0.03, 2.25 + k * 3], [0, -1, 0], { c: 0xffffff, g: 1.9, dry });
  // Tyres for the race in racks by the wall, in blankets with the compound's band.
  const bands = [0xe5352b, 0xf3c623, 0xf2f2f2, 0x39a845, 0x2f73d9];
  for (let k = 0; k < 5; k++) for (let q = 0; q < 3; q++) tyre(B, a0 + 1 + k * 0.95, 0.03 + q * 0.43, D - 3.2, 0.36, 0.38, bands[k]);
  for (let k = 0; k < 2; k++) for (let q = 0; q < 4; q++) tyre(B, a1 - 1 - k * 0.95, 0.03 + q * 0.43, 2.3, 0.36, 0.38, bands[(k + i) % 3]);
  // Tool chests in the team's colour, a workbench with screens, fire bottles.
  B.box(a1 - 1.5, a1 - 0.3, 0, 1.05, 5, 8, { c: 0xffffff, team: i, rough: 0.35, ao: 0.85 }, 'yA', { c: 0x2a2d31, dry });
  B.box(a0 + 6.6, a0 + 9, 0, 0.95, D - 1.6, D - 0.6, { c: 0xffffff, team: i, rough: 0.35, ao: 0.8 }, 'yB', { c: 0x2a2d31, dry });
  B.box(a0 + 0.2, a0 + 0.9, 0, 1.3, 2, 4.4, { c: 0x2b3036, rough: 0.4, dry }, 'ya');
  for (const x of [0.4, 0.75]) B.box(a0 + 7.8 + x, a0 + 8 + x, 0, 0.62, 1.1, 1.3, { c: 0xd02a1e, rough: 0.4, dry }, 'y');
}

/** A tyre lying flat, eight-sided, in its blanket. */
export function tyre(B: Build, a: number, y: number, b: number, r: number, h: number, band: number) {
  const N = 8, at = (i: number): [number, number] => [a + Math.cos((i * Math.PI * 2) / N) * r, b + Math.sin((i * Math.PI * 2) / N) * r];
  for (let i = 0; i < N; i++) {
    const [x0, z0] = at(i), [x1, z1] = at(i + 1), n: P3 = [(x0 + x1) / 2 - a, 0, (z0 + z1) / 2 - b];
    B.quad([x0, y, z0], [x1, y, z1], [x1, y + h * 0.36, z1], [x0, y + h * 0.36, z0], n, { c: 0x1d1e21, rough: 0.9, dry: true });
    B.quad([x0, y + h * 0.36, z0], [x1, y + h * 0.36, z1], [x1, y + h * 0.62, z1], [x0, y + h * 0.62, z0], n, { c: band, rough: 0.7, dry: true });
    B.quad([x0, y + h * 0.62, z0], [x1, y + h * 0.62, z1], [x1, y + h, z1], [x0, y + h, z0], n, { c: 0x1d1e21, rough: 0.9, dry: true });
  }
  for (let i = 1; i + 1 < N; i++) B.tri([at(0)[0], y + h, at(0)[1]], [at(i)[0], y + h, at(i)[1]], [at(i + 1)[0], y + h, at(i + 1)[1]], [0, 1, 0], { c: 0x2a2b2e, dry: true });
}

/** Behind the pits: the teams' own houses in two combs, the glass hall between them, lorries, the medical centre and its helipads. */
export function paddock(B: Build, ground: (x: number, z: number) => number, f: Frame) {
  const g = (a: number, b: number) => { const [x, z] = toWorld(f, a, b); return ground(x, z) - f.y; };
  B.at(f);
  // Asphalt from the back doors to the teams' houses and round the medical centre, laid on the ground.
  const A = [-240, -200, -160, -120, -80, -40, 0, 40, 80, 120, 160, 200], C = [27.5, 44, 62, 80, 100, 122];
  for (let i = 0; i + 1 < A.length; i++) for (let j = 0; j + 1 < C.length; j++) {
    const P = (a: number, b: number): P3 => [a, g(a, b) + 0.14, b];
    B.quad(P(A[i], C[j]), P(A[i + 1], C[j]), P(A[i + 1], C[j + 1]), P(A[i], C[j + 1]), [0, 1, 0], { c: 0x6b6b68, l: LAYER.plain, su: 16, rough: 0.9 });
  }
  const cream: Look = { c: 0xe6ddc6, l: LAYER.plain, su: 8, rough: 0.8 }, dark: Look = { ...glass, su: 8, sv: 3.4 };
  const house = (a0: number, a1: number, b0: number, b1: number, h: number) => {
    const y = g((a0 + a1) / 2, (b0 + b1) / 2) - 0.5;
    B.box(a0, a1, y, y + 0.9, b0, b1, cream, 'yY');
    B.box(a0 + 0.15, a1 - 0.15, y + 0.9, y + h - 0.9, b0 + 0.15, b1 - 0.15, dark, 'yY');
    B.box(a0 - 0.4, a1 + 0.4, y + h - 0.9, y + h, b0 - 0.4, b1 + 0.4, cream, 'y', { c: 0xd9d2bf, l: LAYER.concrete, su: 8 });
  };
  for (const [from, n] of [[-148, 5], [52, 4]] as const) for (let i = 0; i < n; i++) {
    const a = from + i * 33;
    house(a, a + 14, 44, 66, 7.4);
    house(a + 14, a + 30, 50 + (i % 2) * 6, 60 + (i % 2) * 6, 4.4);
  }
  house(6, 46, 56, 112, 13);
  house(14, 26, 28, 56, 6);
  // Lorries nose to tail in two rows.
  for (let i = 0; i < 44; i++) {
    const a = -140 + i * 7.5, b = 82 + (i % 2) * 4, y = g(a, b), c = [0xd8dadc, 0x1c2d57, 0xb0202c, 0xe9e6dd, 0x23262a, 0xe07a1c][i % 6];
    if (a > 0 && a < 52) continue;
    B.box(a, a + 2.5, y + 0.9, y + 3.9, b, b + 13, { c, rough: 0.4 }, 'y');
    B.box(a + 0.1, a + 2.4, y + 0.5, y + 3.2, b + 13.6, b + 15.8, { c: 0xe4e4e2, rough: 0.35 }, 'y');
    B.quad([a + 0.25, y + 1.9, b + 15.82], [a + 2.25, y + 1.9, b + 15.82], [a + 2.25, y + 2.85, b + 15.82], [a + 0.25, y + 2.85, b + 15.82], [0, 0, 1], { c: 0x14181c, rough: 0.1 });
    B.box(a + 0.2, a + 2.3, y, y + 0.9, b + 0.6, b + 15.4, { c: 0x17181a }, 'yY');
  }
  // Medical centre and helipads by the last corner.
  const ma = -212, my = g(ma, 40);
  B.box(ma, ma + 22, my - 0.5, my + 5, 24, 62, { ...cream, c: 0xf0ede4 }, 'y');
  B.quad([ma + 2, my + 2.9, 23.9], [ma + 20, my + 2.9, 23.9], [ma + 20, my + 4.6, 23.9], [ma + 2, my + 4.6, 23.9], [0, 0, -1], { l: LAYER.misc, g: 0.5 }, MISC.medical);
  B.quad([ma + 22.1, my + 2.9, 30], [ma + 22.1, my + 2.9, 48], [ma + 22.1, my + 4.6, 48], [ma + 22.1, my + 4.6, 30], [1, 0, 0], { l: LAYER.misc, g: 0.5 }, MISC.medical);
  for (const b of [44, 72]) {
    const a = ma - 24, y = g(a + 9, b + 9) + 0.12;
    B.quad([a, y, b], [a + 18, y, b], [a + 18, y, b + 18], [a, y, b + 18], [0, 1, 0], { l: LAYER.misc }, MISC.heli);
  }
}
