/**
 * Drives the real physics round the circuit's colliders on the racing line and reports what the wheels feel: jolts
 * (a flat slab at the same speed is the yardstick), wheels in the air, surfaces, and holes in the ground.
 *
 *   node scripts/circuit/drive.ts [top speed, km/h]
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Track } from '../../src/circuit/Track.ts';
import { addColliders } from '../../src/circuit/colliders.ts';

const file = (p: string) => readFileSync(fileURLToPath(new URL('../../' + p, import.meta.url)));
const track = Track.parse(JSON.parse(file('public/circuits/buddh.json').toString()));
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type Ex = any;
const S = { pos: 0, quat: 3, speed: 8, contacts: 13, impact: 23, wheels: 24 }, STRIDE = 12, DT = 1 / 120, TOP = +(process.argv[2] ?? 330) / 3.6;

async function sim(withTrack: boolean) {
  const { instance } = await WebAssembly.instantiate(file('src/sim/generated/carwala_sim.wasm'), {});
  const ex = instance.exports as Ex;
  ex.sim_init(DT);
  if (withTrack) addColliders(track, {
    addTrimesh(pos, idx, surface, smooth) {
      const ptr = ex.sim_scratch((pos.length + idx.length) * 4);
      new Float32Array(ex.memory.buffer, ptr, pos.length).set(pos);
      new Uint32Array(ex.memory.buffer, ptr + pos.length * 4, idx.length).set(idx);
      const id = ex.sim_add_trimesh(pos.length / 3, idx.length / 3, surface | (smooth ? 0x100 : 0));
      if (!id) throw new Error('a piece was refused');
      return id;
    },
    removeStatic() {},
  });
  return { ex, state: () => new Float32Array(ex.memory.buffer, ex.sim_state_ptr(), ex.sim_state_len()) };
}

const t0 = performance.now(), { ex, state } = await sim(true);
console.log(`colliders in ${(performance.now() - t0).toFixed(0)} ms, sim memory ${(ex.memory.buffer.byteLength / 1048576).toFixed(0)} MB`);
ex.sim_step();
let bad = 0;
const ok = (yes: boolean, what: string) => { if (!yes) bad++; console.log(`${yes ? 'ok  ' : 'BAD '} ${what}`); };

// ---- rays straight down over the whole paved and soft area: something there, at the right height
{
  let holes = 0, off = 0, n = 0, where = '';
  const p = track.at(0);
  for (let s = 0; s < track.length; s += 1.7) for (let q = 0; q < 1; q += 0.045) {
    track.at(s, p);
    const a = -track.apron(s, -1).wall + 0.3, b = track.wall(s, 1) - 0.3, d = a + (b - a) * ((q + s * 0.013) % 1), x = p.x + p.dz * d, z = p.z - p.dx * d, y = track.heightAt(s, d, x, z);
    const t = ex.sim_raycast(x, y + 0.6, z, 0, -1, 0, 3);
    n++;
    if (t < 0) { holes++; where ||= `s ${s.toFixed(0)} d ${d.toFixed(1)}`; } else { const e = Math.abs(t - 0.6); if (e > 0.12 && !(t < 0.62 && t > 0.45)) { off++; if (process.env.V) console.log(s.toFixed(1), d.toFixed(1), (0.6 - t).toFixed(2), track.ground(s, d)); where ||= `s ${s.toFixed(1)} d ${d.toFixed(1)} off ${(0.6 - t).toFixed(2)} (${track.ground(s, d)})`; } }
  }
  ok(!holes, `no holes: ${n} rays, ${holes} through`);
  ok(off / n < 0.002, `ground where Track.height says: ${off} of ${n} more than 12 cm off ${where}`);
}

// ---- a lap on the racing line
function drive(on: { ex: Ex; state: () => Float32Array }, flat: number | null) {
  const { ex, state } = on, p = track.at(0), q = { d: 0, v: 0 };
  const v = new Float32Array(2563).map((_, i) => Math.min(TOP, track.line(i * 2, q).v * (flat ? 9 : 0.88)));
  for (let r = 0; r < 2; r++) for (let i = 2562; i >= 0; i--) v[i] = Math.min(v[i], Math.sqrt(v[(i + 1) % 2563] ** 2 + 2 * 2 * 5));
  for (let r = 0; r < 2; r++) for (let i = 0; i < 2563; i++) v[i] = Math.min(v[i], Math.sqrt(v[(i + 2562) % 2563] ** 2 + 2 * 2 * 5));
  let s = 5, vy = 0, y0 = 0, air = 0, n = 0, worst = 0, where = 0, sum = 0, out = 0;
  track.at(s, p); track.line(s, q);
  const y = flat === null ? p.y : 0;
  ex.sim_set_spawn(flat === null ? p.x + p.dz * q.d : 0, y + 0.8, flat === null ? p.z - p.dx * q.d : -3000, flat === null ? Math.atan2(p.dx, p.dz) : 0);
  ex.sim_reset_car();
  for (let i = 0; i < 200; i++) ex.sim_step();
  const mass = 1300, jolts: number[] = [];
  y0 = state()[1];
  for (let i = 0; i < 120 * 260; i++) {
    const c = state(), x = c[0], z = c[2];
    // heading from the quaternion
    const [qx, qy, qz, qw] = [c[3], c[4], c[5], c[6]], fx = 2 * (qx * qz + qw * qy), fz = 1 - 2 * (qx * qx + qy * qy), vx = ex.sim_car_velocity(0), vz = ex.sim_car_velocity(2), sp = Math.hypot(vx, vz);
    let steer = 0, want: number;
    if (flat === null) {
      const l = track.locate(x, z, s);
      s = l.s;
      const look = 3 + sp * 0.25, a = track.at(s + look); track.line(s + look, q);
      const tx = a.x + a.dz * q.d - x, tz = a.z - a.dx * q.d - z, h = Math.hypot(tx, tz), sin = (tx * fz - tz * fx) / h;
      steer = Math.max(-1, Math.min(1, -sin * 3.4));
      want = v[Math.round(track.wrap(s + 2) / 2) % 2563];
      if (l.on !== 'track' && l.on !== 'kerb') { out++; if (process.env.V && i % 60 === 0) console.log('off', s.toFixed(0), l.d.toFixed(1), l.on, (sp * 3.6).toFixed(0)); }
    } else want = flat;
    // pushed to its speed: the engine is not what is looked at (straight down the way it moves, through the middle)
    const dv = Math.max(-0.12, Math.min(0.09, want - sp));
    ex.sim_set_input(0.2, 0, steer, 0);
    ex.sim_apply_car_impulse((sp > 2 ? vx / sp : fx) * dv * mass, 0, (sp > 2 ? vz / sp : fz) * dv * mass, x, c[1], z);
    ex.sim_step();
    const c2 = state(), w = (c2[1] - y0) / DT;
    y0 = c2[1];
    if (i > 240) {
      // the change of vertical speed from step to step, less what the road itself does
      const j = Math.abs(w - vy) / DT / 9.81;
      jolts.push(j); sum += j; n++;
      if (j > worst) { worst = j; where = s; }
      if (c2[S.contacts] < 4) air++;
    }
    vy = w;
    if (flat === null && i > 2000 && s < 20 && s > 5) break;
    if (flat !== null && i > 3600) break;
  }
  jolts.sort((a, b) => a - b);
  return { time: n / 120, worst, where, mean: sum / n, p99: jolts[Math.floor(jolts.length * 0.99)], air: air / n, out: out / n };
}
const lap = drive({ ex, state }, null), slab = drive(await sim(false), TOP);
const show = (r: ReturnType<typeof drive>) => `mean ${r.mean.toFixed(3)} g, 99 % under ${r.p99.toFixed(2)} g, worst ${r.worst.toFixed(2)} g at s ${r.where.toFixed(0)}, a wheel off the ground ${(r.air * 100).toFixed(1)} %`;
console.log(`flat slab: ${show(slab)}`);
console.log(`lap: ${lap.time.toFixed(0)} s, ${(lap.out * 100).toFixed(1)} % off the road; ${show(lap)}`);
ok(lap.time > 60 && lap.out < 0.03, 'goes all the way round');
ok(lap.p99 < 1.2, 'rides smoothly');

// ---- two wheels along an exit kerb, a slide along the barrier, and into the gravel
function shove(s: number, d: number, speed: number, aside: number, seconds: number) {
  // (Brought up to speed over a second before s: all at once it would pitch over.)
  s -= speed * 0.5;
  const p = track.at(s), x = p.x + p.dz * d, z = p.z - p.dx * d, h = { x: p.dx, z: p.dz }, mass = 1300;
  ex.sim_set_spawn(x, track.height(x, z, s) + 0.7, z, Math.atan2(h.x, h.z));
  ex.sim_reset_car(); ex.sim_set_input(0, 0, 0, 0);
  for (let i = 0; i < 120; i++) ex.sim_step();
  for (let i = 0; i < 120; i++) { const c = state(), k = (speed / 120) * mass; ex.sim_apply_car_impulse(h.x * k, 0, h.z * k, c[0], c[1], c[2]); ex.sim_step(); }
  for (let i = 0; i < 30; i++) { const c = state(), k = (aside / 30) * mass; ex.sim_apply_car_impulse(h.z * k, 0, -h.x * k, c[0], c[1], c[2]); ex.sim_step(); }
  const c = state();
  let up = -9, impact = 0, shake = 0, last = c[1], vy = 0;
  for (let i = 0; i < 120 * seconds; i++) {
    ex.sim_step();
    const q = state(), y = track.height(q[0], q[2], s), w = (q[1] - last) / DT;
    if (i > 4) { shake = Math.max(shake, Math.abs(w - vy) / DT / 9.81); up = Math.max(up, q[1] - y); }
    impact = Math.max(impact, q[S.impact]); last = q[1]; vy = w;
  }
  return { up, impact, shake, left: Math.hypot(ex.sim_car_velocity(0), ex.sim_car_velocity(2)), on: track.locate(state()[0], state()[2], s) };
}
{
  const p = track.at(690), k = shove(690, p.wl - 0.2, 40, 0, 0.9);
  ok(k.shake > 0.3 && k.up < 0.95, `kerbs rattle but don't throw: ${k.shake.toFixed(1)} g, at most ${k.up.toFixed(2)} m up`);
  const w = shove(5000, 6, 70, 6, 1.6);
  // (How high it gets is the shove's doing, not the barrier's.)
  ok(w.left > 35 && Math.abs(w.on.d) < 14, `slides along the barrier: ${(w.left * 3.6).toFixed(0)} km/h left of 252, hit ${w.impact.toFixed(1)} m/s`);
  // Flat out down both straights, set down already rolling (a shove to this speed throws the car in the air) and held at 350 km/h.
  // (The back straight from below the drop after turn 3: nobody is anywhere near this fast on it, and set down level on a slope a car flies.)
  for (const [name, from, to] of [['main straight', 4700, 5125 + 130], ['back straight', 1000, 1780]] as const) {
    const v = 350 / 3.6, p = track.at(from);
    ex.sim_set_input(0, 0, 0, 0);
    ex.sim_place_car(p.x, track.height(p.x, p.z, from) + 0.7, p.z, Math.atan2(p.dx, p.dz), v);
    let s: number = from, last = 0, vy = 0, shake = 0, where = 0, air = 0, n = 0, slow = 999;
    for (let i = 0; s < to; i++) {
      // Along the road and to its middle, by velocity alone: what goes up and down is the road's doing.
      const c = state(), o = track.locate(c[0], c[2], s % 5125);
      s += ((o.s - s) % 5125 + 5125 + 2562) % 5125 - 2562;
      const q = track.at(o.s), k = 1300, vx = ex.sim_car_velocity(0), vz = ex.sim_car_velocity(2);
      const wx = q.dx * v - q.dz * o.d * 1.5, wz = q.dz * v + q.dx * o.d * 1.5;
      ex.sim_apply_car_impulse((wx - vx) * k * 0.1, 0, (wz - vz) * k * 0.1, c[0], c[1], c[2]);
      ex.sim_step();
      const a = state(), w = (a[1] - last) / DT;
      if (i > 100) {
        const g = Math.abs(w - vy) / DT / 9.81;
        if (g > shake) { shake = g; where = o.s; }
        n++; if ([0, 1, 2, 3].every((m) => a[S.wheels + m * STRIDE] >= 0.319)) air++;
        slow = Math.min(slow, Math.hypot(vx, vz) * 3.6);
      }
      last = a[1]; vy = w;
      if (i > 3000) break;
    }
    ok(s >= to && shake < 1 && slow > 335, `${name} at 350 km/h (never under ${slow.toFixed(0)}): sharpest jolt ${shake.toFixed(2)} g at s ${where.toFixed(0)}, all wheels off the ground ${(air / n * 100).toFixed(1)} %`);
  }
  const g = shove(1915, track.at(1915).wl + 46, 35, 0, 3);
  ok(g.on.on === 'gravel' || g.left < 20, `gravel slows: ${(g.left * 3.6).toFixed(0)} km/h of 126 after 3 s (${g.on.on})`);
}
console.log(bad ? `${bad} bad` : 'all fine');
process.exit(bad ? 1 : 0);
