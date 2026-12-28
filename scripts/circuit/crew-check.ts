/**
 * Are the people of the pits built and moving like people? Runs whole pit stops without a screen, for every size of
 * car, and measures: lengths of the body's parts against published ones, joints within what they can do, hands on
 * what they hold, feet that stay where they are put, weight over the feet, nobody in the car or in one another.
 *   node scripts/circuit/crew-check.ts [-v]
 */
import { at, B, BONES, centre, FOOT, H0, HAND, LEN, NP, P, REST, SOLE, solve, stand, type Build } from '../../src/circuit/scenery/crew/skeleton.ts';
import { bones, clock, HOMES, JOB, live, man, marshal, MEN, works, type Act, type Man, type Size, type Stop } from '../../src/circuit/scenery/crew/moves.ts';

const verbose = process.argv.includes('-v'), only = process.argv.find((a) => a.startsWith('--car='))?.slice(6), D = 180 / Math.PI;
let bad = 0;
const say = (ok: boolean, what: string, how: string) => { if (!ok) bad++; if (!ok || verbose) console.log(`${ok ? 'ok  ' : 'BAD '} ${what}: ${how}`); };
const started = performance.now();

// --- Proportions: parts of stature, with the spread of adults (Drillis & Contini 1966 / Winter; heads tall 7 to 8) -----
const part: [string, number, number, number][] = [
  ['shoulder height', REST.sho[1] - SOLE, 0.8, 0.835], ['hip height', REST.hip[1] - SOLE, 0.505, 0.545], ['knee height', REST.knee[1] - SOLE, 0.27, 0.3], ['ankle height', REST.ankle[1] - SOLE, 0.034, 0.055],
  ['thigh', LEN.thigh, 0.232, 0.258], ['shin', LEN.shin, 0.232, 0.258], ['upper arm', LEN.upper, 0.172, 0.2], ['forearm', LEN.fore, 0.137, 0.158], ['shoulder joints apart', REST.sho[0] * 2, 0.19, 0.259], ['hip joints apart', REST.hip[0] * 2, 0.095, 0.191],
];
for (const [name, v, a, b] of part) say(v / H0 >= a && v / H0 <= b, name, `${((v / H0) * 100).toFixed(1)}% of stature (${(a * 100).toFixed(1)} to ${(b * 100).toFixed(1)})`);

// --- Whole stops ------------------------------------------------------------------------------------------------------
const CARS: Record<string, Size & { bike?: boolean }> = {
  hatchback: { base: 2.175, half: 0.523, r: 0.254, w: 0.24, nose: 1.65, tail: 1.65 }, saloon: { base: 2.7, half: 0.66, r: 0.33, w: 0.24, nose: 2.25, tail: 2.25 }, truck: { base: 2.98, half: 0.71, r: 0.47, w: 0.24, nose: 2.5, tail: 2.5 },
  long: { base: 4.42, half: 0.8, r: 0.43, w: 0.24, nose: 3.51, tail: 3.51 }, f1: { base: 3.6, half: 0.62, r: 0.36, w: 0.36, nose: 2.82, tail: 2.82 }, bike: { base: 1.39, half: -0.07, r: 0.33, w: 0.14, nose: 1.02, tail: 1.02, bike: true },
};
const BUILDS: Build[] = [{ height: 1.76, stocky: 0, woman: 0, mass: 68 }, { height: 1.7, stocky: 1, woman: 0, mass: 84 }, { height: 1.6, stocky: 0, woman: 1, mass: 56 }, { height: 1.82, stocky: 0.4, woman: 0, mass: 80 }, { height: 1.64, stocky: 0.2, woman: 0, mass: 64 }];
interface Worst { v: number; where: string; n: number }
const worst: Record<string, Worst> = {}, LIMITS: Record<string, [number, string]> = {
  'hip bent': [132, 'deg'], 'hip stretched': [38.5, 'deg'], 'knee bent': [152, 'deg'], 'ankle up': [25, 'deg'], 'elbow bent': [150, 'deg'], 'wrist bent': [80, 'deg'], 'forearm turned': [95, 'deg'], 'neck turned': [75, 'deg'], 'back bent': [55, 'deg'],
  'hand off its grip': [0.02, 'm'], 'leg too short': [0.01, 'm'], 'planted foot moves': [0.01, 'm'], 'weight outside the feet': [0.06, 'm'], 'inside the car': [0.02, 'm'], 'trunks closer than': [-0.2, 'm'], 'hips jump': [8, 'm/s'], 'hand jumps': [14, 'm/s'], 'foot under the ground': [0.012, 'm'],
};
const BODY = Object.entries({ head: at.head, chest: at.chest, belly: at.belly, knee: at.knee, ankle: at.ankle, toe: at.toe, elbow: at.elbow, hand: at.grip });
let place = '';
let doing = '';
const tally: Record<string, Record<string, [number, number]>> = {};
const note = (k: string, v: number) => {
  if (verbose && v > LIMITS[k][0]) { const t = ((tally[k] ??= {})[doing] ??= [0, -1e9]); t[0]++; t[1] = Math.max(t[1], v); }
  const w = (worst[k] ??= { v: -1e9, where: '', n: 0 }); if (v > LIMITS[k][0]) w.n++; if (v > w.v) { w.v = v; w.where = place; } };
const out = new Float32Array(BONES * 12), hose = new Float64Array(4);
/** How far (x, z) is outside of the ground two feet stand on (their balls and heels, 4 cm wide round them). */
const F = new Float64Array(8);
function outside(x: number, z: number, n: number) {
  // Signed distance to the hull of the points, by the widest gap over directions.
  let most = -1e9;
  for (let k = 0; k < 24; k++) { const a = (k / 24) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a); let h = -1e9; for (let i = 0; i < n; i++) h = Math.max(h, F[i * 2] * c + F[i * 2 + 1] * s); most = Math.max(most, x * c + z * s - h - 0.045); }
  return most;
}
let solves = 0, spent = 0;
for (const [name, size] of Object.entries(CARS)) for (const seconds of [2, 2.5, 5, 8, 20]) {
  // (A long repair is mostly waiting: three of them will do.)
  if (seconds === 20 && !only && !['saloon', 'long', 'bike'].includes(name)) continue;
  if (only && only !== name) continue;
  const bike = !!size.bike, men: Man[] = [], pts: Float64Array[] = [], last: Float64Array[] = [];
  for (let j = 0; j < MEN; j++) { if (!works(bike, size, j) && j < JOB.staff) continue; men.push(man(j, BUILDS[(j * 3 + 1) % 5], (j * 0.618034) % 1, [...HOMES[j]])); pts.push(new Float64Array(9)); last.push(new Float64Array(16).fill(NaN)); }
  const b: Stop = { act: 'none', t: 0, seconds, bike, size, lift: 0, off: 0, k: 0, pace: 0 }, dt = 1 / 60;
  for (const [act, len] of [['none', 0.3], ['ready', 9], ['work', seconds], ['go', 4], ['none', 10]] as [Act, number][]) for (b.act = act, b.t = 0; b.t < len; b.t += dt) {
    clock(b);
    for (let i = 0; i < men.length; i++) {
      const m = men[i], t0 = performance.now(), seg = live(m, b, dt, () => {}, () => {}, 1, hose);
      bones(m, dt, out);
      spent += performance.now() - t0; solves++;
      place = `${name} ${seconds} s, job ${m.job}, ${act} ${b.t.toFixed(2)} s, doing ${seg}`;
      doing = `${m.job < 4 ? 'gun' : m.job < 8 ? ['front jack', 'rear jack', 'board', 'steady'][m.job - 4] : m.job < 12 ? 'off' : m.job < 16 ? 'on' : 'staff'} ${act} ${seg}`;
      const p = m.p, L = last[i], walk = seg >= 200, settled = m.since > m.blend + 0.05;
      for (let k = 0; k < 2; k++) {
        note('hip bent', at.hipBend[k] * D); note('hip stretched', -at.hipBend[k] * D); note('knee bent', at.kneeBend[k] * D); note('ankle up', at.ankleBend[k] * D); note('elbow bent', at.elbowBend[k] * D);
        note('forearm turned', at.twist[k] * D); note('wrist bent', at.wristBend[k] * D);
        // (`loose`: a hand that holds nothing.)
        const g = P.hand + k * HAND;
        if (settled && !walk && p[g + 13] < 0.01) note('hand off its grip', Math.hypot(at.grip[k * 3] - p[g], at.grip[k * 3 + 1] - p[g + 1], at.grip[k * 3 + 2] - p[g + 2]));
        if (!walk) note('leg too short', at.slip[k]);
        note('foot under the ground', -Math.min(at.ball[k * 3 + 1], at.toe[k * 3 + 1]) + 0.012);
        const f = P.foot + k * FOOT, x = at.ball[k * 3], z = at.ball[k * 3 + 2], down = p[f + 1] < 0.002;
        // From where it was put down.
        if (down && L[k * 4 + 2] === 1) note('planted foot moves', Math.hypot(x - L[k * 4], z - L[k * 4 + 1])); else { L[k * 4] = x; L[k * 4 + 1] = z; }
        L[k * 4 + 2] = down ? 1 : 0;
        const h = 8 + k * 3, v = Math.hypot(at.grip[k * 3] - L[h], at.grip[k * 3 + 1] - L[h + 1], at.grip[k * 3 + 2] - L[h + 2]) / dt;
        if (v === v) note('hand jumps', v);
        for (let q = 0; q < 3; q++) L[h + q] = at.grip[k * 3 + q];
      }
      note('neck turned', Math.abs(at.neckTurn) * D);
      note('back bent', (p[P.low] + p[P.high]) * D);
      const sp = Math.hypot(p[P.x] - pts[i][0], p[P.y] - pts[i][1], p[P.z] - pts[i][2]) / dt;
      if (L[14] === 1) note('hips jump', sp);
      L[14] = 1;
      pts[i][0] = p[P.x]; pts[i][1] = p[P.y]; pts[i][2] = p[P.z];
      for (let q = 0; q < 3; q++) { pts[i][3 + q] = at.chest[q]; pts[i][6 + q] = at.head[q]; }
      if (!walk && settled && m.step[0] === 0 && m.step[8] === 0 && seg !== 103) {
        const c = centre(m.build, m.load, m.loadAt[0], m.loadAt[1], m.loadAt[2]);
        let n = 0;
        for (let k = 0; k < 2; k++) { F[n * 2] = at.toe[k * 3]; F[n++ * 2 + 1] = at.toe[k * 3 + 2]; F[n * 2] = at.ankle[k * 3]; F[n++ * 2 + 1] = at.ankle[k * 3 + 2]; }
        if (m.kneel >= 0) { F[(n - 1) * 2] = at.knee[m.kneel * 3]; F[(n - 1) * 2 + 1] = at.knee[m.kneel * 3 + 2]; }
        // (A gunner pushes on his gun, and the wheel pushes back.)
        note('weight outside the feet', outside(c[0], c[2], n) - (seg === 11 ? 0.06 : 0));
      }
      if (act === 'work' || (act === 'go' && b.t < 0.3)) {
        // The body of the car: between the wheels as wide as they are, its ends as wide as its hull.
        for (const [part, q] of BODY) for (let k = 0; k < q.length; k += 3) {
          const w = size.half + size.w, x = Math.abs(q[k]), z = q[k + 2], y = q[k + 1], f1 = !bike && size.base > 3.4 && size.w > 0.3, wide = bike ? 0.12 : f1 ? w - 0.42 : Math.abs(Math.abs(z) - size.base / 2) < size.r + 0.06 ? size.half : w;
          const lift = b.lift * 0.11 + 0.12;
          // (Hands go round the wheel, in the arch.)
          if (part === 'hand' && Math.abs(Math.abs(z) - size.base / 2) < size.r + 0.12) continue;
          if (y < lift || y > (f1 ? 0.7 : bike ? 0.85 : 1.35)) continue;
          doing = `${doing.split('/')[0]}/${part}`;
          note('inside the car', Math.min(wide - x, z > 0 ? size.nose - z : size.tail + z));
        }
      }
    }
    for (let i = 0; i < men.length; i++) for (let j = i + 1; j < men.length; j++) {
      const a = pts[i], c = pts[j];
      if (Math.abs(a[0] - c[0]) > 1.5 || Math.abs(a[2] - c[2]) > 1.5) continue;
      if (men[i].seg >= 200 || men[j].seg >= 200 || act === 'none') continue;
      doing = `${men[i].job} ${men[j].job} ${act}`;
      place = `${name} ${seconds} s, jobs ${men[i].job} and ${men[j].job}, ${act} ${b.t.toFixed(2)} s`;
      for (let u = 0; u < 9; u += 3) for (let v = 0; v < 9; v += 3) note('trunks closer than', -Math.hypot(a[u] - c[v], a[u + 1] - c[v + 1], a[u + 2] - c[v + 2]));
    }
  }
}
// --- Marshals: the flag's figure of eight, the fire bottle, at ease -------------------------------------------------------
if (!only) for (let i = 0; i < 10; i++) {
  const m = man(i % 2, BUILDS[i % 5], i * 0.1, [0, 0, 0.4, [0, 1, 4][i % 3]]), feet = new Float64Array(4);
  for (let t = 0; t < 12; t += 1 / 60) {
    // (He takes the flag up, and rolls it again.)
    marshal(m, t > 2 && t < 9 ? 4 : 0, 1 / 60, () => {});
    bones(m, 1 / 60, out);
    place = `a marshal, build ${i % 5}, ${t.toFixed(2)} s`; doing = `marshal ${m.seg}`;
    for (let k = 0; k < 2; k++) {
      note('elbow bent', at.elbowBend[k] * D); note('wrist bent', at.wristBend[k] * D); note('knee bent', at.kneeBend[k] * D); note('leg too short', at.slip[k]);
      if (t > 1 && !m.step[k * 8]) { if (feet[k * 2]) note('planted foot moves', Math.hypot(at.ball[k * 3] - feet[k * 2], at.ball[k * 3 + 2] - feet[k * 2 + 1])); feet[k * 2] = at.ball[k * 3]; feet[k * 2 + 1] = at.ball[k * 3 + 2]; } else feet[k * 2] = 0;
    }
    note('neck turned', Math.abs(at.neckTurn) * D);
    // The flag's stick is where his right hand is.
    if (m.seg === 120 && m.since > m.blend) note('hand off its grip', Math.hypot(at.grip[3] - m.p[P.hand + HAND], at.grip[4] - m.p[P.hand + HAND + 1], at.grip[5] - m.p[P.hand + HAND + 2]));
  }
}
for (const [k, [limit, unit]] of Object.entries(LIMITS)) { const w = worst[k]; if (w) say(w.v <= limit, k, `${Math.abs(w.v).toFixed(unit === 'deg' ? 0 : 3)} ${unit} at most (limit ${Math.abs(limit)}${w.n ? `, ${w.n} times over` : ''}) in ${w.where}`); if (w && verbose && tally[k]) console.log('       ' + Object.entries(tally[k]).sort((a, c) => c[1][0] - a[1][0]).slice(0, 9).map(([q, [n, v]]) => `${q}: ${n} (${Math.abs(v).toFixed(2)})`).join(', ')); }
void B; void NP; void solve; void stand;
console.log(`${solves} poses, ${((spent / solves) * 1000).toFixed(1)} µs each; ${((performance.now() - started) / 1000).toFixed(1)} s; ${bad ? `${bad} BAD` : 'all well'}`);
process.exit(bad ? 1 : 0);
