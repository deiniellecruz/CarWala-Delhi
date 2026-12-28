/**
 * Hands for a race car on a keyboard. A key is all or nothing, and at 200 km/h a quarter of the wheel is already more than
 * the front tyres can use: so in a race the keys don't turn the wheel, they ask for a share of the cornering the tyres have
 * to give at this moment, and this turns the wheel to get it. Let go and it straightens up; when the rear steps out it
 * catches it, unless the handbrake asked for the slide. A stick or trigger goes through as it is.
 * Races only: the city keeps its own steering. Call `update` once a frame, after the input and before the physics.
 */
import type { CarDef } from '../cars/catalog';
import type { DriveHelp } from './help';
import { RACE, RIDE, S, W, type SimBridge } from '../sim/SimBridge';

export interface Hands { throttle: number; brake: number; steer: number; handbrake: boolean }

const clamp = (v: number, a: number, b: number) => (v < a ? a : v > b ? b : v);
const FRONT = S.wheels + W.slipNorm, NEXT = S.wheelStride;

export class DriveAssist {
  /** What to hand to `sim.setInput`. */
  readonly out: Hands = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  /** How far over the keys have it: -1 (left) .. 1, as a share of the cornering there is. */
  ask = 0;
  private lift = 0;
  private slide = 0;
  private lock = 0.5;
  private hs = 1;
  private arm = 1.3;
  private bike = false;
  private lean = 0.86;

  /** After `fitRaceCar`, and whenever the car changes. */
  fit(sim: SimBridge, def: CarDef) {
    const p = sim.tuned?.params, v = (k: string) => p?.[k] ?? sim.getParam(sim.paramIndex(k));
    this.lock = (v('max_steer') * Math.PI) / 180;
    this.hs = v('hs_steer');
    this.arm = def.wheelbase * 0.5;
    this.bike = def.style === 'bike';
    this.lean = sim.tuned?.leanMax ?? 0.86;
    this.reset();
  }

  /** Back on the grid, or put back on the road. */
  reset() {
    this.ask = this.lift = this.slide = 0;
  }

  /**
   * `keys.steer`: the key itself (-1, 0, 1), before any smoothing; for a stick (`analog`) its position.
   * `sim`: the car's own, for how it is moving. `help`: has looked at the road already (help.ts); with it a stick is steadied too.
   */
  update(dt: number, keys: Hands, analog: boolean, sim: SimBridge, help?: DriveHelp | null): Hands {
    const o = this.out, c = sim.curr, r = sim.race, v = c[S.speed];
    o.throttle = keys.throttle;
    o.brake = keys.brake;
    o.steer = keys.steer;
    o.handbrake = keys.handbrake;
    const helped = help && help.hold > 0 && !keys.handbrake ? help : null;
    if (analog && !helped) {
      this.ask = keys.steer;
      help?.pedals(o, v);
      return o;
    }

    // The keys: quick at a crawl, calmer the faster it goes; letting go and changing sides are quicker than turning in.
    const fast = clamp(v / 60, 0, 1), key = clamp(keys.steer, -1, 1), back = key === 0 || key * this.ask < 0;
    const rate = (analog ? 20 : back ? 11 - 4 * fast : 9 - 4 * fast) * dt;
    this.ask += clamp(key - this.ask, -rate, rate);
    const most = 9.81 * (this.bike ? Math.min(r[RACE.hold], Math.tan(this.lean)) : r[RACE.hold]);
    const ask = helped && most > 1 ? helped.steer(this.ask, v, most) : this.ask, hard = Math.abs(ask);

    if (this.bike) {
      // The bar already asks for a lean, never more than the bike can hold: here so much of it that half the key is half the turn.
      o.steer = Math.atan(ask * Math.tan(this.lean)) / this.lean;
      // Less engine the further over, as a racing bike's computer does it: all of it at once would push it wide.
      const over = clamp(Math.abs(c[RIDE.lean]) / this.lean, 0, 1);
      o.throttle *= 1 - 0.7 * clamp((over - 0.6) / 0.4, 0, 1);
      help?.pedals(o, v);
      return o;
    }
    const peak = r[RACE.peak];
    if (v < 4 || !(peak > 0)) {
      o.steer = ask;
      help?.pedals(o, v);
      return o;
    }

    // Slides: one begun with the handbrake goes on for as long as the key is held into it, any other is caught.
    const slip = c[S.bodySlip];
    if (keys.handbrake) this.slide = 0.8;
    else if (!(this.slide > 0 && Math.abs(slip) > 0.2 && slip * key > 0)) this.slide = Math.max(0, this.slide - dt);
    const loose = clamp((Math.abs(slip) - (this.slide > 0 ? 0.6 : 0.1)) / 0.12, 0, 1);
    // Which way the front of the car is really going, seen from the car (+ = left).
    const travel = Math.atan(Math.tan(clamp(slip, -1.2, 1.2)) + (c[S.yawRate] * this.arm) / v);
    // The front tyres' angle to that for the share asked. (Grip grows along s(2 - s) up to the best angle.)
    let bite = peak * 1.05 * (1 - Math.sqrt(1 - hard)) * Math.sign(ask);
    // Rear out in this bend: no more turning in until it is back.
    if (slip * ask > 0) bite *= 1 - loose;
    // Hands off, the wheels come back to the middle and the car with them; the harder it turns or slides, the more they follow the road.
    const follow = Math.max(0.45 + 0.55 * hard, loose);
    const lock = this.lock * (1 + (this.hs - 1) * clamp(v / 38, 0, 1)), at = clamp(-(travel * follow - bite) / lock, -1, 1);
    // From a standstill the plain wheel, from 40 km/h all of this.
    // (In a drift too: the car's own drift control wants to know what the driver asks for.)
    const k = clamp((v - 4) / 7, 0, 1) * (1 - clamp(this.slide / 0.4, 0, 1));
    o.steer = ask + (at - ask) * k;

    // The pedals. Turning with all there is leaves little for the engine: a foot would lift, and comes back as the wheel does.
    const over = clamp((Math.max(c[FRONT], c[FRONT + NEXT]) - 0.55) / 0.3, 0, 1);
    const want = Math.max(0.3 * hard * hard * over, 0.8 * loose) * k;
    this.lift += (want - this.lift) * Math.min(1, dt * 10);
    if (!keys.handbrake) o.throttle *= 1 - this.lift;
    help?.pedals(o, v);
    o.brake *= 1 - 0.45 * hard * hard * k;
    return o;
  }
}
