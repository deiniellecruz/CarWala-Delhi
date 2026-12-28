import type * as THREE from 'three/webgpu';
import type { BuiltCar } from '../../cars/CarModel';
import type { Damage } from '../types';

/** What shows on the glass of the player's own mirror: damage at the back 0..1, dust from the gravel 0..1; and his car's place among the ten. */
export const own = { hurt: 0, dirt: 0, slot: -1 };

/** What the effects need of a car's drawing. With `car`, its own body bends and loses parts; without, only what flies about is drawn. */
export interface FxView {
  root: THREE.Object3D;
  wheels: THREE.Object3D[];
  car?: BuiltCar;
}

/** race/link's CarFrame, as far as the effects read it. */
export interface FxFrame {
  x: number; y: number; z: number; qx: number; qy: number; qz: number; qw: number;
  vx: number; vy: number; vz: number;
  steer: number; throttle: number; brake: number; rpm: number;
  lost: number;
  /** 1 fire, 2 smoke, 4 brakes locked, 8 sparks, 16 pit limiter, 32 rain light. */
  fx: number;
  /** Index in TYRES. */
  tyre: number;
  /** More, where it is known (the player's own car, bots on this machine); worked out from the rest otherwise. */
  damage?: Damage;
  /** Wheels the pit crew has off just now, a bit each, FL FR RL RR. */
  crewed?: number;
  /** Tyre wear 0..1 and surface °C, FL FR RL RR. */
  wear?: ArrayLike<number>;
  /** How fast the wheels really turn, rad/s (locked: 0); by the road speed otherwise. */
  omega?: ArrayLike<number>;
  heat?: ArrayLike<number>;
}
