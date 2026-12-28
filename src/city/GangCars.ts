import { lineBlocked } from './crowdLogic';
import { roll } from '../cars/roll';
import { satBoxes, type Body2 } from './contacts';
import type { Gangs } from './Gangs';
import { type Agent, CHASE_LOST, CHASE_MAX, clamp, FLOODED, GUNNERS, REWARD_SUV, RUN_V, type Suv, SUV_KG, UNPROVOKED_GAP, wrap } from './gangTypes';

/**
 * The gangs' cars: where they come from, how they drive (along the roads, straight at whoever they are after when
 * there is a clear run, round or through the traffic), ram, get rammed, wade and give up. Gangs.ts decides when.
 */
export class GangCars {
  private gangs: Gangs;

  constructor(gangs: Gangs) {
    this.gangs = gangs;
  }

  spawnSuv(force: boolean, dist = 26, gang: 0 | 1 = 0): Suv | null {
    if (!this.gangs.suvs.length || this.gangs.unseen) {
      // Wanted already: built now, and it comes a few seconds later (at once for a test).
      if (force) this.gangs.readySuv(true);
      else this.gangs.makeSuvs();
      if (!force) return null;
    }
    const s = this.gangs.suvs.find((q) => !q.on && q.gang === gang);
    if (!s) return null;
    const P = this.gangs.P, g = this.gangs.graph;
    for (let k = 0; k < (force ? 40 : 8); k++) {
      const a = force ? P.yaw + Math.PI + (Math.random() - 0.5) * (0.3 + k * 0.15) : Math.random() * 6.28;
      const r = force ? dist + (k * dist) / 40 : 85 + Math.random() * 75;
      this.gangs.atY = P.y;
      const n = g.nearest(P.x + Math.sin(a) * r, P.z + Math.cos(a) * r, 25, this.gangs.carOk);
      if (!n || (force && !this.gangs.level(n.edge))) continue;
      const t = g.sample(n.edge, n.s, this.gangs.s0);
      const d = Math.hypot(t.x - P.x, t.z - P.z);
      if (d < (force ? dist * 0.6 : 75) || (!force && !this.gangs.hidden(t.x, t.y, t.z, 3))) continue;
      if (this.gangs.game.traffic.agents.some((q) => Math.hypot(q.x - t.x, q.z - t.z) < 7) && k < 30) continue;
      // Facing the way to the player.
      const way = g.route(t.x, t.z, P.x, P.z);
      let hx = P.x - t.x, hz = P.z - t.z;
      if (way) for (let i = 2; i < way.length; i += 2) if (Math.hypot(way[i] - way[0], way[i + 1] - way[1]) > 3) {
        hx = way[i] - way[0];
        hz = way[i + 1] - way[1];
        break;
      }
      const fwd = n.edge.oneway ? 1 : t.dx * hx + t.dz * hz >= 0 ? 1 : -1;
      const off = n.edge.oneway ? 0 : Math.min(1.8, n.edge.halfW * 0.4);
      this.place(s, t.x + t.dz * fwd * off, t.z - t.dx * fwd * off, t.y, Math.atan2(t.dx * fwd, t.dz * fwd), 9);
      return s;
    }
    return null;
  }

  /** Puts a gang car on the street, driving about on its own. */
  place(s: Suv, x: number, z: number, y: number, yaw: number, v: number) {
    s.on = true;
    s.mode = 'roam';
    s.t = 70 + Math.random() * 40;
    s.x = x;
    s.z = z;
    s.y = s.gy = y;
    s.yaw = yaw;
    s.v = v;
    s.health = s.tough = 1;
    s.foe = null;
    s.goals = [];
    s.keep = s.friend = s.held = false;
    s.barge = 0;
    s.bargeCd = 4 + Math.random() * 5;
    s.kx = s.kz = s.kw = s.reverse = s.stuck = s.roads = s.ramCd = s.lateral = s.offX = s.lean = s.smoke = s.pitch = s.hidden = s.wet = s.flood = 0;
    s.route = null;
    s.routeT = 0;
    s.rolled = false;
    s.root.visible = true;
    s.root.scale.setScalar(1);
    if (!this.gangs.game.traffic.others.includes(s.body)) this.gangs.game.traffic.others.push(s.body);
    this.gangs.game.weapons?.targets.add(s.target);
  }

  park(s: Suv) {
    this.gangs.game.weapons?.targets.delete(s.target);
    s.on = false;
    s.root.visible = false;
    if (s.simId) {
      this.gangs.game.sim.removeNpc(s.simId);
      s.simId = 0;
    }
    const o = this.gangs.game.traffic.others, i = o.indexOf(s.body);
    if (i >= 0) o.splice(i, 1);
  }

  /** Its men have seen the player: a warning (horn, lamps, on his tail), then the chase. */
  suvAfter(s: Suv) {
    if (s.mode !== 'roam') return;
    s.mode = 'tail';
    s.t = 3;
    s.horn = 0;
    this.gangs.stats.warnings++;
    this.gangs.game.hud.toast('A black Fortuner is after you: lose it!', 2.6);
    this.gangs.game.barks.say('fightShout', 'suv', true, s.x, s.z);
  }

  /** `own`: its own bad driving (a wall, other traffic), which it doesn't hold against the player or die of. */
  damageSuv(s: Suv, k: number, own = false) {
    if (s.mode === 'dead') return;
    if (own) {
      s.health = Math.min(s.health, Math.max(0.2, s.health - k));
      return;
    }
    s.health -= k;
    if (s.health > 0) {
      if (s.mode === 'roam' && !this.gangs.quiet) this.suvAfter(s);
      return;
    }
    s.mode = 'dead';
    s.t = 0;
    if (!s.friend) this.gangs.pay('Gang car stopped', REWARD_SUV);
  }

  /** What the gangs do to each other. In an event the last bit is left to the player. */
  scratch(s: Suv, k: number) {
    if (s.mode === 'dead') return;
    s.health = Math.max(s.keep ? 0.25 : 0, s.health - k);
    if (s.health > 0) return;
    s.mode = 'dead';
    s.t = 0;
  }

  /** Two gang cars into each other: worked apart, and the blow shared (they weigh the same). */
  private clash(s: Suv) {
    for (const o of this.gangs.suvs) {
      if (o === s || !o.on || Math.abs(o.x - s.x) > 6 || Math.abs(o.z - s.z) > 6 || Math.abs(o.y - s.y) > 2) continue;
      const h = satBoxes(o.x, o.z, o.yaw, o.body.hw, o.body.hl, s.x, s.z, s.yaw, s.body.hw, s.body.hl);
      if (!h) continue;
      const m = Math.min(h.depth, 0.3) * 0.5;
      if (!this.gangs.solid(s.x + h.nx * m, s.z + h.nz * m)) {
        s.x += h.nx * m;
        s.z += h.nz * m;
      }
      const v = (o.body.vx - s.body.vx) * h.nx + (o.body.vz - s.body.vz) * h.nz;
      if (v < 0.5) continue;
      const j = v * 0.6;
      this.pushSuv(s, h.nx * j, h.nz * j, (Math.random() - 0.5) * 0.12 * v);
      this.pushSuv(o, -h.nx * j, -h.nz * j, (Math.random() - 0.5) * 0.12 * v);
      s.ramCd = Math.max(s.ramCd, 2);
      o.ramCd = Math.max(o.ramCd, 2);
      if (v < 2) continue;
      this.gangs.sparksAt((s.x + o.x) / 2, s.y + 0.6, (s.z + o.z) / 2, h.nx, h.nz, 8);
      const d = Math.hypot(s.x - this.gangs.P.x, s.z - this.gangs.P.z);
      if (d < 80) this.gangs.game.audio.crash(Math.min(5, v * 0.5) * (1 - d / 80));
      if (s.gang !== o.gang) {
        this.scratch(s, v * 0.02);
        this.scratch(o, v * 0.02);
      }
    }
  }

  /** The gang car another one is after, seen as it sees the player. */
  private asPrey(s: Suv) {
    const q = this.prey, b = s.body;
    q.x = s.x;
    q.y = s.y;
    q.z = s.z;
    q.yaw = s.yaw;
    q.vx = b.vx;
    q.vz = b.vz;
    q.hw = b.hw;
    q.hl = b.hl;
    q.sp = Math.hypot(b.vx, b.vz);
    return q;
  }
  private prey = { x: 0, y: 0, z: 0, yaw: 0, vx: 0, vz: 0, sp: 0, hw: 0.9, hl: 2, mass: SUV_KG };
  preyOf(s: Suv) {
    return s.foe ? this.asPrey(s.foe) : this.gangs.P;
  }

  /** A velocity change and spin: along its heading it's its own speed, across it a slide. */
  pushSuv(s: Suv, dvx: number, dvz: number, spin: number) {
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw), f = dvx * fx + dvz * fz, side = dvx * fz - dvz * fx;
    s.v = clamp(s.v + f, -14, 32);
    s.kx += fz * side;
    s.kz -= fx * side;
    s.kw = clamp(s.kw + spin, -3, 3);
  }

  updateSuv(s: Suv, dt: number, quiet: boolean) {
    // Whoever it was after, or ran from, is finished: off home.
    if (s.foe && (!s.foe.on || s.foe.mode === 'dead')) {
      s.foe = null;
      if (s.mode !== 'dead' && !(s.keep && s.mode === 'run')) s.mode = 'leave';
    }
    const P = this.preyOf(s), me = this.gangs.P, g = this.gangs.graph, tr = this.gangs.game.traffic;
    // (`dist` to the one it is after, `near` to the player.)
    const dx = me.x - s.x, dz = me.z - s.z, near = Math.hypot(dx, dz), dist = s.foe ? Math.hypot(P.x - s.x, P.z - s.z) : near;
    s.t -= dt;
    s.ramCd -= dt;
    s.roads -= dt;
    // Gone once far off or out of sight for good.
    s.hidden = near > 60 && this.gangs.hidden(s.x, s.y, s.z, 3) ? s.hidden + dt : 0;
    const done = s.mode === 'leave' || s.mode === 'dead' || s.stuck > 5 || s.t < -30;
    if (!s.keep && (near > (s.foe ? 340 : 260) || (near > 170 && s.hidden > 0 && !s.foe) || (done && s.hidden > 1))) {
      this.park(s);
      return;
    }
    const hunting = s.mode === 'tail' || s.mode === 'chase';
    if ((hunting || s.mode === 'run') && quiet) s.mode = 'leave';
    if (s.foe && !s.rolled && near < 85 && s.mode === 'chase') {
      s.rolled = true;
      this.gangs.game.hud.toast(`Gang war! Stop either car: ₹${REWARD_SUV}`, 3);
    }
    if (s.mode === 'roam') {
      if (!s.rolled && dist < 42 && !quiet) {
        s.rolled = true;
        if (this.gangs.unprovoked <= 0 && Math.random() < 0.25) {
          this.gangs.unprovoked = UNPROVOKED_GAP;
          this.suvAfter(s);
        }
      }
      if (s.t <= 0) s.mode = 'leave';
    } else if (s.mode === 'tail') {
      // On his bumper, horn and lamps going.
      if ((s.horn -= dt) <= 0 && dist < 80) {
        s.horn = 1.1;
        this.gangs.game.city.honk('suv', s.x, s.z, 3);
      }
      if (s.t <= 0 && dist < 60) {
        s.mode = 'chase';
        s.t = CHASE_MAX;
      } else if (s.t < -25) s.mode = 'leave';
    } else if (s.mode === 'chase' && !s.keep && (s.t <= 0 || dist > CHASE_LOST)) {
      s.mode = 'leave';
      if (!s.foe) this.gangs.game.hud.toast('You lost them', 1.8);
    } else if (s.mode === 'run') {
      const to = s.goals[0];
      if (to && Math.hypot(to.x - s.x, to.z - s.z) < 24) {
        s.goals.shift();
        s.routeT = 0;
      }
      if (!s.goals.length || (!s.keep && s.t <= 0)) s.mode = 'leave';
    }

    // Where to steer for: straight at him when there's a clear run, else along the roads.
    const chase = s.mode === 'tail' || s.mode === 'chase';
    const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
    let tx = s.x + fx * 10, tz = s.z + fz * 10, vmax = 15;
    const direct = chase && dist < 45 && Math.abs(P.y - s.y) < 2.5 && s.roads <= 0 && this.clearRun(s.x, s.z, P.x, P.z, dist);
    if (s.mode === 'dead' || s.held) vmax = 0;
    else if (direct) {
      // Ramming: at him, leading a little. Between rams: a car's length back and to one side, for the gunmen.
      const lead = clamp(dist / 25, 0, 0.8), pf = Math.sin(P.yaw), pc = Math.cos(P.yaw);
      const ram = s.mode === 'chase' && s.ramCd <= 0;
      const back = ram ? 0 : 7.5, side = ram ? 0 : this.roomBeside(s, P, pf, pc);
      tx = P.x + P.vx * lead - pf * back + pc * side;
      tz = P.z + P.vz * lead - pc * back - pf * side;
      const gap = Math.hypot(tx - s.x, tz - s.z);
      vmax = ram ? clamp(P.sp + Math.min(3.6, 1.2 + gap * 0.3), 5, 27) : clamp(P.sp + (gap - 2) * 0.7, 0, 26);
      s.routeT = Math.min(s.routeT, 0.5);
    } else {
      if ((s.routeT -= dt) <= 0) this.plan(s, P, chase);
      const r = s.route;
      let bend = 0;
      if (r) {
        const w = this.way, look = 5 + Math.max(0, s.v) * 0.4;
        this.ahead(s, r, look, w);
        // On the left of the road, but no closer to the wall than it can take.
        const off = Math.min(1.9, s.halfW * 0.38);
        tx = w.x + w.dz * off;
        tz = w.z - w.dx * off;
        const ux = w.dx, uz = w.dz;
        // Slow for the corner coming up.
        this.ahead(s, r, 8 + Math.max(0, s.v) * 1.3, w);
        bend = Math.acos(clamp(ux * w.dx + uz * w.dz, -1, 1));
        if (w.end && Math.hypot(w.x - s.x, w.z - s.z) < 12) s.routeT = Math.min(s.routeT, 0.2);
      }
      // (One on the run doesn't leave whoever is after it too far behind, and flags as it takes damage.)
      const run = s.mode === 'run';
      vmax = chase ? clamp(P.sp + 8, 14, 27) : run ? clamp(RUN_V + 3 - Math.max(0, dist - 22) * 0.12, 13, RUN_V) * (0.78 + 0.22 * clamp(s.health / s.tough, 0, 1)) : 16;
      if (s.halfW < 3.2) vmax = Math.min(vmax, chase || run ? 18 : 11);
      vmax = Math.min(vmax, 6.5 + 22 * Math.max(0, 1 - bend / 1.1));
    }

    // Traffic in the way: round it if there's room, through it if there isn't.
    s.offT -= dt;
    s.bargeCd -= dt;
    s.barge -= dt;
    if (s.barge > 0) vmax = Math.max(vmax, Math.min(s.v + 4, 17));
    if (s.offT <= 0 && s.mode !== 'dead') {
      s.offT = 0.12;
      s.lateral = this.dodge(s, P, fx, fz, direct);
    }
    const c1 = Math.cos(s.yaw), s1 = Math.sin(s.yaw);
    const aim = wrap(Math.atan2(tx + c1 * s.lateral - s.x, tz - s1 * s.lateral - s.z) - s.yaw);
    vmax = Math.min(vmax, 5 + 24 * Math.max(0, 1 - Math.abs(aim) / 1.1));
    // Facing the wrong way in a narrow street: back round (the wheels the other way) and go again.
    if (Math.abs(aim) > 2 && s.v > 0 && s.reverse <= 0 && s.mode !== 'dead' && s.roads < 1) {
      s.reverse = 1.4;
      s.roads = 2.4;
    }

    if (s.reverse > 0) {
      s.reverse -= dt;
      s.v += clamp(-4 - s.v, -14 * dt, 9 * dt);
    } else {
      const acc = s.v < vmax ? 5.5 : 9;
      s.v += clamp(vmax - s.v, -acc * dt, acc * dt);
      if (vmax > 2 && Math.abs(s.v) < 0.7 && s.mode !== 'dead') s.stuck += dt;
      else s.stuck = Math.max(0, s.stuck - dt * 0.5);
      if (s.stuck > 1.2 && s.stuck - dt <= 1.2) {
        s.reverse = 1.3;
        s.routeT = 0;
      }
    }
    // Steering: a 5.8 m circle at best, and no more than the tyres hold.
    const lim = Math.min(Math.abs(s.v) / 5.8, 8 / Math.max(3, Math.abs(s.v)));
    const turn = clamp(aim * 2.6, -lim, lim);
    s.yaw += (turn + s.kw) * dt;
    const damp = Math.max(0, 1 - dt * 2.6);
    s.kx *= damp;
    s.kz *= damp;
    s.kw *= damp;
    const vx = Math.sin(s.yaw) * s.v + s.kx, vz = Math.cos(s.yaw) * s.v + s.kz;
    const nx = s.x + vx * dt, nz = s.z + vz * dt;
    // Walls: the four corners and the nose.
    if (this.wall(nx, nz, s.yaw, s.body) && !this.wall(s.x, s.z, s.yaw, s.body)) {
      if (Math.abs(s.v) > 4 && near < 70) {
        this.gangs.game.audio.crash(Math.min(5, Math.abs(s.v) * 0.4));
        this.damageSuv(s, 0.02, true);
      }
      if (s.v > 0) s.reverse = 0.9;
      s.roads = 2.5;
      s.routeT = 0;
      s.v *= -0.2;
      s.kx *= -0.3;
      s.kz *= -0.3;
    } else {
      s.x = nx;
      s.z = nz;
    }
    s.body.vx = Math.sin(s.yaw) * s.v + s.kx;
    s.body.vz = Math.cos(s.yaw) * s.v + s.kz;
    this.wade(s, dt);

    // The road under it.
    if ((s.groundT -= dt) <= 0) {
      s.groundT = 0.1;
      this.gangs.atY = s.gy;
      const n = g.nearest(s.x, s.z, 18, this.gangs.level);
      if (n) {
        s.gy = g.sample(n.edge, n.s, this.gangs.s0).y;
        s.halfW = n.edge.halfW;
      }
    }
    const y0 = s.y;
    s.y += (s.gy - s.y) * Math.min(1, dt * 8);
    const slope = Math.abs(s.v) > 1 ? (s.y - y0) / (s.v * dt) : 0;
    s.pitch += (clamp(-slope, -0.2, 0.2) - s.pitch) * Math.min(1, dt * 6);

    this.suvContacts(s, near, dt);
    this.clash(s);
    const b = s.body;
    b.x = s.x;
    b.z = s.z;
    b.yaw = s.yaw;
    b.vx = Math.sin(s.yaw) * s.v + s.kx;
    b.vz = Math.cos(s.yaw) * s.v + s.kz;
    // Rounds come from the player: the guns' cylinder stands at the edge of the body facing them.
    const T = s.target, u = 1 / Math.max(0.1, near), pf = Math.abs((dx * fx + dz * fz) * u), ps = Math.abs((dx * fz - dz * fx) * u);
    const edge = Math.min(b.hl / Math.max(pf, 0.01), b.hw / Math.max(ps, 0.01)) + 0.15;
    T.x = s.x + dx * u * edge;
    T.y = s.y;
    T.z = s.z + dz * u * edge;
    T.r = 0.5 + 0.35 * b.hw + ps * 1.1;
    if (!tr.others.includes(b)) tr.others.push(b);
    const swept = this.gangs.game.sweep(b, this.gangs);
    if (!s.simId && near < 38 && !swept) s.simId = this.gangs.game.sim.addNpc(b.hw, 0.75, b.hl);
    else if (s.simId && (near > 48 || swept)) {
      this.gangs.game.sim.removeNpc(s.simId);
      s.simId = 0;
    }

    // Men at the windows.
    const shooting = (s.mode === 'chase' || s.mode === 'run') && !s.held && dist < 48;
    s.lean += clamp((shooting || (s.mode === 'tail' && dist < 48) ? 1 : 0) - s.lean, -dt * 1.5, dt * 1.8);
    for (let i = 0; i < GUNNERS; i++) {
      s.recoil[i] = Math.max(0, s.recoil[i] - dt * 6);
      if (shooting && s.lean > 0.9 && (s.fire[i] -= dt) <= 0) {
        s.fire[i] = 0.9 + Math.random() * 1.1;
        s.recoil[i] = 2; // fires when its pose is drawn (see render)
      }
    }

    // Drawn pose and lamps.
    s.spin = roll(s.spin, s.v / 0.388, dt);
    for (const w of s.car.spinners) w.rotation.x = s.spin;
    for (let i = 0; i < 2; i++) s.car.pivots[i].rotation.y = clamp(aim * 0.9, -0.5, 0.5);
    s.root.position.set(s.x, s.y - s.car.groundY - s.wet, s.z);
    s.root.rotation.set(s.pitch, s.yaw, clamp(turn * s.v * 0.006, -0.07, 0.07), 'YXZ');
    const night = this.gangs.game.env.lampsOn;
    s.distant?.update(s.x, s.y, s.z, this.gangs.game.camera.position, night);
    const flash = s.mode === 'tail' && this.gangs.time % 0.36 < 0.18;
    s.car.headLamp.emissiveIntensity = flash ? 14 : night && s.mode !== 'dead' ? 6 : 0.4;
    s.car.tailLamp.emissiveIntensity = night ? 2.5 : 0.6;
    s.lamps.emissiveIntensity = flash ? 12 : chase ? 6 : night ? 2.5 : 0.3;
    // Stopped for good: steam off the bonnet.
    if (s.mode === 'dead' && (s.smoke -= dt) <= 0 && near < 60) {
      s.smoke = 0.25;
      this.gangs.sparksAt(s.x + fx * 1.7, s.y + 1.1, s.z + fz * 1.7, fx, fz, 1);
    }
  }

  /** In water: slowed, and flooded if it stays out there. A good way to be rid of it. */
  private wade(s: Suv, dt: number) {
    const w = this.gangs.graph.shallows, was = s.wet;
    s.wet = w.vehicle(s.x, s.z, s.y, 0.9);
    if (s.wet <= 0) {
      s.flood = Math.max(0, s.flood - dt);
      return;
    }
    if (was < 0.12 && s.wet >= 0.12 && Math.abs(s.v) > 4) w.onSplash?.(s.x, s.z, Math.min(1, Math.abs(s.v) / 20));
    const v = Math.abs(s.v), nv = Math.max(0, v - w.drag(s.wet, v) * dt);
    s.v = Math.sign(s.v) * nv;
    if (s.wet < 0.5 || s.mode === 'dead') return;
    if ((s.flood += dt) > FLOODED) {
      s.mode = 'dead';
      s.t = 0;
      if (!s.foe && !s.friend) this.gangs.pay('Gang car flooded', REWARD_SUV);
    }
  }

  /** The point `d` m on along a route from where the car is, and the way it runs there. */
  private ahead(s: Suv, r: number[], d: number, out: { x: number; z: number; dx: number; dz: number; end: boolean }) {
    const n = r.length / 2 - 1;
    let bi = s.ri, bu = 0, bd = Infinity;
    for (let i = s.ri; i < Math.min(n, s.ri + 5); i++) {
      const ax = r[i * 2], az = r[i * 2 + 1], ex = r[i * 2 + 2] - ax, ez = r[i * 2 + 3] - az;
      const u = clamp(((s.x - ax) * ex + (s.z - az) * ez) / (ex * ex + ez * ez || 1), 0, 1), q = Math.hypot(ax + ex * u - s.x, az + ez * u - s.z);
      if (q < bd - 0.01) {
        bd = q;
        bi = i;
        bu = u;
      }
    }
    s.ri = bi;
    out.end = false;
    for (let i = bi; ; i++) {
      const ax = r[i * 2], az = r[i * 2 + 1], ex = r[i * 2 + 2] - ax, ez = r[i * 2 + 3] - az, l = Math.hypot(ex, ez);
      if (l > 0.05) {
        out.dx = ex / l;
        out.dz = ez / l;
      }
      const from = i === bi ? bu * l : 0;
      if (from + d <= l || i >= n - 1) {
        const at = Math.min(l, from + d);
        out.x = ax + out.dx * at;
        out.z = az + out.dz * at;
        out.end = from + d > l;
        return;
      }
      d -= l - from;
    }
  }
  private way = { x: 0, z: 0, dx: 0, dz: 1, end: false };

  /** The way to the player, or on through the streets. */
  private plan(s: Suv, P: { x: number; z: number }, chase: boolean) {
    s.routeT = chase ? 1.6 : 20;
    let tx = P.x, tz = P.z;
    if (s.mode === 'run' && s.goals.length) {
      tx = s.goals[0].x;
      tz = s.goals[0].z;
    } else if (!chase) {
      // Roaming takes it past the player first; leaving, away from him.
      const a = s.mode === 'leave' ? Math.atan2(s.x - P.x, s.z - P.z) + (Math.random() - 0.5) : Math.atan2(P.x - s.x, P.z - s.z) + (Math.random() - 0.5) * 0.6;
      const r = s.mode === 'leave' ? 260 : Math.hypot(P.x - s.x, P.z - s.z) + 60 + Math.random() * 80;
      tx = s.x + Math.sin(a) * r;
      tz = s.z + Math.cos(a) * r;
    }
    s.route = this.gangs.graph.route(s.x, s.z, tx, tz);
    s.ri = 0;
    if (s.route && s.route.length < 4) s.route = null;
  }

  /** Which side of the player's tail to hang off (m, + left): one that isn't up against a wall. */
  private roomBeside(s: Suv, P: { x: number; z: number }, pf: number, pc: number) {
    const clear = (o: number) => !this.gangs.solid(P.x - pf * 7.5 + pc * o * 1.6, P.z - pc * 7.5 - pf * o * 1.6);
    if (!s.offX) s.offX = Math.random() < 0.5 ? 2.4 : -2.4;
    if (!clear(s.offX)) s.offX = -s.offX;
    return clear(s.offX) ? s.offX : 0;
  }

  /** Room for the car's width all the way from a to b. */
  private clearRun(ax: number, az: number, bx: number, bz: number, d: number) {
    const ox = ((bz - az) / (d || 1)) * 1.25, oz = (-(bx - ax) / (d || 1)) * 1.25;
    return !lineBlocked(ax + ox, az + oz, bx + ox * 0.6, bz + oz * 0.6, this.gangs.solid, 1.2, 0, 1) && !lineBlocked(ax - ox, az - oz, bx - ox * 0.6, bz - oz * 0.6, this.gangs.solid, 1.2, 0, 1);
  }

  private wall(x: number, z: number, yaw: number, b: Body2) {
    const s = Math.sin(yaw), c = Math.cos(yaw), hw = b.hw * 0.85, hl = b.hl * 0.95, g = this.gangs.graph;
    return (
      g.inBuilding(x + c * hw + s * hl, z - s * hw + c * hl) || g.inBuilding(x - c * hw + s * hl, z + s * hw + c * hl) ||
      g.inBuilding(x + c * hw - s * hl, z - s * hw - c * hl) || g.inBuilding(x - c * hw - s * hl, z + s * hw - c * hl) || g.inBuilding(x + s * hl, z + c * hl)
    );
  }

  /** How far to pull out (m, + left) for the vehicle ahead; none in the last metres to the player. */
  private dodge(s: Suv, P: { x: number; z: number }, fx: number, fz: number, direct: boolean) {
    const reach = 7 + Math.max(0, s.v) * 1.1;
    let best: Agent | null = null, bf = reach, bs = 0;
    const pf = direct ? (P.x - s.x) * fx + (P.z - s.z) * fz : Infinity;
    for (const a of this.gangs.game.traffic.agents) {
      const dx = a.x - s.x, dz = a.z - s.z;
      if (Math.abs(dx) > 40 || Math.abs(dz) > 40 || a.gone) continue;
      const f = dx * fx + dz * fz - a.half[2] - s.body.hl, sd = dx * fz - dz * fx;
      if (f < -1 || f > bf || f > pf || Math.abs(sd) > s.body.hw + a.half[0] + 0.5) continue;
      best = a;
      bf = f;
      bs = sd;
    }
    if (!best) return s.lateral * 0.6;
    // Now and then a car that's in the way gets rammed instead (never a two-wheeler, a cart or a bus).
    if (s.barge > 0 || (s.bargeCd <= 0 && s.mode !== 'leave' && best.half[0] > 0.6)) {
      const m = this.gangs.game.traffic.massOf(best);
      if (m > 900 && m < 2500) {
        if (s.barge <= 0) {
          s.barge = 3;
          s.bargeCd = 11 + Math.random() * 9;
          this.gangs.game.city.honk('suv', s.x, s.z, 3);
        }
        return bs * 1.2;
      }
    }
    const need = s.body.hw + best.half[0] + 0.6;
    const left = bs + need, right = bs - need;
    // The shorter way round that isn't into a wall.
    const [a, b] = Math.abs(left) < Math.abs(right) ? [left, right] : [right, left];
    for (const o of [a, b]) if (!this.gangs.graph.inBuilding(s.x + fx * (bf + 3) + fz * o, s.z + fz * (bf + 3) - fx * o)) return clamp(o * 1.4, -5, 5);
    return 0;
  }

  /** Into traffic (both knocked by their share), into people (knocked down), and not through the player. */
  private suvContacts(s: Suv, dist: number, dt: number) {
    const P = this.gangs.P, b = s.body, o = this.gangs.struck;
    b.x = s.x;
    b.z = s.z;
    b.yaw = s.yaw;
    const hard = this.gangs.game.traffic.strike(b, o);
    if (hard > 0) {
      s.x += o.mx;
      s.z += o.mz;
      this.pushSuv(s, o.dvx, o.dvz, o.spin);
      if (hard > 2) {
        this.gangs.stats.suvTraffic++;
        s.barge = 0;
        const l = Math.hypot(o.dvx, o.dvz) || 1;
        this.gangs.sparksAt(s.x - (o.dvx / l) * b.hl, s.y + 0.6, s.z - (o.dvz / l) * b.hl, o.dvx / l, o.dvz / l, 6);
        if (hard > 5) this.damageSuv(s, 0.03, true);
      }
    }
    if (dist < 8) {
      // Only an overlap is worked loose, slowly (the blow itself comes through hitBy).
      const h = satBoxes(P.x, P.z, P.yaw, P.hw - 0.03, P.hl - 0.03, s.x, s.z, s.yaw, b.hw, b.hl);
      if (h) {
        const m = Math.min(h.depth, 0.25 * dt);
        s.x += h.nx * m;
        s.z += h.nz * m;
      }
    }
    if (Math.abs(s.v) > 3 && dist < 90) {
      const fx = Math.sin(s.yaw), fz = Math.cos(s.yaw);
      const way = s.v < 0 ? -1 : 1, crowd = this.gangs.game.crowd, ahead = Math.max(13, Math.abs(s.v) * 1.3);
      for (const p of crowd.peds) {
        const dx = p.x - s.x, dz = p.z - s.z;
        if (dx * dx + dz * dz > 30 * 30 || p.removed || p.down > 0) continue;
        const f = (dx * fx + dz * fz) * way, sd = dx * fz - dz * fx, side = sd >= 0 ? 1 : -1, child = p.age === 'child';
        if (Math.abs(f) < b.hl + 0.25 && Math.abs(sd) < b.hw + (child ? 0.5 : 0.25)) {
          if (child) {
            // Never a child: it is clear of the car in time.
            const out = Math.min(b.hw + 0.5 - Math.abs(sd), 9 * dt) * side;
            if (!this.gangs.solid(p.x + fz * out, p.z - fx * out)) {
              p.x += fz * out;
              p.z -= fx * out;
            }
            continue;
          }
          // Thrown ahead of the car and off to the side they were on, out from under it.
          const a = 0.35 + 0.4 * (Math.abs(sd) / b.hw), l = Math.hypot(1, a);
          if (!crowd.injure(p, (fx * way + fz * side * a) / l, (fz * way - fx * side * a) / l, 'car', Math.abs(s.v))) continue;
          this.gangs.stats.pedHits++;
          this.gangs.game.audio.bodyThud(4);
          this.gangs.scare(p.x, p.z, 12, p, true);
        } else if (f > 0 && f < (child ? ahead : 13) && Math.abs(sd) < 2 && p.role === 0 && !p.home && (child || p.flee <= 0)) {
          // Out of its way.
          p.fleeX = fz * side;
          p.fleeZ = -fx * side;
          p.flee = 0.9;
          p.speed = p.age === 'adult' ? 4.2 : child ? 5 : 2.6;
        }
      }
    }
  }
}
