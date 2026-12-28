import * as THREE from 'three/webgpu';
import { float, mix, texture, vec2 } from 'three/tsl';
import { airU } from '../../env/Air';
import type { Track } from '../Track';

/**
 * The floodlights of the circuit. The light itself is the scene's own sun and sky light, white and from high up while
 * the circuit is open at night (Environment); this map says how much of it reaches each place: all of it on the road
 * and the stands, pools under the masts, next to nothing out on the plain. No lights per mast.
 */
const CELL = 8, W = 190, H = 330, X0 = -760, Z0 = -1310;
const data = new Uint8Array(W * H).fill(255);
const tex = new THREE.DataTexture(data, W, H, THREE.RedFormat, THREE.UnsignedByteType);
tex.magFilter = tex.minFilter = THREE.LinearFilter;
tex.wrapS = tex.wrapT = THREE.ClampToEdgeWrapping;
tex.unpackAlignment = 1;
tex.needsUpdate = true;
const at: [number, number] = [0, 11000];

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
/** 1 by day; at night how much of the floodlight reaches world position `p`. Multiply a material's colour by it. */
export const floodMask = (p: any): any => mix(float(1), texture(tex, p.xz.sub(vec2(at[0] + X0, at[1] + Z0)).div(vec2(W * CELL, H * CELL))).r, airU.night);

const smooth = (t: number) => (t <= 0 ? 0 : t >= 1 ? 1 : t * t * (3 - 2 * t));

/** Works the map out from the track, the masts and other lit places [x, z, radius, strength], in the track's own frame. */
export function fillFlood(track: Track, masts: { x: number; z: number }[], places: [number, number, number, number][]) {
  const near = new Float32Array(W * H).fill(1e9), pool = new Float32Array(W * H), lit = new Float32Array(W * H);
  // (Each only over the cells it can reach: every place for every cell took a quarter of a second.)
  const stamp = (x: number, z: number, reach: number, into: (k: number, d2: number) => void) => {
    const fx = (x - X0) / CELL - 0.5, fz = (z - Z0) / CELL - 0.5, n = reach / CELL;
    for (let j = Math.max(0, Math.ceil(fz - n)); j <= Math.min(H - 1, fz + n); j++) for (let i = Math.max(0, Math.ceil(fx - n)); i <= Math.min(W - 1, fx + n); i++) into(j * W + i, ((i - fx) ** 2 + (j - fz) ** 2) * CELL * CELL);
  };
  // Distance to the road (squared), from points along it.
  const p = track.at(0);
  for (let s = 0; s < track.length; s += 6) {
    track.at(s, p);
    stamp(p.x - at[0], p.z - at[1], 100, (k, d2) => { if (d2 < near[k]) near[k] = d2; });
  }
  for (const m of masts) stamp(m.x, m.z, 90, (k, d2) => { if (d2 < 8100) pool[k] = Math.max(pool[k], 1 - smooth(Math.sqrt(d2) / 90)); });
  for (const [x, z, r, s] of places) stamp(x, z, r * 1.4, (k, d2) => { lit[k] = Math.max(lit[k], 0.72 * s * (1 - smooth((Math.sqrt(d2) - r * 0.6) / (r * 0.8)))); });
  for (let k = 0; k < W * H; k++) data[k] = Math.round(255 * Math.min(1, Math.max(lit[k], 0.02 + 0.32 * (1 - smooth((Math.sqrt(near[k]) - 22) / 75)) + 0.38 * pool[k] * pool[k])));
  // The rim carries on to the horizon.
  for (let i = 0; i < W; i++) data[i] = data[(H - 1) * W + i] = 8;
  for (let j = 0; j < H; j++) data[j * W] = data[j * W + W - 1] = 8;
  tex.needsUpdate = true;
}
