/**
 * Can the race cars be driven on a keyboard? A driver who knows the circuit takes every vehicle round it with keys that are
 * all or nothing, 160 ms after deciding, no press or pause shorter than 60 ms, through src/race/assist.ts as the game does,
 * at 60 frames a second; next to it the same driver with a smooth wheel. Fails when the keys are much slower, leave the
 * road, slide about or throw a bike.
 *
 * Then on open ground: flicks and lifts are caught, the handbrake still drifts, a stick goes through as it is.
 *
 *   node scripts/race-keys-check.ts [ids...] [--wet | --dry] [--raw] [--slow] [--blind]
 *
 * --raw: also the keys without the assist. --slow: a slower pair of hands (220 ms, 90 ms), to see the margin.
 * --blind: a driver who doesn't look ahead for how late the hands are.
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), flag = (f: string) => args.includes(f), ids = args.filter((a) => !a.startsWith('--') && a !== args[args.indexOf('--one') + 1]);
const LATE = flag('--slow') ? 0.22 : 0.16, PRESS = flag('--slow') ? 0.09 : 0.06, FRAME = 2;
/** What passes: times the wheel's lap, seconds off the road, degrees of slide. */
const PASS = { slower: 1.08, off: 5, slide: 15 };
interface Lap { time: number; off: number; slide: number; falls: number; resets: number }
interface Row { id: string; wet: boolean; wheel: Lap; keys: Lap; raw?: Lap }

if (flag('--hands')) {
  const { byId, DT, wasm } = await import('./race-driver.ts');
  const { DriveAssist } = await import('../src/race/assist.ts');
  const { fitRaceCar } = await import('../src/race/setup.ts');
  const { S, SimBridge } = await import('../src/sim/SimBridge.ts');
  const bad: string[] = [];
  /** Six seconds of keys from `v` m/s: worst slide, and what is left of it at the end, in degrees. */
  const go = async (id: string, v: number, keys: (t: number, k: { throttle: number; brake: number; steer: number; handbrake: boolean }) => void) => {
    const sim = await SimBridge.open(wasm(), DT), a = new DriveAssist(), k = { throttle: 1, brake: 0, steer: 0, handbrake: false };
    fitRaceCar(sim, byId(id), 0, 'medium', 0);
    a.fit(sim, byId(id));
    sim.place(0, 0.8, 0, 0, v);
    let most = 0, end = 0;
    for (let i = 0; i < 6 / DT; i++) {
      keys(i * DT, k);
      if (i % FRAME === 0) a.update(DT * FRAME, k, false, sim);
      sim.setInput(a.out.throttle, a.out.brake, a.out.steer, a.out.handbrake);
      sim.step();
      const slide = Math.abs(sim.curr[S.bodySlip]) * 57.3;
      most = Math.max(most, slide);
      if (i * DT > 4.5) end = Math.max(end, slide);
    }
    return { most, end };
  };
  for (const id of ['raftaar', 'kitsune', 'creta', 'thar', 'f1', 'chhotu', 'arjun', 'tuktuk', 'bullet']) {
    const flick = await go(id, 33, (t, k) => (k.steer = t > 1 && t < 1.8 ? 1 : t >= 1.8 && t < 2.6 ? -1 : 0));
    const lift = await go(id, 33, (t, k) => {
      k.steer = t > 1 && t < 3.5 ? 1 : 0;
      k.throttle = t < 2.2 ? 1 : 0;
      k.brake = t > 2.6 && t < 3 ? 1 : 0;
    });
    for (const [n, x] of [['flick', flick], ['lift and brake in a bend', lift]] as const) if (x.most > 15 || x.end > 3) bad.push(`${id}, ${n}: slides ${x.most.toFixed(0)}°, ${x.end.toFixed(0)}° at the end`);
    console.log(`  ${id.padEnd(9)}flick ${flick.most.toFixed(0)}°, lift and brake in a bend ${lift.most.toFixed(0)}°`);
  }
  for (const id of ['creta', 'chhotu']) {
    const x = await go(id, 24, (t, k) => {
      k.handbrake = t > 1 && t < 1.6;
      k.steer = t > 0.8 && t < 3 ? 1 : 0;
    });
    console.log(`  ${id.padEnd(9)}handbrake: drifts at ${x.most.toFixed(0)}°, ${x.end.toFixed(0)}° after letting go`);
    if (x.most < 25 || x.end > 3) bad.push(`${id}: the handbrake should drift and let go again`);
  }
  const sim = await SimBridge.open(wasm(), DT), a = new DriveAssist(), stick = { throttle: 0.37, brake: 0.21, steer: -0.43, handbrake: false };
  a.fit(sim, byId('creta'));
  const o = a.update(DT, stick, true, sim);
  if (o.steer !== stick.steer || o.throttle !== stick.throttle || o.brake !== stick.brake) bad.push('a stick should go through as it is');
  for (const b of bad) console.log(`FAIL ${b}`);
  process.exit(bad.length ? 1 : 0);
} else if (flag('--one')) {
  const { byId, circuitSim, Driver, DT, skidPad, theTrack } = await import('./race-driver.ts');
  const { DriveAssist } = await import('../src/race/assist.ts');
  const { RACE, S } = await import('../src/sim/SimBridge.ts');
  const def = byId(args[args.indexOf('--one') + 1]), wet = flag('--wet'), tyre = wet ? 'wet' : 'medium', log = flag('--log');
  const can = await skidPad(def, tyre);

  const lap = async (mode: 'wheel' | 'keys' | 'raw'): Promise<Lap> => {
    const sim = await circuitSim(), d = new Driver(sim, def, tyre, 0, can, def.style === 'bike' ? 0.8 : 0.88), assist = new DriveAssist();
    if (wet) sim.setTrack(2, 24, 22);
    assist.fit(sim, def);
    d.place(theTrack().length - 60, 30);
    // Nobody steers after the car: a driver knows how late the hands are.
    if (mode !== 'wheel' && !flag('--blind')) d.lag = LATE;
    const queue: { side: number; go: boolean; stop: boolean }[] = [], keys = { throttle: 0, brake: 0, steer: 0, handbrake: false };
    let ramp = 0, key = 0, held = 1, goHeld = 1, worst = 0, resets = 0;
    for (let i = 0; i < 300 / DT && !d.laps.length && d.resets < 6; i++) {
      d.drive();
      if (d.resets !== resets) {
        resets = d.resets;
        assist.reset();
      }
      if (mode !== 'wheel') {
        const u = d.control, hold = Math.min(sim.race[RACE.hold], def.style === 'bike' ? 1.1 : 9) * 9.81;
        // How far over: with the assist a share of the cornering there is, without it of the wheel.
        queue.push({ side: mode === 'keys' ? Math.max(-1, Math.min(1, d.push / hold)) : u.steer, go: u.throttle > 0.3, stop: u.brake > 0.25 });
        held += DT;
        goHeld += DT;
        const now = queue.length > LATE / DT ? queue.shift()! : null;
        if (now) {
          const at = mode === 'keys' ? assist.ask : ramp, w = now.side, e = w - at, side = Math.sign(w);
          let k = 0;
          if (Math.abs(w) > 0.85 && e * side > -0.15) k = side;
          else if (Math.abs(e) > 0.1) k = Math.abs(w) > 0.1 || w * at < 0 ? (e * side > 0 ? side : at * side > 0.02 ? 0 : side) : 0;
          else if (key && key === side && Math.abs(at) < Math.abs(w)) k = key;
          if (k !== key && held > PRESS) {
            key = k;
            held = 0;
          }
          if ((+now.go !== keys.throttle || +now.stop !== keys.brake) && goHeld > PRESS) {
            keys.throttle = +now.go;
            keys.brake = +now.stop;
            goHeld = 0;
          }
        }
        // (As Input.ts smooths them for the city.)
        const r = (key === 0 || key * ramp < 0 ? 8 : 5) * DT;
        ramp += Math.max(-r, Math.min(r, key - ramp));
        keys.steer = key;
        if (mode === 'raw') sim.setInput(keys.throttle, keys.brake, ramp, false);
        else if (i % FRAME === 0) assist.update(DT * FRAME, keys, false, sim);
        if (mode === 'keys') sim.setInput(assist.out.throttle, assist.out.brake, assist.out.steer, assist.out.handbrake);
      }
      sim.step();
      if (sim.curr[S.speed] > 8 && d.t > 1) worst = Math.max(worst, Math.abs(sim.curr[S.bodySlip]));
      if (log && mode !== 'wheel' && i % 12 === 0) console.log(mode, d.t.toFixed(1), 's', d.s.toFixed(0), 'd', d.d.toFixed(1), 'line', d.track.line(d.s).d.toFixed(1), 'v', (sim.curr[S.speed] * 3.6).toFixed(0), 'want', (d.want * 3.6).toFixed(0), 'push', (d.push / 9.81 / sim.race[RACE.hold]).toFixed(2), 'key', key, 'ask', assist.ask.toFixed(2), 'steer', sim.curr[S.steer]?.toFixed(3), 'pedals', assist.out.throttle.toFixed(2), assist.out.brake.toFixed(2), 'slip', (sim.curr[S.bodySlip] * 57.3).toFixed(1), 'sn', [0, 1, 2, 3].map((k) => sim.curr[S.wheels + k * 12 + 10].toFixed(1)).join('/'), 'lean', sim.curr[S.wheels + 11].toFixed(2), 'off', d.grass.toFixed(1), 'falls', d.falls);
    }
    return { time: d.laps[0]?.time ?? NaN, off: d.grass, slide: worst * 57.3, falls: d.falls, resets: d.resets };
  };
  const row: Row = { id: def.id, wet, wheel: await lap('wheel'), keys: await lap('keys') };
  if (flag('--raw')) row.raw = await lap('raw');
  console.log(JSON.stringify(row));
} else {
  const all = ids.length ? ids : [...readFileSync(new URL('../src/cars/catalog.ts', import.meta.url), 'utf8').matchAll(/^    id: '(\w+)'/gm)].map((m) => m[1]);
  const jobs = all.flatMap((id) => (flag('--wet') ? [true] : flag('--dry') ? [false] : [false, true]).map((wet) => ({ id, wet }))), rows: Row[] = [], fail: string[] = [], t0 = Date.now();
  const one = (j: (typeof jobs)[0]) => new Promise<void>((done) => {
    const p = spawn(process.execPath, ['--import', fileURLToPath(new URL('./traffic-sim-hooks.mjs', import.meta.url)), fileURLToPath(import.meta.url), '--one', j.id, ...(j.wet ? ['--wet'] : []), ...(flag('--raw') ? ['--raw'] : []), ...(flag('--slow') ? ['--slow'] : []), ...(flag('--blind') ? ['--blind'] : [])], { stdio: ['ignore', 'pipe', 'inherit'] });
    let out = '';
    p.stdout.on('data', (b) => (out += b));
    p.on('close', () => {
      try { rows.push(JSON.parse(out.trim().split('\n').at(-1)!)); } catch { fail.push(`${j.id}: no answer`); }
      done();
    });
  });
  const hands = ids.length ? null : new Promise<void>((done) => {
    const p = spawn(process.execPath, ['--import', fileURLToPath(new URL('./traffic-sim-hooks.mjs', import.meta.url)), fileURLToPath(import.meta.url), '--hands'], { stdio: 'inherit' });
    p.on('close', (code) => {
      if (code) fail.push('slides and drifts');
      done();
    });
  });
  await Promise.all(Array.from({ length: Math.max(1, Math.min(8, availableParallelism() - 2)) }, async () => {
    for (let j; (j = jobs.shift()); ) await one(j);
  }));
  await hands;
  // (JSON has no NaN: a lap that never ended comes back as null.)
  const f = (l?: Lap) => (l ? `${l.time ? l.time.toFixed(1).padStart(6) : '     -'} s  off ${l.off.toFixed(1).padStart(5)}  slide ${l.slide.toFixed(0).padStart(3)}°  falls ${l.falls}` : '');
  rows.sort((a, b) => +a.wet - +b.wet || (a.wheel.time || 999) - (b.wheel.time || 999));
  for (const r of rows) {
    const bad: string[] = [], k = r.keys;
    if (!k.time || k.time > r.wheel.time * PASS.slower) bad.push('slow');
    if (k.off > PASS.off) bad.push('off the road');
    if (k.slide > PASS.slide) bad.push('slides');
    if (k.falls || k.resets) bad.push('falls');
    if (bad.length) fail.push(`${r.id}${r.wet ? ' wet' : ''}: ${bad.join(', ')}`);
    console.log(`${bad.length ? 'FAIL' : 'ok  '} ${r.id.padEnd(9)}${r.wet ? 'wet' : 'dry'}  wheel ${f(r.wheel)}  |  keys ${f(k)}  ${k.time ? `${((k.time / r.wheel.time - 1) * 100).toFixed(1)}%` : ''}${r.raw ? `  |  no assist ${f(r.raw)}` : ''}`);
  }
  console.log(fail.length ? `\n${fail.length} FAILED\n  ${fail.join('\n  ')}` : `\nall ${rows.length} good`, `(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exit(fail.length ? 1 : 0);
}
