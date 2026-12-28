import * as THREE from 'three/webgpu';
import { Fn, If, abs, clamp, dot, float, floor, fract, length, max, mix, mx_noise_float, positionLocal, renderOutput, sin, smoothstep, step, texture, uniform, uv, vec2, vec3, vec4 } from 'three/tsl';
import type { Circuit } from '../../circuit/Circuit';
import type { Game } from '../../game/Game';
import { Distant } from '../../cars/distant';
import { tyreless } from '../../cars/raceTyres';
import { ownLamp } from './Air';
import { own } from './kinds';

/** The picture's height by the quality setting, and in how many frames it is drawn once. */
const LOOK = { low: [64, 2], medium: [84, 2], high: [112, 2], ultra: [144, 1] } as const;
/**
 * How much of the world it shows from side to side, degrees. ui's frame is 290 px wide where the main view gives a
 * degree about 11.6 px: 56° make 5.2 px a degree, so things look 0.45 times as big as they would directly. That is
 * what a race mirror of 1.3 m radius does at 0.8 m from the eye: 1 / (1 + 2 · 0.8 / 1.3) = 0.45.
 */
const WIDE = 56;
/** Drawn a little beyond its edges, for the frames in which the last picture is only shifted. */
const OVER = 1.05;
/** In the way, or too small to be seen in it: rain round the camera, blades of grass, the pit crews, flags. */
const SMALL = ['rain', 'circuit blades', 'pit-crews', 'circuit-flags', 'gunfire'];

/* eslint-disable @typescript-eslint/no-explicit-any */

/**
 * The rear-view mirror of a race: a real look back from the driver's place over the car's own tail, the other
 * way round as in glass. Drawn small before the big picture, with the same shaders and the same light; then
 * laid over the finished frame where ui has its frame, or shown by the glass in the cabin.
 */
export class RaceMirror {
  /** Shown at all (off: nothing of it is drawn). */
  on = true;
  /** The car it is in: the player's, unless it is told another. */
  subject: THREE.Object3D | null = null;
  /** ms the last picture took on the processor (for tests). */
  ms = 0;

  readonly camera = new THREE.PerspectiveCamera(16, 3.9, 2.5, 900);
  private target: THREE.RenderTarget | null = null;
  private look = '';
  private tick = 0;
  private drawn = false;
  private rect = new THREE.Vector4();
  private old = new THREE.Vector4();
  private pic = texture(new THREE.Texture()) as any;
  private quad: THREE.RenderPipeline | null = null;
  private inside: THREE.Material | null = null;
  private hidden: THREE.Object3D[] = [];
  private small: THREE.Object3D[] | null = null;
  private tags: THREE.Object3D[] = [];
  private turn = new THREE.Quaternion();
  private was = new THREE.Quaternion();
  private q = new THREE.Quaternion();
  private e = new THREE.Euler();
  private v = new THREE.Vector3();
  private last = new THREE.Vector3();
  private speed = 0;
  private t = 0;
  private calm = typeof matchMedia !== 'undefined' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  private u = {
    /** How far the car has turned since the picture was drawn, in the picture's own measure. */
    shift: uniform(new THREE.Vector2()),
    aspect: uniform(3.9),
    /** Texel size, for the glare round lamps. */
    px: uniform(new THREE.Vector2(0.002, 0.007)),
    wet: uniform(0),
    /** How far the drops have run (the faster the car, the faster they go). */
    run: uniform(0),
    dirt: uniform(0),
    crack: uniform(0),
    centre: uniform(new THREE.Vector3()),
    size: uniform(new THREE.Vector2(0.2, 0.05)),
  };

  constructor(private game: Game, private circuit: Circuit) {
    game.post.overlay = this.lay;
  }

  get texture(): THREE.Texture | null {
    return this.target?.texture ?? null;
  }

  /** Whether the screen's own frame is needed: not where the cabin has a glass that shows it. */
  get framed() {
    return !(this.game.rig.inside && this.game.car.cabin.glass);
  }

  /** Where on the screen it goes, in CSS pixels from the top left corner. */
  place(x: number, y: number, w: number, h: number) {
    this.rect.set(x, y, w, h);
  }

  /** Once a frame, with the cars and the camera in place and before the picture is drawn. */
  render(dt = 0) {
    const g = this.game, cabin = g.car.cabin, framed = this.framed;
    const show = this.on && (!framed || (this.rect.z > 8 && this.rect.w > 4));
    cabin.reflect(show && !framed ? (this.inside ??= this.cabinGlass()) : null);
    if (!show) return void (this.drawn = false);
    const t0 = performance.now(), car = this.subject ?? g.car.root, u = this.u;
    if (dt > 0) {
      this.t += dt;
      const v = Math.min(120, this.last.distanceTo(car.position) / dt);
      this.speed += (v - this.speed) * Math.min(1, dt * 5);
      u.run.value = (u.run.value + dt * (0.03 + this.speed * 0.012)) % 1000;
      u.wet.value += (Math.min(1, g.env.rain * 1.3) - u.wet.value) * Math.min(1, dt * 0.8);
      u.dirt.value += (own.dirt - u.dirt.value) * Math.min(1, dt * 2);
      u.crack.value = own.hurt > 0.7 ? 1 : 0;
    }
    this.last.copy(car.position);
    // The glass trembles with the engine, the speed and the kerbs: a blur of a fraction of a degree.
    const k = this.calm ? 0 : 0.0004 + Math.min(1, this.speed / 80) * 0.0009 + Math.min(0.6, g.rig.shake) * 0.004;
    this.e.set(-0.035 + Math.sin(this.t * 71) * k, Math.sin(this.t * 53 + 1) * k * 0.6, Math.sin(this.t * 37) * k * 0.5);
    this.turn.copy(car.quaternion).multiply(this.q.setFromEuler(this.e));
    // A machine that is behind gets it every other frame and smaller, never less often than that.
    const each = g.post.trim > 0 ? 2 : LOOK[g.settings.quality][1];
    if (!this.drawn || ++this.tick % each === 0) this.draw(car);
    // Where the middle of the glass looks now, in the picture there is.
    const d = this.v.set(0, 0, -1).applyQuaternion(this.turn).applyQuaternion(this.q.copy(this.was).invert()), tan = Math.tan((this.camera.fov * Math.PI) / 360);
    u.shift.value.set(d.x / -d.z / (tan * this.camera.aspect), -(d.y / -d.z) / tan);
    this.ms = performance.now() - t0;
  }

  /** Everything it needs, made while the race is still loading. */
  async warm() {
    const { rect, game } = this, z = rect.z;
    if (!z) rect.set(0, 0, 290, 74);
    this.turn.copy(game.car.root.quaternion);
    await game.post.warmDraw(() => {
      this.draw(this.subject ?? game.car.root, true);
      this.lay();
    });
    if (!z) rect.set(0, 0, 0, 0);
    // The cabin's glass, for when the player climbs in.
    const cabin = game.car.cabin, was = cabin.root.visible;
    if (cabin.glass) {
      cabin.reflect((this.inside ??= this.cabinGlass()));
      await game.post.compile(() => {
        cabin.root.visible = true;
        return () => (cabin.root.visible = was);
      }, cabin.root);
      cabin.reflect(null);
    }
    this.drawn = false;
  }

  private draw(car: THREE.Object3D, all = false) {
    const g = this.game, r = g.r.renderer, post = g.post, cam = this.camera, glass = this.framed ? null : g.car.cabin.glass;
    const aspect = Math.round((glass ? glass.w / glass.h : this.rect.z / this.rect.w) * 20) / 20, h = Math.round(LOOK[g.settings.quality][0] * (post.trim ? 0.75 : 1)), key = `${post.alike}|${h}|${aspect}`;
    if (key !== this.look) {
      this.look = key;
      this.target?.dispose();
      this.target = post.picture(Math.round(h * aspect), h);
      this.pic.value = this.target.texture;
      this.u.px.value.set(1 / this.target.width, 1 / this.target.height);
      this.u.aspect.value = aspect;
      cam.fov = (2 * Math.atan((Math.tan((WIDE * Math.PI) / 360) * OVER) / aspect) * 180) / Math.PI;
      cam.aspect = aspect;
    }
    // From the driver's head, a little under the roof. What is nearer than the foot of the rear window is cut away (seats, roof,
    // pillars): the car's own boot lid or wing is left standing in the picture, as one sees it.
    // Where nothing of the tail would show, the whole body is out of the way, and a car alongside is seen whole.
    const def = car.userData.def ?? g.car.car?.root.userData.def, built = this.subject ? null : g.car.car, half = (def?.length ?? 4.4) / 2, floorY = built?.groundY ?? -0.45;
    const bike = def?.style === 'bike' || def?.style === 'auto', f1 = def?.id === 'f1', tall = def?.height ?? 1.4, z = f1 || bike ? 0 : (built?.headPos[0]?.z ?? 0), deck = def?.shape?.rwRear ?? 0;
    const y = floorY + (f1 ? 1.27 : bike ? tall * 0.95 : tall - 0.14), lid = deck > 0.35 && deck < 0.8 && !bike, near = f1 ? 1.7 : lid ? z + half + 0.03 - deck : 0.7;
    if (cam.near !== near) cam.near = near;
    cam.updateProjectionMatrix();
    // (A camera looks along its own −z: with the car's own turn it looks out of the back window.)
    cam.quaternion.copy(this.turn);
    cam.position.set(0, y, z).applyQuaternion(car.quaternion).add(car.position);
    cam.updateMatrixWorld(true);
    this.was.copy(this.turn);

    const hide = this.hidden;
    if (!this.small) this.find();
    hide.length = 0;
    for (const o of this.small!) if (o.visible) hide.push(o);
    for (const o of this.tags) if (o.visible) hide.push(o);
    if (g.car.cabin.root.visible) hide.push(g.car.cabin.root);
    // (Only the body: hiding the car's headlamps with it would change the scene's lights, and have every shader made again.)
    const body = built?.root ?? null;
    if (!lid && !f1 && body?.visible) {
      hide.push(body);
      tyreless.value = own.slot;
    }
    for (const o of hide) o.visible = false;
    Distant.lend(cam.position);
    const sun = g.env.sun.shadow, auto = sun.autoUpdate, was = r.getRenderTarget(), clear = r.autoClear;
    // The sun's shadows are the big picture's, from the frame before.
    sun.autoUpdate = false;
    g.scene.matrixWorldAutoUpdate = true;
    r.setRenderTarget(this.target);
    r.render(g.scene, cam);
    const air = post.air;
    if (air?.plain && (all || air.live())) {
      ownLamp.value.x = own.slot * 2;
      air.mirrored?.();
      r.autoClear = false;
      r.render(air.plain, cam);
      r.autoClear = clear;
    }
    tyreless.value = -1;
    r.setRenderTarget(was);
    sun.autoUpdate = auto;
    // (Everything is in its place now: the big picture need not walk through the whole world for that again.)
    g.scene.matrixWorldAutoUpdate = false;
    for (const o of hide) o.visible = true;
    Distant.lend(null);
    this.drawn = true;
  }

  private find() {
    const out: THREE.Object3D[] = (this.small = []);
    const seek = (o: THREE.Object3D) => void (SMALL.includes(o.name) && out.push(o));
    this.game.scene.children.forEach(seek);
    this.circuit.root.traverse(seek);
    // (Names over the cars would be mirror writing.)
    this.tags = this.game.scene.getObjectByName('rivals')?.children.filter((o) => (o as THREE.Sprite).isSprite || o.name === 'tag') ?? [];
  }

  /** The light in the glass at `s` (−1..1 across, left to right, and down): the picture, bent a little, with lamps that dazzle. */
  private seen(s: any, off: any): any {
    const u = this.u, pic = this.pic;
    // Convex: things are squeezed together towards the ends.
    const x = s.x.mul(s.x.mul(s.x).mul(0.1).add(0.9)), at = vec2(x.negate(), s.y).div(OVER).add(u.shift).mul(0.5).add(0.5).add(off).toVar();
    const c = pic.sample(at).rgb.toVar(), glare = vec3(0).toVar();
    for (const [a, b, w] of [[2.5, 0, 0.2], [-2.5, 0, 0.2], [0, 2.5, 0.2], [0, -2.5, 0.2], [7, 1, 0.09], [-7, -1, 0.09], [15, 0, 0.05], [-15, 0, 0.05]]) glare.addAssign(max(pic.sample(at.add(vec2(u.px as any).mul(vec2(a, b)))).rgb.sub(1.1), 0).min(6).mul(w));
    return c.add(glare);
  }

  /** On to the finished frame. */
  private lay = () => {
    this.game.scene.matrixWorldAutoUpdate = true;
    if (!this.on || !this.drawn || !this.framed) return;
    const r = this.game.r.renderer, q = this.rect;
    if (!this.quad) {
      this.quad = new THREE.RenderPipeline(r);
      this.quad.outputColorTransform = false;
      this.quad.outputNode = this.pane();
    }
    const clear = r.autoClear;
    r.autoClear = false;
    r.getViewport(this.old);
    r.setViewport(q.x, q.y, q.z, q.w);
    this.quad.render();
    r.setViewport(this.old);
    r.autoClear = clear;
  };

  /** The outside glass: rain on it, dust, a crack, a thin dark rim. */
  private pane() {
    const u = this.u as any, h21 = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
    const draw: any = Fn(() => {
      const p: any = uv(), s = p.mul(2).sub(1).toVar(), g = vec2(p.x.mul(u.aspect), p.y).toVar(), off = vec2(0).toVar(), shine = float(0).toVar();
      If(u.wet.greaterThan(0.02), () => {
        for (const [size, seed, runs] of [[2.7, 3, 0], [4.6, 31, 0], [3.4, 57, 1]] as const) {
          // Beads that sit still, and some that are driven down the glass and leave a trail.
          const q = g.mul(vec2(size, runs ? size * 0.45 : size)).toVar(), col = floor(q.x);
          if (runs) q.y.subAssign(u.run.mul(h21(vec2(col, seed)).add(0.5)));
          const cell = floor(q), h = h21(cell.add(seed)), h2 = h21(cell.add(seed + 7.7)), f = fract(q).sub(0.5).sub(vec2(h2.sub(0.5), h.sub(0.5)).mul(0.5)).toVar();
          const rad = h2.mul(0.13).add(0.09), d = length(f), there = step(h, u.wet.mul(runs ? 0.3 : 0.42)), m = smoothstep(rad, rad.mul(0.6), d).mul(there).toVar();
          if (runs) m.assign(max(m, smoothstep(0.07, 0.02, abs(f.x)).mul(smoothstep(0, -0.45, f.y)).mul(0.35).mul(there)));
          off.addAssign(f.div(rad).mul(m).mul(vec2(0.05, 0.16)));
          shine.addAssign(m.mul(smoothstep(0.5, 0.15, length(f.div(rad).add(vec2(0.25, 0.4))))).mul(0.12));
        }
      });
      If(u.crack.greaterThan(0.5), () => {
        const c = g.sub(vec2(u.aspect.mul(0.76), 0.42)).toVar(), jag = (mx_noise_float(vec3(g.mul(7), 2)) as any).mul(0.035);
        for (const [a, len] of [[0.35, 0.9], [1.5, 0.5], [2.6, 1.6], [3.7, 0.7], [4.4, 0.6], [5.6, 0.8]]) {
          const along = c.x.mul(Math.cos(a)).add(c.y.mul(Math.sin(a))), across = c.x.mul(-Math.sin(a)).add(c.y.mul(Math.cos(a))).add(jag);
          const line = smoothstep(0.016, 0.004, abs(across)).mul(step(0, along)).mul(smoothstep(len, len * 0.6, along));
          shine.addAssign(line.mul(0.22));
          off.addAssign(vec2(0.004, 0.01).mul(smoothstep(0, 0.02, across)).mul(step(0, along)).mul(step(along, len)));
        }
      });
      const c = this.game.post.graded(renderOutput(vec4(this.seen(s, off), 1)).rgb).toVar();
      // Dust from the gravel, thicker towards the edges.
      const film = (mx_noise_float(vec3(g.mul(3), 5)) as any).mul(0.25).add(0.55).add(length(s).mul(0.25)).mul(u.dirt).mul(0.42);
      c.assign(mix(c, vec3(0.52, 0.46, 0.37).mul(dot(c, vec3(0.33)).add(0.12)), clamp(film, 0, 0.6)));
      // Coated glass takes a little of the light, the cold end least.
      c.assign(c.mul(vec3(0.9, 0.925, 0.945)).add(shine));
      const edge = max(abs(s.x).sub(1).mul(u.aspect), abs(s.y).sub(1)).negate();
      return vec4(c.mul(smoothstep(0, 0.1, edge).mul(0.75).add(0.25)), 1);
    })();
    return draw;
  }

  /** What the cabin's own mirror shows (in the scene's light: toned with everything else). */
  private cabinGlass() {
    const m = new THREE.MeshBasicNodeMaterial({ fog: false }), u = this.u as any, glass = this.game.car.cabin.glass!;
    u.centre.value.copy(glass.p);
    u.size.value.set(glass.w, glass.h);
    // (Seen from the seat its left end is the car's left, +x.)
    const d: any = (positionLocal as any).sub(u.centre).div(vec3(u.size, 1)), s = vec2(d.x.mul(-2), d.y.mul(-2));
    m.colorNode = Fn(() => vec4(this.seen(s, vec2(0)).mul(vec3(0.86, 0.885, 0.9)).mul(smoothstep(1, 0.9, max(abs(s.x), abs(s.y))).mul(0.6).add(0.4)), 1))() as any;
    return m;
  }

  dispose() {
    this.on = false;
    this.game.scene.matrixWorldAutoUpdate = true;
    own.hurt = own.dirt = 0;
    own.slot = -1;
    this.game.car.cabin.reflect(null);
    if (this.game.post.overlay === this.lay) this.game.post.overlay = null;
    this.inside?.dispose();
    this.target?.dispose();
    this.target = this.inside = null;
    this.quad?.dispose();
    this.quad = null;
  }
}
