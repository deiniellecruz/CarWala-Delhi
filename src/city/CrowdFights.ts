import { fitToFight, lineBlocked, nextBeat, threatens, type BlowKind } from './crowdLogic';
import type { Crowd } from './Crowd';
import { BLOW, D0, type Fight, type Ped, RECRUIT_ASK, SEEK_SLICE } from './crowdTypes';

/** A fight on the footway needs this many others within 25 m. */
const FEW = 5;

/**
 * Street fights and road rage: two people square up, shout, shove and brawl while a ring of onlookers gathers, films
 * and pulls them apart. (When a fight is due is up to the FightDirector in crowdLogic.ts.)
 */
export class CrowdFights {
  private crowd: Crowd;

  constructor(crowd: Crowd) {
    this.crowd = crowd;
  }

  canFight(p: Ped) {
    return p.role === 0 && p.age === 'adult' && !p.stick && fitToFight(p.hurt) && p.down <= 0 && p.stagger <= 0 && p.chase <= 0 && p.flee <= 0 && !p.home && p.fadeDir === 0 && p.alpha >= 1 && !p.crossing && p.wait <= 0 && !p.removed && !this.crowd.noFights.some((c) => Math.hypot(p.x - c.x, p.z - c.z) < c.r);
  }

  /**
   * Two people who bumped into each other start on each other: somewhere the player can see
   * (20–70 m off, in view, not behind a building), on the same stretch of footpath, and where
   * there are people about to gather round. The search looks at SEEK_SLICE people a frame (a
   * fight can wait a few frames; a hitch can't), keeping the busiest spot so far. If nobody is
   * near the best one, a shopkeeper steps out of his shop to have a go.
   */
  private seekFight() {
    const k = this.crowd.seek;
    const n = this.crowd.peds.length;
    if (!k.on) {
      if (n < 6) return false;
      k.on = true;
      k.i = 0;
      k.start = Math.floor(this.crowd.rnd() * n);
      k.a = k.b = k.lone = null;
      k.score = k.loneScore = -1;
    }
    const end = Math.min(Math.min(n, 200), k.i + SEEK_SLICE);
    for (; k.i < end; k.i++) {
      const a = this.crowd.peds[(k.start + k.i) % n];
      if (!this.canFight(a) || (a.fem && this.crowd.rnd() > 0.12)) continue;
      const d = Math.hypot(a.x - this.crowd.car.x, a.z - this.crowd.car.z);
      if (d < 20 || d > 70 || !this.crowd.visible(a.x, a.y, a.z)) continue;
      let b: Ped | null = null, bd = 14 * 14, around = 0;
      for (const q of this.crowd.peds) {
        if (q === a || q.removed) continue;
        const dd = (q.x - a.x) ** 2 + (q.z - a.z) ** 2;
        if (dd < 25 * 25 && q.role === 0) around++;
        if (q.fem !== a.fem || !this.canFight(q)) continue;
        if (dd < bd && dd > 0.3) {
          bd = dd;
          b = q;
        }
      }
      if (b && lineBlocked(a.x, a.z, b.x, b.z, this.crowd.solidB, 1, 0.4, 0.4)) b = null;
      if (b && around > k.score) {
        k.a = a;
        k.b = b;
        k.score = around;
      } else if (!b && around > k.loneScore) {
        k.lone = a;
        k.loneScore = around;
      }
      // Busy enough: no need to look further.
      if (k.score >= 8) {
        k.i = end;
        break;
      }
    }
    if (k.i < Math.min(n, 200)) return true;
    k.on = false;
    // Road rage broke out meanwhile: one fight at a time.
    if (this.crowd.fights.length) return false;
    // (Nobody to see it: no fight in an empty street.)
    if (Math.max(k.score, k.loneScore) < FEW) return false;
    // A pair (still free) where people are about; else a lone man and a shopkeeper; else nothing.
    if (k.a && k.b && this.canFight(k.a) && this.canFight(k.b) && k.score >= FEW && k.score >= k.loneScore - 4) {
      this.begin('street', k.a, k.b, (k.a.x + k.b.x) / 2, (k.a.z + k.b.z) / 2);
      this.crowd.director.started();
      return true;
    }
    const a = k.lone;
    if (!a || k.loneScore < FEW || !this.canFight(a)) return false;
    // From the building side of the footway, a few steps ahead of them.
    const e = a.edge;
    const s = Math.max(0, Math.min(e.len, a.s + a.dir * (3 + this.crowd.rnd() * 2)));
    const side = a.lat >= 0 ? 1 : -1;
    const lat = side * Math.max(0, this.crowd.graph.walkway(e, s, side) - 0.4);
    const t = this.crowd.graph.sample(e, s, this.crowd.tmp2);
    const x = t.x + t.dz * lat, z = t.z - t.dx * lat;
    if (this.crowd.graph.inBuilding(x, z)) return false;
    const b = this.crowd.spawnFighter(x, z, Math.atan2(a.x - x, a.z - z), a.fem ? 'woman' : 'man');
    if (!b) return false;
    this.begin('street', a, b, (a.x + x) / 2, (a.z + z) / 2);
    this.crowd.director.started();
    return true;
  }

  begin(kind: Fight['kind'], a: Ped, b: Ped | null, x: number, z: number) {
    const rage = kind === 'roadrage';
    const f: Fight = {
      id: ++this.crowd.fightId, kind, x, z, a, b, watchers: [], t: D0, stage: 0,
      // Road rage is quicker: the traffic holds the cars about 22 s, and the drivers must be back in by then.
      faceoff: rage ? 1.5 + this.crowd.rnd() * 1.5 : 2.5 + this.crowd.rnd() * 2.5, dur: rage ? 6 + this.crowd.rnd() * 3 : 9 + this.crowd.rnd() * 6,
      beat: 0.5, bark: 0.3, recruit: 0.4, orbit: this.crowd.rnd() < 0.5 ? 1 : -1, turn: D0,
    };
    this.enlist(a, f, 1);
    if (b) this.enlist(b, f, 1);
    this.crowd.fights.push(f);
    return f;
  }

  enlist(p: Ped, f: Fight, role: 1 | 2) {
    if (p.scene) this.crowd.social.drop(p);
    this.crowd.leave(p);
    p.role = role;
    p.fight = f;
    p.seenFight = f.id;
    p.idle = p.wait = p.dodge = p.react = p.atk = p.struck = p.duck = 0;
    p.crossing = false;
    p.next = null;
    p.avoid = p.avoidT = 0;
    p.yT = p.y;
    if (role === 2) f.watchers.push(p);
  }

  /** Anyone close enough to see it (and not too busy) comes over to watch. */
  private recruit(f: Fight) {
    // A few at a time (each needs a line of sight): the ring fills over a few seconds, as it does.
    let asked = 0;
    for (const p of this.crowd.peds) {
      if (f.watchers.length >= 9 || asked >= RECRUIT_ASK) return;
      if (p.seenFight === f.id || p.role !== 0 || !fitToFight(p.hurt) || p.down > 0 || p.stagger > 0 || p.chase > 0 || p.flee > 0 || p.home || p.fadeDir < 0 || p.crossing || p.removed) continue;
      const dx = p.x - f.x, dz = p.z - f.z;
      const d2 = dx * dx + dz * dz;
      if (d2 > 30 * 30 || d2 < 1) continue;
      p.seenFight = f.id;
      // (Not everyone cares; but nobody fights without at least a few to see it, if there are any.)
      if (f.watchers.length >= 3 && this.crowd.rnd() > (p.age === 'child' ? 0.75 : p.age === 'old' ? 0.35 : 0.6)) continue;
      asked++;
      if (lineBlocked(p.x, p.z, f.x, f.z, this.crowd.solidB, 2, 1, 1)) continue;
      this.enlist(p, f, 2);
      this.placeWatcher(f, p);
      const r = this.crowd.rnd();
      p.act = p.age === 'old' ? (r < 0.5 ? 3 : 0) : p.age === 'child' ? (r < 0.5 ? 2 : 0) : p.fem ? (r < 0.45 ? 1 : r < 0.7 ? 3 : 0) : r < 0.3 ? 1 : r < 0.6 ? 2 : r < 0.8 ? 3 : 0;
    }
  }

  /** A spot in the ring, on the side they came from, clear of walls and other onlookers. */
  private placeWatcher(f: Fight, p: Ped) {
    const base = Math.atan2(p.x - f.x, p.z - f.z);
    for (let tries = 0; tries < 2; tries++) {
      const r = (p.age === 'child' ? 2.5 : 3.0) + this.crowd.rnd() * 1.5 + tries;
      for (const off of [0, 0.45, -0.45, 0.9, -0.9, 1.35, -1.35, 1.8]) {
        const a = base + off;
        const x = f.x + Math.sin(a) * r, z = f.z + Math.cos(a) * r;
        if (this.crowd.graph.inBuilding(x, z) || lineBlocked(f.x, f.z, x, z, this.crowd.solidB, 1, 0.5, 0.2)) continue;
        let clash = false;
        for (const w of f.watchers) {
          if (w === p) continue;
          if ((f.x + Math.sin(w.ringA) * w.ringR - x) ** 2 + (f.z + Math.cos(w.ringA) * w.ringR - z) ** 2 < 0.8) {
            clash = true;
            break;
          }
        }
        if (clash) continue;
        p.ringA = a;
        p.ringR = r;
        return;
      }
    }
    // Nowhere better: watch from where they are.
    p.ringA = base;
    p.ringR = Math.hypot(p.x - f.x, p.z - f.z);
  }

  updateFights(dt: number, hours: number, weather: string) {
    // A street fight due: look for a spot over the next few frames (seekFight carries on while it returns true).
    if ((this.crowd.seek.on || this.crowd.director.tick(dt, { hours, rain: weather === 'rain', active: this.crowd.fights.length })) && !this.seekFight()) this.crowd.director.none();
    const car = { x: this.crowd.car.x, z: this.crowd.car.z, vx: this.crowd.player.vx, vz: this.crowd.player.vz };
    for (let i = this.crowd.fights.length - 1; i >= 0; i--) {
      const f = this.crowd.fights[i];
      f.t += dt;
      // Hit by the car, gone, or the player drives at them or leans on the horn: everyone scatters.
      const out = (q: Ped | null) => q !== null && (q.removed || q.down > 0 || q.stagger > 0 || q.fight !== f);
      if (out(f.a) || out(f.b) || threatens(f.x, f.z, car, this.crowd.honkAge, this.crowd.honkX, this.crowd.honkZ) || f.t > 60) {
        this.endFight(f, true);
        continue;
      }
      const a = f.a, b = f.b;
      if (f.stage === 0) {
        if (!b || Math.hypot(a.x - b.x, a.z - b.z) < 1.25 || f.t > 6) {
          f.stage = 1;
          f.t = 0;
          f.beat = 0.6;
        }
      } else if (f.stage === 1 && f.t > f.faceoff) {
        f.stage = 2;
        f.beat = 0.2;
      } else if (f.stage === 2 && f.t > f.dur) {
        // A last big shove sends one of them staggering back, and the crowd pulls them apart.
        f.stage = 3;
        f.t = 0;
        if (b) {
          const att = this.crowd.rnd() < 0.5 ? a : b;
          this.attack(att, 'shove');
          att.atkKind = 4;
        }
        this.pullApart(f);
      } else if (f.stage === 3 && f.t > 3.2) {
        this.endFight(f, false);
        continue;
      }
      // Shoves and punches, mostly taking turns.
      if (f.stage === 1 || f.stage === 2) {
        f.beat -= dt;
        if (f.beat <= 0) {
          const nb = nextBeat(f.stage, this.crowd.rnd);
          const att = !b ? a : this.crowd.rnd() < 0.7 ? (f.turn ? b : a) : f.turn ? a : b;
          f.turn = att === a ? 1 : 0;
          if (att.struck <= 0 && att.atk <= 0) this.attack(att, b ? nb.kind : 'point', nb.len, nb.at);
          f.beat = nb.gap;
        }
      }
      // Shouting: the fighters (in their own words), and the crowd egging on or calling for calm.
      f.bark -= dt;
      if (f.bark <= 0 && f.stage > 0) {
        f.bark = 2.2 + this.crowd.rnd() * 1.8;
        const crowd = f.watchers.length > 0 && (f.stage === 3 ? this.crowd.rnd() < 0.7 : this.crowd.rnd() < 0.3);
        if (crowd) {
          const w = f.watchers[Math.floor(this.crowd.rnd() * f.watchers.length)];
          this.crowd.events.bark('fightCrowd', w.x, w.z);
        } else {
          const s = !b || this.crowd.rnd() < 0.5 ? a : b;
          // A voice to match: a man, a woman shouting at a woman, or a woman at a man (or at the player).
          const foe = s === a ? b : a;
          this.crowd.events.bark('fightShout', s.x, s.z, s.fem ? (foe && foe.fem ? 'brawlerF' : 'brawlerFM') : 'brawler');
        }
      }
      if (f.stage < 3 && (f.recruit -= dt) <= 0) {
        f.recruit = 0.5;
        this.recruit(f);
      }
    }
  }

  /** Starts a move: how long it takes and when in it the blow lands. */
  private attack(p: Ped, kind: BlowKind, len = 0.5, at = 0.45) {
    p.atk = p.atkLen = len;
    p.atkAt = at;
    p.atkHit = false;
    p.atkKind = BLOW[kind];
    p.atkSide = -p.atkSide;
  }

  /** Two onlookers (not the ones filming) step in and hold the fighters back. */
  private pullApart(f: Fight) {
    let n = 0;
    for (const w of f.watchers) {
      if (n >= (f.b ? 2 : 1)) break;
      if (w.age !== 'adult' || w.act === 1) continue;
      w.act = 4;
      w.pull = n++;
    }
  }

  /** A blow lands (or misses): the one hit reels back from it. */
  private blow(a: Ped, d: Ped) {
    const dx = d.x - a.x, dz = d.z - a.z, l = Math.hypot(dx, dz) || 1;
    const kind = a.atkKind;
    if (kind === BLOW.point) return;
    // A wild swing, or out of reach: they lean back from it.
    if (kind === BLOW.swing || l > 1.7) {
      d.duck = 0.45;
      return;
    }
    const big = kind === 4;
    const v = big ? 3.4 : kind === BLOW.shove ? 2.4 : 1.4;
    d.vx = (dx / l) * v;
    d.vz = (dz / l) * v;
    d.struck = big ? 0.95 : kind === BLOW.shove ? 0.6 : 0.45;
    d.atk = 0;
    this.crowd.events.thud?.(kind === BLOW.punch ? 3 : 2.2, d.x, d.z);
  }

  /** A fighter: squares up to the other one (circling slowly), shoves, punches, reels back. */
  fighter(p: Ped, dt: number) {
    const f = p.fight!;
    const o = p === f.a ? f.b : f.a;
    p.face = true;
    if (p.struck > 0) {
      p.struck -= dt;
      this.crowd.step(p, p.vx * dt, p.vz * dt);
      const k = Math.max(0, 1 - dt * 4);
      p.vx *= k;
      p.vz *= k;
    }
    let lx: number, lz: number;
    if (o) {
      lx = o.x;
      lz = o.z;
      const gap = f.stage === 0 ? 0.95 : f.stage === 3 ? 3.2 : f.stage === 1 ? 1.0 : 0.9;
      // The middle of the pair, held near the fight's spot so they don't drift off down the road.
      let mx = (p.x + o.x) / 2, mz = (p.z + o.z) / 2;
      mx += (f.x - mx) * 0.15;
      mz += (f.z - mz) * 0.15;
      let ang = Math.atan2(p.x - mx, p.z - mz);
      if (f.stage === 1 || f.stage === 2) ang += f.orbit * 0.35 * dt;
      if (p.struck <= 0) this.crowd.walkTo(p, mx + (Math.sin(ang) * gap) / 2, mz + (Math.cos(ang) * gap) / 2, f.stage === 0 ? Math.max(1.2, p.walk) : 1.4, dt);
    } else {
      // On their own (the other driver stayed in the car): at the player's car, from a step away.
      lx = this.crowd.car.x;
      lz = this.crowd.car.z;
      const dx = lx - p.x, dz = lz - p.z, d = Math.hypot(dx, dz) || 1;
      if (p.struck <= 0 && d > 3.2 && d < 25 && this.crowd.car.speed < 2) this.crowd.walkTo(p, lx - (dx / d) * 3, lz - (dz / d) * 3, 1.3, dt);
    }
    p.want = Math.atan2(lx - p.x, lz - p.z);
    if (p.atk > 0) {
      p.atk -= dt;
      if (!p.atkHit && 1 - p.atk / p.atkLen >= p.atkAt) {
        p.atkHit = true;
        if (o) this.blow(p, o);
      }
      if (p.atk < 0) p.atk = 0;
    }
    if (p.duck > 0) p.duck -= dt;
  }

  /** An onlooker: to their spot in the ring, then watch (or film, or shout); pullers hold a fighter back. */
  watcher(p: Ped, dt: number) {
    const f = p.fight!;
    let tx = f.x + Math.sin(p.ringA) * p.ringR, tz = f.z + Math.cos(p.ringA) * p.ringR;
    let lx = f.b ? (f.a.x + f.b.x) / 2 : f.a.x, lz = f.b ? (f.a.z + f.b.z) / 2 : f.a.z;
    if (p.act === 4 && f.stage === 3) {
      const mine = p.pull === 0 || !f.b ? f.a : f.b;
      const other = mine === f.a ? f.b : f.a;
      if (other) {
        const dx = other.x - mine.x, dz = other.z - mine.z, l = Math.hypot(dx, dz) || 1;
        tx = mine.x + (dx / l) * 0.55;
        tz = mine.z + (dz / l) * 0.55;
      }
      lx = mine.x;
      lz = mine.z;
    }
    const d = this.crowd.walkTo(p, tx, tz, p.act === 4 ? 2.2 : p.age === 'child' ? 1.9 : p.walk * 1.15, dt);
    p.face = d < 0.45;
    if (p.face) p.want = Math.atan2(lx - p.x, lz - p.z);
  }

  /** It's over: everyone scatters (the player drove at them), or walks off; drivers go back to their cars. */
  private endFight(f: Fight, scatter: boolean) {
    const i = this.crowd.fights.indexOf(f);
    if (i >= 0) this.crowd.fights.splice(i, 1);
    if (f.kind === 'street') this.crowd.director.ended();
    // No street fight straight after a road rage either.
    else this.crowd.director.wait = Math.max(this.crowd.director.wait, 40);
    const c = this.crowd.car;
    if (scatter && f.stage > 0) {
      const s = f.watchers.length ? f.watchers[Math.floor(this.crowd.rnd() * f.watchers.length)] : f.a;
      if (!s.removed) this.crowd.events.bark('fightScatter', s.x, s.z);
    }
    for (const p of [f.a, f.b, ...f.watchers]) {
      if (!p || p.fight !== f) continue;
      p.role = 0;
      p.fight = null;
      p.face = false;
      p.atk = p.struck = p.duck = 0;
      p.act = 0;
      if (p.removed || p.down > 0 || p.stagger > 0) continue;
      if (p.home) {
        p.homeRun = scatter;
        continue;
      }
      if (scatter) {
        // Away from the car, fanning out.
        const a = Math.atan2(p.x - c.x, p.z - c.z) + (this.crowd.rnd() - 0.5) * 1.4;
        p.fleeX = Math.sin(a);
        p.fleeZ = Math.cos(a);
        p.flee = 1.6 + this.crowd.rnd() * 2;
        p.speed = p.age === 'old' ? 2 : p.age === 'child' ? 4 : 3.4 + this.crowd.rnd() * 1.4;
      } else {
        // Walk on: the fighters in opposite directions, the crowd after a moment.
        const o = p === f.a ? f.b : p === f.b ? f.a : null;
        this.crowd.rejoin(p, o);
        if (!o) p.idle = this.crowd.rnd() * 2.5;
      }
    }
  }
}
