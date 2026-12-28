import * as THREE from 'three/webgpu';
import type { Game } from '../game/Game';
import { kindsIn, wake } from '../render/wake';
import { Ranged, type Picker } from '../render/ranged';
import type { TrackWeather } from '../race/types';
import { addPiece } from './colliders';
import { pacer } from './pace';
import { NearGrass } from './surfaceGrass';
import { circuitLooks, trackU, type Looks } from './surfaceLook';
import { SECTION, sectionsOf, type Mesh } from './surfaceMesh';
import type { FromWorker, Shapes } from './surface.worker';
import { Track } from './Track';
import { upload } from './upload';
import type { Scenery } from './scenery/index';
import { lineMap, lineU } from '../env/Wet';

/** How far the parts are drawn, m. */
const SEE = { paved: 1500, soft: 1100, kerbs: 650, barrier: 900, fence: 700 } as const;

/** The racing circuit: its ground, barriers and scenery, and its colliders in the physics. Nothing of it exists before a race is opened. */
export class Circuit {
  readonly root = new THREE.Group();
  scenery: Scenery | null = null;
  private readonly statics: number[] = [];
  private looks!: Looks;
  private readonly geos: THREE.BufferGeometry[] = [];
  /** Middle and half length of every section along the lap. */
  private readonly spheres: THREE.Sphere[] = [];
  private blades: NearGrass | null = null;
  private closed = false;
  private mapped = false;

  private constructor(readonly game: Game, readonly track: Track) {
    this.root.name = 'circuit';
    // (Shown by whoever takes the player there.)
    this.root.visible = false;
  }

  /** Loads and builds it in the background, a slice at a time: the city may go on meanwhile. `step` hears how far it is, 0..1. */
  static async open(game: Game, step: (k: number) => void = () => {}): Promise<Circuit> {
    const rest = pacer(), url = new URL('/circuits/buddh.json', location.href).href;
    // (Two workers from the start: by the time the ground is drawn the stands' pictures are there as well.)
    const loaded = Track.load(url), stands = import('./scenery/index'), pictures = import('./scenery/pictures').then((m) => m.bringPictures(rest));
    pictures.catch(() => {});
    stands.catch(() => {});
    const track = await loaded, c = new Circuit(game, track);
    step(0.1);
    const worker = new Worker(new URL('./surface.worker.ts', import.meta.url), { type: 'module' });
    // The stands go up while the worker is at the ground.
    const built = (async () => {
      try {
        const { buildScenery } = await stands;
        c.scenery = await buildScenery({ track, root: c.root, renderer: game.r.renderer, ground: (x, z) => track.height(x, z), pictures, rest });
      } catch (e) {
        // A race is still a race without its stands.
        console.error('circuit scenery', e);
      }
    })();
    try {
      const got = <K extends 'pictures' | 'shapes' | 'solids'>(k: K) => new Promise<Extract<FromWorker, Record<K, unknown>>[K]>((ok, no) => {
        worker.addEventListener('message', (e: MessageEvent<FromWorker>) => k in e.data && ok((e.data as Extract<FromWorker, Record<K, unknown>>)[k] as never));
        worker.addEventListener('error', (e) => no(new Error(e.message || 'circuit worker')));
      });
      const pictures = got('pictures'), shapes = got('shapes'), solids = got('solids');
      for (const p of [shapes, solids]) p.catch(() => {});
      worker.postMessage(url);
      c.looks = circuitLooks(game.r.renderer, await pictures, track);
      await rest();
      await upload(game.r.renderer, c.looks.textures, rest);
      const drawn = await shapes;
      await rest();
      c.draw(drawn);
      await rest();
      c.dryLine();
      await rest();
      c.mapped = true;
      step(0.4);
      const list = await solids;
      // (A few milliseconds of them, then a frame for whatever else is on.)
      for (let i = 0; i < list.length; i++) {
        c.statics.push(addPiece(game.sim, list[i]));
        if (i % 64 === 0) step(0.4 + (0.2 * i) / list.length);
        await rest();
      }
    } catch (e) {
      await built;
      c.close();
      throw e;
    } finally {
      worker.terminate();
    }
    await built;
    game.scene.add(c.root);
    step(0.7);
    await c.warm();
    step(1);
    return c;
  }

  /**
   * Its shaders, while the city is still what one sees. Left to the first frame at the circuit they stopped the picture
   * for two seconds on WebGL2.
   */
  private async warm() {
    const { post } = this.game, box = this.track.pit.box(4), eye = new THREE.PerspectiveCamera(60, 1.6, 0.1, 2000);
    // (From above the pits, so that the crews are at their places; and a piece of the ground of each kind.)
    eye.position.set(box.x, box.y + 40, box.z + 40);
    eye.lookAt(box.x, box.y, box.z);
    eye.updateMatrixWorld();
    this.update(0.02, eye, { rain: 0, water: 0, line: 0, airTemp: 30, trackTemp: 35, cloud: 0.2, wind: 2 });
    this.warming = true;
    try {
      const kinds = kindsIn([this.root]), list = new THREE.Object3D();
      // (Three at a time: the page has to wait for the driver at the end of each, and for all of them together it is half a second.)
      for (let i = 0; i < kinds.length; i += 3) {
        const some = kinds.slice(i, i + 3);
        // (Gathered for the compiler alone: they stay where they are.)
        list.children = some;
        await post.compile(() => wake(some), list);
        // Drawn once as well, in a frame that a proper one replaces before anyone sees it: for the shadows, which the
        // compiler leaves out, and because the driver does the last of its work only when a shader is first used.
        const sleep = wake(some), drawn = post.warmDraw(() => {
          this.reflect(some, eye.position);
          post.render();
        });
        sleep();
        post.render();
        await drawn;
        await new Promise((r) => setTimeout(r));
      }
      list.children = [];
    } finally {
      this.warming = false;
      lineU.on.value = 0;
    }
  }
  private warming = false;

  /**
   * Draws these, and nothing else, as the car's paint mirrors them: other shaders than the picture's, which would
   * otherwise be made when the car first stands beside one.
   */
  reflect(some: THREE.Object3D[], at: THREE.Vector3) {
    const { reflections, env, scene } = this.game, above = new Set<THREE.Object3D>(), others: THREE.Object3D[] = [];
    for (const s of some) for (let p = s.parent; p; p = p.parent) above.add(p);
    // (Lights stay: one less, and every shader is another.)
    const lit = (o: THREE.Object3D): boolean => (o as THREE.Light).isLight || o.children.some(lit);
    const sort = (o: THREE.Object3D) => {
      for (const c of o.children) {
        if (some.includes(c)) continue;
        if (above.has(c)) sort(c);
        else if (!lit(c)) others.push(c);
      }
    };
    sort(scene);
    // (It takes a side only every few calls.)
    for (let k = 0; k < reflections.every; k++) reflections.update(at, others, env.sun);
  }

  /** One big buffer per material, drawn by sections. */
  private draw(shapes: Shapes) {
    const { track, looks, root } = this, parts = sectionsOf(track), p = track.at(0);
    for (let i = 0; i < parts; i++) { track.at(((i + 0.5) * track.length) / parts, p); this.spheres.push(new THREE.Sphere(new THREE.Vector3(p.x, p.y, p.z), SECTION / 2 + 60)); }
    const geo = (m: Mesh) => {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.BufferAttribute(m.pos, 3));
      for (const [name, a] of Object.entries(m.extra)) g.setAttribute(name, new THREE.BufferAttribute(a.data, a.size, a.data instanceof Uint8Array));
      g.setIndex(new THREE.BufferAttribute(m.idx, 1));
      g.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 11000), 4000);
      this.geos.push(g);
      return g;
    };
    const group = new THREE.Group() as THREE.Group & Picker, meshes: { mesh: Ranged; sections: Uint32Array; see: number; spheres: THREE.Sphere[] }[] = [];
    group.name = 'circuit ground';
    const add = (name: string, m: Mesh, mat: THREE.Material, see: number, depth: number, spheres = this.spheres) => {
      const mesh = new Ranged(geo(m), mat);
      mesh.name = `circuit ${name}`;
      mesh.depth = depth;
      mesh.receiveShadow = true;
      group.add(mesh);
      meshes.push({ mesh, sections: m.sections, see, spheres });
      return mesh;
    };
    add('barrier', shapes.barrier, looks.barrier, SEE.barrier, 0.5);
    // (Kerbs lie over the asphalt: a sphere each, by their runs along the lap.)
    const runs = [...track.kerbs].sort((a, b) => a.a - b.a).map((k) => { track.at((k.a + k.b) / 2, p); return new THREE.Sphere(new THREE.Vector3(p.x, p.y, p.z), (k.b - k.a) / 2 + 14); });
    add('kerbs', shapes.kerbs, looks.kerbs, SEE.kerbs, 0.6, runs);
    add('paved', shapes.paved, looks.paved, SEE.paved, 0.7);
    add('grass', shapes.soft, looks.soft, SEE.soft, 0.8);
    add('land', shapes.land, looks.soft, 9000, 0.9, shapes.land.blocks.map((b) => new THREE.Sphere(new THREE.Vector3(b.x, 14, b.z), b.r)));
    const fence = add('fence', shapes.fence, looks.fence, SEE.fence, 0.4);
    fence.receiveShadow = false;
    fence.renderOrder = 5;
    group.pick = (frustum) => {
      const eye = this.eye;
      for (const { mesh, sections, see, spheres } of meshes) {
        mesh.wipe();
        if (this.warming) {
          const i = sections.findIndex((at, k) => sections[k + 1] > at);
          mesh.put(sections[i], sections[i + 1] - sections[i]);
          mesh.close();
          continue;
        }
        let from = -1;
        for (let i = 0; i < spheres.length; i++) {
          const b = spheres[i], seen = b.center.distanceTo(eye) < see + b.radius && frustum.intersectsSphere(b);
          if (seen && from < 0) from = i;
          if (from >= 0 && (!seen || i === spheres.length - 1)) { const to = seen ? i + 1 : i; mesh.put(sections[from], sections[to] - sections[from]); from = -1; }
        }
        mesh.close();
      }
    };
    group.view = 'main';
    root.add(group);
    this.blades = new NearGrass(track);
    root.add(this.blades.mesh);
    root.updateMatrixWorld(true);
  }
  private readonly eye = new THREE.Vector3();

  /** The line the cars dry, as a map from above for the wet road's mirror (Post.ts): 1 along it, softly out to nothing beside it. */
  private dryLine() {
    const t = this.track, b = t.bounds(30), M = 1.25, w = Math.ceil((b.x1 - b.x0) / M), h = Math.ceil((b.z1 - b.z0) / M), px = new Uint8Array(w * h), p = t.at(0), l = t.line(0);
    for (let s = 0; s < t.length; s += 1) {
      t.at(s, p); t.line(s, l);
      for (let e = -3.4; e <= 3.4; e += 0.6) {
        const d = l.d + e, i = Math.floor((p.x + p.dz * d - b.x0) / M), j = Math.floor((p.z - p.dx * d - b.z0) / M), k = Math.max(0, Math.min(1, (3.4 - Math.abs(e)) / 2.2)) * 255;
        if (i >= 0 && j >= 0 && i < w && j < h) px[j * w + i] = Math.max(px[j * w + i], k);
      }
    }
    lineMap.dispose();
    lineMap.image = { data: px, width: w, height: h };
    Object.assign(lineMap, { magFilter: THREE.LinearFilter, minFilter: THREE.LinearFilter, unpackAlignment: 1, needsUpdate: true });
    lineU.box.value.set(b.x0, b.z0, 1 / (w * M), 1 / (h * M));
  }

  /** Once a frame, before the picture is drawn. */
  update(dt: number, camera: THREE.Camera, w: TrackWeather) {
    this.eye.setFromMatrixPosition(camera.matrixWorld);
    this.blades?.update(dt, this.eye);
    trackU.water.value = w.water;
    trackU.line.value = w.line;
    lineU.on.value = 1;
    lineU.k.value = w.water > 0.02 ? Math.min(1, Math.max(0, 1 - w.line / w.water)) : 0;
    this.scenery?.update(dt, camera, w, this.game.env.night);
  }

  /** Takes everything away: the picture, the graphics memory, the colliders. */
  close() {
    if (this.closed) return;
    this.closed = true;
    lineU.on.value = lineU.k.value = 0;
    if (this.mapped) { lineMap.dispose(); lineMap.image = { data: new Uint8Array([0]), width: 1, height: 1 }; lineMap.needsUpdate = true; }
    this.scenery?.dispose();
    this.root.removeFromParent();
    for (const id of this.statics) if (id) this.game.sim.removeStatic(id);
    this.blades?.dispose();
    for (const g of this.geos) g.dispose();
    if (this.looks) { for (const m of [this.looks.paved, this.looks.soft, this.looks.kerbs, this.looks.barrier, this.looks.fence]) m.dispose(); for (const t of this.looks.textures) t.dispose(); }
  }
}
