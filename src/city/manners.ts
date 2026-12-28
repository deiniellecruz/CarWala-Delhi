/**
 * How people on the street treat the player: they thank a driver who lets them cross, wave back at a friendly
 * horn and hold their ears at a rude one, come and look at a car worth looking at, jump back from a splash and
 * say so. Each is asked once in a while and by who they are: children wave, the old fold their hands, people in
 * a hurry don't stop for anything. What they do with each other is in social.ts, the movements in gestures.ts.
 *
 * Costs: the people near the car are gone through four times a second, only while there is something to see.
 */
import type { Crowd } from './Crowd';
import type { Ped } from './crowdTypes';
import { G } from './gestures';
import { TRAIT, type Social } from './social';

/** People this near the car (m) take notice of it, and that near they have to do with it. */
const NOTICE = 15, BY = 7;
/** A horn again within so many seconds is the same horn. */
const SAME_HORN = 4;

export class Manners {
  /** What there is to look at: 0 a car like any other .. 1 a tank, a racing car. Set by the game. */
  wow = 0;
  /** For the checks: how often each thing happened. */
  readonly count = { thanks: 0, waves: 0, looks: 0, admire: 0, ears: 0, splashed: 0, witness: 0 };
  /** Seconds the car has stood, or hardly moved. */
  private still = 0;
  private horns = 0;
  private hornT = 0;
  private due = 0;
  private wetT = 0;
  private admired = 0;

  private crowd: Crowd;
  private social: Social;

  constructor(crowd: Crowd, social: Social) {
    this.crowd = crowd;
    this.social = social;
  }

  private rnd(a = 0, b = 1) {
    return a + this.crowd.rnd() * (b - a);
  }

  /** On his feet with his hands free, minding his own business (`crossing`: or on his way over the road). */
  private idle(p: Ped, crossing = false) {
    return !p.g && !p.role && !p.removed && p.scene === null && p.down <= 0 && p.stagger <= 0 && p.flee <= 0 && p.chase <= 0 && p.dodge <= 0 && p.home === null && (crossing || (!p.crossing && p.wait <= 0));
  }

  /** Does `g` looking at the driver, without breaking his step. */
  private toCar(p: Ped, g: number, len: number) {
    this.social.do(p, g, len);
    p.gaze = 3;
  }

  /** A hello, each in his way. */
  private hello(p: Ped) {
    this.count.waves++;
    this.toCar(p, p.age === 'old' ? G.namaste : p.age === 'child' && this.rnd() < 0.4 ? G.cheer : p.hand || p.stick ? G.nod : G.wave, this.rnd(1.3, 2.1));
  }

  update(dt: number, wet: boolean) {
    const car = this.crowd.car;
    this.still = car.speed < 1.2 ? this.still + dt : 0;
    if ((this.hornT -= dt) <= 0) this.horns = 0;
    this.wetT -= dt;
    this.admired -= dt;
    if ((this.due -= dt) > 0) return;
    this.due = 0.25;
    if (this.still > 0.4) this.standing();
    else if (this.wetT <= 0) {
      // Through a wet street, or along the edge of a lake.
      if (wet && car.speed > 8) this.splash(car.x, car.z, 2.6);
      else if (car.speed > 5 && this.crowd.graph.shallows.depth(car.x, car.z) > 0.08) this.splash(car.x, car.z, 4.5);
    }
  }

  /** The car stands, or creeps: those crossing in front of it, those walking by. */
  private standing() {
    const c = this.crowd, car = c.car, P = c.player;
    let about = 0;
    for (const p of c.peds) {
      const dx = p.x - car.x, dz = p.z - car.z, d2 = dx * dx + dz * dz;
      if (d2 > NOTICE * NOTICE) continue;
      if (p.crossing) {
        const ahead = dx * car.fx + dz * car.fz - P.hl, side = Math.abs(dx * car.fz - dz * car.fx);
        if (p.seen > 0 || ahead < 0 || ahead > 11 || side > 4.5 || (p.g && p.g !== G.stopL && p.g !== G.stopR)) continue;
        p.seen = 20;
        if (p.trait & TRAIT.hurry || this.rnd() < 0.25) continue;
        this.count.thanks++;
        this.toCar(p, p.age === 'old' ? G.namaste : p.hand || p.stick || this.rnd() < 0.35 ? G.nod : G.wave, 1.4);
        if (this.rnd() < 0.3) this.social.say('thanks', p);
        continue;
      }
      if (!this.idle(p) || p.lead || p.trait & TRAIT.hurry) continue;
      about++;
      if (this.still < 1.5 || p.seen > 0) continue;
      p.seen = this.rnd(14, 28);
      const r = this.rnd();
      if (r < this.wow * 0.55) {
        // Stops for a look: a picture, a pointed finger, both arms in the air.
        this.count.looks++;
        this.social.stop(p, p.age === 'child' ? G.cheer : p.age === 'old' ? G.behind : r < this.wow * 0.3 ? G.film : r < this.wow * 0.42 ? G.point : G.laugh, this.rnd(2.5, 6));
      } else if (r > (p.age === 'child' ? 0.6 : p.trait & TRAIT.chatty ? 0.86 : 0.95)) this.hello(p);
    }
    if (this.wow >= 0.5 && this.still > 3 && about > 0 && this.admired <= 0) {
      this.admired = 25;
      if (this.social.admire(car.x, car.z)) this.count.admire++;
    }
  }

  /** The player's horn: the first is a hello, or excuse me; a third is an insult. */
  horn(x: number, z: number) {
    const c = this.crowd;
    this.horns = this.hornT > 0 ? this.horns + 1 : 1;
    this.hornT = SAME_HORN;
    const rude = this.horns > 2, friendly = !rude && c.car.speed < 5;
    if (!rude && !friendly) return;
    let left = rude ? 5 : 2;
    for (const p of c.peds) {
      const d2 = (p.x - x) ** 2 + (p.z - z) ** 2;
      if (d2 > NOTICE * NOTICE || !this.idle(p, true) || (p.crossing && !rude)) continue;
      if (rude) {
        if (this.rnd() < 0.35) continue;
        this.count.ears++;
        if (d2 < BY * BY && this.rnd() < 0.6) this.toCar(p, G.ears, 2);
        else if (p.age === 'child') this.toCar(p, G.ears, 1.6);
        else p.crossing ? this.toCar(p, G.halt, 1.4) : this.social.stop(p, G.kya, 1.8);
        if (left === 5) this.social.say('honkedAt', p, true);
      } else {
        if (this.rnd() < (p.trait & TRAIT.hurry ? 0.9 : 0.45)) continue;
        this.hello(p);
      }
      if (--left <= 0) return;
    }
  }

  /** Water thrown up at (x, z): whoever is within `r` m of it is wet. */
  splash(x: number, z: number, r: number) {
    let hit = 0;
    for (const p of this.crowd.peds) {
      if ((p.x - x) ** 2 + (p.z - z) ** 2 > r * r || p.shock > 0 || p.role || p.down > 0 || p.stagger > 0 || p.flee > 0 || p.home || p.removed) continue;
      if (p.scene) this.social.drop(p);
      p.shock = 3;
      this.count.splashed++;
      // Children think it is the best thing that happened all day.
      if (p.age === 'child') this.toCar(p, G.laugh, 2.4);
      else {
        this.toCar(p, G.shocked, 1);
        // (Then a word with the driver, see Crowd: angry.)
        p.angry = 1;
      }
      if (!hit++) this.social.say('splashed', p, true);
    }
    if (hit) this.wetT = 1.2;
  }

  /** Somebody was nearly run over: those next to him saw it, and say so. */
  witness(p: Ped) {
    let n = 0;
    for (const q of this.crowd.peds) {
      if (q === p || (q.x - p.x) ** 2 + (q.z - p.z) ** 2 > 6 * 6 || !this.idle(q) || q.age === 'child') continue;
      this.count.witness++;
      this.social.stop(q, n ? G.shocked : this.rnd() < 0.5 ? G.kya : G.shocked, this.rnd(1.6, 2.6));
      if (n) {
        q.gaze = 2;
        q.gazeAt = p;
      }
      if (++n >= 2) return;
    }
  }
}
