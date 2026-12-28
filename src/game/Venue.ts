import type * as THREE from 'three/webgpu';
import type { HitMeter, HitTaker } from '../city/contacts';
import type { CarDef } from '../cars/catalog';
import type { OwnedCar } from '../cars/upgrades';
import type { WeatherKind } from '../env/Environment';
import { S } from '../sim/SimBridge';
import type { Game } from './Game';

/**
 * Somewhere else than the city: the racing circuit. While `game.venue` is set the frame loop runs the
 * player's car, sky, camera and picture as ever, and hands the rest to the venue; nothing of the city is
 * updated or drawn.
 */
export interface Venue {
  /** What sky, rain and shadows are centred on (the car being watched). */
  readonly focus: THREE.Vector3;
  /** Cars the player can run into. */
  readonly takers: HitTaker[];
  /** Left out of the car's reflections: too much to draw a second time. */
  readonly unreflected: THREE.Object3D[];
  /** Once a frame, before the physics: gives the car its throttle, brakes and steering. */
  drive(dt: number): void;
  /** Before every physics step. */
  step(): void;
  /** The game goes on here behind the pause menu (others are racing, or the race isn't on). */
  readonly live: boolean;
  /** Once a frame, with the car placed: everything that moves. `alpha`: how far between the last two physics steps the picture is. */
  frame(dt: number, alpha: number): void;
  /** Whether it has set the camera itself this frame. */
  camera(dt: number): boolean;
  /** After the camera, before the sky: what is drawn facing it. */
  late(dt: number): void;
  /** Right before the picture is drawn, sky and light set: pictures of its own (a mirror). */
  draw(dt: number): void;
  /** The mirror key. */
  mirrorKey(): void;
  /** The car took a blow of `dv` m/s in the physics steps since the last frame. */
  struck(dv: number, hits: HitMeter): void;
  /** The reset key. */
  reset(): void;
  /** The handling setting changed. */
  refit(): void;
}

/** The car in the physics and on the screen when it isn't the player's own: a race car. Nothing about it is saved. */
export interface Guest {
  def: CarDef;
  owned: OwnedCar;
}

/** What the player left behind in the city, to be put back. (Never saved: closed mid-race, the save is as if the race had not been.) */
interface Left {
  x: number;
  y: number;
  z: number;
  yaw: number;
  hours: number;
  weather: WeatherKind;
  timeScale: number;
  shown: THREE.Object3D[];
  clear: Game['rig']['clear'];
  overhang: Game['rig']['overhang'];
  soak: number;
  bite: number;
}

let left: Left | null = null;

/** Sent somewhere in the city while away from it (a trip that was still loading): that is where one comes back to. */
export function comeBackTo(x: number, y: number, z: number, yaw: number) {
  if (left) Object.assign(left, { x, y, z, yaw });
}

/**
 * From the city to a venue at (x, z). The city's streets, traffic and people leave memory and the physics;
 * what costs nothing to keep (the road graph, the map picture) stays, so coming back takes a moment only.
 */
export function leaveCity(game: Game, venue: Venue, x: number, z: number) {
  const s = game.sim.curr;
  for (const f of game.hooks.leave) f();
  // (The page may be closed over there: the hour of the city is kept now.)
  void game.save.flush();
  left = {
    x: s[S.pos], y: s[S.pos + 1], z: s[S.pos + 2], yaw: game.carYaw, hours: game.env.state.hours, weather: game.env.state.weather, timeScale: game.env.state.timeScale,
    shown: [], clear: game.rig.clear, overhang: game.rig.overhang, soak: game.soak, bite: game.bite,
  };
  game.setWaypoint(null);
  if (game.minimap.bigOpen) game.minimap.toggleBig();
  game.traffic.clear();
  game.crowd.clear();
  game.gangs.clear();
  // (Far from every street: they are all let go.)
  game.world.update(x, z, 0);
  game.city.setAmbience(0, 0, 0);
  game.audio.setRumble(0);
  game.audio.setNitro(false);
  game.minimap.trains = [];
  const keep = new Set<THREE.Object3D>(game.everywhere);
  for (const o of game.scene.children) {
    if (!o.visible || keep.has(o)) continue;
    o.visible = false;
    left.shown.push(o);
  }
  game.rig.clear = game.rig.overhang = null;
  game.rig.floor = -99;
  game.soak = 0;
  game.bite = 1;
  game.car.sink = game.car.dip = game.car.list = 0;
  game.nitro.active = false;
  game.timeRate = 1;
  game.skid.clear();
  game.venue = venue;
  document.body.classList.add('at-circuit');
}

/** Back to the street the player came from, in their own car, at the hour and in the weather it was. */
export async function backToCity(game: Game) {
  const l = left;
  if (!l) return;
  left = null;
  game.guest = null;
  game.holdCar = false;
  game.timeRate = 1;
  Object.assign(game.env.state, { hours: l.hours, timeScale: l.timeScale });
  game.env.setWeather(l.weather, true);
  game.rig.clear = l.clear;
  game.rig.overhang = l.overhang;
  game.soak = l.soak;
  game.bite = l.bite;
  game.skid.clear();
  for (const o of l.shown) o.visible = true;
  game.venue = null;
  game.world.applyGround();
  game.applySettings();
  game.applyCurrentCar();
  document.body.classList.remove('at-circuit');
  // (Its height is that of the body; a hand's breadth up, it settles at once.)
  await game.teleport(l.x, l.y + 0.15, l.z, l.yaw);
}
