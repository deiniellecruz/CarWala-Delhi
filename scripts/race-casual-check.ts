/**
 * Can somebody who isn't a racing driver get round? Two of them, on arrow keys with a quarter of a second between seeing and
 * doing: `flat` never lifts and never brakes; `late` brakes only when the bend is already there, and holds the throttle otherwise.
 * Both steer at the middle of the road ahead with short full presses and know nothing of grip. One lap each, every vehicle, dry and wet.
 *
 *   node --import ./scripts/traffic-sim-hooks.mjs scripts/race-casual-check.ts [car ids] [--dry | --wet] [--none] [--hurt]
 *   --none: also without any help; --hurt: with the front bent, and shoved about by the others
 */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { fileURLToPath } from 'node:url';

const args = process.argv.slice(2), has = (f: string) => args.includes(f);
interface Lap { time: number; off: number; slide: number; resets: number }

if (has('--one')) {
  const { byId, circuitSim, DT, theTrack } = await import('./race-driver.ts');
  const { DriveAssist } = await import('../src/race/assist.ts');
  const { DriveHelp } = await import('../src/race/help.ts');
  const { Lane } = await import('../src/race/bots/lane.ts');
  const { fitRaceCar } = await import('../src/race/setup.ts');
  const { RACE, S } = await import('../src/sim/SimBridge.ts');
  const [id, wet, level, who, hurt] = args[args.indexOf('--one') + 1].split(','), def = byId(id), t = theTrack(), log = has('--log');
  const sim = await circuitSim(), a = new DriveAssist(), help = new DriveHelp(t, new Lane(t), id), p = t.at(0), l = { d: 0, v: 0 };
  fitRaceCar(sim, def, 0, wet === '1' ? 'wet' : 'medium', 0);
  if (wet === '1') sim.setTrack(2, 24, 22);
  a.fit(sim, def);
  const HURT = { front: 0.45, rear: 0.1, left: 0.2, right: 0, engine: 0.2, lost: 0 };
  if (hurt) sim.setDamageForces(HURT);
  const put = (s: number, v: number) => { t.at(s, p); const d = t.line(s, l).d; sim.place(p.x + p.dz * d, p.y + 0.72 + def.wheelRadius * 0.4, p.z - p.dx * d, Math.atan2(p.dx, p.dz), v); a.reset(); };
  put(t.length - 60, 25);
  const V = { x: 0, y: 0, z: 0 }, c = { x: 0, z: 0, fx: 0, fz: 1, speed: 0, vx: 0, vz: 0, s: t.length - 60, d: 0, grip: 1, damage: hurt ? HURT : { front: 0, rear: 0 }, u: NaN, boxU: NaN, call: false, gap: Infinity };
  const keys = { throttle: 1, brake: 0, steer: 0, handbrake: false }, late: { steer: number; brake: number }[] = [], out: Lap = { time: NaN, off: 0, slide: 0, resets: 0 };
  let from = NaN, held = 1, stuck = 0, last = c.s;
  for (let i = 0; i < 420 / DT; i++) {
    if (i % 2 === 0) {
      const q = sim.curr, x = q[S.quat], y = q[S.quat + 1], z = q[S.quat + 2], w = q[S.quat + 3], loc = t.locate(q[S.pos], q[S.pos + 2], c.s);
      sim.carVelocity(V);
      const fx = 2 * (x * z + w * y), fz = 1 - 2 * (x * x + y * y), n = Math.hypot(fx, fz) || 1;
      Object.assign(c, { x: q[S.pos], z: q[S.pos + 2], fx: fx / n, fz: fz / n, speed: q[S.speed], vx: V.x, vz: V.z, s: loc.s, d: loc.d });
      c.grip = (sim.race[RACE.grip] + sim.race[RACE.grip + RACE.stride] + sim.race[RACE.grip + 2 * RACE.stride] + sim.race[RACE.grip + 3 * RACE.stride]) / 4 || 1;
      if (last > t.length - 200 && c.s < 200) { if (Number.isNaN(from)) from = i * DT; }
      if (!Number.isNaN(from) && last > t.length - 200 && c.s < 200 && i * DT - from > 40) { out.time = i * DT - from; break; }
      last = c.s;
      // Somebody leans on it: 2.5 m/s sideways, now from the left, now from the right.
      if (hurt && i % 1080 === 540) { const m = (def.params.mass ?? 1200) * 2.5 * (i % 2160 === 540 ? 1 : -1); sim.applyCarImpulse(c.fz * m, 0, -c.fx * m, c.x, sim.curr[S.pos + 1], c.z); }
      // What he sees, and does a quarter of a second later.
      t.at(c.s + 9 + c.speed * 0.95, p);
      const ex = p.x - c.x, ez = p.z - c.z, err = Math.atan2(ex * c.fz - ez * c.fx, ex * c.fx + ez * c.fz), now = keys.steer;
      const steer = Math.abs(err) > 0.075 ? -Math.sign(err) : Math.abs(err) < 0.03 || now * err > 0 ? 0 : now;
      // (Brakes for a bend he can see in 40 m, if he is much too fast for it.)
      let brake = 0;
      if (who === 'late') for (let k = 5; k < 45; k += 8) if (c.speed > t.line(c.s + k, l).v * 1.02) brake = 1;
      late.push({ steer, brake });
      const o = late.length > 0.25 * 60 ? late.shift()! : { steer: 0, brake: 0 };
      held += DT * 2;
      if (o.steer !== keys.steer && held > 0.14) (keys.steer = o.steer), (held = 0);
      keys.brake = o.brake;
      keys.throttle = o.brake ? 0 : 1;
      if (level !== 'off') help.look(DT * 2, c, keys.steer, level as 'full');
      a.update(DT * 2, keys, false, sim, level === 'off' ? null : help);
      const on = t.ground(c.s, c.d);
      if (on === 'grass' || on === 'gravel' || on === 'runoff') out.off += DT * 2;
      if (c.speed > 8) out.slide = Math.max(out.slide, Math.abs(q[S.bodySlip]) * 57.3);
      stuck = Math.abs(c.speed) < 2 && i * DT > 4 ? stuck + DT * 2 : 0;
      if (stuck > 2.5 || Math.abs(c.d) > 45) { out.resets++; stuck = 0; if (out.resets > 25) break; put(c.s, 8); }
      if (log && i % 60 === 0) console.log((i * DT).toFixed(1), 's', c.s.toFixed(0), 'd', c.d.toFixed(1), on, 'v', (c.speed * 3.6).toFixed(0), 'want', (help.want * 3.6).toFixed(0), 'key', keys.steer, 'ask', a.ask.toFixed(2), 'bend', help.bend.toFixed(4), 'room', help.right.toFixed(4), help.left.toFixed(4), 'slip', (q[S.bodySlip] * 57.3).toFixed(0), 'br', a.out.brake.toFixed(2), 'th', a.out.throttle.toFixed(2));
    }
    sim.setInput(a.out.throttle, a.out.brake, a.out.steer, a.out.handbrake);
    sim.step();
  }
  console.log(JSON.stringify(out));
} else {
  const ids = args.filter((a) => !a.startsWith('--')), all = ids.length ? ids : [...readFileSync(new URL('../src/cars/catalog.ts', import.meta.url), 'utf8').matchAll(/^    id: '(\w+)'/gm)].map((m) => m[1]);
  const jobs = all.flatMap((id) => (has('--wet') ? [1] : has('--dry') ? [0] : [0, 1]).flatMap((wet) => (has('--none') ? ['full', 'brakes', 'off'] : ['full']).flatMap((level) => ['flat', 'late'].map((who) => [id, wet, level, who, ...(has('--hurt') ? ['hurt'] : [])].join()))));
  const got = new Map<string, Lap>(), names = [...jobs], bad: string[] = [], t0 = Date.now();
  await Promise.all(Array.from({ length: Math.max(1, Math.min(10, availableParallelism() - 4)) }, async () => {
    for (let j; (j = jobs.shift()); ) await new Promise<void>((done) => {
      const p = spawn(process.execPath, ['--import', fileURLToPath(new URL('./traffic-sim-hooks.mjs', import.meta.url)), fileURLToPath(import.meta.url), '--one', j!], { stdio: ['ignore', 'pipe', 'inherit'] });
      let o = '';
      p.stdout.on('data', (b) => (o += b));
      p.on('close', () => { try { got.set(j!, JSON.parse(o.trim().split('\n').at(-1)!)); } catch { bad.push(`${j}: no answer`); } done(); });
    });
  }));
  for (const n of names) {
    const r = got.get(n), full = n.includes('full');
    if (!r) continue;
    const wrong = full && (!r.time || r.off > 6 || r.resets || r.slide > 20);
    if (wrong) bad.push(n);
    console.log(`${full ? (wrong ? 'FAIL' : 'ok  ') : '    '} ${n.padEnd(22)} ${r.time ? r.time.toFixed(1).padStart(6) : '     -'} s  off the road ${r.off.toFixed(1).padStart(5)} s  slide ${r.slide.toFixed(0).padStart(3)}°  put back ${r.resets}`);
  }
  console.log(bad.length ? `\n${bad.length} FAILED` : '\nall good', `(${((Date.now() - t0) / 1000).toFixed(0)} s)`);
  process.exit(bad.length ? 1 : 0);
}
