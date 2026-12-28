/**
 * Is the circuit sound? Lap length, nothing overlapping, smooth bends and slopes, the racing line on the road, the
 * grid and the pit boxes on the road and apart, and the ground the cars drive on without holes or steps.
 *
 *   node scripts/circuit/check.ts
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Track } from '../../src/circuit/Track.ts';
import { wearAlong } from '../../src/circuit/surfaceMesh.ts';

const track = Track.parse(JSON.parse(readFileSync(fileURLToPath(new URL('../../public/circuits/buddh.json', import.meta.url)), 'utf8')));
let bad = 0;
const ok = (yes: boolean, what: string) => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'BAD '} ${what}`); };
const L = track.length;

// ---- the lap
let len = 0, kMax = 0, dk = 0, slo = 0, shi = 0, vk = 0, jump = 0;
const a = track.at(0), b = track.at(0), fast = wearAlong(track);
for (let s = 0; s < L; s += 0.5) {
  track.at(s, a); track.at(s + 0.5, b);
  len += Math.hypot(b.x - a.x, b.z - a.z);
  jump = Math.max(jump, Math.abs(Math.hypot(b.x - a.x, b.z - a.z) - 0.5));
  kMax = Math.max(kMax, Math.abs(a.k)); dk = Math.max(dk, Math.abs(b.k - a.k) / 0.5); slo = Math.min(slo, a.slope); shi = Math.max(shi, a.slope);
  const v = fast.speed(s); vk = Math.max(vk, (v * v * Math.abs(b.slope - a.slope)) / 0.5);
}
ok(Math.abs(len - 5125) < 2, `lap ${len.toFixed(1)} m (5125)`);
ok(jump < 0.03, `even steps along it (worst ${(jump * 1000).toFixed(0)} mm off)`);
ok(1 / kMax > 12, `tightest bend ${(1 / kMax).toFixed(1)} m on the centre line`);
ok(dk < 0.01, `bends come on gently (${dk.toFixed(4)} 1/m per m)`);
ok(slo > -0.085 && shi < 0.105, `slopes ${(slo * 100).toFixed(1)} to ${(shi * 100).toFixed(1)} %`);
ok(vk < 5, `no crest throws a car off the road (road falls away or rises at most ${(vk / 9.81).toFixed(2)} g at racing speed)`);
ok(track.corners.length === 16 && track.corners.every((c, i) => c.n === i + 1 && (!i || c.s > track.corners[i - 1].s)), '16 corners in order');

// ---- locate finds its way back, with and without a hint
{
  let worst = 0, wrong = 0;
  for (let i = 0; i < 4000; i++) {
    const s = Math.random() * L, p = track.at(s), room = Math.random() < 0.5 ? p.wl : -p.wr, d = (room - Math.sign(room) * 0.01) * Math.random(); // (a centimetre inside: on the line itself either answer is right)
    const x = p.x + p.dz * d, z = p.z - p.dx * d;
    for (const hint of [undefined, s - 12, s + 25]) { const q = track.locate(x, z, hint); worst = Math.max(worst, Math.abs(track.delta(q.s, s)), Math.abs(q.d - d)); if (q.on !== 'track') wrong++; }
  }
  ok(worst < 0.05 && !wrong, `locate: worst ${(worst * 1000).toFixed(0)} mm off, ${wrong} wrong grounds`);
  const q = track.locate(0, 11000), t0 = performance.now(), out = { s: 0, d: 0, on: 'track' as const };
  let s = 100; for (let i = 0; i < 20000; i++) { s += 1.5; const p = track.at(s, a); track.locate(p.x + 2, p.z, s - 1.5, out); }
  const hinted = (performance.now() - t0) / 20, t1 = performance.now();
  for (let i = 0; i < 5000; i++) track.locate(i % 300, 10500 + (i % 700), undefined, out);
  console.log(`     locate ${hinted.toFixed(2)} µs with a hint, ${((performance.now() - t1) / 5).toFixed(2)} µs without (${q.on})`);
}

// ---- no part of the lap (with its verges) over another
{
  let least = 1e9, where = '';
  for (let s = 0; s < L; s += 4) for (let q = s + 60; q < L && s + L - q > 60; q += 4) {
    track.at(s, a); track.at(q, b);
    const g = Math.hypot(a.x - b.x, a.z - b.z) - Math.max(a.wl, a.wr) - Math.max(b.wl, b.wr);
    if (g < least) { least = g; where = `${s} and ${q}`; }
  }
  ok(least > 8, `parts of the lap are at least ${least.toFixed(1)} m apart (${where})`);
}

// ---- racing line, grid, pits
{
  let out = 0, off = 0; for (let s = 0; s < L; s += 1) { const l = track.line(s), p = track.at(s); if (l.d > p.wl - 1 || l.d < 1 - p.wr) out++; off = Math.max(off, Math.abs(track.line(s + 1).d - l.d)); }
  ok(!out && off < 0.7, `racing line stays inside the white lines (${out} m outside, sideways at most ${off.toFixed(2)} m per m)`);
  const g = Array.from({ length: 10 }, (_, i) => track.grid(i));
  ok(g.every((q) => track.locate(q.x, q.z).on === 'track'), 'grid on the track');
  ok(g.every((q, i) => g.every((r, j) => i === j || Math.hypot(q.x - r.x, q.z - r.z) > 7.9)), 'grid slots at least 8 m apart');
  const B = Array.from({ length: 10 }, (_, i) => track.pit.box(i));
  ok(B.every((q) => track.locate(q.x, q.z).on === 'pit' && q.u > track.pit.limitFrom + 20 && q.u < track.pit.limitTo - 20), `pit boxes in the lane between the speed limit lines (${B[0].u.toFixed(0)} to ${B[9].u.toFixed(0)} of ${track.pit.length.toFixed(0)} m)`);
  ok(B.every((q, i) => !i || Math.hypot(q.x - B[i - 1].x, q.z - B[i - 1].z) > 14), 'pit boxes at least 14 m apart');
  let turn = 0, step = 0; for (let u = 0; u < track.pit.length; u += 1) { const p = track.pit.at(u), q = track.pit.at(u + 1); turn = Math.max(turn, Math.abs(p.dx * q.dz - p.dz * q.dx)); step = Math.max(step, Math.abs(q.y - p.y)); }
  ok(turn < 0.09 && step < 0.09, `pit lane bends (R ${(1 / turn).toFixed(0)} m at the tightest) and slopes (${(step * 100).toFixed(1)} %) gently`);
}

// ---- the ground: no steps anywhere between the barriers
{
  let worst = 0, where = '';
  for (let s = 0; s < L; s += 2) {
    track.at(s, a);
    let last = NaN;
    for (let d = -track.wall(s, -1); d <= track.wall(s, 1); d += 0.5) {
      const y = track.height(a.x + a.dz * d, a.z - a.dx * d, s);
      if (Math.abs(y - last) > worst) { worst = Math.abs(y - last); where = `s ${s} d ${d.toFixed(1)}`; }
      last = y;
    }
  }
  ok(worst < 0.2, `no step in the ground (steepest sideways ${(worst * 200).toFixed(0)} %, ${where})`);
}
console.log(bad ? `${bad} bad` : 'all fine');
process.exit(bad ? 1 : 0);
