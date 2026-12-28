import * as THREE from 'three/webgpu';
import { footing, G, gesturePose } from '../../city/gestures';
import { J, LEG, NJ } from '../../city/crowdLogic';
import { FEATURE, loadPeople, makeLook, People, TYPES } from '../../city/people';
import { createPropKit } from '../../world/delhi/props';

import { CARD_H, CARD_W, CH, LOOKS, POSE, POSES, SHEET_H, SHEET_W, TH, TREE_H, TREE_W, TREES } from './sheet';

/**
 * How public/circuits/crowd.webp was made (see sheet.ts); the game never loads this. After a change here, in the console of
 * the running game: `await (await import('/src/circuit/scenery/bake.ts')).save(carwala.game.r.renderer)` saves crowd.png;
 * then `magick crowd.png -quality 80 -define webp:method=6 public/circuits/crowd.webp`.
 */
const SKIN = [0x8d5a3c, 0xa56f4b, 0x74472d, 0xb98260], HAIR = 0x14100e;
/** What race fans wear: team shirts, whites, checks, the odd kurta and saree. [type, top, bottom, accent, features] */
const F = FEATURE;
const FANS: [number, number, number, number, number][] = [
  [0, 0xc4202a, 0x23293a, 0xffffff, F.parted], [0, 0xf0efe9, 0x2d3a55, 0x222222, F.parted | F.glasses], [2, 0xd8487a, 0xf1ece0, 0xf2b2c8, F.bun | F.dupatta], [0, 0x17181c, 0x3a4a66, 0xffffff, F.mop | F.phone],
  [4, 0xe9ebee, 0x33363d, 0x2b2b2b, F.parted], [0, 0xf08a1e, 0x2b2b30, 0xffffff, F.parted], [1, 0xefe6cf, 0xf4f1e8, 0x9a7b4a, F.moustache], [0, 0x1f5fb8, 0x4a4f58, 0xffffff, F.mop],
  [2, 0x2a8f7a, 0x1d4a45, 0xf1d27a, F.plait | F.dupatta], [4, 0x7f9fc4, 0x2a2d36, 0x1a2f8a, F.turban | F.beard | F.moustache], [0, 0xf2cc2a, 0x35394a, 0x111111, F.parted | F.moustache], [0, 0x1f7a3d, 0x26324a, 0xffffff, F.parted],
  [3, 0xb01f3a, 0xe0a52e, 0xf0c04a, F.bun], [0, 0xb9c2cb, 0x1f2430, 0xc4202a, F.mop | F.glasses], [0, 0xd42a1f, 0x5b6470, 0xf5f5f5, F.parted | F.pack], [0, 0x5b3a8c, 0x2a3140, 0xffffff, F.parted],
];
const DO: [keyof typeof G, number, number][] = [['sit', 0, 0], ['laugh', 0.1, 1], ['sitText', 0, 1], ['hips', 0, 0], ['wave', 0, 0], ['wave', 0.27, 0], ['cheer', 0, 0], ['fist', 0.08, 0], ['sitCup', 0, 1], ['sit', 0, 1]];

/** Draws the picture (holds the renderer's settings for a while: not while anybody plays). Null where the people's meshes could not be loaded. */
export async function takePicture(renderer: THREE.WebGPURenderer): Promise<THREE.RenderTarget | null> {
  if (!(await loadPeople())) return null;
  const scene = new THREE.Scene(), junk: { dispose(): void }[] = [];
  // Even light, a little from above, so that the picture holds the colours themselves with soft folds in them.
  scene.add(new THREE.HemisphereLight(0xffffff, 0xa8a8a8, 3.1));
  const sun = new THREE.DirectionalLight(0xffffff, 0.7);
  sun.position.set(0.4, 1, 0.8);
  scene.add(sun);
  const people = new People(TYPES, LOOKS * POSES), m = new THREE.Matrix4(), j = new Float32Array(NJ), foot = new Float32Array(2);
  scene.add(people.root);
  people.begin();
  const bits = new THREE.Group(), cloth: THREE.MeshStandardMaterial[] = [0x1b1c20, 0xc4202a, 0x1f5fb8, 0xf2cc2a].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.9, side: THREE.DoubleSide }));
  const sheet = [0x8fc7e8, 0xf4e36a, 0xe9ecef, 0x79c98f].map((c) => new THREE.MeshStandardMaterial({ color: c, roughness: 0.5, side: THREE.DoubleSide }));
  const dome = new THREE.ConeGeometry(0.57, 0.24, 10, 1, true), cape = new THREE.CylinderGeometry(0.13, 0.36, 0.75, 9, 1, true), hood = new THREE.SphereGeometry(0.15, 8, 6), stick = new THREE.CylinderGeometry(0.012, 0.012, 0.8, 4);
  junk.push(...cloth, ...sheet, dome, cape, hood, stick);
  for (let p = 0; p < POSES; p++) for (let i = 0; i < LOOKS; i++) {
    const [type, top, bottom, accent, features] = FANS[i], look = makeLook(), woman = type === 2 || type === 3, [g, t, seated] = DO[p];
    look.tints.set([SKIN[(i * 7) % 4], top, bottom, HAIR, accent, 0x2b2522]);
    look.features = features & ~(p === POSE.film ? 0 : F.phone) | (p === POSE.film ? F.phone : 0);
    look.face = woman ? 4 + (i % 2) : i % 3;
    j.fill(0);
    const sits = p === 0 || p === 1 || p === 2 || p >= 8;
    if (sits || seated) gesturePose(j, G.sit, woman, 0, 0);
    gesturePose(j, G[g], woman, t, i);
    j[J.headY] = ((i * 5) % 7 - 3) * 0.08;
    footing(j, foot);
    const x = (i + 0.5) * CARD_W, y = p * CARD_H + 0.04, s = woman ? 0.95 : 0.98 + (i % 3) * 0.02;
    m.makeRotationY(((i * 3) % 5 - 2) * 0.14).scale(new THREE.Vector3(s, s, s)).setPosition(x, y + (sits ? (foot[0] - LEG) * s : 0), 0);
    people.put(type, 0, 0, m.elements, j, sits ? 0.1 : 0.02, 1, look);
    if (p === POSE.umbrella) {
      const u = new THREE.Mesh(dome, cloth[i % 4]), k = new THREE.Mesh(stick, cloth[0]);
      u.position.set(x, y + 1.62, 0.1);
      u.rotation.x = 0.12;
      k.position.set(x - 0.1, y + 1.3, 0.2);
      bits.add(u, k);
    } else if (p === POSE.poncho) {
      const c = new THREE.Mesh(cape, sheet[i % 4]), h = new THREE.Mesh(hood, sheet[i % 4]);
      c.position.set(x, y + 0.72, 0.05);
      h.position.set(x, y + 1.17, -0.03);
      bits.add(c, h);
    }
  }
  people.end();
  scene.add(bits);
  // Trees: the city's own, each with its own turn, girth and green.
  const kit = createPropKit([]), parts = kit.kinds[2], y0 = POSES * CARD_H, scale = (TH / CH) * CARD_H / TREE_H;
  for (let i = 0; i < TREES; i++) for (const q of parts) {
    const mesh = new THREE.InstancedMesh(q.geo, q.mat, 1), h = [1, 0.86, 1.06, 0.72][i], w = [1, 1.05, 0.84, 1.1][i];
    m.makeRotationY(i * 1.7).scale(new THREE.Vector3(w * scale, h * scale, w * scale)).setPosition((i + 0.5) * TREE_W * scale, y0, 0);
    mesh.setMatrixAt(0, m);
    if (q.tinted) mesh.setColorAt(0, new THREE.Color([0x6f8a48, 0x7f9440, 0x587a45, 0x8f9a50][i]));
    mesh.frustumCulled = false;
    scene.add(mesh);
    junk.push(mesh);
  }
  const w = LOOKS * CARD_W, h = POSES * CARD_H + TREE_H * scale, cam = new THREE.OrthographicCamera(0, w, h, 0, 0.1, 60);
  cam.position.set(0, 0, 30);
  const rt = new THREE.RenderTarget(SHEET_W, SHEET_H, { type: THREE.HalfFloatType, format: THREE.RGBAFormat, samples: 4, generateMipmaps: true, minFilter: THREE.LinearMipmapLinearFilter, magFilter: THREE.LinearFilter, anisotropy: 2 });
  const was = renderer.getRenderTarget(), mrt = renderer.getMRT(), auto = renderer.autoClear, colour = renderer.getClearColor(new THREE.Color() as never) as unknown as THREE.Color, keep = colour.clone(), alpha = renderer.getClearAlpha();
  const shadows = renderer.shadowMap.enabled;
  renderer.shadowMap.enabled = false;
  renderer.setMRT(null);
  renderer.setRenderTarget(rt);
  renderer.autoClear = true;
  renderer.setClearColor(0x000000, 0);
  await renderer.compileAsync(scene, cam);
  renderer.setRenderTarget(rt);
  renderer.render(scene, cam);
  renderer.setRenderTarget(was);
  // (three's WebGL side makes the smaller sizes before the samples are put together, so of nothing: once more. WebGPU does it in order.)
  const back = renderer.backend as unknown as { isWebGLBackend?: boolean; generateMipmaps(t: THREE.Texture): void };
  if (back.isWebGLBackend) back.generateMipmaps(rt.texture);
  renderer.setMRT(mrt);
  renderer.autoClear = auto;
  renderer.setClearColor(keep, alpha);
  renderer.shadowMap.enabled = shadows;
  people.dispose();
  for (const k of kit.kinds) for (const q of k) {
    q.geo.dispose();
    const mat = q.mat as THREE.MeshStandardMaterial | undefined;
    mat?.map?.dispose();
    mat?.dispose();
  }
  for (const q of junk) q.dispose();
  return rt;
}

/** The picture as crowd.png: colours above, how solid each spot is below. */
export async function save(renderer: THREE.WebGPURenderer) {
  const rt = await takePicture(renderer);
  if (!rt) return;
  const raw = await renderer.readRenderTargetPixelsAsync(rt, 0, 0, SHEET_W, SHEET_H) as Uint16Array, c = document.createElement('canvas');
  c.width = SHEET_W;
  c.height = SHEET_H * 2;
  const px = sheetPixels(raw), g = c.getContext('2d')!;
  g.putImageData(new ImageData(px as Uint8ClampedArray<ArrayBuffer>, SHEET_W, SHEET_H * 2), 0, 0);
  c.toBlob((b) => {
    const a = document.createElement('a');
    a.href = URL.createObjectURL(b!);
    a.download = 'crowd.png';
    a.click();
  });
  rt.dispose();
}

/** Half floats (colour times how solid) to the two pictures. The colour runs on past the edges, so that packing doesn't bleed the dark in. */
export function sheetPixels(raw: Uint16Array): Uint8ClampedArray {
  const W = SHEET_W, H = SHEET_H, out = new Uint8ClampedArray(W * H * 8), half = THREE.DataUtils.fromHalfFloat, know = new Uint8Array(W * H);
  const stored = (l: number) => 255 * (l < 0.0031308 ? l * 12.92 : 1.055 * Math.min(1, l) ** (1 / 2.4) - 0.055);
  for (let i = 0; i < W * H; i++) {
    const a = Math.min(1, half(raw[i * 4 + 3]));
    if (a > 0.1) { know[i] = 1; for (let k = 0; k < 3; k++) out[i * 4 + k] = stored(half(raw[i * 4 + k]) / a); }
    const o = (W * H + i) * 4;
    out[o] = out[o + 1] = out[o + 2] = a * 255;
    out[i * 4 + 3] = out[o + 3] = 255;
  }
  for (let n = 0; n < 24; n++) {
    const next: number[] = [];
    for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
      const i = y * W + x;
      if (know[i]) continue;
      let m = 0, r = 0, g = 0, b = 0;
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) {
        const u = x + dx, v = y + dy, j = v * W + u;
        if (u < 0 || v < 0 || u >= W || v >= H || !know[j]) continue;
        m++; r += out[j * 4]; g += out[j * 4 + 1]; b += out[j * 4 + 2];
      }
      if (m) { out[i * 4] = r / m; out[i * 4 + 1] = g / m; out[i * 4 + 2] = b / m; next.push(i); }
    }
    for (const i of next) know[i] = 1;
  }
  return out;
}
