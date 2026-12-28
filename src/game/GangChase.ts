import type { Game } from './Game';
import type { EventDef } from './events';
import type { Job, JobNews } from './job';
import type { Suv } from '../city/gangTypes';

/** Where they start: the black Fortuner this far up the road from the player, his mates this far behind him (m). */
const HEAD_START = 42, BEHIND = 13;
/** How much more than an ordinary gang car each of them takes. */
const TOUGH = 2.4, MATE_TOUGH = 4;
/** Further off than this (m) for so long (s) and they are gone. */
const LOST = 300, LOST_FOR = 7;
/** The first of their friends comes after so many seconds, the next so long after the last was dealt with. */
const FIRST_FRIEND = 14, NEXT_FRIEND = 17;

/**
 * Gang war: a black Fortuner is off to its adda with the takings and the player goes after it, with a white one
 * full of goondas on his side. Ram it, shoot it (both cars' men do) or push it in the river before it gets there;
 * every so often another black car turns up behind him.
 */
export class GangChase implements Job {
  why = '';
  readonly gate = false;
  private quarry: Suv | null = null;
  private gone = 0;
  private route = 0;
  private friend = FIRST_FRIEND;
  private hot = false;

  constructor(private game: Game, private e: EventDef) {
    game.gangs.job = true;
  }

  /** The player is on the line: the cars take their places. */
  async ready() {
    await this.game.gangs.carsIn();
    const { game: g, e } = this, G = g.gangs, first = e.checkpoints[0], way = g.graph.route(e.start.x, e.start.z, first.x, first.z);
    const s = Math.sin(e.start.yaw), c = Math.cos(e.start.yaw);
    let x = e.start.x + s * HEAD_START, z = e.start.z + c * HEAD_START, yaw = e.start.yaw;
    for (let i = 2, left = HEAD_START; way && i < way.length; i += 2) {
      const dx = way[i] - way[i - 2], dz = way[i + 1] - way[i - 1], d = Math.hypot(dx, dz);
      if (d < left || d < 0.01) {
        left -= d;
        continue;
      }
      x = way[i - 2] + (dx / d) * left;
      z = way[i - 1] + (dz / d) * left;
      yaw = Math.atan2(dx, dz);
      break;
    }
    const q = (this.quarry = G.field(0, x, z, yaw, TOUGH));
    if (!q) return;
    q.mode = 'run';
    q.goals = e.checkpoints.map((k) => ({ x: k.x, z: k.z }));
    q.held = true;
    const mate = G.field(1, e.start.x - s * BEHIND + c * 1.2, e.start.z - c * BEHIND - s * 1.2, e.start.yaw, MATE_TOUGH);
    if (mate) {
      mate.mode = 'chase';
      mate.foe = q;
      mate.friend = mate.held = true;
    }
  }

  get brief() {
    const q = this.quarry;
    if (!q) return 'Stop the black Fortuner';
    return `Stop the black Fortuner · ${Math.ceil(Math.max(0, q.health / q.tough) * 100)}%${this.game.gangs.hunting ? ' · one behind you!' : ''}`;
  }

  update(dt: number): JobNews {
    const g = this.game, q = this.quarry, p = g.car.position, d = g.save.data;
    if (!q) return this.fail('They never showed up');
    if (q.held) for (const s of g.gangs.suvs) s.held = false;
    if (q.mode === 'dead') return 'done';
    if ((d.owned[d.current]?.damage ?? 0) >= 0.97) return this.fail('Your car is finished');
    if (q.mode !== 'run') return this.fail('They reached their adda');
    const far = Math.hypot(q.x - p.x, q.z - p.z);
    this.gone = far > LOST ? this.gone + dt : 0;
    if (this.gone > LOST_FOR) return this.fail('They got away');
    if ((this.route -= dt) <= 0) {
      // (The way to it changes as it goes; close up the line on the road only gets in the way.)
      this.route = 1.5;
      g.routeTo(far > 45 ? { x: q.x, z: q.z } : null);
    }
    const hot = g.gangs.hunting;
    if (this.hot && !hot) this.friend = NEXT_FRIEND;
    this.hot = hot;
    if (!hot && (this.friend -= dt) <= 0) this.friend = g.gangs.hunt(36) ? 1e6 : 2;
    return null;
  }

  private fail(why: string) {
    this.why = why;
    return 'failed' as const;
  }

  end() {
    this.game.gangs.job = false;
    this.game.gangs.dismiss();
  }
}
