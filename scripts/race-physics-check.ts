/**
 * Circuit racing's physics on the real circuit, without a screen (under a minute).
 *
 *   node scripts/race-physics-check.ts                 everything, in parallel
 *   node scripts/race-physics-check.ts laps            only the parts whose name contains it
 *   node scripts/race-physics-check.ts --table [ids]   lap times of every vehicle on every dry tyre (and what to put in
 *                                                      PACE and HEAT of src/race/setup.ts)
 *
 * SIM_WASM=<file> tries another build of the physics. Checked: the tyre model is the same in Rust and TypeScript; the
 * city still drives bit for bit as it did; fresh softs beat mediums beat hards; the right tyre wins in the wet; grip
 * falls off a cliff; a stop pays in a long race; nobody flies, falls through or gets a NaN; a heap of ten cars settles.
 */
import { spawn } from 'node:child_process';
import { availableParallelism } from 'node:os';

/** `cityDrive` (race-driver.ts) on the physics as they were before circuit racing. Update it only for a wanted change to city driving. */
const CITY = '9087bc31';

type Row = Record<string, string | number | boolean>;
const fail: string[] = [];
const must = (ok: boolean, what: string) => {
  if (!ok) fail.push(what);
};
const say = (...a: unknown[]) => console.log(...a);

/** Whole laps by the simple driver. */
async function drive(id: string, tyre: string, o: { laps: number; wear?: number; water?: number; nerve?: number; warm?: number }) {
  const { circuitSim, Driver, byId, skidPad } = await import('./race-driver.ts');
  const { S } = await import('../src/sim/SimBridge.ts');
  const sim = await circuitSim(), def = byId(id), can = await skidPad(def, tyre as never);
  const d = new Driver(sim, def, tyre as never, o.wear ?? 0, can, o.nerve ?? 0.92);
  sim.setTrack(o.water ?? 0, o.water ? 26 : 42, o.water ? 24 : 30);
  d.place(4850, 25);
  let high = 0, nan = false, n = 0;
  const t0 = performance.now(), laps = o.laps + (o.warm ?? 0);
  while (d.laps.length < laps && d.t < 330 * (laps + 0.3)) {
    d.drive();
    sim.step();
    n++;
    high = Math.max(high, sim.curr[S.pos + 1] - d.track.height(sim.curr[S.pos], sim.curr[S.pos + 2], d.s));
    if (!Number.isFinite(sim.curr[0] + sim.race[0])) {
      nan = true;
      break;
    }
  }
  d.laps.splice(0, o.warm ?? 0);
  must(!nan, `${id} on ${tyre}: NaN`);
  must(d.laps.length === o.laps, `${id} on ${tyre}: ${d.laps.length} laps of ${o.laps}`);
  must(high < 4, `${id} on ${tyre}: ${high.toFixed(1)} m up in the air`);
  return { d, can, us: ((performance.now() - t0) * 1000) / n, mean: d.laps.reduce((a, l) => a + l.time, 0) / Math.max(1, d.laps.length) };
}
const mmss = (s: number) => ((t) => `${Math.floor(t / 600)}:${((t % 600) / 10).toFixed(1).padStart(4, '0')}`)(Math.round(s * 10));
const line = (id: string, tyre: string, r: Awaited<ReturnType<typeof drive>>) =>
  say(`  ${id.padEnd(9)}${tyre.padEnd(7)}${r.d.laps.map((l) => mmss(l.time)).join(' ')}  top ${r.d.laps[0]?.vmax.toFixed(0)} km/h, tyres ${r.d.laps.at(-1)?.surface.toFixed(0)}/${r.d.laps.at(-1)?.core.toFixed(0)}°C, wear ${((r.d.laps.at(-1)?.wear ?? 0) * 100).toFixed(0)}%, off the road ${r.d.grass.toFixed(1)} s, falls ${r.d.falls}, ${r.us.toFixed(0)} µs a step`);

const PARTS: Record<string, () => Promise<void>> = {
  /** Off the road one is slow but never stuck: every kind of vehicle pulls away and turns in gravel and grass, in the rain too, and a fast one loses speed there. A handbrake stop is straight, wrecked or not. */
  async offroad() {
    const { byId, DT, wasm } = await import('./race-driver.ts');
    const { fitRaceCar } = await import('../src/race/setup.ts');
    const { S, SimBridge, Surface } = await import('../src/sim/SimBridge.ts');
    const V = { x: 0, y: 0, z: 0 }, L = 3000, kmh = () => Math.hypot(V.x, V.z) * 3.6;
    for (const id of ['creta', 'chhotu', 'thar', 'f1', 'arjun', 'bullet', 'tuktuk']) {
      const got: number[] = [];
      for (const [ground, fast] of [[Surface.Gravel, 0.8], [Surface.Grass, 1.05]] as const) for (const water of [0, 3]) {
        const sim = await SimBridge.open(wasm(), DT);
        sim.addTrimesh(new Float32Array([-L, 0.02, -L, L, 0.02, -L, L, 0.02, L, -L, 0.02, L]), new Uint32Array([0, 2, 1, 0, 3, 2]), ground, false);
        fitRaceCar(sim, byId(id), 0, 'medium', 0);
        sim.setTrack(water, 30, 28);
        const go = (v: number, t: number) => { sim.place(0, 0.9, 0, 0, v); for (let i = 0; i < t / DT; i++) (sim.setInput(1, 0, 0, false), sim.step()); sim.carVelocity(V); return kmh(); };
        const away = go(0, 4), top = id === 'tuktuk' ? 30 : id === 'bullet' ? 40 : 45, hot = go(top, 5);
        got.push(away);
        must(away > 22, `${id} gets away in ${Surface[ground] ?? ground}, water ${water}: ${away.toFixed(0)} km/h after 4 s`);
        must(hot < top * 3.6 * fast, `${id} loses speed in ${Surface[ground] ?? ground}, water ${water}: ${hot.toFixed(0)} km/h`);
      }
      say(`  ${id.padEnd(8)} from rest after 4 s: gravel ${got[0].toFixed(0)}, wet ${got[1].toFixed(0)}, grass ${got[2].toFixed(0)}, wet ${got[3].toFixed(0)} km/h`);
    }
    for (const id of ['creta', 'thar', 'f1']) for (const hurt of [0, 0.8]) {
      const sim = await SimBridge.open(wasm(), DT);
      sim.addTrimesh(new Float32Array([-L, 0.02, -L, L, 0.02, -L, L, 0.02, L, -L, 0.02, L]), new Uint32Array([0, 2, 1, 0, 3, 2]), Surface.Asphalt, false);
      fitRaceCar(sim, byId(id), 0, 'medium', 0);
      sim.setDamageForces({ front: hurt, rear: hurt, left: hurt, right: hurt * 0.6, engine: 0, lost: 0, fire: false });
      sim.place(0, 0.8, 0, 0, 28);
      let slip = 0;
      for (let i = 0; i < 2.5 / DT; i++) (sim.setInput(0, 0, 0, i * DT > 0.4), sim.step(), (slip = Math.max(slip, Math.abs(sim.curr[S.bodySlip]) * 57.3)));
      must(slip < 6, `${id}${hurt ? ', wrecked,' : ''} stops straight on the handbrake: ${slip.toFixed(0)}°`);
    }
  },
  async model() {
    const T = await import('../src/race/tyreModel.ts');
    const { SimBridge } = await import('../src/sim/SimBridge.ts');
    const { wasm } = await import('./race-driver.ts');
    const { TYRES } = await import('../src/race/types.ts');
    const sim = await SimBridge.open(wasm(), 1 / 120), rs = sim.raceModel.bind(sim);
    let worst = 0, n = 0;
    const same = (a: number, b: number, what: string) => {
      const e = Math.abs(a - b) / Math.max(1e-6, Math.abs(a), Math.abs(b));
      worst = Math.max(worst, e);
      n++;
      if (e > 2e-3) must(false, `${what}: ${a} here, ${b} in Rust`);
    };
    TYRES.forEach((kind, k) => {
      for (const wear of [0, 0.3, 0.69, 0.8, 1]) for (const temp of [20, 70, 95, 125, 170]) for (const water of [0, 0.15, 0.7, 2, 5]) for (const v of [0, 40, 80]) same(T.tyreGrip(kind, wear, temp, water, v), rs(0, k, wear, temp, water, v), `grip ${kind} ${wear} ${temp} ${water} ${v}`);
      for (const push of [0, 1, 2]) for (const water of [0, 0.3, 2]) same(T.wearPerMetre(kind, 3, water, push), rs(1, k, 3, water, push, 0), `wear ${kind}`);
      for (const surface of [40, 100, 160]) for (const core of [50, 90, 130]) for (const work of [0, 3, 20]) for (const v of [5, 45, 80]) {
        const s = { wear: 0.1, surface, core };
        T.tyreStep(kind, s, { v, pace: 50, work, load: 1.2, water: 0.2, track: 40, air: 30, wearScale: 1 }, 0.5);
        same(s.wear, rs(2, k, surface, core, work, v), `worn ${kind}`);
        same(s.surface, rs(3, k, surface, core, work, v), `surface ${kind}`);
        same(s.core, rs(4, k, surface, core, work, v), `core ${kind}`);
      }
    });
    say(`  Rust and TypeScript agree on ${n} values (worst ${(worst * 100).toFixed(3)}%)`);
    const g = (k: 'soft' | 'medium' | 'hard' | 'inter' | 'wet', water: number, wear = 0) => T.tyreGrip(k, wear, (T.TYRE_SPEC[k].lo + T.TYRE_SPEC[k].hi) / 2, water);
    const best = (water: number) => TYRES.reduce((a, b) => (g(b, water) > g(a, water) ? b : a));
    say(`  best tyre by water: ${[0, 0.1, 0.2, 0.4, 0.8, 1.2, 2, 3].map((w) => `${w} mm ${best(w)}`).join(', ')}`);
    must(best(0) === 'soft' && best(0.5) === 'inter' && best(3) === 'wet', 'the right tyre for the water');
    must(g('medium', 0, 0.6) > 0.94 * g('medium', 0) && g('medium', 0, 0.95) < 0.76 * g('medium', 0), 'a cliff');
  },

  async city() {
    const { cityDrive, wasm } = await import('./race-driver.ts');
    const h = await cityDrive(wasm());
    say(`  city drive ${h}`);
    must(h === CITY, `the city drives differently: ${h}, was ${CITY}`);
  },

  async crash() {
    const { circuitSim, byId, theTrack, DT } = await import('./race-driver.ts');
    const { fitRaceCar } = await import('../src/race/setup.ts');
    const { S, RACE } = await import('../src/sim/SimBridge.ts');
    const sim = await circuitSim(), tr = theTrack(), ids = ['f1', 'raftaar', 'kitsune', 'beast', 'bullet', 'creta', 'tuktuk', 'chhotu', 'aandhi', 'thar'];
    // Ten vehicles in a heap on the straight, and an F1 car into them at 300.
    const cars = [sim, ...ids.slice(1).map(() => sim.addCar())];
    const p = tr.at(5000), yaw = Math.atan2(p.dx, p.dz);
    cars.forEach((c, i) => {
      fitRaceCar(c as typeof sim, byId(ids[i]), 0xffffff, 'medium', 1);
      if (i) c.place(p.x + p.dz * ((i % 3) * 2.4 - 2.4) + p.dx * (Math.floor(i / 3) * 5), p.y + 1, p.z - p.dx * ((i % 3) * 2.4 - 2.4) + p.dz * (Math.floor(i / 3) * 5), yaw + i, 0);
    });
    const q = tr.at(4930);
    sim.place(q.x, q.y + 0.75, q.z, yaw, 300 / 3.6);
    let high = 0, n = 0, hits = 0;
    sim.onCarHit(() => hits++);
    const t0 = performance.now();
    for (; n < 10 / DT; n++) {
      sim.step();
      for (const c of cars) high = Math.max(high, c.curr[S.pos + 1] - p.y);
    }
    const us = ((performance.now() - t0) * 1000) / n;
    const v = { x: 0, y: 0, z: 0 };
    const speeds = cars.map((c) => (c.carVelocity(v), Math.hypot(v.x, v.y, v.z)));
    say(`  heap of ten: highest ${high.toFixed(1)} m, ${hits} blows, fastest after 10 s ${Math.max(...speeds).toFixed(1)} m/s, F1 hit at ${sim.race[RACE.hit].toFixed(0)} m/s last, ${us.toFixed(0)} µs a step for ten`);
    must(cars.every((c) => Number.isFinite(c.curr[0]) && c.curr[S.pos + 1] > p.y - 3), 'a car fell through or went NaN');
    must(high < 12, `a car flew ${high.toFixed(1)} m high`);
    must(hits > 3 && Math.max(...speeds) < 6, 'the heap settles');
    // Into the barriers all round the lap at full speed: nothing gets through.
    let out = 0, tries = 0;
    for (const c of cars.slice(1)) c.setGhost(true);
    for (let s = 100; s < tr.length; s += 400) for (const side of [1, -1]) {
      const a = tr.at(s), way = Math.atan2(a.dx, a.dz) + side * 0.6;
      sim.place(a.x, a.y + 0.75, a.z, way, 340 / 3.6);
      for (let i = 0; i < 2 / DT; i++) sim.step();
      const l = tr.locate(sim.curr[0], sim.curr[2], s);
      tries++;
      if (Math.abs(l.d) > tr.wall(l.s, Math.sign(l.d) as 1 | -1) + 1.5 && tr.ground(l.s, l.d) !== 'pit') out++;
    }
    say(`  ${tries} times into the barriers at 340 km/h: ${out} got through`);
    must(out === 0, `${out} of ${tries} went through the barrier`);
  },

  async 'laps f1'() {
    const r = { soft: 0, medium: 0, hard: 0 };
    for (const k of ['soft', 'medium', 'hard'] as const) {
      const x = await drive('f1', k, { laps: 2, warm: 1 });
      line('f1', k, x);
      r[k] = x.mean;
      must(x.d.resets === 0, `f1 on ${k} had to be put back ${x.d.resets} times`);
    }
    must(r.soft < r.medium && r.medium < r.hard, `f1: soft ${r.soft}, medium ${r.medium}, hard ${r.hard}`);
    must(r.soft > 80 && r.soft < 97, `f1 pace: ${mmss(r.soft)}`);
  },

  async 'laps cars'() {
    const r = { soft: 0, medium: 0, hard: 0 };
    for (const k of ['soft', 'medium', 'hard'] as const) {
      const x = await drive('raftaar', k, { laps: 2, warm: 1 });
      line('raftaar', k, x);
      r[k] = x.mean;
    }
    must(r.soft < r.medium && r.medium < r.hard, `raftaar: soft ${r.soft}, medium ${r.medium}, hard ${r.hard}`);
  },

  async 'laps others'() {
    for (const id of ['chhotu', 'bijli', 'beast', 'tuktuk']) {
      const x = await drive(id, 'medium', { laps: 1 });
      line(id, 'medium', x);
      must(x.d.resets === 0, `${id} had to be put back`);
    }
  },

  async 'laps bike'() {
    const x = await drive('bullet', 'medium', { laps: 3, nerve: 0.8 });
    line('bullet', 'medium', x);
    must(x.d.falls <= 1, `the bike fell ${x.d.falls} times in three laps`);
  },

  async 'wet damp'() { await wet(0.6, ['inter', 'wet', 'medium']); },
  async 'wet storm'() { await wet(2.8, ['wet', 'inter', 'medium']); },

  async 'stint 10 soft'() { await stint('soft', 10); },
  async 'stint 10 medium'() { await stint('medium', 10); },
  async 'stint 10 hard'() { await stint('hard', 10); },
  async 'stint 5 soft'() { await stint('soft', 5); },
  async 'stint 5 medium'() { await stint('medium', 5); },
  async 'stint 5 hard'() { await stint('hard', 5); },
};

/** `order`: fastest first. */
async function wet(water: number, order: string[]) {
  const t: number[] = [];
  for (const k of order) {
    const x = await drive('raftaar', k, { laps: 1, water, nerve: 0.86 });
    line('raftaar', k, x);
    t.push(x.mean || Infinity);
  }
  must(t[0] < t[1] && t[1] < t[2], `${water} mm of water: ${order.map((k, i) => `${k} ${mmss(t[i])}`).join(', ')}`);
}

/** A whole race on one set, worn as in a race of that length: the parent works out the best race from three of them. */
async function stint(k: string, LAPS: number) {
  const { wearScale } = await import('../src/race/tyreModel.ts');
  const x = await drive('raftaar', k, { laps: LAPS, wear: wearScale({ wear: 'auto', laps: LAPS }) });
  line('raftaar', k, x);
  say(`@${JSON.stringify({ k, laps: LAPS, t: x.d.laps.map((l) => l.time), wear: x.d.laps.map((l) => l.wear) })}`);
}

// ---- Running them ----

const args = process.argv.slice(2);
const child = (a: string[]) =>
  new Promise<{ ok: boolean; out: string }>((done) => {
    const p = spawn(process.execPath, ['--import', './scripts/traffic-sim-hooks.mjs', 'scripts/race-physics-check.ts', ...a], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    p.stdout.on('data', (d) => (out += d));
    p.stderr.on('data', (d) => (out += d));
    p.on('close', (c) => done({ ok: c === 0, out }));
  });
async function pool<T, R>(list: T[], f: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  await Promise.all(Array.from({ length: Math.max(2, Math.min(6, availableParallelism() - 2)) }, async () => {
    while (i < list.length) {
      const k = i++;
      out[k] = await f(list[k]);
    }
  }));
  return out;
}

if (args[0] === '--part') {
  await PARTS[args[1]]();
  for (const f of fail) say(`FAIL ${f}`);
  process.exit(fail.length ? 1 : 0);
} else if (args[0] === '--lap') {
  // One vehicle for the table: JSON on the last line.
  const { TYRE_SPEC, tyreTemp } = await import('../src/race/tyreModel.ts');
  const row: Row = { id: args[1] };
  for (const k of ['soft', 'medium', 'hard']) {
    const x = await drive(args[1], k, { laps: 2, warm: 1, wear: 0, nerve: args[1] === 'bullet' ? 0.8 : 0.92 }), l = x.d.laps.at(-1);
    row[k] = x.mean;
    if (k !== 'medium' || !l) continue;
    Object.assign(row, { top: x.can.top * 3.6, to100: x.can.to100, to200: x.can.to200, corner: x.can.corner[2] / 9.81, brake: x.can.brake[3] / 9.81, pace: 5125 / x.mean, temp: tyreTemp(l.surface, l.core), lo: TYRE_SPEC.medium.lo, falls: x.d.falls, resets: x.d.resets, off: x.d.grass, us: x.us });
  }
  for (const f of fail) say(`FAIL ${f}`);
  say(JSON.stringify(row));
} else if (args[0] === '--table') {
  const { readFileSync } = await import('node:fs');
  const ids = args.slice(1).length ? args.slice(1) : [...readFileSync('src/cars/catalog.ts', 'utf8').matchAll(/^    id: '(\w+)'/gm)].map((m) => m[1]);
  const rows = (await pool(ids, (id) => child(['--lap', id]))).map((r) => {
    if (r.out.includes('FAIL') || !r.ok) say(r.out);
    return JSON.parse(r.out.trim().split('\n').at(-1)!) as Row;
  }).sort((a, b) => (a.medium as number) - (b.medium as number));
  say('| vehicle | soft | medium | hard | top km/h | 0-100 s | 0-200 s | corner g at 108 | braking g at 144 | tyres °C | pace m/s | falls | off s |');
  say('|---|---|---|---|---|---|---|---|---|---|---|---|---|');
  const f = (v: unknown, d = 1) => (typeof v === 'number' && v ? v.toFixed(d) : '-');
  for (const r of rows) say(`| ${r.id} | ${['soft', 'medium', 'hard'].map((k) => (r[k] ? mmss(r[k] as number) : '-')).join(' | ')} | ${f(r.top, 0)} | ${f(r.to100)} | ${f(r.to200)} | ${f(r.corner, 2)} | ${f(r.brake, 2)} | ${f(r.temp, 0)} | ${f(r.pace)} | ${r.falls ?? '-'} | ${f(r.off)} |`);
} else {
  const names = Object.keys(PARTS).filter((n) => !args.length || args.some((a) => n.includes(a))), t0 = Date.now();
  const every: { k: string; laps: number; t: number[]; wear: number[] }[] = [];
  // (The long ones first.)
  names.sort((a, b) => +b.startsWith('stint') - +a.startsWith('stint'));
  const all = await pool(names, async (n) => ({ n, ...(await child(['--part', n])) }));
  for (const r of all) {
    say(`${r.ok ? 'ok  ' : 'FAIL'} ${r.n}`);
    for (const l of r.out.trimEnd().split('\n')) l.startsWith('@') ? every.push(JSON.parse(l.slice(1))) : say(l);
    if (!r.ok) must(false, r.n);
  }
  for (const LAPS of [5, 10]) {
    const stints = every.filter((s) => s.laps === LAPS);
    if (stints.length < 3) continue;
    // Lap times on a set after n laps, and what a stop costs (80 km/h through the lane, three seconds standing).
    const { Track } = await import('../src/circuit/Track.ts'), { readFileSync } = await import('node:fs');
    const tr = Track.parse(JSON.parse(readFileSync('public/circuits/buddh.json', 'utf8'))), loss = tr.pit.length / (80 / 3.6) + 3 - tr.pit.length / 62;
    for (const s of stints) say(`  ${s.k.padEnd(7)}${s.t.map((t, i) => `${t.toFixed(1)} (${(s.wear[i] * 100).toFixed(0)}%)`).join(' ')}`);
    const sum = (k: string, n: number) => stints.find((s) => s.k === k)!.t.slice(0, n).reduce((a, b) => a + b, 0), kinds = ['soft', 'medium', 'hard'];
    const none = kinds.map((k) => ({ what: `${k}, no stop`, t: sum(k, LAPS) })).sort((a, b) => a.t - b.t)[0];
    let one = { what: '', t: Infinity };
    for (const a of kinds) for (const b of kinds) for (let n = 2; n < LAPS - 1; n++) {
      const t = sum(a, n) + sum(b, LAPS - n) + loss;
      if (t < one.t) one = { what: `${n} on ${a}, ${LAPS - n} on ${b}`, t };
    }
    say(`  ${LAPS} laps, a stop costs ${loss.toFixed(0)} s: ${one.what} in ${mmss(one.t)}; ${none.what} in ${mmss(none.t)}`);
    must(one.t < none.t, `a stop doesn't pay in ${LAPS} laps`);
    must(none.t - one.t < 45, `no choice but to stop in ${LAPS} laps`);
  }
  say(fail.length ? `\nFAILED: ${fail.join('; ')}` : `\nall good in ${((Date.now() - t0) / 1000).toFixed(0)} s`);
  process.exit(fail.length ? 1 : 0);
}
