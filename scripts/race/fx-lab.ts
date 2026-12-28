/**
 * A stage for looking at race effects (dev server only, nothing of the game imports it): cars with given
 * CarFrame values on the real lap, a camera where one wants it. From the page's console or a test script:
 * `const lab = await (await import('/scripts/race/fx-lab.ts')).start(['f1', 'dzire'], { s: 300 })`.
 */
import * as THREE from 'three/webgpu';
import type { Game } from '../../src/game/Game';
import { leaveCity, type Venue } from '../../src/game/Venue';
import { Track } from '../../src/circuit/Track';
import { VisualCar } from '../../src/net/VisualCar';
import { applyWetNodes } from '../../src/env/Wet';
import { loadCar } from '../../src/cars/baked';
import { RaceFx, type FxFrame } from '../../src/race/fx';
import { RaceMirror } from '../../src/race/fx/Mirror';
import type { TrackWeather } from '../../src/race/types';

export interface LabCar extends FxFrame { s: number; d: number; v: number; yaw: number; view: VisualCar; id: number; hold?: boolean }

const PAINT = [0xc01818, 0x1a4fc0, 0xe8e8ea, 0x14140f, 0xf0a010, 0x0f7a45, 0x9aa0a8, 0x6a1a8a, 0xe85a10, 0x20a0b0];

export async function start(ids: string[], o: { s?: number; gap?: number; v?: number } = {}) {
  const game = (window as unknown as { carwala: { game: Game } }).carwala.game;
  const track = Track.parse(await (await fetch('/circuits/buddh.json')).json());
  // (The title's own shaders first, as a race does.)
  await game.warming.catch(() => {});
  await Promise.all(ids.map((i) => loadCar(i).catch(() => null)));
  const s0 = o.s ?? 300, w: TrackWeather = { rain: 0, water: 0, line: 0, airTemp: 30, trackTemp: 42, cloud: 0.2, wind: 3 };
  const cars: LabCar[] = [], root = new THREE.Group();
  const at = track.at(s0), eye = new THREE.Vector3(at.x + 8, at.y + 3, at.z), look = new THREE.Vector3(at.x, at.y, at.z);
  const lab = {
    game, track, w, cars, fx: null as unknown as RaceFx, hours: 16, on: true, ms: 0, frames: 0,
    /** Runs before each frame: scripts move things here. */
    tick: null as ((dt: number, t: number) => void) | null,
    /** Camera on car `i`, `back` m behind it, `up` over the road, `side` to its left, looking `ahead` m past it. */
    chase: null as { i: number; back: number; up: number; side: number; ahead: number } | null,
    eye, look, t: 0, rate: 1,
    /** The race's mirror, once `glass()` was called: in car 0, laid at the top of the screen. */
    mirror: null as RaceMirror | null,
    async glass(w = 290, h = 74) {
      const m = new RaceMirror(game, { track, root } as never);
      m.subject = cars[0].view.root;
      m.place((innerWidth - w) / 2, 12, w, h);
      await m.warm();
      lab.mirror = m;
    },
    v3: (x: number, y: number, z: number) => new THREE.Vector3(x, y, z),
  };
  const venue: Venue = {
    focus: new THREE.Vector3().copy(look), takers: [], unreflected: [root],
    drive() {}, step() {}, struck() {}, reset() {}, refit() {},
    frame(real) {
      const dt = real * lab.rate;
      lab.t += dt;
      lab.tick?.(dt, lab.t);
      for (const c of cars) {
        if (!c.hold) {
          c.s = track.wrap(c.s + c.v * dt);
          const p = track.at(c.s);
          c.x = p.x + p.dz * c.d;
          c.z = p.z - p.dx * c.d;
          c.yaw = Math.atan2(p.dx, p.dz) + (c.steer || 0) * 0;
          c.vx = p.dx * c.v;
          c.vz = p.dz * c.v;
          c.y = track.height(c.x, c.z, c.s) - c.view.car.groundY;
          q.setFromEuler(e.set(-Math.atan(p.slope), c.yaw + ((c as { slew?: number }).slew ?? 0), 0, 'YXZ'));
          c.qx = q.x; c.qy = q.y; c.qz = q.z; c.qw = q.w;
        }
        c.view.root.position.set(c.x, c.y, c.z);
        c.view.root.quaternion.set(c.qx, c.qy, c.qz, c.qw);
        c.view.update(dt, c.fx & 4 ? 0 : c.v, game.env.lampsOn, game.camera.position);
        if (lab.on) lab.fx.car(c.id, { root: c.view.root, wheels: c.view.car.spinners, car: c.view.car }, c, w);
      }
      const k = lab.chase;
      if (k) {
        const c = cars[k.i], sy = Math.sin(c.yaw), cy = Math.cos(c.yaw), g = c.y + c.view.car.groundY;
        eye.set(c.x - sy * k.back + cy * k.side, g + k.up, c.z - cy * k.back - sy * k.side);
        look.set(c.x + sy * k.ahead, g + 0.7, c.z + cy * k.ahead);
      }
      venue.focus.copy(cars[0]?.view.root.position ?? look);
      game.env.follow(w);
      game.env.state.hours = lab.hours;
    },
    draw(real: number) {
      lab.mirror?.render(real);
    },
    late(real: number) {
      const t0 = performance.now();
      if (lab.on) lab.fx.update(real * lab.rate, game.camera, w);
      lab.ms += performance.now() - t0;
      lab.frames++;
    },
    camera() {
      game.camera.position.copy(eye);
      game.camera.lookAt(look);
      if (game.camera.fov !== 55) (game.camera.fov = 55), game.camera.updateProjectionMatrix();
      return true;
    },
  };
  const q = new THREE.Quaternion(), e = new THREE.Euler();
  leaveCity(game, venue, at.x, at.z);
  game.scene.add(root);
  game.car.root.visible = false;
  document.body.classList.add('lab');
  const st = document.createElement('style');
  st.textContent = 'body.lab > *:not(canvas):not(script) { display: none !important }';
  document.head.append(st);
  road(track, s0, root);
  ids.forEach((id, i) => {
    const view = new VisualCar(id, PAINT[i % 10]);
    root.add(view.root);
    cars.push({ s: s0 - i * (o.gap ?? 14), d: i % 2 ? 2 : -2, v: o.v ?? 0, yaw: 0, view, id: i + 1, x: 0, y: 0, z: 0, qx: 0, qy: 0, qz: 0, qw: 1, vx: 0, vy: 0, vz: 0, steer: 0, throttle: 0, brake: 0, rpm: 0, wheels: 0, lost: 0, fx: 0, tyre: i % 3 });
  });
  lab.fx = new RaceFx(game, { track });
  (window as unknown as { lab: unknown }).lab = lab;
  await new Promise((r) => setTimeout(r, 300));
  await lab.fx.warm();
  return lab;
}

/** The lap as a plain strip: road, painted edges, grass and gravel in flat colours. */
function road(track: Track, s0: number, root: THREE.Group) {
  const pos: number[] = [], col: number[] = [], idx: number[] = [], D = [-60, -30, -14, -8.2, -8, 0, 8, 8.2, 14, 30, 60], n = 700;
  const c = (d: number, s: number) => {
    const on = track.ground(track.wrap(s), d);
    return on === 'grass' ? [0.075, 0.1, 0.035] : on === 'gravel' ? [0.4, 0.35, 0.27] : on === 'kerb' ? (Math.floor(s / 2) % 2 ? [0.6, 0.05, 0.04] : [0.7, 0.7, 0.7]) : on === 'runoff' ? [0.09, 0.09, 0.095] : [0.055, 0.055, 0.058];
  };
  for (let i = 0; i <= n; i++) {
    const s = s0 - 300 + i * 2, p = track.at(track.wrap(s));
    for (const d of D) {
      const x = p.x + p.dz * d, z = p.z - p.dx * d;
      pos.push(x, track.height(x, z, track.wrap(s)), z);
      col.push(...c(d, s));
    }
  }
  const k = D.length;
  for (let i = 0; i < n; i++) for (let j = 0; j < k - 1; j++) idx.push(i * k + j, i * k + j + k, i * k + j + 1, i * k + j + 1, i * k + j + k, i * k + j + k + 1);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(col, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  const m = new THREE.MeshStandardNodeMaterial({ vertexColors: true, roughness: 0.92, side: THREE.DoubleSide });
  applyWetNodes(m as never);
  const mesh = new THREE.Mesh(g, m);
  mesh.receiveShadow = true;
  root.add(mesh);
}
