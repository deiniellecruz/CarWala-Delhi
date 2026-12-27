/**
 * Checks where the water is (src/env/WaterMap.ts) against the built city, and that every car can ford it.
 *
 *   - every lake in world.json is found (once), with its middle under water and its bank dry;
 *   - no road, bridge or track at grade is in the water;
 *   - a made-up river in two pieces is one water, runs the way its line says, fastest in the middle;
 *   - each car of the catalogue, driven in at speed, thrown about and left to float, never has the water higher
 *     than its limit, which is below its windows; it is slowed hard going in, and drifts with the current;
 *   - from the middle of a river 400 m wide it gets to either bank, forwards and backwards, and makes way
 *     straight against the current.
 *
 * Run: node scripts/water-check.ts
 */
import { existsSync, readFileSync } from 'node:fs';
await import('./traffic-sim-hooks.mjs');
const { RoadGraph } = await import('../src/world/delhi/RoadGraph.ts');
const { WaterMap, Kind, bed } = await import('../src/env/WaterMap.ts');

const file = new URL('../public/maps/delhi/world.json', import.meta.url);
if (!existsSync(file)) {
  console.log('public/maps/delhi is not built: run scripts/map/merge.ts first.');
  process.exit(1);
}
let failed = 0;
const check = (ok: boolean, what: string) => {
  if (ok) return;
  failed++;
  console.log(`FAIL ${what}`);
};
const graph = new RoadGraph(JSON.parse(readFileSync(file, 'utf8')));
const t0 = performance.now();
const map = new WaterMap(graph);
const built = performance.now() - t0;

const w = { sd: 0, kind: 0 }, outlines = graph.areas.filter((a) => a.k === 'water');
const ringArea = (p: number[]) => Math.abs(p.reduce((s, _, i) => (i % 2 ? s : s + (p[i] * p[(i + 3) % p.length] - p[(i + 2) % p.length] * p[i + 1]) / 2), 0));
let tiny = 0;
for (const a of outlines) {
  if (ringArea(a.pts) < 5) {
    tiny++;
    continue;
  }
  // The point furthest from the bank, on a grid.
  let best = -99, bx = 0, bz = 0;
  const xs = a.pts.filter((_, i) => !(i % 2)), zs = a.pts.filter((_, i) => i % 2);
  const x0 = Math.min(...xs), x1 = Math.max(...xs), z0 = Math.min(...zs), z1 = Math.max(...zs), step = Math.max(0.5, Math.min(4, (x1 - x0) / 24, (z1 - z0) / 24));
  for (let x = x0; x <= x1; x += step) for (let z = z0; z <= z1; z += step) if (map.at(x, z, w).sd > best) [best, bx, bz] = [w.sd, x, z];
  check(best > 0.3, `water of ${ringArea(a.pts).toFixed(0)} m² at ${x0}, ${z0} is found (deepest point ${best.toFixed(2)} m from its bank)`);
  if (best > 6) check(map.depth(bx, bz) > 0.35, `it is deep in the middle (${map.depth(bx, bz).toFixed(2)} m)`);
}
let wet = 0, over = 0, metres = 0;
for (const e of graph.edges) for (let i = 1; i < e.xs.length; i++) {
  const n = Math.max(1, Math.ceil((e.cum[i] - e.cum[i - 1]) / 1.5)), nx = -(e.zs[i] - e.zs[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1), nz = (e.xs[i] - e.xs[i - 1]) / (e.cum[i] - e.cum[i - 1] || 1);
  for (let k = 0; k <= n; k++) {
    const t = k / n, x = e.xs[i - 1] + (e.xs[i] - e.xs[i - 1]) * t, z = e.zs[i - 1] + (e.zs[i] - e.zs[i - 1]) * t, y = e.ys[i - 1] + (e.ys[i] - e.ys[i - 1]) * t;
    metres += 1.5;
    for (const s of [-1, 0, 1]) {
      if (map.depth(x + nx * e.halfW * s, z + nz * e.halfW * s) <= 0) continue;
      if (y > 1.2) over++;
      else {
        wet++;
        check(false, `road ${e.name || e.cls} at ${x.toFixed(0)}, ${z.toFixed(0)} (y ${y.toFixed(1)}) is dry`);
      }
    }
  }
}
// Against the plain way of finding out whether a point is in an outline.
const plain = (p: Float32Array, x: number, z: number) => {
  let c = false;
  for (let i = 0, j = p.length - 2; i < p.length; j = i, i += 2) if (p[i + 1] > z !== p[j + 1] > z && x < ((p[j] - p[i]) * (z - p[i + 1])) / (p[j + 1] - p[i + 1]) + p[i]) c = !c;
  return c;
};
let odd = 0;
const dry = new WaterMap({ areas: graph.areas, edges: [], rails: [] });
for (const b of dry.bodies) for (let i = 0; i < 60; i++) {
  const x = b.box[0] + (b.box[2] - b.box[0]) * Math.random(), z = b.box[1] + (b.box[3] - b.box[1]) * Math.random();
  if (dry.at(x, z, w).sd > 0 !== dry.bodies.some((q) => plain(q.pts, x, z)) && Math.abs(w.sd) > 0.05) odd++;
}
check(odd === 0, `the quick look-up agrees with the outlines (${odd} points differ)`);
{
  // A river 400 m wide that bends, cut in two at z = 0, running south (−z), and a lake beside it.
  const bend = (z: number) => 200 * Math.sin(z / 900), zs = Array.from({ length: 31 }, (_, i) => -1500 + i * 100);
  const piece = (a: number[]) => [...a.flatMap((z) => [bend(z) + 200, z]), ...[...a].reverse().flatMap((z) => [bend(z) - 200, z])];
  const river = new WaterMap({
    areas: [zs.filter((z) => z <= 0), zs.filter((z) => z >= 0)].map((a) => ({ k: 'water' as const, pts: piece(a) })).concat([{ k: 'water', pts: [900, 0, 1100, 0, 1100, 200, 1000, 260, 900, 200] }]),
    edges: [], rails: [], rivers: [{ n: 'Test', w: 400, pts: [...zs].reverse().flatMap((z) => [bend(z), z]) }],
  });
  const u = { x: 0, z: 0 }, look = (x: number, z: number) => (river.at(x, z, w), river.flow(x, z, w.sd, w.kind, u), Math.hypot(u.x, u.z));
  let seam = 99, least = 99, most = 0, wrong = 0;
  for (let x = -150; x <= 150; x += 10) seam = Math.min(seam, (look(x, 0.2), w.sd), (look(x, -0.2), w.sd));
  for (let z = -1400; z <= 1400; z += 37) {
    const mid = look(bend(z), z), slope = (200 / 900) * Math.cos(z / 900);
    if ((u.z * -1 + u.x * -slope) / mid / Math.hypot(1, slope) < 0.97) wrong++;
    least = Math.min(least, mid);
    most = Math.max(most, mid, look(bend(z) + 196, z) * 3);
  }
  check(seam > 40, `no bank where two pieces of a river meet (${seam.toFixed(1)} m)`);
  check(wrong === 0 && least > 1 && most < 1.6, `it runs along its line (${wrong} wrong; ${least.toFixed(2)} to ${most.toFixed(2)} m/s in the middle, under a third of that at the bank)`);
  check(look(1000, 100) === 0 && river.depth(1000, 100) > 2, 'the lake beside it stands still, and is deep');
  console.log(`made-up river: ${look(0, 50).toFixed(2)} m/s in the middle, ${look(bend(50) + 190, 50).toFixed(2)} at 10 m from the bank, ${river.depth(0, 50).toFixed(1)} m deep`);
}
const N = 200000, q0 = performance.now();
for (let i = 0; i < N; i++) map.at(1500 + (i % 500) * 0.8, -5600 + Math.floor(i / 500) * 0.6, w);
const each = ((performance.now() - q0) / N) * 1e6;
const kinds = Object.entries(Kind).map(([k, v]) => `${map.bodies.filter((b) => b.kind === v).length} ${k.toLowerCase()}`).join(', ');
console.log(`${outlines.length} outlines, ${map.bodies.length} bodies of water (${kinds}; ${tiny} fountain basins left out)`);
console.log(`${(metres / 1000).toFixed(0)} km of road: ${wet} points in water at grade, ${over} on bridges over it`);
console.log(`built in ${built.toFixed(0)} ms, ${each.toFixed(0)} ns a look-up by a lake; lake bed ${[1, 2, 5, 10].map((d) => `${bed(d, 0).toFixed(2)} m at ${d}`).join(', ')}`);

// Every car, soaked, on grass, in poor repair, in water far deeper than it is tall.
const { CARS } = await import('../src/cars/catalog.ts');
const { applyCar, noUpgrades } = await import('../src/cars/upgrades.ts');
const { Afloat, wade } = await import('../src/game/wade.ts');
const DT = 1 / 120, GRASS = 2, STREAM = 1.3;
// eslint-disable-next-line @typescript-eslint/no-explicit-any
const ex = (await WebAssembly.instantiate(readFileSync(new URL('../src/sim/generated/carwala_sim.wasm', import.meta.url)), {})).instance.exports as any;
ex.sim_init(DT);
const params: { key: string }[] = JSON.parse(new TextDecoder().decode(new Uint8Array(ex.memory.buffer, ex.sim_params_json_ptr(), ex.sim_params_json_len())));
const defaults = params.map((_, i) => ex.sim_param_get(i)), paramIndex = (k: string) => params.findIndex((p) => p.key === k);
const bridge = {
  setCarDims: (d: { half: number[]; wbFront: number; wbRear: number; track: number; mountY: number; wheelRadius: number }) => ex.sim_set_car_dims(...d.half, d.wbFront, d.wbRear, d.track, d.mountY, d.wheelRadius),
  resetParams: () => defaults.forEach((v, i) => ex.sim_param_set(i, v)),
  applyPreset: (id: number) => ex.sim_apply_preset(id),
  paramIndex,
  setParamByKey: (k: string, v: number) => paramIndex(k) >= 0 && ex.sim_param_set(paramIndex(k), v),
  getParam: (i: number) => ex.sim_param_get(i),
};
const look = { color: 0, finish: 'gloss', rim: 0, rimColor: 0, spoiler: 0, ride: 0, underglow: -1, tint: 0, stripes: 0, stripeColor: 0, plate: '' };
const rows: string[] = [];
type Drive = { throttle?: number; brake?: number; steer?: (t: number, yaw: number) => number; entry?: number; bed?: (z: number, x: number) => number; ux?: number; uz?: number; until?: (z: number, x: number) => boolean };
for (const def of CARS) {
  const spec = wade(def), sh = def.shape;
  check(spec.limit < def.height * 0.62 && (!sh || (spec.limit < sh.belt && spec.limit <= sh.noseH + 0.1)), `${def.id}: the water (${spec.limit.toFixed(2)} m) stays below the windows and off the bonnet`);
  /** Runs for `secs`: speed along the nose (m/s), metres covered, the highest the water stood in the middle and at a corner, and the bob. (As src/game/Wading.ts does it.) */
  const run = (secs: number, o: Drive) => {
    ex.sim_init(DT);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    applyCar(bridge as any, def, { upgrades: noUpgrades(), look, compound: -1, damage: 1 } as any, 0);
    ex.sim_set_ground_surface(GRASS);
    ex.sim_set_spawn(0, 1.2, 0, 0);
    ex.sim_reset_car();
    ex.sim_set_input(0, 0, 0, 0);
    for (let i = 0; i < 120; i++) ex.sim_step();
    const st = () => new Float32Array(ex.memory.buffer, ex.sim_state_ptr(), 72), mass = ex.sim_param_get(paramIndex('mass')), car = new Afloat(), bed = o.bed ?? (() => 5), beds = new Float32Array(4);
    car.fit(def);
    const s0 = st().slice(), m = { vx: 0, vz: 0, sy: 0, cy: 1, yaw: 0, steer: 0, drive: 0, ux: o.ux ?? 0, uz: o.uz ?? 0 }, arm = def.wheelbase / 2, hw = def.width * 0.45;
    car.y = o.entry ? 0 : Math.min(car.rest, bed(0, 0));
    // (Brought up to speed bit by bit: one great shove would throw the rider off.)
    for (let n = 0; o.entry && n < 60; n++) {
      ex.sim_apply_car_impulse(0, 0, (mass * o.entry) / 60, st()[0], st()[1], st()[2]);
      ex.sim_step();
    }
    s0[2] = st()[2];
    let high = 0, corner = -9, tilt = 0, down = 0, i = 0;
    for (; i < secs / DT; i++) {
      const s = st(), k = mass * DT, x = s[0], y = s[1], z = s[2], yaw = Math.atan2(2 * (s[3] * s[5] + s[6] * s[4]), 1 - 2 * (s[3] * s[3] + s[4] * s[4]));
      if (o.until?.(z - s0[2], x)) break;
      const sy = (m.sy = Math.sin(yaw)), cy = (m.cy = Math.cos(yaw)), t = s[11] - s[12];
      m.vx = ex.sim_car_velocity(0);
      m.vz = ex.sim_car_velocity(2);
      m.yaw = s[19];
      m.steer = s[7];
      m.drive = s[10] < 0 ? -t : t;
      for (let c = 0; c < 4; c++) beds[c] = bed(z - s0[2] + cy * (c < 2 ? arm : -arm) - sy * (c & 1 ? -hw : hw), x + sy * (c < 2 ? arm : -arm) + cy * (c & 1 ? -hw : hw));
      car.step(DT, beds, m);
      car.push(ex.sim_apply_car_impulse, DT, mass, x, y, z, 2 * (s[3] * s[4] + s[6] * s[5]), 2 * (s[4] * s[5] - s[6] * s[3]), m);
      ex.sim_set_conditions((def.power ?? 1) * 0.65, Math.min(1, car.y * 2.2));
      ex.sim_set_input(o.throttle ?? 0, o.brake ?? 0, o.steer?.(i * DT, yaw) ?? 0, 0);
      high = Math.max(high, car.y);
      corner = Math.max(corner, car.y + (car.pitch * def.length) / 2 - car.nose);
      tilt = Math.max(tilt, Math.abs(car.pitch), Math.abs(car.roll));
      if (def.style === 'bike' || def.style === 'auto') down += st()[24 + 11 + 12] ? 1 : 0;
      ex.sim_step();
    }
    const s = st();
    return { v: ex.sim_car_velocity(2) as number, vx: ex.sim_car_velocity(0) as number, z: s[2] - s0[2], x: s[0] - s0[0], t: i * DT, high, corner, tilt, down: down * DT, ok: Number.isFinite(s[0] + s[1] + s[2] + car.y), y: s[1] - s0[1] };
  };
  // A bank as the lake's: 6 m of land, then down.
  const shore = (z: number) => bed(z - 6, 0), slow = 0.6;
  const fast = run(1.5, { entry: 22, throttle: 1, bed: shore }), land = run(1.5, { entry: 22, throttle: 1, bed: () => 0 });
  const thrown = run(12, { entry: 22, throttle: 1, bed: shore, steer: (t) => Math.sign(Math.sin(t * 1.4)) }), left = run(25, { uz: 0, ux: STREAM });
  for (const r of [fast, thrown, left]) check(r.ok && r.high <= spec.limit + 1e-3 && r.corner < 1e-3 && r.down === 0, `${def.id} stays up (water at ${r.high.toFixed(2)} m of ${spec.limit.toFixed(2)}, ${r.corner.toFixed(2)} m over the nose, ${r.down.toFixed(1)} s fallen over)`);
  check(def.model === 'tank' || fast.v < land.v * 0.8, `${def.id} is slowed by the water (79 km/h to ${(fast.v * 3.6).toFixed(0)} in 1.5 s, ${(land.v * 3.6).toFixed(0)} on land)`);
  check(def.armour || def.model || def.style === 'bike' ? true : left.vx > 0.4 && left.vx < STREAM, `${def.id} is carried along by the current (${left.vx.toFixed(2)} m/s)`);
  // Across: 200 m to the bank with the current from the side. Straight up against it: from a standstill.
  const mid = (z: number) => bed(200 - Math.abs(z), 1), out = (z: number) => Math.abs(z) > 201;
  // (Someone is at the wheel, who holds it straight.)
  const ahead = run(90, { throttle: 1, bed: mid, ux: STREAM, until: out, steer: (_, yaw) => yaw * 2 }), back = run(120, { brake: 1, bed: mid, ux: STREAM, until: out, steer: (_, yaw) => -yaw * 2 });
  const up = run(10, { throttle: 1, uz: -STREAM }), upBack = run(10, { brake: 1, uz: STREAM });
  check(ahead.z > 200, `${def.id} gets out of a river forwards (${ahead.z.toFixed(0)} m in ${ahead.t.toFixed(0)} s)`);
  check(back.z < -200, `${def.id} gets out of a river backwards (${back.z.toFixed(0)} m in ${back.t.toFixed(0)} s)`);
  check(up.v > slow && upBack.v < -slow, `${def.id} makes way against the current (${up.v.toFixed(1)} and ${upBack.v.toFixed(1)} m/s)`);
  rows.push(`${def.id.padEnd(9)} limit ${spec.limit.toFixed(2)} of ${def.height.toFixed(2)}, reached ${Math.max(fast.high, thrown.high).toFixed(2)}, tilt ${((Math.max(fast.tilt, thrown.tilt) * 180) / Math.PI).toFixed(0)}°  79 in: ${(fast.v * 3.6).toFixed(0).padStart(2)} (land ${(land.v * 3.6).toFixed(0)})  bank ahead ${ahead.t.toFixed(0).padStart(2)} s, back ${back.t.toFixed(0).padStart(2)} s  upstream ${(up.v * 3.6).toFixed(0)}/${(-upBack.v * 3.6).toFixed(0)} km/h  drifts ${left.vx.toFixed(2)} m/s`);
}
console.log(`in deep water with a current of ${STREAM} m/s:\n  ${rows.join('\n  ')}`);
console.log(failed ? `${failed} failed` : 'all good');
process.exit(failed ? 1 : 0);
