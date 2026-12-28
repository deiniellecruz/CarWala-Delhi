import * as THREE from 'three/webgpu';
import type { Game } from './Game';
import type { EventDef } from './events';
import type { Job, JobNews } from './job';
import { newOwned, returnLoan } from './Save';
import { S } from '../sim/SimBridge';
import { carById } from '../cars/catalog';
import type { Man } from '../city/gangTypes';

/** What the job wants next: drive to him, stop beside him, the goons are at it, drive to the hideout, stop there. */
type Stage = 'drive' | 'stop' | 'grab' | 'run' | 'park';

const CREAM = 0xefe6d2, GOLD = 0xe0ae48;
/** The van has to be this close to him (m) and nearly standing (m/s) for the door to open. */
const REACH = 11, SLOW = 1.6;
const LINES = {
  grab: ['Utha le isko! Jaldi!', 'Seth ji, thoda ghoom ke aate hain!'],
  seth: ['Chhodo mujhe! Jaante nahi main kaun hoon!', 'Meri EMI kaun bharega!', 'Bhai, seat belt toh laga do!', 'AC bhi nahi hai isme? Kidnapping ka standard gir gaya!', 'Dheere chala, chakkar aa raha hai!', 'GST bill milega iska?'],
};

/**
 * The Omni job, the way old films do it: a white Omni, two goons and a rich builder on the footpath. The
 * van stops by him, the door slides, he is bundled in; his men open fire, their black Fortuner gives chase,
 * and the van makes for the hideout. (Everyone in it is a grown man who can take a joke.)
 */
export class Kidnap implements Job {
  stage: Stage = 'drive';
  /** Why it went wrong. */
  why = '';
  private seth: Man | null = null;
  private goons: Man[] = [];
  private minders: ReturnType<Game['gangs']['minders']> = null;
  private spot = { x: 0, z: 0, yaw: 0 };
  private t = 0;
  private next = 0;
  private quip = 6;
  private said = 0;
  /** Lost the Fortuner this many times (each pays). */
  shaken = 0;
  private hot = false;
  /** This Fortuner has been right behind him: losing it counts. */
  private close = false;
  private open = 0;
  private wantOpen = false;
  private door = new THREE.Group();
  private slab: THREE.Mesh;
  private hole: THREE.Mesh;

  /** Puts the player in the gang's van; his own car waits. */
  constructor(private game: Game, private e: EventDef) {
    const d = game.save.data, was = d.owned.dabba ?? null, van = newOwned('dabba');
    d.loan = { car: d.current, van: was };
    // White, no number plate worth reading, and a good deal quicker than it looks.
    Object.assign(van.look, { color: 0xf4f4f0, tint: 1, plate: 'DL 4C  ????' });
    Object.assign(van.upgrades, { engine: 3, turbo: 2, tires: 3, brakes: 3, suspension: 2, weight: 2 });
    d.owned.dabba = van;
    d.current = 'dabba';
    game.applyCurrentCar();
    game.gangs.job = true;

    // A side door (it has one on each side: the one nearer him opens): a dark opening and the panel that slides back from it.
    const def = carById('dabba'), x = def.width / 2;
    const hole = new THREE.Mesh(new THREE.BoxGeometry(0.02, 0.98, 0.82), new THREE.MeshStandardMaterial({ color: 0x08080a, roughness: 1 }));
    hole.position.set(x + 0.012, 0.86, 0);
    this.hole = hole;
    this.slab = new THREE.Mesh(new THREE.BoxGeometry(0.035, 1.02, 0.84), new THREE.MeshStandardMaterial({ color: 0xf4f4f0, roughness: 0.35 }));
    const glass = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.4, 0.7), new THREE.MeshStandardMaterial({ color: 0x0c0f12, roughness: 0.1 }));
    glass.position.set(0.02, 0.24, 0);
    this.slab.add(glass);
    this.door.add(hole, this.slab);
    this.door.visible = false;
    game.car.root.add(this.door);

    // He stands on the footpath on the van's left as it comes, if there is room; else on the other.
    const c = e.checkpoints[0], g = game.graph, n = g.nearest(c.x, c.z, 40);
    this.spot = { x: c.x, z: c.z, yaw: 0 };
    if (n) {
      const s = g.sample(n.edge, n.s, { x: 0, y: 0, z: 0, dx: 0, dz: 1 });
      const way = g.route(e.start.x, e.start.z, c.x, c.z), k = way?.length ?? 0;
      const near = way && k > 7 && (way[k - 2] - way[k - 6]) * s.dx + (way[k - 1] - way[k - 5]) * s.dz < 0 ? -1 : 1;
      for (const side of [near, -near]) {
        const lat = side * (n.edge.halfW + 0.9), px = s.x + s.dz * lat, pz = s.z - s.dx * lat;
        this.spot = { x: px, z: pz, yaw: Math.atan2(-s.dz * side, s.dx * side) };
        if (!g.inBuilding(px, pz) && g.walkway(n.edge, n.s, side as 1 | -1) > n.edge.halfW + 0.6) break;
      }
    }
  }

  /** Which side he is on: 1 left, -1 right. */
  private side = 1;
  /** Where the van's door is, `out` m from its side. */
  private at(out: number, along = -0.1) {
    const p = this.game.car.position, y = this.game.carYaw, x = (carById('dabba').width / 2 + out) * this.side;
    return { x: p.x + Math.cos(y) * x + Math.sin(y) * along, z: p.z - Math.sin(y) * x + Math.cos(y) * along };
  }

  private say(k: keyof typeof LINES, who: 'omni' | 'seth') {
    const l = LINES[k];
    this.game.barks.line(l[this.said++ % l.length], who);
  }

  /** (Out of the picture while he is being bundled in.) */
  get gate() {
    return this.stage !== 'stop' && this.stage !== 'grab';
  }

  /** What to tell the player: a headline and what to do. */
  get brief(): string {
    switch (this.stage) {
      case 'drive': return 'Find the builder';
      case 'stop': return 'Stop beside him';
      case 'grab': return 'Hold still!';
      case 'run': return this.game.gangs.hunting ? 'Shake off the Fortuner' : 'Get to the adda';
      default: return 'Stop at the adda';
    }
  }

  /** Runs the scene; says when he is in the van, when the job is done and when it has gone wrong. */
  update(dt: number): JobNews {
    const g = this.game, p = g.car.position, v = Math.abs(g.sim.curr[S.speed]);
    this.open += Math.max(-dt * 2.6, Math.min(dt * 3.2, (this.wantOpen ? 1 : 0) - this.open));
    this.door.visible = this.open > 0.01;
    this.door.position.y = g.car.car?.groundY ?? 0;
    this.hole.position.z = this.side * -0.12;
    this.slab.position.set(carById('dabba').width / 2 - 0.03 + Math.min(1, this.open * 5) * 0.035, 0.87, this.side * (-0.12 - this.open * 0.8));
    const damage = g.save.data.owned.dabba?.damage ?? 0;
    if (damage >= 0.97) return this.fail('The Omni is finished');
    const c = this.e.checkpoints[0], away = Math.hypot(this.spot.x - p.x, this.spot.z - p.z);

    if (this.stage === 'drive' || this.stage === 'stop' || this.stage === 'grab') {
      if (!this.seth && Math.hypot(c.x - p.x, c.z - p.z) < 115) this.setScene();
      if (this.seth && (this.seth.out || this.seth.down > 0)) return this.fail('You ran over the builder');
      if (this.seth && !this.seth.g.men.includes(this.seth)) this.seth = null; // (left behind: he'll be there again)
    }
    if (this.stage === 'drive' && away < 26) this.stage = 'stop';
    if (this.stage === 'stop') {
      if (away > 40) this.stage = 'drive';
      else if (away < REACH && v < SLOW && this.seth) this.jump();
    }
    if (this.stage === 'grab' && this.drag(dt)) {
      this.stage = 'run';
      this.t = 0;
      this.next = 3.5;
      g.gangs.alarm(this.minders, this.spot.x, this.spot.z);
      return 'in';
    }
    if (this.stage === 'run' || this.stage === 'park') {
      this.t += dt;
      if (this.t > 0.5) this.wantOpen = false;
      const hot = g.gangs.hunting;
      if (hot && g.gangs.suvs.some((s) => s.on && Math.hypot(s.x - p.x, s.z - p.z) < 24)) this.close = true;
      if (this.hot && !hot) {
        // One that never got near him isn't shaken off, just late: the next is soon along.
        const was = this.close;
        this.close = this.hot = false;
        this.next = was ? 13 + Math.random() * 8 : 3;
        if (was) {
          this.shaken++;
          return 'shaken';
        }
      }
      this.hot = hot;
      // Another go once he has been lost a while, but not on the hideout's doorstep.
      const h = this.e.checkpoints[1], left = Math.hypot(h.x - p.x, h.z - p.z);
      if (!hot && left > 260 && (this.next -= dt) <= 0) this.next = g.gangs.hunt(34) ? 1e6 : 1;
      if ((this.quip -= dt) <= 0) {
        this.quip = 11 + Math.random() * 7;
        this.say('seth', 'seth');
      }
      this.stage = left < 28 ? 'park' : 'run';
      if (left < 13 && v < 2.5) return 'done';
    }
    return null;
  }

  private fail(why: string) {
    this.why = why;
    return 'failed' as const;
  }

  private setScene() {
    const { x, z, yaw } = this.spot, G = this.game.gangs;
    const [m] = G.cast('posh', 1, x, z, yaw);
    if (!m) return;
    // Black blazer over white, gold chain, a belly and nothing to fear.
    m.look.tints[2] = CREAM;
    m.look.tints[4] = GOLD;
    m.look.fat = 0.09;
    m.build = 1.22;
    m.face = yaw;
    this.seth = m;
    this.minders ??= G.minders(x + Math.cos(yaw) * 5, z - Math.sin(yaw) * 5, 2);
  }

  /** The door slides and out they come. */
  private jump() {
    this.stage = 'grab';
    this.t = 0;
    this.wantOpen = true;
    const y = this.game.carYaw, p = this.game.car.position;
    this.side = (this.spot.x - p.x) * Math.cos(y) - (this.spot.z - p.z) * Math.sin(y) >= 0 ? 1 : -1;
    this.door.rotation.y = this.side > 0 ? 0 : Math.PI;
    const a = this.at(0.35), G = this.game.gangs;
    this.goons = G.cast('street', 2, a.x, a.z, this.game.carYaw + (this.side * Math.PI) / 2);
    this.goons.forEach((m, i) => {
      const q = this.at(0.35, i ? -0.45 : 0.25);
      m.x = m.ox = q.x;
      m.z = m.oz = q.z;
      m.alpha = 1;
    });
    this.game.city.honk('van', this.game.car.position.x, this.game.car.position.z);
    this.say('grab', 'omni');
  }

  /** Out to him, hands on, and back to the door wherever the van is by then. True once he is in. */
  private drag(dt: number) {
    const m = this.seth, G = this.game.gangs;
    if (!m) return true;
    this.t += dt;
    const door = this.at(0.3), dx = door.x - m.x, dz = door.z - m.z, d = Math.hypot(dx, dz) || 1, sx = -dz / d, sz = dx / d;
    const held = m.held2 === 'dragged';
    this.goons.forEach((q, i) => {
      const k = i ? -0.5 : 0.5;
      q.go = { x: m.x + sx * k - (held ? (dx / d) * 0.1 : 0), z: m.z + sz * k - (held ? (dz / d) * 0.1 : 0), v: held ? 4 : 5.2 };
      q.face = held ? Math.atan2(dx, dz) : Math.atan2(m.x - q.x, m.z - q.z);
    });
    const there = this.goons.every((q) => Math.hypot(q.x - m.x, q.z - m.z) < 1.05 || q.down > 0);
    if (!held && (there || this.t > 5)) {
      m.held2 = 'dragged';
      for (const q of this.goons) q.held2 = 'drags';
      this.say('seth', 'seth');
    }
    if (held) {
      m.go = { x: door.x, z: door.z, v: 2.7 };
      // (Hauled in backwards, facing his own men.)
      m.face = Math.atan2(-dx, -dz);
      if (d < 0.45 || this.t > 14) {
        for (const q of [m, ...this.goons]) G.uncast(q);
        this.goons = [];
        this.seth = null;
        this.game.city.chime('checkpoint');
        return true;
      }
    }
    return false;
  }

  /** The job is over: the van goes back and the player gets his own car. */
  end() {
    const g = this.game;
    g.gangs.job = false;
    for (const q of [this.seth, ...this.goons]) if (q) g.gangs.uncast(q);
    g.car.root.remove(this.door);
    if (g.save.data.loan) {
      returnLoan(g.save.data);
      g.applyCurrentCar();
      g.save.touch();
    }
  }
}
