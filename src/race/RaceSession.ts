import * as THREE from 'three/webgpu';
import { carById } from '../cars/catalog';
import { Circuit } from '../circuit/Circuit';
import type { Scenery } from '../circuit/scenery/index';
import type { HitMeter, HitTaker } from '../city/contacts';
import type { Game } from '../game/Game';
import { backToCity, leaveCity, type Venue } from '../game/Venue';
import { kindsIn, wake } from '../render/wake';
import { S } from '../sim/SimBridge';
import { DriveAssist } from './assist';
import { Guide } from './fx/Guide';
import { DriveHelp, behind, type Helped } from './help';
import { RaceMirror } from './fx/Mirror';
import { RaceFx, type FxFrame, type FxView } from './fx/index';
import type { RaceLink } from './link/types';
import { BOGGED, Field } from './rivals/Field';
import type { RaceCar } from './rivals/RaceCar';
import { Rivals } from './rivals/Rivals';
import { prize } from './rules';
import { raceCar } from './setup';
import { noDamage, type Damage, type PitPlan, type RaceNews, type Standing, TYRES, type TrackWeather } from './types';
import { RaceHud } from './ui/index';
import { weatherAt } from './weather';

/** Seconds a retired driver looks at the wreck before the picture goes to somebody still racing. */
const LINGER = 6;
const nobody = (id: number): Standing => ({ id, lap: 0, s: 0, gap: 0, last: 0, best: 0, tyre: 'soft', tyreAge: 0, stops: 0, inPit: false, penalty: 0, state: 'racing', time: 0 });

/**
 * Everything between opening the lobby and being back in the city: leaves the city for the circuit, lines the
 * cars up, runs race after race for as long as the room lasts, and puts the player back where they were. The race
 * itself (cars, rules, stops, bots) is Field's; here it gets its pictures, the player's hands and its cameras.
 */
export class RaceSession implements Venue {
  /**
   * Called once, when the lobby opens. The circuit is loaded behind it; from then on the session follows
   * `link.phase` by itself until `close`.
   */
  static async open(game: Game, link: RaceLink): Promise<RaceSession> {
    // (One that is still packing up would take the next one back to the city with it.)
    await RaceSession.closing;
    const s = new RaceSession(game, link);
    const view = game.r.renderer.domElement.classList;
    game.race = s;
    try {
      // (Built behind the lobby while the city is still there to look at; then across in the dark.)
      const circuit = await Circuit.open(game);
      if (s.closed) {
        circuit.close();
        return s;
      }
      view.add('away');
      await new Promise((r) => setTimeout(r, 260));
      // (Left again in that moment.)
      if (s.closed as boolean) {
        view.remove('away');
        circuit.close();
        return s;
      }
      s.circuit = circuit;
      leaveCity(game, s, 0, 11000);
      circuit.root.visible = true;
      game.holdCar = true;
      game.env.setWeather('clear', true);
      game.env.floodlit = 1;
      const g = s.circuit.track.grid(0);
      game.sim.place(g.x, g.y + 0.3, g.z, g.yaw);
      s.loading = false;
      s.off = link.on((what) => what === 'phase' && s.phase());
      s.weathers(0);
      s.phase();
      setTimeout(() => view.remove('away'), 150);
    } catch (e) {
      view.remove('away');
      await s.close();
      throw e;
    }
    return s;
  }

  circuit!: Circuit;
  field: Field | null = null;
  rivals: Rivals | null = null;
  fx: RaceFx | null = null;
  hud: RaceHud | null = null;
  /** What is behind the player's car; its frame on the screen is the HUD's. */
  mirror: RaceMirror | null = null;

  /** The circuit is on its way; and the cars of the race are ready to be seen. */
  loading = true;
  ready = false;
  /** Prize money of the last race (paid already). */
  prize = 0;
  /** Whom the camera follows when it isn't one's own car. */
  watching: number | null = null;
  readonly mine: { damage: Damage; plan: PitPlan; standing: Standing; slip: number; wrongWay: boolean; lapInvalid: boolean; limits: number; resetIn: number; weather: TrackWeather };
  readonly pit: { stage: 'none' | 'lane' | 'box' | 'out'; seconds: number } = { stage: 'none', seconds: 0 };
  readonly weather: TrackWeather = { rain: 0, water: 0, line: 0, airTemp: 30, trackTemp: 35, cloud: 0.2, wind: 2 };

  // Venue
  readonly focus = new THREE.Vector3(0, 0, 11000);
  readonly takers: HitTaker[] = [];
  readonly unreflected: THREE.Object3D[] = [];

  private listeners = new Set<(n: RaceNews) => void>();
  private off = () => {};
  private closed = false;
  private turn = 0;
  private t = 0;
  private lightsOn = 0;
  private blue = false;
  private sweep = 0;
  private readonly assist = new DriveAssist();
  /** Help with the driving, and what it shows on the road; what it is told of the car. */
  private help: DriveHelp | null = null;
  private guide: Guide | null = null;
  private readonly helped: Helped = { x: 0, z: 0, fx: 0, fz: 1, speed: 0, vx: 0, vz: 0, s: 0, d: 0, grip: 1, damage: { front: 0, rear: 0 }, u: NaN, boxU: NaN, call: false, gap: Infinity };
  private readonly keys = { throttle: 0, brake: 0, steer: 0, handbrake: false };
  private bogT = 0;
  /** Where on the lap the camera has its look while the race is being prepared, m (-1: not). */
  private tour = -1;
  private outT = 0;
  private homeT = 0;
  private mast = new THREE.Vector3(0, 1e6, 0);
  private lens = 50;
  private lastLap = false;
  private views = new Map<number, FxView>();
  private look = new THREE.Vector3();
  private at = new THREE.Vector3();
  private boardT = 0;

  /** The stands, crew and lights (null when they couldn't be loaded: a race is a race without). */
  private get scenery() {
    return this.circuit.scenery as Scenery | null;
  }

  private constructor(readonly game: Game, readonly link: RaceLink) {
    this.mine = { damage: noDamage(), plan: { tyre: 'medium', repair: true }, standing: nobody(link.me), slip: 0, wrongWay: false, lapInvalid: false, limits: 0, resetIn: 0, weather: this.weather };
  }

  on(f: (n: RaceNews) => void) {
    this.listeners.add(f);
    return () => void this.listeners.delete(f);
  }
  private tell(n: RaceNews) {
    for (const f of [...this.listeners]) f(n);
  }

  // ---- From one phase to the next ----

  private phase() {
    if (this.closed || this.loading) return;
    const p = this.link.phase;
    if (p === 'grid' || (p === 'race' && !this.field)) void this.lineUp();
    else if (p === 'results') this.finished();
    else if (p === 'lobby') void this.clear();
  }

  /** The cars of this race on the grid; ready once nothing is left to load or to compile. */
  private async lineUp() {
    const turn = ++this.turn, game = this.game, link = this.link, me = link.racers.find((r) => r.id === link.me && link.grid.includes(r.id));
    await this.clear();
    this.prize = 0;
    await Promise.all([Rivals.load(link.racers), game.warming.catch(() => {})]);
    if (turn !== this.turn || this.closed) return;
    const watch = !me;
    if (me) {
      const def = carById(me.car);
      game.guest = { def, owned: raceCar(def, me.paint).owned };
      game.applyCurrentCar();
    }
    game.car.root.visible = !watch;
    const scenery = this.scenery;
    this.field = new Field(link, this.circuit.track, game.sim, {
      news: (n) => this.heard(n),
      crash: (c, dv) => this.crashed(c, dv),
      part: (c, bit) => this.fx?.part(c.id, bit, this.at.set(c.vx, 1.5, c.vz)),
      fire: (c, on) => this.fx?.fire(c.id, on),
      mended: (c) => this.fx?.repair(c.id),
      placed: (c) => {
        if (c.index) return;
        this.assist.reset();
        game.rig.snap();
        game.skid.breakStrips();
      },
      crew: (box, act, seconds, c) => {
        if (act === 'ready' || act === 'work') scenery?.tyre(box, TYRES.indexOf(c.plan.tyre));
        scenery?.crew(box, act, seconds);
      },
      cleared: (c) => {
        this.fx?.drop(c.id);
        this.views.delete(c.id);
        if (c.index === 0) game.car.root.visible = false;
        else if (this.watching === c.id) this.watch(1);
      },
    });
    const f = this.field;
    if (me) {
      this.assist.fit(game.sim, carById(me.car));
      this.help = new DriveHelp(this.circuit.track, f.lane, me.car);
      this.guide = new Guide(this.circuit.track);
      game.scene.add(this.guide.mesh);
    }
    this.rivals = new Rivals(game.scene, f.cars, f.ghosts, (ox, oy, oz, dx, dy, dz, max) => game.sim.raycast(ox, oy, oz, dx, dy, dz, max));
    this.fx = new RaceFx(game, this.circuit);
    for (const c of f.cars) {
      const built = c.index ? this.rivals.of(c.id)!.body : null;
      this.views.set(c.id, { root: built?.root ?? game.car.root, wheels: (built?.car ?? game.car.car).spinners, car: built?.car ?? game.car.car });
      const d = c.def, w = d.model === 'f1' ? 0.36 : c.cls === 'bike' ? 0.14 : 0.24;
      scenery?.team(c.stop.box, c.racer.paint, c.racer.number, c.racer.name, c.cls === 'bike', { base: d.wheelbase, half: d.track / 2 - w / 2, r: d.wheelRadius, w, nose: d.length / 2, tail: d.length / 2 });
    }
    if (f.mine) {
      this.mine.damage = f.mine.damage;
      this.mine.plan = f.mine.plan;
      // (Loaded again after one's race was over: straight to the others.)
      if (f.mine.entry.state !== 'racing') this.watching = f.cars.find((c) => c.index && !c.gone)?.id ?? null;
    } else this.watching = f.cars[0]?.id ?? null;
    game.holdCar = false;
    game.rig.snap();
    this.weathers(0);
    this.sweep = 0;
    this.lightsOn = this.outT = this.homeT = 0;
    this.lastLap = this.blue = false;
    if (f.mine) this.mirror = new RaceMirror(game, this.circuit);
    // Everything that may turn up in the race is drawn once now, not in the first corner.
    await (this.preparing = this.prepare(f, this.fx, this.rivals));
    if (turn !== this.turn || this.closed) return;
    this.hud = new RaceHud(this);
    this.ready = true;
    link.loaded();
  }

  /** The shaders. (The effects have to have seen the cars for that.) */
  private async prepare(f: Field, fx: RaceFx, rivals: Rivals) {
    const { post, camera } = this.game;
    for (let i = 0; i < 4; i++) {
      for (const c of f.cars) this.effects(fx, c, this.views.get(c.id)!);
      fx.update(0.016, camera, this.weather);
      await new Promise((r) => requestAnimationFrame(r));
    }
    await fx.warm();
    await this.mirror?.warm();
    // Stands, bridges, pits and crews, wherever they are: the first look at one of them must not hold up the picture.
    const root = this.circuit.root;
    await post.compile(() => wake(kindsIn([root])), root);
    // (And what the compiler leaves out, shadows above all: a look at each part of the lap, still behind the lobby.)
    for (let i = 0; i < 10 && !this.closed; i++) {
      this.tour = (i * this.circuit.track.length) / 10;
      await new Promise((r) => requestAnimationFrame(r));
    }
    this.tour = -1;
    await post.compile(() => () => {}, rivals.root);
    // (And as they look while nobody can touch them.)
    await post.compile(() => {
      rivals.fadeAll(true);
      return () => rivals.fadeAll(false);
    }, rivals.root);
  }
  private preparing: Promise<void> = Promise.resolve();

  private finished() {
    const link = this.link, i = link.results.findIndex((s) => s.id === link.me), r = link.results[i];
    if (r && this.field) {
      const best = Math.min(...link.results.map((s) => s.best || Infinity)), people = link.racers.filter((x) => !x.bot).length;
      this.prize = prize(i + 1, link.results.length, link.settings.laps, link.settings.botSkill, people, r.state === 'finished', r.best > 0 && r.best <= best);
      if (this.prize) this.game.pay?.(this.prize);
    }
    this.scenery?.cheer(1);
  }

  /** Takes the race apart: cars, effects, screens. The circuit stays. */
  private async clear() {
    const game = this.game;
    // (Not while shaders are being made for it.)
    await this.preparing.catch(() => {});
    await game.warming.catch(() => {});
    this.hud?.dispose();
    this.mirror?.dispose();
    this.guide?.dispose();
    this.guide = this.help = this.mirror = null;
    this.fx?.dispose();
    this.rivals?.dispose();
    this.field?.dispose();
    this.hud = this.fx = this.rivals = this.field = null;
    this.views.clear();
    this.ready = false;
    this.watching = null;
    game.sim.setRaceTyres(null);
    game.skid.clear();
    game.holdCar = true;
    game.car.root.visible = true;
    const g = this.circuit.track.grid(0);
    game.sim.place(g.x, g.y + 0.3, g.z, g.yaw);
    for (let b = 0; b < 10; b++) this.scenery?.crew(b, 'none', 0);
    this.scenery?.startLights(0);
    this.scenery?.flag(0, 'none');
  }

  /** Back to the city: everything as it was left. Safe to call more than once, and while still loading. */
  private static closing: Promise<void> = Promise.resolve();

  close(): Promise<void> {
    if (this.closed) return RaceSession.closing;
    this.closed = true;
    return (RaceSession.closing = this.leave().catch((e) => console.warn(e)));
  }

  private async leave() {
    this.turn++;
    const game = this.game, view = game.r.renderer.domElement.classList;
    this.off();
    if (this.circuit) {
      view.add('away');
      await this.clear();
      this.circuit.close();
    }
    this.link.leave();
    game.env.follow(null);
    game.env.floodlit = 0;
    game.car.root.visible = true;
    game.race = null;
    // (Which takes the picture out of the dark again.)
    await backToCity(game);
  }

  // ---- What the screens ask for ----

  choose(p: Partial<PitPlan>) {
    if (this.field?.mine?.stop.stage !== 'box') Object.assign(this.mine.plan, p);
  }

  /** Whether the player means to stop at the pits next time round; with driving help the car then goes in by itself. */
  get called() {
    return !!this.field?.mine?.stop.call;
  }
  callStop() {
    const c = this.field?.mine;
    if (c && c.entry.state === 'racing' && c.stop.stage === 'none') c.stop.call = !c.stop.call;
  }

  retire() {
    const c = this.field?.mine;
    if (!c || c.entry.state !== 'racing') return;
    this.field!.retire(c, 'Retired');
    this.outT = LINGER - 1.5;
  }

  /** The next car to watch, forward or back in the order. */
  watch(dir: 1 | -1) {
    const f = this.field;
    if (!f) return;
    const order = this.link.standings.map((s) => s.id).filter((id) => f.cars.some((c) => c.id === id && !c.gone && c.id !== this.link.me));
    if (!order.length) return void (this.watching = null);
    const i = order.indexOf(this.watching ?? -1);
    this.watching = order[i < 0 ? 0 : (i + dir + order.length) % order.length];
    this.link.watch(this.watching);
    this.game.rig.snap();
  }

  // ---- Venue: called by the frame loop ----

  /** Online the race goes on behind the menu, and the lobby's and the results' pictures always do. */
  get live() {
    return this.link.online || !(this.link.phase === 'grid' || this.link.phase === 'race');
  }

  drive(dt: number) {
    const g = this.game, f = this.field;
    this.link.pause(g.frozen);
    if (!f) return g.sim.setInput(0, 0, 0, true);
    const h = this.keys, i = g.input, hands = !g.paused && dt > 0;
    h.throttle = hands ? i.throttle : 0;
    h.brake = hands ? i.brake : 0;
    // (The key itself where the input gives it: the assist has a pace of its own for turning the wheel.)
    h.steer = hands ? (i.usingGamepad ? i.steer : i.steerKey) : 0;
    h.handbrake = hands && i.handbrake;
    const c = f.mine, help = this.help;
    if (c && help) {
      const q = this.helped, { stop } = c, lane = !Number.isNaN(stop.u) && (stop.stage !== 'none' || c.on === 'pit' || stop.call);
      q.x = c.x; q.z = c.z; q.fx = c.fx; q.fz = c.fz; q.vx = c.vx; q.vz = c.vz; q.s = c.s; q.d = c.d; q.speed = c.speed; q.grip = c.grip;
      q.damage = c.damage;
      q.u = lane ? stop.u : NaN;
      q.boxU = stop.served ? NaN : stop.boxU;
      q.call = stop.call;
      q.gap = Infinity;
      if (this.link.settings.contact === 'crash') {
        const t = this.circuit!.track;
        for (const o of f.cars) {
          if (o === c || o.gone || o.seeThrough || o.stop.stage !== 'none') continue;
          const ds = t.delta(c.s, o.s);
          if (ds > 0 && ds < 90) q.gap = Math.min(q.gap, behind(ds, o.d - c.d, o.speed, (c.def.length + o.def.length) / 2, (c.def.width + o.def.width) / 2 + 0.15));
        }
      }
      help.look(dt, q, h.steer, g.settings.raceHelp);
    }
    Object.assign(f.hands, this.assist.update(dt, h, i.usingGamepad, g.sim, g.settings.raceHelp === 'off' ? null : help));
    f.time = this.link.now();
    if (!f.mine) g.sim.setInput(0, 0, 0, true);
  }

  step() {
    this.field?.step(this.game.sim.dt);
  }

  reset() {
    const c = this.field?.mine;
    if (c && this.link.phase === 'race') this.field!.askReset(c);
  }

  refit() {}

  /** The player's own body took a blow (all contacts are settled in the physics already). */
  struck(dv: number, _hits: HitMeter) {
    const g = this.game;
    if (dv > 0.4) {
      g.haptics.impact(dv);
      g.rig.shake = Math.max(g.rig.shake, Math.min(1.2, dv * 0.1));
    }
    if (dv > 2) g.audio.crash(dv);
  }

  private crashed(c: RaceCar, dv: number) {
    this.at.set(...c.blowAt);
    this.fx?.crash(this.at, dv, { x: c.blowDir[0], y: c.blowDir[1], z: c.blowDir[2] }, c.id);
    if (dv > 8) this.scenery?.cheer(0.5);
  }

  /** News from the field on its way to the screens. */
  private heard(n: RaceNews) {
    const c = this.scenery;
    if (n.t === 'flag' && (n.flag === 'yellow' || n.flag === 'green')) {
      c?.flag(n.s ?? 0, n.flag);
      // (Over the next corner's hill nobody needs to hear of it.)
      const m = this.field?.mine;
      if (m && n.flag === 'yellow' && this.circuit.track.wrap((n.s ?? 0) - m.s) > 900) return;
    }
    if (n.t === 'finish' && n.place === 1) {
      c?.flag(0, 'chequered');
      c?.cheer(1);
      this.tell({ t: 'flag', flag: 'chequered' });
    }
    if (n.t === 'out') this.fx?.over(n.id);
    this.tell(n);
  }

  private weathers(dt: number) {
    const s = this.link.settings, env = this.game.env, now = this.link.phase === 'lobby' ? -30 : this.link.now();
    weatherAt(this.link.phase === 'lobby' ? 1 : this.link.seed, s.weather, s.hour, now, this.weather);
    env.state.timeScale = 0;
    // (Sunset, not the clock's 18:30, when a Delhi November is long dark: four degrees up at the start, just gone at the flag.)
    env.state.hours = s.hour === 18.5 ? 16.9 + 0.47 * Math.min(1.1, Math.max(0, now) / (s.laps * 118)) : s.hour + Math.max(0, now) / 3600;
    env.follow(this.weather);
    this.t += dt;
  }

  frame(dt: number, alpha: number) {
    if (this.closed || !this.circuit || this.game.indoors) return;
    const f = this.field, g = this.game, link = this.link;
    this.weathers(dt);
    if (!f) {
      g.car.root.visible = false;
      return;
    }
    if (dt > 0) f.frame(dt);
    const c = f.mine, m = this.mine, st = link.standings.find((s) => s.id === link.me);
    if (st) Object.assign(m.standing, st);
    if (c) {
      m.standing.s = c.entry.s;
      m.standing.lap = c.entry.lap;
      // (A lap whose time was deleted is shown too; it only never counts as the best.)
      m.standing.last = c.entry.last;
      m.slip = c.tow;
      m.wrongWay = c.entry.wrong > 1 && !c.auto;
      m.lapInvalid = c.entry.invalid;
      m.limits = c.entry.limits;
      m.resetIn = c.resetIn;
      if (c.bogged > BOGGED && !c.resetIn && (this.bogT -= dt) <= 0) {
        this.bogT = 6;
        const key = g.input.hint('reset');
        g.hud.toast(key ? `Stuck? Press ${key} to get back on the track` : 'Stuck? Tap reset to get back on the track', 4);
      } else if (!c.bogged) this.bogT = 0;
      this.pit.stage = c.stop.stage;
      this.pit.seconds = c.stop.left;
      if (c.stop.stage === 'none' && c.entry.state === 'racing') this.last(c);
      // Out: a last look at the wreck, then at the others.
      if (c.entry.state === 'out' && this.watching === null && (this.outT += dt) > LINGER) this.watch(1);
      if (c.entry.state === 'finished') this.homeT += dt;
      const blue = f.blue(c);
      if (blue !== this.blue && (this.blue = blue)) this.tell({ t: 'flag', flag: 'blue' });
    }
    this.lights();
    this.rivals!.update(dt, alpha, g.camera.position, g.env.lampsOn);
    if (this.scenery && (this.boardT -= dt) < 0) {
      this.boardT = 1;
      this.scenery.board([`LAP ${Math.min(link.settings.laps, (link.standings[0]?.lap ?? 0) + 1)} / ${link.settings.laps}`, ...link.standings.slice(0, 10).map((s, i) => {
        const r = link.racers.find((x) => x.id === s.id), gap = s.state === 'out' ? 'OUT' : i === 0 ? '' : s.gap < 0 ? `${-s.gap} LAP` : `+${s.gap.toFixed(1)}`;
        return `#${(r?.paint ?? 0xffffff).toString(16).padStart(6, '0')}\t${i + 1}\t${r?.name ?? ''}\t${gap}`;
      })]);
    }
    const on = this.subject();
    if (on) this.focus.copy(on === c ? g.car.position : this.rivals!.of(on.id)!.body.root.position);
  }

  /** The white flag: one lap to go. */
  private last(c: RaceCar) {
    if (this.lastLap || c.entry.lap !== this.link.settings.laps - 1 || this.link.settings.laps < 2) return;
    this.lastLap = true;
    this.tell({ t: 'flag', flag: 'white' });
  }

  private lights() {
    const p = this.link.phase, n = p === 'grid' || p === 'race' ? this.link.lights() : -1;
    if (n === this.lightsOn || (p !== 'grid' && p !== 'race')) return;
    this.lightsOn = n;
    this.scenery?.startLights(n);
    if (n < 0) {
      this.tell({ t: 'go' });
      this.scenery?.cheer(1);
    } else this.tell({ t: 'lights', on: n });
  }

  /** The car the picture is about. */
  private subject(): RaceCar | null {
    const f = this.field;
    if (!f) return null;
    return (this.watching !== null ? f.cars.find((c) => c.id === this.watching && !c.gone) : null) ?? f.mine;
  }

  camera(dt: number): boolean {
    if (!this.circuit) return false;
    const g = this.game, f = this.field, tr = this.circuit.track, cam = g.camera;
    this.focus.y = Number.isFinite(this.focus.y) ? this.focus.y : 0;
    if (!f || !this.ready) {
      this.fly(this.tour >= 0 ? this.tour : tr.wrap(this.t * 22), dt);
      return true;
    }
    if (this.link.phase === 'grid' && this.lightsOn === 0) {
      // Along the grid from the front to behind one's own car.
      this.sweep = Math.min(1, this.sweep + dt / 6.2);
      const me = this.subject()!, k = this.sweep * this.sweep * (3 - 2 * this.sweep), s = 34 * (1 - k) + (tr.delta(0, me.s) - 5.8) * k, p = tr.at(s), side = -7.2 * (1 - k) + me.d * k;
      cam.position.set(p.x + p.dz * side, p.y + 1.5 + 1.6 * Math.sin(k * Math.PI) + 0.75 * k, p.z - p.dx * side);
      const q = tr.at(s + (k < 0.6 ? -22 : -22 + ((k - 0.6) / 0.4) * 60)), l = me.d * k;
      this.look.set(q.x + q.dz * l, q.y + 0.9, q.z - q.dx * l);
      cam.lookAt(this.look);
      this.setLens(55);
      if (this.sweep >= 1) g.rig.snap();
      return this.sweep < 1;
    }
    if (this.homeT > 3 || this.link.phase === 'results') {
      this.television(this.subject());
      return true;
    }
    const c = this.subject();
    if (this.watching !== null && c && c.index) {
      const body = this.rivals!.of(c.id)!.body.root, mode = g.rig.mode;
      if (mode === 'cockpit') g.rig.mode = 'chase';
      g.rig.update(dt, body.position, body.quaternion, c.speed, c.sim.curr[S.bodySlip]);
      g.rig.mode = mode;
      return true;
    }
    return false;
  }

  /** Behind the lobby: slowly round the circuit from above. */
  private fly(s: number, _dt: number) {
    const tr = this.circuit.track, p = tr.at(s), cam = this.game.camera;
    cam.position.set(p.x + p.dz * 26, p.y + 19, p.z - p.dx * 26);
    const q = tr.at(s + 95);
    this.look.set(q.x, q.y + 1, q.z);
    cam.lookAt(this.look);
    this.setLens(50);
    this.focus.set(p.x, p.y, p.z);
  }

  /** From a camera mast by the track, turned after the car, the next one once it has gone past. */
  private television(c: RaceCar | null) {
    const tr = this.circuit.track, cam = this.game.camera;
    if (!c || c.gone) return this.fly(tr.wrap(this.t * 22), 0);
    const at = this.focus;
    if (this.mast.distanceTo(at) > 130) {
      const s = tr.wrap(c.s + 70), p = tr.at(s), side = p.k > 0.002 ? -1 : 1, d = side * (tr.wall(s, side) - 1.5), x = p.x + p.dz * d, z = p.z - p.dx * d;
      this.mast.set(x, tr.height(x, z, s) + 4.2, z);
    }
    cam.position.copy(this.mast);
    cam.lookAt(this.look.set(at.x, at.y + 0.4, at.z));
    this.setLens(THREE.MathUtils.clamp(2 * Math.atan(7 / Math.max(8, this.mast.distanceTo(at))) * THREE.MathUtils.RAD2DEG, 9, 55));
  }

  private setLens(fov: number) {
    const cam = this.game.camera;
    this.lens += (fov - this.lens) * 0.15;
    if (Math.abs(cam.fov - this.lens) < 0.05) return;
    cam.fov = this.lens;
    cam.updateProjectionMatrix();
  }

  /**
   * Whether the mirror shows: from behind the wheel of one's own car, from outside or from the driver's seat (there it is
   * the cabin's own glass, where there is one). Television needs none.
   */
  private mirrored() {
    const g = this.game, p = this.link.phase;
    return this.ready && g.settings.raceMirror && this.watching === null && !g.rig.lookBack && this.homeT <= 3 && (p === 'race' || (p === 'grid' && this.sweep >= 1));
  }

  draw(dt: number) {
    if (this.ready) this.mirror?.render(dt);
  }

  mirrorKey() {
    const g = this.game;
    if (!this.field) return;
    g.settings.raceMirror = !g.settings.raceMirror;
    g.save.touch();
    g.hud.toast(g.settings.raceMirror ? 'Mirror on' : 'Mirror off');
  }

  late(dt: number) {
    if (this.closed || !this.circuit) return;
    const f = this.field, fx = this.fx, cam = this.game.camera;
    if (f && fx && this.ready) {
      for (const c of f.cars) {
        const v = this.views.get(c.id);
        if (!v || c.gone) continue;
        this.effects(fx, c, v);
      }
      fx.update(dt, cam, this.weather);
    }
    this.circuit.update(dt, cam, this.weather);
    if (this.mirror) this.mirror.on = this.mirrored();
    this.guide?.update(!!f?.mine && this.ready && this.game.settings.raceHelp !== 'off' && this.watching === null && f.mine.entry.state === 'racing' && f.mine.stop.stage === 'none', this.helped, this.help!);
    this.hud?.update(dt);
  }

  private effects(fx: RaceFx, c: RaceCar, v: FxView) {
    const q = c.frame as FxFrame;
    if (c.local) {
      q.damage = c.damage;
      q.wear = c.wear;
      q.heat = c.heat;
      q.omega = c.omega;
    }
    // (The full model takes the simple one's place when it has loaded.)
    v.car = c.index ? (this.rivals!.of(c.id)?.body.car ?? v.car) : this.game.car.car;
    v.wheels = v.car!.spinners;
    this.jacked(c, v, q);
    fx.car(c.id, v, q, this.weather);
  }

  /** In the box: up on the jacks, and which wheels the crew has off. */
  private jacked(c: RaceCar, v: FxView, q: FxFrame & { crewed?: number }) {
    const sc = this.scenery, busy = c.stop.stage === 'box' && c.stop.left > 0;
    q.crewed = busy ? (sc?.crewWheel(c.stop.box) ?? 0) : 0;
    if (!busy) return;
    const up = 0.11 * (sc?.crewLift(c.stop.box) ?? 0);
    v.root.position.y += up;
    // (The driver goes up with it: the camera has been placed by now.)
    if (!c.index && this.game.rig.inside) this.game.camera.position.y += up;
  }

  /** For tests by script: a bot at the player's wheel. */
  autopilot(on = true) {
    const c = this.field?.mine;
    if (!c) return;
    c.auto = on;
    c.driver.begin(c);
  }
}
