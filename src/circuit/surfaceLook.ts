import * as THREE from 'three/webgpu';
import {
  Fn, If, abs, attribute, cameraPosition, cameraViewMatrix, clamp, dFdx, dFdy, dot, exp, float, floor, fract, fwidth, max, min, mix, normalWorldGeometry, normalize, positionWorld, pow, sin, smoothstep, step, texture,
  uniform, vec2, vec3, vec4,
} from 'three/tsl';
import { puddleMask, ripples, wetU } from '../env/Wet';
import { floodMask } from './scenery/flood';
import { BRANDS } from './scenery/tiles';
import { FAN, SIGN_DISTANCES, WALL } from './surfaceMesh';
import type { Pictures } from './surfaceTex';

/**
 * What the circuit's ground and barriers look like. One material each for all that is paved, for grass and gravel, for
 * kerbs and for barriers: everything on them is worked out per pixel from metres along and across the lap, so there
 * is not one decal to draw.
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- three's node types don't follow vectors through these sums */
type N = any;

/** The track's water right now (race/weather.ts), mm: off the racing line and on it. */
export const trackU = { water: uniform(0), line: uniform(0) };

function data(renderer: THREE.WebGPURenderer, px: Uint8Array, S: number, srgb = false, aniso = 4) {
  const t = new THREE.DataTexture(px, S, S);
  Object.assign(t, { wrapS: THREE.RepeatWrapping, wrapT: THREE.RepeatWrapping, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, generateMipmaps: true, anisotropy: Math.min(aniso, renderer.getMaxAnisotropy()), needsUpdate: true });
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  return t;
}

/** Advertising (16 bands of 1024 x 104) and, under it, the corners' numbers and the braking distances (128 px each). */
function signTex(renderer: THREE.WebGPURenderer) {
  const c = document.createElement('canvas');
  c.width = 1024; c.height = 2048;
  const g = c.getContext('2d', { willReadFrequently: true })!, FONT = "'Barlow Condensed', 'Arial Narrow', Arial, sans-serif", HINDI = "'Noto Sans Devanagari', 'Nirmala UI', Mangal, sans-serif";
  g.textBaseline = 'middle';
  const fit = (t: string, x: number, y: number, w: number, font: string) => { g.font = font; const k = Math.min(1, w / g.measureText(t).width); g.save(); g.translate(x, y); g.scale(k, 1); g.fillText(t, 0, 0); g.restore(); };
  BRANDS.forEach(([latin, hindi, bg, ink, accent], i) => {
    const y = i * 104;
    g.fillStyle = bg; g.fillRect(0, y, 1024, 104);
    g.fillStyle = accent; g.fillRect(0, y + 94, 1024, 10); g.fillRect(0, y, 16, 104);
    g.fillStyle = ink; g.textAlign = 'left'; fit(latin, 40, y + 50, 590, `800 76px ${FONT}`);
    g.fillStyle = accent; g.textAlign = 'right'; fit(hindi, 1000, y + 50, 330, `700 50px ${HINDI}`);
  });
  g.textAlign = 'center';
  const tile = (n: number, text: string, bg: string, ink: string) => {
    const x = (n % 8) * 128, y = 1664 + Math.floor(n / 8) * 128;
    g.fillStyle = bg; g.fillRect(x, y, 128, 128);
    g.strokeStyle = ink; g.lineWidth = 5; g.strokeRect(x + 7, y + 7, 114, 114);
    g.fillStyle = ink; fit(text, x + 64, y + 68, 100, `800 ${text.length > 2 ? 72 : 92}px ${FONT}`);
  };
  for (let i = 1; i <= 16; i++) tile(i - 1, String(i), '#15171a', '#ffffff');
  SIGN_DISTANCES.forEach((m, i) => tile(16 + i, String(m), '#f4f3ee', '#14161a'));
  // Tile 21, the back of a board: weathered ply, a frame and two battens.
  const bx = 5 * 128, by = 1664 + 2 * 128;
  g.fillStyle = '#8a7350'; g.fillRect(bx, by, 128, 128);
  for (let i = 0; i < 26; i++) { g.fillStyle = i % 2 ? 'rgba(60,42,22,.16)' : 'rgba(205,180,135,.13)'; g.fillRect(bx, by + i * 5, 128, 2); }
  g.fillStyle = '#4c3d28';
  for (const [x, y, w, h] of [[0, 0, 128, 7], [0, 121, 128, 7], [0, 0, 7, 128], [121, 0, 7, 128], [24, 0, 11, 128], [93, 0, 11, 128]]) g.fillRect(bx + x, by + y, w, h);
  // (As plain bytes, bottom row first: a canvas handed to WebGPU itself took a quarter of a second.)
  const from = g.getImageData(0, 0, 1024, 2048).data, px = new Uint8Array(from.length), row = 1024 * 4;
  for (let y = 0; y < 2048; y++) px.set(from.subarray(y * row, (y + 1) * row), (2047 - y) * row);
  const t = new THREE.DataTexture(px, 1024, 2048);
  Object.assign(t, { needsUpdate: true, colorSpace: THREE.SRGBColorSpace, generateMipmaps: true, magFilter: THREE.LinearFilter, minFilter: THREE.LinearMipmapLinearFilter, anisotropy: Math.min(8, renderer.getMaxAnisotropy()) });
  return t;
}

const hash = (n: N): N => fract(sin(n.mul(127.1)).mul(43758.5453));
const off = (n: N, k: number): N => n.sub(0.5).mul(k);
const turned = (p: N, m: number): N => vec2(p.x.mul(0.829).sub(p.y.mul(0.559)), p.x.mul(0.559).add(p.y.mul(0.829))).div(m);
/** 1 inside a band `half` wide either side of x = 0, its edge one pixel soft; thinner than a pixel it fades to its share of one. */
const band = (x: N, half: number | N, px: N): N => clamp(float(half).sub(abs(x)).div(px).add(0.5), 0, 1).mul(min(float(half).mul(2).div(px), 1));

export interface Looks { paved: THREE.Material; soft: THREE.Material; kerbs: THREE.Material; barrier: THREE.Material; fence: THREE.Material; textures: THREE.Texture[] }

export function circuitLooks(renderer: THREE.WebGPURenderer, px: Pictures, track: { length: number; pit: { limitFrom: number; limitTo: number; box0: number; boxGap: number; boxes: number; length: number } }): Looks {
  const noise = data(renderer, px.noise, 256, false, 2), stones = data(renderer, px.stones, 512, false, 2), pebbles = data(renderer, px.pebbles, 512, false, 2), lawn = data(renderer, px.lawn, 512, true), signs = signTex(renderer);
  const grain = (at: N): N => texture(noise, at), p: N = positionWorld.xz, L = track.length;
  const std = (name: string, o: Record<string, unknown>) => { const m = new THREE.MeshStandardNodeMaterial({ roughness: 1, metalness: 0 }); m.name = name; Object.assign(m, o); return m; };
  const dist = positionWorld.distance(cameraPosition);
  const worldN = (n: N): N => cameraViewMatrix.mul(vec4(n, 0)).xyz;
  const flood = floodMask(positionWorld);

  /**
   * Rain on a surface: its colour darkened by the film of water, then puddles. `mm` is the water there. Returns colour,
   * roughness and normal (world).
   */
  const wetted = (col: N, rough: N, nor: N, mm: N, porous: number | N, grain1: N = float(0)) => {
    const film = smoothstep(0.0, 0.45, mm).toVar(), pud = Fn(() => {
      const q = float(0).toVar();
      If(mm.greaterThan(0.12), () => { q.assign(puddleMask(p, clamp(mm.div(2.6), 0, 1)).mul(smoothstep(0.12, 0.5, mm))); });
      return q;
    })().toVar();
    const slope = Fn(() => {
      const g = vec2(0).toVar();
      If(wetU.rain.greaterThan(0.01).and(film.greaterThan(0.3)), () => { g.assign(ripples(p).mul(wetU.rain.mul(pud.mul(0.3).add(0.05)))); });
      return g;
    })();
    const water = normalize(vec3(slope.x.negate(), 1, slope.y.negate())), bare = film.mul(pud.oneMinus());
    // Only standing water is a mirror. A merely wet road has a broad rough shine: hardly any looking down on it, more and
    // more towards the horizon (three's own Fresnel), broken up by its stones, which stand out of the film here and there.
    const shine = smoothstep(0.05, 1.1, mm), graze = pow(float(1).sub(clamp(normalize(cameraPosition.sub(positionWorld)).y, 0, 1)), 6), film1 = clamp(float(0.36).sub(grain1.mul(0.3)), 0.24, 0.6);
    return { col: col.mul(float(1).sub(film.mul(porous)).sub(pud.mul(0.14))), rough: mix(mix(rough, min(rough, film1), shine), 0.04, pud), nor: normalize(mix(nor, water, max(pud, film.mul(0.3)))), ao: bare.mul(mix(float(0.3), float(0.04), graze).sub(grain1.mul(0.6))).oneMinus().clamp(0.3, 1) };
  };

  // ------------------------------------------------------------------------------------------------ asphalt and paint
  const paved = (() => {
    const a: N = attribute('a', 'vec4'), b: N = attribute('b', 'vec4'), c: N = attribute('c', 'vec4');
    const s: N = a.x, d: N = a.y, wl: N = a.z, wr: N = a.w, pit: N = step(0.5, c.w).toVar(), road: N = pit.oneMinus();
    /** Metres outside the white line (negative on the track). */
    const e: N = max(d.sub(wl), wr.negate().sub(d)).toVar(), on: N = step(e, 0).mul(road).toVar(), out: N = step(0, e).mul(road).toVar();
    const px: N = max(fwidth(d), 0.0008).toVar(), ps: N = max(fwidth(s), 0.0008).toVar(), pe = px;
    const x: N = d.sub(b.x), rub: N = c.x, brk: N = c.y, kerb: N = b.z, low: N = b.w;
    const g1 = grain(p.div(4.3)).toVar(), g2 = grain(turned(p, 53)).toVar(), st = texture(stones, p.div(0.92)).toVar(), run = grain(vec2(d.div(6.3), s.div(210))).toVar(), thin = grain(vec2(d.div(1.9), s.div(37))).toVar();
    const nearK = smoothstep(26, 5, dist).toVar();
    // Laid in lanes of 4.4 m, each a little different, and in lengths of some 180 m; the joints sealed.
    const lane = floor(d.add(30).div(4.4)), laid = off(hash(lane.add(floor(s.div(183).add(hash(lane.add(3)))).mul(13))), 0.075);
    const joint = band(fract(d.add(30).div(4.4)).sub(0.5).abs().sub(0.5).mul(4.4), 0.018, px).mul(smoothstep(0.35, 0.6, run.r)).add(band(fract(s.div(183)).sub(0.5).abs().sub(0.5).mul(183), 0.03, ps));
    const tone = off(g2.b, 0.2).add(off(g2.g, 0.13)).add(off(g1.g, 0.13)).add(off(g1.r, 0.12)).add(laid).add(1);
    // Greywacke aggregate: mid grey, single stones lighter and darker close by.
    const chip = st.z.sub(0.57).mul(0.95).add(st.w.sub(0.71).mul(0.5)).mul(nearK).add(1);
    const base = vec3(0.128, 0.123, 0.115).mul(tone).mul(chip);
    // Rubber: a dark band where all of them drive, darkest under the wheels; streaks of single cars beside it, black where they brake.
    const wide = exp(x.mul(x).div(-5.2)), wheels = exp(abs(x).sub(0.78).mul(2.4).pow(2).negate()), lay = clamp(wide.mul(0.72).add(wheels.mul(0.3)), 0, 1).mul(rub).mul(off(run.g, 0.5).add(off(thin.g, 0.35)).add(0.92));
    // Single cars' tyre marks: pairs of lines a car's width apart, each fading in and stopping short, more of them where they brake.
    const marks1 = (seed: number, len: number, slant: number, share: N, px: N): N => {
      const y = x.add(s.mul(slant)).add(seed), car = floor(y.div(1.62)), t = y.sub(car.mul(1.62)), h = hash(car.add(seed * 7.3)), run1 = s.div(len).add(h), n = floor(run1), r1 = hash(car.mul(3.7).add(n.mul(11.3)).add(seed)), r2 = fract(r1.mul(57.3)), q = fract(run1).sub(r2.mul(0.3)).div(float(0.35).add(r2.mul(0.35)));
      const w = float(0.105).add(r2.mul(0.05)), at = t.sub(float(0.2).add(r2.mul(1.2)));
      return smoothstep(w.add(max(px, 0.03)), w.sub(0.035), abs(at)).mul(min(w.mul(2.2).div(px), 1)).mul(smoothstep(0, 0.35, q)).mul(smoothstep(1, 0.9, q)).mul(step(r1, share)).mul(r2.mul(0.5).add(0.5));
    };
    const share = brk.mul(0.62).add(0.1), streaks = thin.r.toVar(), skid = Fn(() => {
      const k = float(0).toVar(), near5 = smoothstep(7.5, 3.5, abs(x)).mul(on).toVar(), pale = off(streaks, 0.9).add(0.72).toVar();
      const wide1 = px.toVar(); // (the derivative is taken outside the If)
      If(near5.greaterThan(0.01), () => { k.assign(max(max(marks1(1.3, 46, 0.002, share, wide1), marks1(4.1, 31, -0.004, share.mul(0.8), wide1)), marks1(8.7, 23, 0.011, share.mul(0.5), wide1)).mul(pale).mul(near5).mul(0.75)); });
      return k;
    })().toVar();
    const spill = smoothstep(4, 0, e).mul(smoothstep(0.66, 0.8, thin.r)).mul(out).mul(0.35);
    const rubber = clamp(lay.mul(on).add(skid).add(spill), 0, 0.9).toVar();
    // Off the line lie marbles and dust; more of it where nobody drives.
    const dust = smoothstep(3.2, 6.5, abs(x)).mul(on).mul(0.16).add(out.mul(smoothstep(0.3, 0.75, g1.b)).mul(0.22)).mul(g1.b.add(0.35));
    let col: N = mix(mix(base as N, vec3(0.024, 0.0235, 0.023), rubber) as N, vec3(0.22, 0.19, 0.145), dust);
    col = mix(col, vec3(0.03, 0.029, 0.028), clamp(joint, 0, 1).mul(0.55).mul(road));
    col = mix(col, vec3(0.03, 0.029, 0.028), g1.w.mul(smoothstep(0.62, 0.8, g2.g)).mul(0.3));

    // ---- paint
    const worn = smoothstep(0.62, 0.84, g1.r.mul(0.5).add(g1.g.mul(0.3)).add(st.z.mul(nearK).mul(0.2)).add(thin.g.mul(0.1))).mul(0.5), WHITE = vec3(0.66, 0.655, 0.63);
    const paint = (over: N, colour: N, k: N) => mix(over, colour.mul(off(g1.b, 0.2).add(0.94)), k.mul(worn.oneMinus()).mul(rubber.mul(0.55).oneMinus()));
    // white line along either edge
    let white: N = band(e.add(0.075), 0.075, pe).mul(road);
    // the start and finish line, a chequered band behind it, and the grid: 24 places as painted there
    const back: N = L * 0.5, q: N = mix(s.negate(), float(L).sub(s), step(back, s)).toVar(); // metres to go to the line (negative past it)
    const nearLine = step(abs(q.sub(90)), 130).mul(on).toVar();
    const slot = q.sub(6.4).div(8), i = floor(slot), f = fract(slot).mul(8), sideOf = mix(float(-3.4), float(3.4), step(fract(i.mul(0.5)), 0.25)), u = d.sub(sideOf);
    const box = max(band(f.sub(0.08), 0.08, ps).mul(step(abs(u), 1.38)), max(band(u.sub(1.3), 0.075, px), band(u.add(1.3), 0.075, px)).mul(step(f, 1.25))).mul(step(-0.01, i)).mul(step(i, 23.5));
    const chequer = step(0.5, fract(floor(d.add(40).div(0.6)).add(floor(q.add(3).div(0.6))).mul(0.5))), inBand = band(q.add(0.75), 0.9, ps);
    white = max(white, nearLine.mul(max(box, inBand.mul(chequer))));
    col = mix(col, vec3(0.02), nearLine.mul(inBand).mul(chequer.oneMinus()).mul(0.9));
    // behind the kerbs a strip of green, and at the ends of the fast bits fans of colour on the run-off
    const green = vec3(0.028, 0.15, 0.06), stripK = step(0.15, kerb).mul(step(kerb, e)).mul(step(e, kerb.add(1.3))).mul(out);
    col = paint(col, green, stripK);
    const fan: N = floor(c.z.mul(8).add(0.5)).toVar(), lean = s.add(e.mul(0.28)), wedge = floor(lean.div(3.4)), fw = fract(lean.div(3.4)).mul(3.4), kind4 = wedge.sub(floor(wedge.div(4)).mul(4)).toVar(), pw = max(fwidth(lean), 0.001);
    const beforeFan = col, fanned = Fn(() => {
      const res = vec3(beforeFan).toVar(), k = float(0).toVar(), soft1 = pw.toVar(); // (derivatives are taken outside the If)
      If(fan.greaterThan(0.5).and(out.greaterThan(0.5)), () => {
        const is = (k: number) => step(abs(fan.sub(k)), 0.5);
        const pick = (A: N, B2: N) => mix(A, B2, step(1.5, kind4));
        const colour = pick(vec3(0.03, 0.2, 0.085), WHITE).mul(is(FAN.green)).add(pick(vec3(0.02, 0.23, 0.2), WHITE).mul(is(FAN.teal))).add(pick(vec3(0.5, 0.2, 0.055), WHITE.mul(vec3(1, 0.93, 0.85))).mul(is(FAN.orange))).add(pick(vec3(0.05, 0.12, 0.3), WHITE).mul(is(FAN.white)));
        const red = step(abs(wedge.sub(floor(wedge.div(8)).mul(8)).sub(4)), 0.5).mul(is(FAN.green).add(is(FAN.orange)));
        const inFan = step(0.5, fan).mul(out).mul(band(fw.sub(1.7), 1.7, soft1)).mul(smoothstep(kerb.add(2.1), kerb.add(2.15), e)).mul(smoothstep(b.y.sub(0.8), b.y.sub(0.85), e));
        k.assign(inFan);
        res.assign(paint(res, mix(colour, vec3(0.42, 0.03, 0.03), red), inFan));
      });
      return vec4(res, k);
    })().toVar(), inFan1 = fanned.a;
    col = fanned.rgb;
    // ---- the pit lane: a = metres along it, metres from its middle
    const beforePit = col, whiteBefore = white, laneMix = Fn(() => {
      const res = vec4(beforePit, whiteBefore).toVar();
      If(pit.greaterThan(0.5), () => {
        let out1: N = res.rgb, whit: N = res.a;
        const paleApron = smoothstep(-2.75, -2.95, d).mul(pit), concrete = vec3(0.3, 0.29, 0.265).mul(off(g1.g, 0.2).add(off(g2.b, 0.2)).add(off(g1.r, 0.14)).add(1)).mul(band(fract(s.div(5)).sub(0.5).abs().sub(0.5).mul(5), 0.012, ps).mul(0.5).oneMinus());
        const atBoxes = step(track.pit.box0 - 14, s).mul(step(s, track.pit.box0 + track.pit.boxGap * (track.pit.boxes - 1) + 14)).mul(pit).toVar();
        out1 = mix(out1, concrete, paleApron.mul(atBoxes));
        // The way through the pits is painted green, so that it can be told from the track at a glance.
        const lane = smoothstep(2.72, 2.6, d).mul(smoothstep(-2.72, -2.6, d));
        out1 = mix(out1, vec3(0.012, 0.25, 0.075).mul(off(g1.g, 0.2).add(off(g2.b, 0.2)).add(1)).mul(mix(float(1), chip, 0.6)), lane.mul(worn.mul(0.5).oneMinus()).mul(0.9));
        const rel = s.sub(track.pit.box0 - track.pit.boxGap / 2).div(track.pit.boxGap), bu = fract(rel).sub(0.5).mul(track.pit.boxGap), bd = d.add(5.2);
        const rim = max(max(band(bu.sub(3.1), 0.07, ps), band(bu.add(3.1), 0.07, ps)).mul(step(abs(bd), 1.55)), max(band(bd.sub(1.5), 0.06, px), band(bd.add(1.5), 0.06, px)).mul(step(abs(bu), 3.15)));
        const stopAt = max(band(bu.sub(1.35), 0.12, ps).mul(step(abs(bd), 0.9)), band(bd, 0.05, px).mul(step(abs(bu.sub(2.2)), 0.8)));
        const marks = smoothstep(0.3, 0.85, thin.r).mul(smoothstep(0.32, 0.12, abs(abs(bd).sub(0.78)))).mul(smoothstep(-7, 1, bu)).mul(0.6);
        out1 = mix(out1, vec3(0.03), marks.mul(atBoxes));
        const pitWhite = max(max(band(d.add(2.6), 0.07, px).mul(step(60, s)).mul(step(s, track.pit.length - 60)), band(d.sub(2.55), 0.06, px).mul(step(60, s)).mul(step(s, track.pit.length - 60))), max(band(s.sub(track.pit.limitFrom), 0.2, ps), band(s.sub(track.pit.limitTo), 0.2, ps)).mul(step(abs(d), 4)));
        whit = max(whit, pit.mul(max(pitWhite, rim.mul(atBoxes))));
        const blue = step(2.75, d).mul(step(d, 3.6)).mul(pit).mul(step(60, s)).mul(step(s, track.pit.length - 60)), dash = step(0.5, fract(s.div(3)));
        out1 = paint(out1, mix(vec3(0.03, 0.09, 0.3), WHITE, dash), blue);
        out1 = paint(out1, vec3(0.75, 0.42, 0.02), stopAt.mul(atBoxes));
        res.assign(vec4(out1, whit));
      });
      return res;
    })().toVar();
    col = laneMix.rgb;
    white = laneMix.a;
    col = paint(col, WHITE, white);
    // the asphalt's edge crumbles into the dirt
    const rag = smoothstep(b.y.sub(0.02), b.y.sub(0.28), e.add(off(g1.r, 0.35)).add(off(g1.g, 0.2)));
    col = mix(col, mix(col, vec3(0.2, 0.165, 0.11).mul(off(g1.r, 0.6).add(1)), 0.75), rag.oneMinus().mul(out));

    // ---- light on it
    const relief = vec3(st.x.sub(0.5), 0, st.y.sub(0.5)).mul(nearK).mul(rubber.mul(-0.5).add(0.62)), geo: N = normalWorldGeometry, nor = normalize(geo.add(relief));
    const rough = clamp(float(0.86).add(off(g1.g, 0.08)).sub(rubber.mul(0.2)).sub(white.mul(0.12)), 0.4, 1);
    // Water: less on the line the cars have dried, more on low ground.
    const dried = smoothstep(3.5, 0.8, abs(x).add(off(run.g, 1.3)).add(off(thin.g, 0.25))).mul(on), mm = mix(trackU.water, trackU.line, dried).mul(low.mul(0.75).add(0.7)).mul(off(g1.b, 0.5).add(1));
    // (Paint takes no water in: it stays bright in the wet.)
    const w = wetted(col, rough, nor, mm, mix(0.45, 0.16, clamp(max(max(white, stripK), inFan1), 0, 1)), off(g2.g, 0.35).add(off(g1.g, 0.3)).add(off(thin.g, 0.25)).add(st.w.sub(0.71).mul(nearK).mul(0.7)));
    return std('circuit paved', { colorNode: vec4(w.col.mul(flood), 1), roughnessNode: w.rough, normalNode: worldN(w.nor), aoNode: w.ao });
  })();

  // ------------------------------------------------------------------------------------------------ grass, gravel, land
  const soft = (() => {
    const a: N = attribute('a', 'vec4'), e: N = a.x, g0: N = a.y, g1a: N = a.z;
    const g1 = grain(p.div(6.7)).toVar(), g2 = grain(turned(p, 71)).toVar(), g3 = grain(turned(p, 610)).toVar(), blade = texture(lawn, p.div(1.9)).rgb.toVar(), peb = texture(pebbles, p.div(1.05)).toVar();
    const nearK = smoothstep(34, 7, dist).toVar(), ragged = off(g1.g, 1.4).add(off(g1.r, 0.8));
    const gravel = step(0.5, g1a).mul(smoothstep(-0.12, 0.12, e.sub(g0).sub(0.15).add(ragged.mul(0.25)))).mul(smoothstep(-0.15, 0.15, g1a.sub(e).add(ragged))).toVar();
    // Mown along the track in strips; drier in patches, bare here and there.
    const dry = clamp(float(0.4).add(off(g2.b, 0.7)).add(off(g2.g, 0.4)).add(off(g1.b, 0.3)), 0, 1), mow = step(0.5, fract(e.div(5.2))).mul(2).sub(1).mul(step(e, 60)).mul(0.055);
    const lum = dot(blade, vec3(0.3, 0.55, 0.15)).div(0.1), green = mix(vec3(0.066, 0.09, 0.034), vec3(0.135, 0.135, 0.058), smoothstep(0.15, 0.6, dry)), sward = mix(green as N, vec3(0.24, 0.2, 0.105), smoothstep(0.58, 0.92, dry));
    let col: N = sward.mul(mix(float(1), lum, nearK.mul(0.6).add(0.4))).mul(off(g1.r, 0.3).add(off(g1.g, 0.22)).add(1).add(mow));
    const bare = smoothstep(0.72, 0.86, dry.add(off(g1.r, 0.3))), soil = vec3(0.21, 0.165, 0.105).mul(off(g1.r, 0.5).add(off(g1.g, 0.3)).add(1));
    col = mix(col, soil, bare.mul(0.8));
    // Fields beyond: each its own colour, with a darker edge.
    const fq = vec2(p.x.mul(0.94).add(p.y.mul(0.34)), p.y.mul(0.94).sub(p.x.mul(0.34))).div(vec2(118, 74)), cell = floor(fq), fh = hash(cell.x.mul(3.1).add(cell.y.mul(17.7))), inF = fract(fq), hedge = min(min(inF.x, inF.x.oneMinus()).mul(118), min(inF.y, inF.y.oneMinus()).mul(74));
    const crop = mix(mix(vec3(0.075, 0.115, 0.035), vec3(0.235, 0.2, 0.1), step(0.42, fh)) as N, vec3(0.17, 0.135, 0.09), step(0.74, fh)).mul(fract(fh.mul(7.7)).mul(0.35).add(0.82)).mul(off(g2.g, 0.3).add(off(g3.b, 0.4)).add(1)).mul(smoothstep(0, 3.5, hedge).mul(0.4).add(0.6));
    col = mix(col, crop, smoothstep(190, 330, e.add(off(g3.g, 160))));
    // Gravel: pale river stones, raked in furrows along the track.
    const rake = sin(e.mul(6.2832 / 0.42).add(off(g1.g, 2.5))).mul(smoothstep(0.16, 0.05, max(fwidth(e), 0.0001))), stone = vec3(0.36, 0.33, 0.275).mul(mix(float(1), peb.z.mul(0.95).add(peb.w.mul(0.45)).add(0.14), nearK)).mul(off(g1.g, 0.16).add(off(g2.b, 0.16)).add(1)).mul(rake.mul(0.09).add(1));
    col = mix(col, stone, gravel);
    const geo: N = normalWorldGeometry, relief = mix(vec3(off(g1.r, 0.5), 0, off(g1.g, 0.5)), vec3(peb.x.sub(0.5), 0, peb.y.sub(0.5)).mul(1.3).mul(nearK), gravel);
    const w = wetted(col, float(0.98), normalize(geo.add(relief)), trackU.water.mul(0.6), 0.34);
    return std('circuit grass', { colorNode: vec4(w.col.mul(flood), 1), roughnessNode: max(w.rough, 0.5), normalNode: worldN(w.nor), polygonOffset: true, polygonOffsetFactor: 1, polygonOffsetUnits: 1 });
  })();

  // ------------------------------------------------------------------------------------------------ kerbs
  const kerbs = (() => {
    const a: N = attribute('a', 'vec4'), s: N = a.x, v: N = a.y, g1 = grain(p.div(2.7)).toVar(), st = texture(stones, p.div(0.8)).toVar(), ps = max(fwidth(s), 0.0008);
    const t = fract(s.div(3)).mul(3), redK = clamp(min(t, float(1.5).sub(t)).div(ps).add(0.5), 0, 1), sausage = step(1.12, v);
    const body = mix(vec3(0.6, 0.59, 0.56), vec3(0.42, 0.028, 0.03), redK), top = mix(vec3(0.55, 0.36, 0.02), body, sausage.oneMinus());
    // black where wheels run over it, chipped, dusty at the back
    const wear = smoothstep(0.42, 0.75, grain(vec2(v.div(3.3), s.div(19))).r).mul(smoothstep(1.1, 0.1, v)).mul(0.62), chip = smoothstep(0.66, 0.82, g1.r.mul(0.6).add(st.z.mul(0.35))).mul(0.6);
    let col: N = mix(mix(top as N, vec3(0.2, 0.19, 0.175), chip) as N, vec3(0.035), wear).mul(off(g1.b, 0.28).add(1));
    // the ridges: a saw across the way one drives
    const fine = smoothstep(0.3, 0.06, ps), saw = fract(s.div(0.3)), tilt = mix(float(0.16), float(-0.3), step(0.7, saw)).mul(fine).mul(sausage.oneMinus());
    col = col.mul(smoothstep(0.62, 0.72, saw).mul(smoothstep(1, 0.8, saw)).mul(fine).mul(-0.4).add(1));
    const geo: N = normalWorldGeometry;
    const w = wetted(col, float(0.62).add(chip.mul(0.25)), normalize(geo.add(vec3(tilt, 0, tilt).mul(0.7))), trackU.water.mul(0.7), 0.2);
    return std('circuit kerbs', { colorNode: vec4(w.col.mul(flood), 1), roughnessNode: w.rough, normalNode: worldN(w.nor), aoNode: w.ao });
  })();

  // ------------------------------------------------------------------------------------------------ barriers
  const barrier = (() => {
    const a: N = attribute('a', 'vec4'), u: N = a.x, y: N = a.y, kind: N = floor(a.z.add(0.5)).toVar(), geo: N = normalWorldGeometry, up = step(0.5, geo.y);
    const is = (k: number): N => step(abs(kind.sub(k)), 0.5), g1 = grain(vec2(u.div(5.1), y.div(3))).toVar(), g2 = grain(vec2(u.div(1.7), y.div(23).add(0.3))).toVar(), pu = max(fwidth(u), 0.0008), py = max(fwidth(y), 0.0008);
    const along = vec3(geo.z, 0, geo.x.negate());
    // concrete blocks of 4 m
    const jointC = band(fract(u.div(4)).sub(0.5).abs().sub(0.5).mul(4), 0.02, pu), streak = smoothstep(0.5, 0.85, g2.g).mul(up.oneMinus()).mul(0.35);
    const conc = vec3(0.37, 0.36, 0.33).mul(off(g1.g, 0.24).add(off(g1.b, 0.22)).add(1).sub(streak)).mul(jointC.mul(0.6).oneMinus()).mul(smoothstep(-0.05, 0.3, y).mul(0.35).add(0.65));
    // steel rail: three W beams, galvanised
    const beam = fract(y.sub(0.18).div(0.267)), bendN = sin(beam.mul(12.566)).mul(0.75).mul(smoothstep(0.1, 0.03, py)), gap = smoothstep(0.06, 0.0, min(beam, beam.oneMinus()));
    const zinc = vec3(0.33, 0.34, 0.345).mul(off(g1.b, 0.3).add(off(g2.r, 0.16)).add(1)).mul(gap.mul(0.72).oneMinus()).mul(band(fract(u.div(4)).sub(0.5).abs().sub(0.5).mul(4), 0.03, pu).mul(0.35).oneMinus());
    // tyres: stacks of six, painted in blocks of dark red and white, strapped
    const col6 = u.div(0.62), round = fract(col6).sub(0.5).mul(2), tier = fract(y.div(0.2)).sub(0.5).mul(2), nearT = smoothstep(0.14, 0.04, pu), block = step(0.5, fract(floor(col6).div(12)));
    const rubberC = mix(vec3(0.34, 0.028, 0.034), vec3(0.6, 0.59, 0.56), block).mul(off(g1.g, 0.34).add(off(hash(floor(col6).add(floor(y.div(0.2)).mul(7.7))), 0.18)).add(0.95)), groove = max(smoothstep(0.62, 1, abs(round)), smoothstep(0.6, 1, abs(tier))).mul(nearT.mul(0.4).add(0.35));
    const holes = smoothstep(0.62, 0.5, vec2(round, fract(y.sub(1.15).div(0.62)).sub(0.5).mul(2)).length()), tyre = mix(rubberC.mul(groove.oneMinus()), vec3(0.02).add(rubberC.mul(0.5).mul(holes.oneMinus())), up);
    const steel = vec3(0.2, 0.205, 0.21).mul(off(g1.g, 0.2).add(1));
    // the pit wall: maroon boards with an orange panel now and then
    const panel = floor(u.div(3)), pitC = mix(vec3(0.225, 0.014, 0.026), vec3(0.62, 0.2, 0.02), step(0.86, hash(panel))).mul(band(fract(u.div(3)).sub(0.5).abs().sub(0.5).mul(3), 0.015, pu).mul(0.6).oneMinus()).mul(off(g1.g, 0.12).add(1)), pitW = mix(pitC, conc, step(y, 0.16));
    // boards: 8 m each. (The gradient is taken before the picture's edge, so no seam shows there.)
    const bu = u.div(8.4), bi = floor(bu), which = floor(hash(bi).mul(15.99)), bv = clamp(y.sub(0.12).div(0.88), 0.01, 0.99), at = vec2(fract(bu), float(1).sub(which.add(float(1).sub(bv)).mul(104 / 2048)));
    const isPic = is(WALL.picture), uvw = mix(at, a.xy, isPic) as N, gx = mix(vec2(dFdx(bu), dFdx(y).mul(104 / 2048 / 0.88)), vec2(dFdx(a.x), dFdx(a.y)), isPic), gy = mix(vec2(dFdy(bu), dFdy(y).mul(104 / 2048 / 0.88)), vec2(dFdy(a.x), dFdy(a.y)), isPic);
    const pic = (texture(signs, uvw) as N).grad(gx, gy).rgb.mul(0.86), board = mix(steel, pic.mul(off(g1.g, 0.12).add(0.97)), max(step(0.12, y), isPic));
    let col: N = conc.mul(is(WALL.concrete)).add(zinc.mul(is(WALL.rail))).add(tyre.mul(is(WALL.tyres))).add(steel.mul(is(WALL.steel))).add(pitW.mul(is(WALL.pit))).add(board.mul(max(is(WALL.boards), isPic)));
    // mud and grass stains at the foot
    col = mix(col, vec3(0.16, 0.125, 0.08), smoothstep(0.28, 0, y.add(off(g1.g, 0.25))).mul(up.oneMinus()).mul(isPic.oneMinus()).mul(0.5));
    const n = normalize(geo.add(along.mul(round.mul(0.85).mul(nearT).mul(is(WALL.tyres)).mul(up.oneMinus()))).add(vec3(0, 1, 0).mul(tier.mul(0.5).mul(nearT).mul(is(WALL.tyres)).mul(up.oneMinus()).add(bendN.mul(is(WALL.rail))))));
    const rough = float(0.92).sub(is(WALL.rail).mul(0.42)).sub(is(WALL.steel).mul(0.35)).sub(max(is(WALL.boards), max(isPic, is(WALL.pit))).mul(0.4)).sub(wetU.wet.mul(0.25));
    return std('circuit barriers', { colorNode: vec4(col.mul(flood).mul(wetU.wet.mul(is(WALL.concrete).add(is(WALL.tyres))).mul(-0.35).add(1)), 1), roughnessNode: rough, metalnessNode: is(WALL.rail).add(is(WALL.steel)).mul(0.55), normalNode: worldN(n) });
  })();

  // Catch fence: 8 cm diamonds and a cable every 60 cm. Far off, where single wires are finer than a pixel, an even veil.
  const fence = (() => {
    const a: N = attribute('a', 'vec2'), w = 0.0022, px = max(max(fwidth(a.x), fwidth(a.y)), 0.0005), wire = (t: N, every: number, half: number): N => band(fract(t.div(every)).sub(0.5).abs().sub(0.5).mul(every), half, px);
    const far = smoothstep(0.012, 0.05, px), mesh = clamp(wire(a.x.add(a.y), 0.085, w).add(wire(a.x.sub(a.y), 0.085, w)), 0, 1), cable = wire(a.y, 0.62, 0.006);
    // a round steel post every 4 m
    const pu = max(fwidth(a.x), 0.0005), across = fract(a.x.div(4).add(0.5)).sub(0.5).mul(4), post = band(across, 0.05, pu), round = across.div(0.05).clamp(-1, 1);
    const m = new THREE.MeshStandardNodeMaterial({ roughness: 0.5, metalness: 0.5, transparent: true, depthWrite: false, side: THREE.DoubleSide });
    m.name = 'circuit fence';
    Object.assign(m, { colorNode: vec4(mix(vec3(0.13, 0.133, 0.137), vec3(0.3, 0.305, 0.31).mul(round.mul(round).mul(-0.55).add(round.mul(0.2)).add(1)), post).mul(flood), 1), opacityNode: clamp(max(mix(mesh, float(0.09), far).add(cable.mul(0.8)), post), 0, 1) });
    return m;
  })();
  return { paved, soft, kerbs, barrier, fence, textures: [noise, stones, pebbles, lawn, signs] };
}
