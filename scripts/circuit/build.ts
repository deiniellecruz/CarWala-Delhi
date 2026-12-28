/**
 * Buddh International Circuit from OpenStreetMap to public/circuits/buddh.json (what src/circuit/Track.ts reads).
 *
 *   node scripts/circuit/build.ts
 *
 * The lap's line and the pit lane come from data/osm/buddh.json (© OpenStreetMap contributors). The map has points
 * every 5 to 280 m: they are joined by the smoothest line that stays within a few decimetres of them, sampled every
 * 2 m and scaled to the official 5125 m. What the map does not have (widths, heights, banking, run-off) is set below
 * from published descriptions of the circuit: about 14 m up from turn 1 to turn 3, 20 m wide into turns 3 and 4,
 * gradients of up to 10 % up and 8 % down, the long banked turns 10-11-12, a climb to turn 15 and the drop to 16.
 */
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const LENGTH = 5125, ORIGIN: P = [0, 11000];
/** The lap in OSM: way ids in driving order. */
const LAP = [188020620, 188020619, 169886195, 188020614, 188020617, 188020613], PIT = 188019426;
/** Metres along the map's lap where the line is: pole is 230 m before turn 1. */
const START_RAW = 4472;
type P = [number, number];

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const smooth = (t: number) => { t = clamp(t, 0, 1); return t * t * (3 - 2 * t); };
const hyp = (a: P, b: P) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const r = (v: number, d: number) => +v.toFixed(d);

// ---------------------------------------------------------------------------------------------------- the map's lines
const osm = JSON.parse(readFileSync(ROOT + 'data/osm/buddh.json', 'utf8')) as { elements: { type: string; id: number; geometry?: { lat: number; lon: number }[] }[] };
const LAT = 28.3505, LON = 77.535, KX = 111320 * Math.cos((LAT * Math.PI) / 180), KY = 110850;
const way = (id: number): P[] => osm.elements.find((e) => e.type === 'way' && e.id === id)!.geometry!.map((p) => [(LON - p.lon) * KX, (p.lat - LAT) * KY]);
const raw: P[] = [];
for (const id of LAP) for (const p of way(id)) if (!raw.length || hyp(raw[raw.length - 1], p) > 0.5) raw.push(p);
if (hyp(raw[0], raw[raw.length - 1]) < 1) raw.pop();

/** Points every `step` m (exactly n of them) along a polyline. */
function along(pts: P[], closed: boolean, n: number, from = 0): P[] {
  const all = closed ? [...pts, pts[0]] : pts, cum = [0];
  for (let i = 1; i < all.length; i++) cum.push(cum[i - 1] + hyp(all[i - 1], all[i]));
  const len = cum[cum.length - 1], out: P[] = [];
  let j = 0;
  for (let i = 0; i < n; i++) {
    let s = closed ? (from + (i * len) / n) % len : (i * len) / (n - 1);
    if (s < cum[j]) j = 0;
    while (j < all.length - 2 && cum[j + 1] < s) j++;
    const t = (s - cum[j]) / (cum[j + 1] - cum[j]);
    out.push([all[j][0] + (all[j + 1][0] - all[j][0]) * t, all[j][1] + (all[j + 1][1] - all[j][1]) * t]);
  }
  return out;
}
const total = (p: P[], closed: boolean) => p.reduce((a, q, i) => a + (i ? hyp(p[i - 1], q) : closed ? hyp(p[p.length - 1], q) : 0), 0);

/**
 * The smoothest curve near the points: least (distance to them)² + lambda (change of curvature)². Conjugate gradients
 * on the normal equations. `hold` weighs single points.
 */
function fair(pts: P[], closed: boolean, reach: number, step: number, hold?: (i: number) => number): P[] {
  const n = pts.length, lam = (reach / step) ** 6;
  const D = (v: Float64Array, out: Float64Array) => {
    out.fill(0);
    for (let i = 0; i < (closed ? n : n - 3); i++) {
      const a = i, b = (i + 1) % n, c = (i + 2) % n, d = (i + 3) % n, e = (v[d] - 3 * v[c] + 3 * v[b] - v[a]) * lam;
      out[a] -= e; out[b] += 3 * e; out[c] -= 3 * e; out[d] += e;
    }
    for (let i = 0; i < n; i++) out[i] += v[i] * (hold ? hold(i) : 1);
  };
  const res = [0, 1].map((k) => {
    const x = Float64Array.from(pts, (p) => p[k]), b = Float64Array.from(pts, (p, i) => p[k] * (hold ? hold(i) : 1)), Ax = new Float64Array(n);
    D(x, Ax);
    const g = b.map((v, i) => v - Ax[i]), p = Float64Array.from(g), Ap = new Float64Array(n);
    let rr = g.reduce((a, v) => a + v * v, 0);
    for (let it = 0; it < 20000 && rr > 1e-14; it++) {
      D(p, Ap);
      const al = rr / p.reduce((a, v, i) => a + v * Ap[i], 0);
      let r2 = 0;
      for (let i = 0; i < n; i++) { x[i] += al * p[i]; g[i] -= al * Ap[i]; r2 += g[i] * g[i]; }
      const be = r2 / rr;
      rr = r2;
      for (let i = 0; i < n; i++) p[i] = g[i] + be * p[i];
    }
    return x;
  });
  return Array.from({ length: n }, (_, i) => [res[0][i], res[1][i]] as P);
}

const N = Math.round(LENGTH / 2);
let line = along(raw, true, N, START_RAW);
line = fair(line, true, 7, 2);
line = along(line, true, N);
line = fair(line, true, 3, 2);
// scaled about the start line to the official length
const scale = LENGTH / total(line, true), o0 = line[0];
line = along(line.map((p) => [o0[0] + (p[0] - o0[0]) * scale, o0[1] + (p[1] - o0[1]) * scale] as P), true, N);
const STEP = LENGTH / N;
const at = (i: number) => ((i % N) + N) % N;
const dir: P[] = line.map((_, i) => { const a = line[at(i - 1)], b = line[at(i + 1)], l = hyp(a, b); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l]; });
const kOf = (pts: P[], i: number, closed = true) => {
  const n = pts.length, a = pts[closed ? (i + n - 1) % n : Math.max(0, i - 1)], b = pts[i], c = pts[closed ? (i + 1) % n : Math.min(n - 1, i + 1)];
  const ux = b[0] - a[0], uz = b[1] - a[1], vx = c[0] - b[0], vz = c[1] - b[1], l = (Math.hypot(ux, uz) + Math.hypot(vx, vz)) / 2;
  return l ? Math.atan2(uz * vx - ux * vz, ux * vx + uz * vz) / l : 0; // + left (x west, z north)
};
const k = line.map((_, i) => kOf(line, i));

// ---------------------------------------------------------------------------------------------------- along the lap
/** Smooth steps between [s, value] pairs, closed. */
function steps(list: [number, number][]) {
  return (s: number) => {
    let j = list.length - 1;
    for (let i = 0; i < list.length; i++) if (list[i][0] <= s) j = i;
    if (s < list[0][0]) j = list.length - 1;
    const a = list[j], b = list[(j + 1) % list.length], len = (b[0] - a[0] + LENGTH) % LENGTH || LENGTH, t = ((s - a[0] + LENGTH) % LENGTH) / len;
    return a[1] + (b[1] - a[1]) * smooth(t);
  };
}
function blur(v: number[], sigma: number) {
  const m = Math.ceil((sigma * 3) / STEP), w = Array.from({ length: 2 * m + 1 }, (_, i) => Math.exp(-0.5 * (((i - m) * STEP) / sigma) ** 2)), sum = w.reduce((a, b) => a + b);
  return v.map((_, i) => w.reduce((a, q, j) => a + q * v[at(i + j - m)], 0) / sum);
}
const sOf = (i: number) => i * STEP;
const col = (f: (s: number) => number, sigma = 0) => { const v = line.map((_, i) => f(sOf(i))); return sigma ? blur(v, sigma) : v; };

/** Heights over the lowest part of the site, m. */
const HEIGHT = steps([[0, 4.2], [215, 3.2], [350, 2.2], [535, 15.6], [640, 16.6], [760, 16.4], [960, 5.6], [1120, 3.2], [1540, 3], [1890, 12.4], [1985, 13], [2200, 5.6], [2340, 6.4], [2470, 9.4], [2600, 6.2], [2680, 6.8],
  [2760, 4], [2850, 6.4], [2950, 4.8], [3110, 1], [3300, 5], [3440, 8], [3520, 7.4], [3700, 2.4], [3800, 1.6], [3930, 3], [4040, 3], [4230, 9], [4300, 9.4], [4540, 3.6], [4680, 3.2], [4900, 4.4]]);
const yc = blur(col(HEIGHT), 28).map((v) => v + 6); // the city's bare ground is at 0: well above it everywhere
/** White line to the left and right of the centre line. */
const wl = col(steps([[0, 7.5], [170, 7.5], [235, 7], [300, 6], [420, 6], [500, 7], [590, 12.5], [640, 10], [720, 7], [900, 7], [1650, 7], [1820, 12.5], [1900, 11], [1990, 7], [2100, 6.5], [2420, 6.5], [2560, 6.5], [2860, 6], [3080, 6], [3170, 7.5], [3480, 7.5], [3600, 6], [4020, 6], [4180, 6.5], [4330, 6.5], [4440, 6], [4560, 6.5], [4700, 7], [4800, 7.5]]), 12);
const wr = col(steps([[0, 7.5], [170, 7.5], [235, 7], [300, 6], [500, 6.5], [590, 8.5], [640, 8], [720, 7], [900, 7], [1650, 7], [1820, 8.5], [1900, 8], [1990, 7], [2100, 6.5], [2420, 6.5], [2560, 6.5], [2860, 6], [3080, 6], [3170, 6.5], [3480, 6.5], [3600, 6], [4020, 6], [4180, 6.5], [4330, 6.5], [4440, 6], [4560, 6.5], [4700, 7], [4800, 7.5]]), 12);
/** Cross fall: a flat plane of about 1.2 % on straights, up to 3 % into corners, 10 % in the bowl of 10-11-12. */
const kSoft = blur(k, 16);
const kWide = blur(k, 130);
const bank = blur(line.map((_, i) => {
  // (On a straight it falls one way too, towards the inside of the bends around it: water has to go somewhere.)
  const s = sOf(i), into = -clamp(kSoft[i] * 1.6, -0.032, 0.032), rest = -0.012 * Math.tanh(kWide[i] * 900), bowl = smooth((s - 3130) / 80) * smooth((3540 - s) / 80);
  return (into + rest * (1 - Math.min(1, Math.abs(into) / 0.02))) * (1 - bowl) + 0.1 * bowl;
}), 14).map((v) => Math.atan(v));
const slope = line.map((_, i) => (yc[at(i + 1)] - yc[at(i - 1)]) / (2 * STEP));

// ---------------------------------------------------------------------------------------------------- the pit lane
const near = (p: P) => { let b = 0, m = 1e9; for (let i = 0; i < N; i++) { const d = (line[i][0] - p[0]) ** 2 + (line[i][1] - p[1]) ** 2; if (d < m) { m = d; b = i; } } return b; };
/** (s, d) of a point next to the lap. */
const foot = (p: P): [number, number] => { const i = near(p), q = line[i], h = dir[i], ex = p[0] - q[0], ez = p[1] - q[1]; return [sOf(i) + ex * h[0] + ez * h[1], ex * h[1] - ez * h[0]]; };
const pitRaw = way(PIT).map((p) => [o0[0] + (p[0] - o0[0]) * scale, o0[1] + (p[1] - o0[1]) * scale] as P);
let lane = along(pitRaw, false, Math.round(total(pitRaw, false) / 2) + 1);
// along the straight the lane runs dead parallel to the track, 17.5 m from its centre line (the map wobbles there)
const PIT_D = 17.5;
lane = lane.map((p) => {
  const [s, d] = foot(p), t = smooth((s - 4900) / 90) * smooth((LENGTH + 60 - (s < 2000 ? s + LENGTH : s)) / 90), ss = s < 2000 ? s + LENGTH : s;
  if (ss < 4900 || ss > LENGTH + 60 || d > 0) return p;
  const i = at(Math.floor(s / STEP)), f = s / STEP - Math.floor(s / STEP), h = dir[i], q = line[i], e = d + (-PIT_D - d) * t;
  return [q[0] + h[0] * f * STEP + h[1] * e, q[1] + h[1] * f * STEP - h[0] * e] as P;
});
lane = fair(lane, false, 9, 2, (i) => (i < 3 || i > 1e9 ? 20 : 1));
// from where it leaves the track to where it is back on it
let a0 = 0, a1 = lane.length - 1;
while (a0 < lane.length / 2 && -foot(lane[a0])[1] < wr[near(lane[a0])] - 2) a0++;
while (a1 > lane.length / 2 && -foot(lane[a1])[1] < wr[near(lane[a1])] - 2) a1--;
lane = lane.slice(a0, a1 + 1);
const pitLen = total(lane, false), PN = Math.round(pitLen / 2) + 1;
lane = along(lane, false, PN);
const PSTEP = pitLen / (PN - 1);
/** Height of the track's own plane at (s, d). */
const plane = (s: number, d: number) => { const f = s / STEP, i = Math.floor(f), t = f - i, a = at(i), b = at(i + 1); return yc[a] + (yc[b] - yc[a]) * t + d * Math.tan(bank[a] + (bank[b] - bank[a]) * t); };
let lastS = foot(lane[0])[0];
const pitFoot = lane.map((p) => { let [s, d] = foot(p); if ((s - lastS + 1.5 * LENGTH) % LENGTH - LENGTH / 2 < 0) s = lastS; lastS = s; return [s, d] as [number, number]; });
let py = pitFoot.map(([s, d]) => plane(s, clamp(d, -wr[near(line[at(Math.round(s / STEP))])] - 3, 0)));
for (let it = 0; it < 60; it++) py = py.map((v, i) => { if (i < 8 || i > PN - 9) return v; return (py[i - 1] + v + py[i + 1]) / 3; });
const LIMIT_FROM = 95, LIMIT_TO = pitLen - 40;
// ten boxes, 16 m apart, on the straight part before and past the line
const boxU0 = (() => { let b = 0, m = 1e9; pitFoot.forEach(([s], i) => { const e = Math.abs(((s + LENGTH / 2) % LENGTH) - LENGTH / 2 + 118); if (e < m) { m = e; b = i; } }); return b * PSTEP; })();

// ---------------------------------------------------------------------------------------------------- beside the track
/** s0, s1, side (+1 left), asphalt out to, gravel out to, barrier at: metres from the white line. Later ones win. */
const ZONES: [number, number, 1 | -1, number, number, number][] = [
  [0, LENGTH, 1, 0, 0, 13], [0, LENGTH, -1, 0, 0, 13],
  [4880, 5125, 1, 3, 0, 5.5], [0, 170, 1, 3, 0, 5.5], // the main stand
  [215, 330, 1, 14, 34, 42], [240, 300, -1, 4, 0, 14], // 1
  [340, 470, -1, 6, 0, 16], // 2
  [560, 760, 1, 26, 40, 48], // 3
  [1770, 1985, 1, 44, 74, 84], // 4
  [2390, 2650, -1, 16, 36, 44], // 5, 6
  [2620, 2800, 1, 10, 24, 32], // 7
  [2800, 2900, 1, 16, 0, 28], [2850, 3000, -1, 14, 30, 38], // 8, 9
  [3150, 3580, 1, 20, 40, 48], // 10, 11, 12
  [3740, 3900, -1, 14, 28, 36], [3905, 4060, 1, 12, 24, 32], // 13, 14
  [4150, 4420, 1, 24, 44, 54], // 15
  [4590, 4720, -1, 12, 0, 40], // 16 (the pit lane is out there)
];
const side = (sd: 1 | -1, c: 3 | 4 | 5) => blur(line.map((_, i) => { const s = sOf(i); let v = 0; for (const z of ZONES) if (z[2] === sd && s >= z[0] && s <= z[1]) v = z[c]; return v; }), 14);
const zone = { al: side(1, 3), ar: side(-1, 3), gl: side(1, 4), gr: side(-1, 4), bl: side(1, 5), br: side(-1, 5) };
// no closer to another part of the lap than half way, nor past the middle of a bend on its inside
const room: Record<string, number[]> = {};
for (const [b, w, sd] of [['bl', wl, 1], ['br', wr, -1]] as const) {
  const cap = line.map((p, i) => {
    let m = 90;
    for (let j = 0; j < N; j++) {
      const da = Math.min(at(i - j), at(j - i)) * STEP;
      if (da < 30) continue;
      const ex = line[j][0] - p[0], ez = line[j][1] - p[1], side = (ex * dir[i][1] - ez * dir[i][0]) * sd;
      if (side <= 0) continue;
      // the circle through p, tangent to the lap, that touches j: no point on the normal nearer than its centre belongs to j
      const R = (ex * ex + ez * ez) / (2 * side);
      m = Math.min(m, R);
    }
    if (k[i] * sd > 1e-4) m = Math.min(m, 0.92 / (k[i] * sd));
    return m;
  });
  room[b] = cap.map((_, i) => { let m = 90; for (let j = -4; j <= 4; j++) m = Math.min(m, cap[at(i + j)]); return m; });
  zone[b] = blur(zone[b].map((v, i) => { let m = v; for (let j = -10; j <= 10; j++) m = Math.min(m, cap[at(i + j)] * 0.94 - w[at(i + j)] - 1); return Math.max(1.5, m); }), 5);
}
// The lane: 4 m either side of its middle, 9 m to the right in front of the garages; barrier 3 m farther (the garages' fronts there).
const PIT_L = 4, PIT_R = 9;
const uOf = (i: number) => i * PSTEP, work = lane.map((_, i) => smooth((uOf(i) - boxU0 + 60) / 40) * smooth((boxU0 + 9 * 16 + 52 - uOf(i)) / 40));
const pr = work.map((w) => 4 + (PIT_R - 4) * w), po = work.map((w, i) => pr[i] + 3 * (1 - w));
const laneDir = lane.map((_, i) => { const a = lane[Math.max(0, i - 1)], b = lane[Math.min(PN - 1, i + 1)], l = hyp(a, b); return [(b[0] - a[0]) / l, (b[1] - a[1]) / l] as P; });
const aheadOf = (s: number) => (s < 2000 ? s + LENGTH : s);
/** d of a line `off(i)` to the right of the lane, by s. */
const edgeBy = (off: (i: number) => number) => {
  const q = lane.map((p, i) => { const e = off(i), [s, d] = foot([p[0] - laneDir[i][1] * e, p[1] + laneDir[i][0] * e]); return [aheadOf(s), d] as [number, number]; });
  return (s: number) => { s = aheadOf(s); for (let i = 1; i < q.length; i++) if (q[i][0] >= s) { const a = q[i - 1], b = q[i], t = clamp((s - a[0]) / Math.max(0.01, b[0] - a[0]), 0, 1); return a[1] + (b[1] - a[1]) * t; } return q[q.length - 1][1]; };
};
const laneL = edgeBy(() => -PIT_L), laneR = edgeBy((i) => pr[i]), laneO = edgeBy((i) => po[i]);
// the pit wall between the lane and the straight; past its ends the barrier stands outside the lane
const pitWall: [number, number] = [LENGTH * 2, 0], inS = pitFoot[0][0], outS = aheadOf(pitFoot[PN - 1][0]);
const el: number[] = new Array(N).fill(0), er: number[] = new Array(N).fill(0), eo: number[] = new Array(N).fill(0); // the lane's edges from the white line, 0: no lane here
for (let i = 0; i < N; i++) { const s = aheadOf(sOf(i)); if (s < inS || s > outS) continue; if (-laneL(s) - wr[i] > 2.6 && s > 4600) { pitWall[0] = Math.min(pitWall[0], s); pitWall[1] = Math.max(pitWall[1], s); } }
for (let i = 0; i < N; i++) {
  const s = aheadOf(sOf(i));
  if (s < inS || s > outS) continue;
  el[i] = Math.max(0.01, -laneL(s) - wr[i]); er[i] = -laneR(s) - wr[i]; eo[i] = -laneO(s) - wr[i];
  if (s >= pitWall[0] && s <= pitWall[1]) zone.br[i] = Math.min(el[i] - 0.5, 5.2 + 9 * (1 - smooth((s - 4720) / 80)));
  else zone.br[i] = eo[i];
}
// eases out to the lane's outer barrier before it begins and after it ends
for (const [i0, dir] of [[Math.floor(inS / STEP), -1], [Math.ceil(outS / STEP) % N, 1]] as const) { const v = zone.br[at(i0 - dir * 2)]; for (let q = -2; q < 14; q++) { const i = at(i0 + dir * q); zone.br[i] = v + (zone.br[i] - v) * smooth(q / 13); } }
for (const [a, g, b] of [['al', 'gl', 'bl'], ['ar', 'gr', 'br']] as const) for (let i = 0; i < N; i++) {
  zone[a][i] = Math.min(zone[a][i], zone[b][i] - 0.6);
  zone[g][i] = Math.min(zone[g][i], zone[b][i] - 0.6);
  if (zone[g][i] < zone[a][i] + 2) zone[g][i] = 0;
}

// ---------------------------------------------------------------------------------------------------- racing line
// the path of least curvature between the lines, a car's half width and a little in from them
const lineD = (() => {
  let step = 8, n = Math.round(N / step), d = new Float64Array(n);
  for (;;) {
    const m = N / n, id = Array.from({ length: n }, (_, i) => at(Math.round(i * m)));
    const lo = id.map((i) => -wr[i] + 1.25), hi = id.map((i) => wl[i] - 1.25), nx = id.map((i) => dir[i][1]), nz = id.map((i) => -dir[i][0]), cx = id.map((i) => line[i][0]), cz = id.map((i) => line[i][1]);
    const X = (i: number) => { i = (i + 2 * n) % n; return cx[i] + nx[i] * d[i]; }, Z = (i: number) => { i = (i + 2 * n) % n; return cz[i] + nz[i] * d[i]; };
    // least sum of curvature² x length: curvature is the second difference across the path / spacing², both from the last round
    const e = new Float64Array(n), w = new Float64Array(n), mx = new Float64Array(n), mz = new Float64Array(n);
    const J = (i: number) => (i + 2 * n) % n;
    for (let round = 0; round < 60; round++) {
      for (let i = 0; i < n; i++) {
        const tx = X(i + 1) - X(i - 1), tz = Z(i + 1) - Z(i - 1), l = Math.hypot(tx, tz);
        mx[i] = tz / l; mz[i] = -tx / l; w[i] = (l / 2) ** -3 * 1e3;
        e[i] = (X(i - 1) - 2 * X(i) + X(i + 1)) * mx[i] + (Z(i - 1) - 2 * Z(i) + Z(i + 1)) * mz[i];
      }
      for (let it = 0; it < 200; it++) for (let i = 0; i < n; i++) {
        const a = J(i - 1), b = J(i + 1), ca = mx[a] * nx[i] + mz[a] * nz[i], c0 = -2 * (mx[i] * nx[i] + mz[i] * nz[i]), cb = mx[b] * nx[i] + mz[b] * nz[i];
        const v = clamp(d[i] - (1.5 * (w[a] * e[a] * ca + w[i] * e[i] * c0 + w[b] * e[b] * cb)) / (w[a] * ca * ca + w[i] * c0 * c0 + w[b] * cb * cb), lo[i], hi[i]), q = v - d[i];
        d[i] = v; e[a] += q * ca; e[i] += q * c0; e[b] += q * cb;
      }
    }
    if (step === 1) return blur([...d], 4);
    const o = d, nn = Math.round(N / (step /= 2));
    d = new Float64Array(nn).map((_, i) => { const f = (i * n) / nn, a = Math.floor(f); return o[a % n] + (o[(a + 1) % n] - o[a % n]) * (f - a); });
    n = nn;
  }
})();
const path = line.map((p, i) => [p[0] + dir[i][1] * lineD[i], p[1] - dir[i][0] * lineD[i]] as P);
const lineK = blur(path.map((_, i) => kOf(path, i)), 5);
/** What 1 g sideways allows there (a banked road helps), m/s. */
const lineV = lineK.map((q, i) => Math.min(100, Math.sqrt((9.81 * (1 + Math.max(0, -Math.sign(q) * Math.tan(bank[i])))) / Math.max(1e-4, Math.abs(q)))));

// ---------------------------------------------------------------------------------------------------- corners
const NAMES: [number, string, 1 | -1, number, number][] = [[1, 'Turn 1', -1, 180, 300], [2, 'Turn 2', 1, 330, 480], [3, 'Turn 3', -1, 570, 700], [4, 'Turn 4', -1, 1850, 1980], [5, 'Turn 5', 1, 2430, 2510], [6, 'Turn 6', 1, 2560, 2630],
  [7, 'Turn 7', -1, 2630, 2690], [8, 'Turn 8', -1, 2790, 2850], [9, 'Turn 9', 1, 2860, 2930], [10, 'Turn 10', -1, 3170, 3270], [11, 'Turn 11', -1, 3270, 3420], [12, 'Turn 12', -1, 3440, 3530], [13, 'Turn 13', 1, 3780, 3870],
  [14, 'Turn 14', -1, 3910, 3970], [15, 'Turn 15', -1, 4170, 4320], [16, 'Turn 16', 1, 4590, 4670]];
const corners = NAMES.map(([n, name, d, s0, s1]) => {
  let b = -1;
  const kk = blur(k, 6);
  for (let i = 0; i < N; i++) if (sOf(i) >= s0 && sOf(i) <= s1 && (b < 0 || kk[i] * d > kk[b] * d)) b = i;
  if (kk[b] * d <= 0) throw new Error(`${name} does not turn ${d > 0 ? 'left' : 'right'}`);
  return { n, name, s: r(sOf(b), 1), dir: d, v: r(Math.min(...lineV.slice(Math.max(0, b - 15), b + 16)), 1) };
});

// ---------------------------------------------------------------------------------------------------- kerbs
/** side, from, to, width, kind (0 flat red and white, 1 raised "sausage" behind it). Apex kerbs inside, exit kerbs outside. */
const kerbs: { side: 1 | -1; a: number; b: number; w: number; kind: 0 | 1 }[] = [];
const kerbFrom = (sd: 1 | -1, a: number, b: number, w: number, kind: 0 | 1 = 0) => kerbs.push({ side: sd, a, b, w, kind });
kerbFrom(-1, 222, 268, 1.6, 1); kerbFrom(1, 262, 330, 1.8); kerbFrom(1, 330, 480, 1.2); kerbFrom(-1, 440, 505, 1.4);
kerbFrom(-1, 612, 668, 1.6, 1); kerbFrom(1, 655, 735, 2); kerbFrom(-1, 1893, 1948, 1.8, 1); kerbFrom(1, 1938, 2025, 2);
kerbFrom(1, 2435, 2500, 1.6); kerbFrom(1, 2562, 2630, 1.6); kerbFrom(-1, 2490, 2555, 1.6); kerbFrom(-1, 2634, 2680, 1.6); kerbFrom(1, 2668, 2740, 1.8);
kerbFrom(-1, 2803, 2850, 1.8, 1); kerbFrom(1, 2862, 2910, 1.8, 1); kerbFrom(-1, 2900, 2985, 1.8);
kerbFrom(-1, 3170, 3270, 1.4); kerbFrom(-1, 3400, 3525, 1.6); kerbFrom(1, 3505, 3600, 2);
kerbFrom(1, 3778, 3868, 1.6); kerbFrom(-1, 3860, 3910, 1.6); kerbFrom(-1, 3925, 3965, 1.6); kerbFrom(1, 3950, 4035, 1.8);
kerbFrom(-1, 4185, 4300, 1.6); kerbFrom(1, 4295, 4390, 2); kerbFrom(1, 4605, 4665, 1.6); kerbFrom(-1, 4665, 4735, 1.6);

// ---------------------------------------------------------------------------------------------------- the land round it
const CELL = 20, PAD = 260;
const xs = line.map((p) => p[0]), zs = line.map((p) => p[1]);
const gx0 = Math.floor((Math.min(...xs) - PAD) / CELL) * CELL, gz0 = Math.floor((Math.min(...zs) - PAD) / CELL) * CELL;
const gw = Math.ceil((Math.max(...xs) + PAD - gx0) / CELL) + 1, gh = Math.ceil((Math.max(...zs) + PAD - gz0) / CELL) + 1;
const land: number[] = [];
for (let j = 0; j < gh; j++) for (let i = 0; i < gw; i++) {
  const x = gx0 + i * CELL, z = gz0 + j * CELL;
  let sw = 0, sy = 0, m = 1e9;
  for (let q = 0; q < N; q += 5) { const d2 = (line[q][0] - x) ** 2 + (line[q][1] - z) ** 2, w = 1 / (d2 + 300) ** 1.6; sw += w; sy += w * yc[q]; m = Math.min(m, d2); }
  // farther out it settles to the plain, with low swells
  const far = smooth((Math.sqrt(m) - 60) / 200), plain = 9 + 1.2 * Math.sin(x * 0.011 + 1) * Math.cos(z * 0.009);
  land.push(Math.round(((sy / sw) * (1 - far) + plain * far) * 100));
}

// ---------------------------------------------------------------------------------------------------- out
const c = <T extends number>(v: T[], d: number) => v.map((q) => r(q, d));
/** Only the samples beside the lane, in its order. */
const ofLane = (v: number[]) => c([...v.keys()].filter((i) => el[i] > 0).sort((a, b) => aheadOf(sOf(a)) - aheadOf(sOf(b))).map((i) => v[i]), 2);
const out = {
  name: 'Buddh International Circuit', credit: '© OpenStreetMap contributors', length: LENGTH, origin: ORIGIN,
  x: c(xs, 3), z: c(zs, 3), y: c(yc, 3), bank: c(bank, 4), wl: c(wl, 2), wr: c(wr, 2), k: c(blur(k, 2), 5),
  al: c(zone.al, 1), ar: c(zone.ar, 1), gl: c(zone.gl, 1), gr: c(zone.gr, 1), bl: c(zone.bl, 2), br: c(zone.br, 2), ml: c(room.bl, 1), mr: c(room.br, 1),
 
  line: { d: c(lineD, 2), v: c(lineV, 1) }, corners, sectors: [corners[3].s + 130, corners[11].s + 60].map(Math.round), kerbs,
  pit: { length: r(pitLen, 2), x: c(lane.map((p) => p[0]), 3), z: c(lane.map((p) => p[1]), 3), y: c(py, 3), enter: r((pitFoot[0][0] + LENGTH) % LENGTH, 1), exit: r((pitFoot[PN - 1][0] + LENGTH) % LENGTH, 1), limitFrom: LIMIT_FROM, limitTo: r(LIMIT_TO, 1), box0: r(boxU0, 1), boxGap: 16, left: PIT_L, right: PIT_R, r: c(pr, 2), o: c(po, 2), from: r(sOf(el.findIndex((v, i) => v > 0 && sOf(i) > 2000)), 1), el: ofLane(el), er: ofLane(er), eo: ofLane(eo), wall: pitWall.map((v) => r(v % LENGTH, 1)) },
  land: { x0: gx0, z0: gz0, cell: CELL, w: gw, h: gh, y: land },
};
const text = JSON.stringify(out);
writeFileSync(ROOT + 'public/circuits/buddh.json', text);
const off = raw.map((p) => { const q: P = [o0[0] + (p[0] - o0[0]) * scale, o0[1] + (p[1] - o0[1]) * scale]; return Math.abs(foot(q)[1]); }).sort((a, b) => a - b);
console.log(`buddh.json ${(text.length / 1024).toFixed(0)} KB, ${N} points every ${STEP.toFixed(3)} m, scale ${scale.toFixed(4)}; off the map's points: median ${off[off.length >> 1].toFixed(2)} m, worst ${off[off.length - 1].toFixed(2)} m`);
console.log('heights', Math.min(...yc).toFixed(1), Math.max(...yc).toFixed(1), 'slope', (Math.min(...slope) * 100).toFixed(1), (Math.max(...slope) * 100).toFixed(1), '%');
console.log('pit', out.pit.length, 'enter', out.pit.enter, 'exit', out.pit.exit, 'box0', out.pit.box0, 'wall', out.pit.wall.join(' to '));
console.log('land', gw, 'x', gh);
for (const q of corners) console.log(`${q.name} ${q.dir > 0 ? 'left ' : 'right'} s ${q.s} R ${(1 / Math.abs(k[Math.round(q.s / STEP) % N])).toFixed(0)} m, ${(q.v * 3.6).toFixed(0)} km/h`);
