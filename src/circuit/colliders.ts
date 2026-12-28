/** The circuit in the physics. No three.js: the checks without a screen use it as the game does. */
import type { Track } from './Track.ts';
import { solids, type Solid } from './surfaceMesh.ts';

/** `Surface` numbers (sim/SimBridge.ts, not imported: it needs the bundler). */
const SURFACE: Record<Solid['ground'], number> = { asphalt: 0, kerb: 4, grass: 5, gravel: 6, wall: 0, tyres: 7 };

interface Sim { addTrimesh(pos: Float32Array, idx: Uint32Array, surface: never, smooth?: boolean): number; removeStatic(id: number): unknown }

/**
 * Cuts the solids into squares of `cell` metres: a car then only looks at the ground it is on (a third off the cost of
 * a step with ten cars, against a few large pieces), and adding them can be spread over some frames.
 */
export function pieces(list: Solid[], cell = 120): Solid[] {
  const out: Solid[] = [];
  for (const m of list) {
    const by = new Map<number, number[]>();
    for (let i = 0; i < m.idx.length; i += 3) {
      const v = m.idx[i] * 3, k = (Math.floor(m.pos[v] / cell) + 500) * 4096 + Math.floor(m.pos[v + 2] / cell) + 500;
      let l = by.get(k);
      if (!l) by.set(k, (l = []));
      l.push(m.idx[i], m.idx[i + 1], m.idx[i + 2]);
    }
    for (const l of by.values()) {
      const at = new Map<number, number>(), pos: number[] = [], idx = new Uint32Array(l.length);
      l.forEach((v, i) => {
        let q = at.get(v);
        if (q === undefined) { at.set(v, (q = pos.length / 3)); pos.push(m.pos[v * 3], m.pos[v * 3 + 1], m.pos[v * 3 + 2]); }
        idx[i] = q;
      });
      out.push({ pos: Float32Array.from(pos), idx, ground: m.ground });
    }
  }
  return out;
}

export const addPiece = (sim: Sim, p: Solid) => sim.addTrimesh(p.pos, p.idx, SURFACE[p.ground] as never, true);

/** Everything at once (about a second). Returns what takes it away again. */
export function addColliders(track: Track, sim: Sim): () => void {
  const ids = pieces(solids(track)).map((p) => addPiece(sim, p));
  return () => ids.forEach((id) => id && sim.removeStatic(id));
}
