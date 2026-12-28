import { PART } from '../types';

/**
 * Where a car comes apart. Metres: x + to the left, y from the ground, s back from the front bumper.
 * Door seams were read off the built bodies (their gap lines), so what comes off is the door one sees.
 */

/** Front door: front and rear edge at given heights, [s, y] from the bottom up. */
const DOORS: Record<string, { f: [number, number][]; r: [number, number][] }> = {
  aandhi: { f: [[1.71, 0.25], [1.665, 0.6], [1.7, 0.95]], r: [[2.7, 0.25], [2.96, 0.52], [3.04, 0.85], [3, 0.95]] },
  badshah: { f: [[1.455, 0.28], [1.373, 0.7], [1.44, 1.03]], r: [[2.48, 0.28], [2.52, 1.03]] },
  beast: { f: [[1.82, 0.36], [1.835, 1.15]], r: [[3.13, 0.36], [3.16, 1.15]] },
  bijli: { f: [[1.21, 0.35], [1.187, 0.9], [1.2, 1.06]], r: [[2.165, 0.35], [2.21, 1.06]] },
  chhotu: { f: [[0.972, 0.28], [1.02, 0.89]], r: [[1.932, 0.28], [1.932, 0.89]] },
  creta: { f: [[1.355, 0.37], [1.298, 0.75], [1.35, 1.05]], r: [[2.38, 0.37], [2.41, 1.05]] },
  dabba: { f: [[0.27, 0.52], [0.27, 1.1]], r: [[1.28, 0.53], [1.296, 1.1]] },
  dzire: { f: [[1.32, 0.3], [1.21, 0.43], [1.177, 0.75], [1.24, 1]], r: [[2.195, 0.3], [2.26, 1]] },
  ertiga: { f: [[1.24, 0.27], [1.13, 0.6], [1.12, 1]], r: [[2.12, 0.27], [2.12, 1.05]] },
  fortuner: { f: [[1.6, 0.49], [1.552, 0.6], [1.505, 1], [1.51, 1.12]], r: [[2.62, 0.49], [2.605, 1.12]] },
  kitsune: { f: [[1.5, 0.27], [1.45, 0.6], [1.49, 0.82]], r: [[2, 0.285], [2.45, 0.3], [2.65, 0.4], [2.77, 0.6], [2.81, 0.82]] },
  nexon: { f: [[1.242, 0.38], [1.25, 0.6], [1.27, 1]], r: [[2.243, 0.39], [2.28, 1]] },
  raftaar: { f: [[1.545, 0.23], [1.535, 0.5], [1.515, 0.76]], r: [[2.1, 0.235], [2.62, 0.265], [2.77, 0.43], [2.86, 0.66], [2.88, 0.76]] },
  shera: { f: [[1.47, 0.35], [1.425, 0.7], [1.4, 1.13]], r: [[2.485, 0.35], [2.49, 1.13]] },
  thar: { f: [[1.57, 0.49], [1.442, 0.66], [1.442, 1.04]], r: [[2.34, 0.49], [2.428, 0.58], [2.428, 1.04]] },
  toofan: { f: [[1.29, 0.275], [1.252, 0.6], [1.28, 0.87]], r: [[2.3, 0.28], [2.34, 0.87]] },
  wagonr: { f: [[1.116, 0.296], [1.08, 0.4], [1.02, 1.04]], r: [[2.1, 0.305], [2.12, 1.04]] },
};

const at = (l: [number, number][], y: number) => {
  if (y <= l[0][1]) return l[0][0];
  for (let i = 1; i < l.length; i++) if (y <= l[i][1]) return l[i - 1][0] + ((l[i][0] - l[i - 1][0]) * (y - l[i - 1][1])) / (l[i][1] - l[i - 1][1]);
  return l[l.length - 1][0];
};

/** What the body has told about itself (see Body). */
export interface Sizes {
  id: string;
  f1: boolean;
  W: number;
  H: number;
  L: number;
  /** s of the axles, wheel radius, height of the lamps, s where the windscreen starts. */
  fo: number;
  ro: number;
  r: number;
  headY: number;
  screen: number;
  /** Mirrors: centre of the left one, or null. */
  mirror: { x: number; y: number; s: number } | null;
}

/** What a mesh is for the cutting: painted skin, window, the screen, anything else. */
export type Skin = 'paint' | 'gap' | 'glass' | 'screen' | 'mirror' | 'lamp' | 'other';

/** Whether a triangle (its middle, and how far up it faces) belongs to the part. */
export function partOf(z: Sizes, bit: number, skin: Skin, x: number, y: number, s: number, up: number): boolean {
  const ax = Math.abs(x);
  if (z.f1) {
    const u = s - z.fo;
    if (bit === PART.frontWing) return u < -0.46 && (y < 0.3 || u < -1.02);
    if (bit === PART.rearWing) return u > 3.5 && y > 0.52 && ax < 0.62;
    if (bit === PART.mirrorL || bit === PART.mirrorR) return ax > 0.4 && ax < 0.75 && y > 0.6 && y < 0.8 && u > 0.8 && u < 1.15 && x > 0 === (bit === PART.mirrorL);
    // (Its "bumpers" are the nose's crash box and the diffuser: they go with the wings.)
    return false;
  }
  const door = DOORS[z.id];
  if (!door) return false;
  switch (bit) {
    case PART.bonnet:
      return (skin === 'paint' || skin === 'gap') && up > 0.3 && s > 0.1 && s < z.screen + 0.02 && ax < (0.78 + 0.05 * s) * z.W * 0.5 && y > z.headY - 0.05;
    case PART.bumperF:
      return skin !== 'lamp' && s < z.fo - z.r - 0.05 && s < 0.62 && y < z.headY - 0.09;
    case PART.bumperR:
      return skin !== 'lamp' && s > z.ro + z.r + 0.05 && y < Math.max(0.55, z.headY - 0.04);
    case PART.doorL:
    case PART.doorR: {
      if (x > 0 !== (bit === PART.doorL) || ax < z.W * 0.31) return false;
      const f = at(door.f, y), r = at(door.r, y), top = door.f[door.f.length - 1][1];
      if (s < f + 0.004 || s > r - 0.004 || y < Math.min(door.f[0][1], door.r[0][1]) - 0.02) return false;
      if (skin === 'glass') return true;
      return y < top + 0.05;
    }
    case PART.mirrorL:
    case PART.mirrorR: {
      const m = z.mirror;
      return !!m && x > 0 === (bit === PART.mirrorL) && ax > m.x - 0.16 && ax > z.W * 0.42 && Math.abs(y - m.y) < 0.16 && Math.abs(s - m.s) < 0.2;
    }
  }
  return false;
}

/** The parts a body has at all. */
export const partsOf = (z: Sizes) =>
  z.f1 ? PART.frontWing | PART.rearWing | PART.mirrorL | PART.mirrorR : DOORS[z.id] ? PART.bonnet | PART.bumperF | PART.bumperR | PART.doorL | PART.doorR | (z.mirror ? PART.mirrorL | PART.mirrorR : 0) : 0;
