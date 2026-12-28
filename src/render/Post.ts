import * as THREE from 'three/webgpu';
import {
  texture, pass, renderOutput, uniform, vec2, vec3, vec4, uv, smoothstep, step, length, mix, float, luminance, mrt, output, velocity,
  Fn, If, Loop, Break, getViewPosition, getScreenPosition, dFdx, dFdy, normalize, cross, abs, dot, reflect, min, max,
  floor, fract, sin, time, pow, mx_noise_float, clamp, textureSize,
} from 'three/tsl';
import { lineMap, lineU, puddleMask, wetU } from '../env/Wet';
import { waterSlope } from '../env/Water';
import { bloom } from 'three/addons/tsl/display/BloomNode.js';
import { fxaa } from 'three/addons/tsl/display/FXAANode.js';
import { traa } from 'three/addons/tsl/display/TRAANode.js';
import { smaa } from 'three/addons/tsl/display/SMAANode.js';
import { sharpen } from 'three/addons/tsl/display/SharpenNode.js';
import { ao } from 'three/addons/tsl/display/GTAONode.js';
import type { Quality } from '../game/Save';
import { stillness } from './createRenderer';
import { wake } from './wake';
import { MistPass, type Mist } from './MistPass';
import { pacing } from '../core/pacing';

interface Preset {
  /** Pixel ratio cap. */
  pr: number;
  shadow: number;
  bloom: boolean;
  aa: 'none' | 'fxaa' | 'taa' | 'smaa';
  /** Ambient occlusion resolution scale; 0 turns it off. */
  ao: number;
  /** Multisampling of the scene, on top of `aa`: costly in memory traffic, which is what a laptop's graphics chip has least of. */
  msaa: 0 | 2 | 4;
}

/** The cheap ambient occlusion: a third of the resolution and few samples. Kept on for as long as the machine copes. */
const LIGHT_AO = 0.35;

const PRESETS: Record<Quality, Preset> = {
  low: { pr: 0.75, shadow: 1024, bloom: false, aa: 'fxaa', ao: 0, msaa: 0 },
  medium: { pr: 1, shadow: 2048, bloom: true, aa: 'smaa', ao: LIGHT_AO, msaa: 4 },
  high: { pr: 1.5, shadow: 2048, bloom: true, aa: 'smaa', ao: 0.5, msaa: 4 },
  ultra: { pr: 2, shadow: 4096, bloom: true, aa: 'smaa', ao: 0.5, msaa: 4 },
};

/**
 * Render pipeline: scene (+ normals and motion vectors) → ambient occlusion →
 * temporal AA (Smooth only) → bloom → tone mapping (AgX) → grade + vignette →
 * SMAA and a light sharpen (Sharp, the default). Quality presets set resolution, shadows and effects; dynamic
 * resolution scales the pixel ratio to hold the frame rate.
 */
export class Post {
  private pipeline: THREE.RenderPipeline | null = null;
  private scenePass: ReturnType<typeof pass> | null = null;
  private preset: Preset = PRESETS.medium;
  /**
   * Dynamic resolution scale applied on top of the preset: down to 0.8 first, then (once
   * ambient occlusion is off) to 0.65, and 0.5 with the street thinned out; SMAA and the sharpen keep edges clean.
   */
  private dyn = 1;
  private frameAvg = 16;
  private holdTimer = 0;
  dynamic = true;
  private grade = {
    saturation: uniform(1.08),
    warmth: uniform(0.02),
    vignette: uniform(0.28),
  };
  private bloomNode: ReturnType<typeof bloom> | null = null;
  /** The pipeline and passes in use, to free when it is rebuilt. */
  private owned: { dispose?: () => void }[] = [];
  /** Smoke and spray of a race, drawn small and laid over the scene (null in the city: nothing of it is built). */
  private mist: Mist | null = null;
  setMist(m: Mist | null) {
    if (m === this.mist) return;
    this.mist = m;
    if (this.pipeline) this.build();
  }
  /** The air of the race, if there is one. */
  get air() {
    return this.mist;
  }
  /** Drawn on top of the finished picture, straight to the screen (a race's rear-view mirror). */
  overlay: (() => void) | null = null;

  /**
   * A small picture that can take the scene with the shaders already made for the big one: same formats,
   * same samples a pixel. (`alike` tells when it has to be made again: the quality changed.)
   */
  picture(w: number, h: number) {
    const t = new THREE.RenderTarget(w, h, { type: this.renderer.getOutputBufferType(), samples: this.scenePass?.options.samples ?? this.renderer.samples, depthBuffer: true });
    t.texture.name = 'output';
    t.depthTexture = new THREE.DepthTexture(w, h);
    return t;
  }
  get alike() {
    return `${this.builtFor}|${this.scenePass?.options.samples ?? this.renderer.samples}`;
  }

  /** The colours the finished picture is given, for a picture laid beside it (without the dark corners). */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  graded(rgb: any): any {
    // AgX is gentle and greyish: an S-curve gives the picture back its depth, with cool shadows and warm lights.
    const g = this.grade, flat = clamp(rgb, 0, 1);
    const curve = mix(flat, flat.mul(flat).mul(vec3(3).sub(flat.mul(2))), 0.42);
    const tone = luminance(curve);
    const rgb2 = curve.add(mix(vec3(-0.008, 0, 0.014), vec3(0.012, 0.004, -0.012), tone));
    const sat = mix(vec3(luminance(rgb2)), rgb2, g.saturation);
    return sat.add(vec3(g.warmth, g.warmth.mul(0.3), g.warmth.mul(-0.6)));
  }

  /** How strongly AO darkens the image (0..1). */
  private aoStrength = uniform(0.85);

  /** Screen aspect for the lens drops (kept round). */
  private aspect = uniform(1);

  constructor(private renderer: THREE.WebGPURenderer, private scene: THREE.Scene, private camera: THREE.PerspectiveCamera, private sun: THREE.DirectionalLight) {}

  private quality: Quality = 'medium';
  private remembered(): { dyn: number; trim: 0 | 1 | 2; shed?: boolean; light?: boolean } | null {
    try {
      const v = JSON.parse(localStorage.getItem('carwala:pace') ?? 'null') as { q: Quality; dyn: number; trim: 0 | 1 | 2; shed?: boolean; light?: boolean } | null;
      return v && v.q === this.quality && v.dyn >= 0.5 && v.dyn <= 1 && v.trim >= 0 && v.trim <= 2 ? v : null;
    } catch {
      return null;
    }
  }
  private remember() {
    try {
      localStorage.setItem('carwala:pace', JSON.stringify({ q: this.quality, dyn: this.dyn, trim: this.trim, shed: this.shed, light: this.light }));
    } catch {
      // Private window: start from full resolution next time.
    }
  }

  /** Frames left after a change of quality in which everything is prepared afresh. */
  private fresh = 0;
  /** What the pipeline was last built for. */
  private builtFor = '';
  setQuality(q: Quality, aa: 'sharp' | 'smooth' = 'sharp') {
    // Any other setting (volume, subtitles…) comes through here too: nothing to rebuild for those.
    const want = `${q}|${aa}|${this.dynamic}`;
    if (want === this.builtFor) return;
    this.builtFor = want;
    const base = PRESETS[q];
    this.preset = aa === 'smooth' && base.aa === 'smaa' ? { ...base, aa: q === 'medium' ? 'fxaa' : 'taa', msaa: q === 'medium' ? base.msaa : 0 } : base;
    this.quality = q;
    this.shed = this.light = false;
    this.slow = this.late = this.early = 0;
    // Carry on where this machine settled last time, rather than stutter down to it on every start.
    const was = this.dynamic ? this.remembered() : null;
    this.dyn = was?.dyn ?? 1;
    this.trim = was?.trim ?? 0;
    this.patience = 20;
    for (let i = was?.shed ? 2 : was?.light ? 1 : 0; i > 0 && !this.shed; i--) this.lighten();
    const s = this.preset.shadow;
    this.sun.shadow.mapSize.set(s, s);
    this.sun.shadow.map?.dispose();
    this.sun.shadow.map = null as never;
    this.fresh = 120;
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = q === 'low' ? THREE.BasicShadowMap : THREE.PCFShadowMap;
    this.build();
    this.applySize();
  }

  /**
   * What goes when the machine is behind (picked again with the quality): first multisampling and the
   * fine contact shading (SMAA and a cheaper shading stay), then the shading altogether.
   */
  private lighten() {
    const light = !this.light && this.preset.ao > LIGHT_AO;
    this.light = true;
    this.shed = !light;
    this.preset = { ...this.preset, ao: light ? LIGHT_AO : 0, msaa: 0 };
  }

  private build() {
    // (Not while a compile is on: it goes on over several frames and needs the pass it began with.)
    if ((this.rebuild = this.compiling > 0)) return;
    const p = this.preset;
    // The old passes' pictures go back to the graphics chip.
    for (const n of this.owned.splice(0)) n.dispose?.();
    this.bloomNode = null;
    if (!p.bloom && p.aa === 'none') {
      this.pipeline = null;
      this.scenePass = null;
      return;
    }
    const pipeline = new THREE.RenderPipeline(this.renderer);
    pipeline.outputColorTransform = false;
    const own = <T>(n: T): T => (this.owned.push(n as { dispose?: () => void }), n);
    own(pipeline);
    const scenePass = own((this.scenePass = pass(this.scene, this.camera, { samples: p.msaa })));
    const taa = p.aa === 'taa';
    // Motion vectors are a second full-size picture: only for the pass that reads them.
    if (taa) scenePass.setMRT(mrt({ output, velocity }));
    let color = scenePass.getTextureNode('output') as ReturnType<typeof scenePass.getTextureNode> | ReturnType<typeof vec4>;
    const depth = scenePass.getTextureNode('depth');
    if (p.ao > 0) {
      // Normals are reconstructed from depth: the city is mostly flat faces,
      // and it saves a full-screen render target.
      const aoPass = own(ao(depth, null as never, this.camera));
      aoPass.resolutionScale = p.ao;
      // Street scale: wall bases, kerbs, under cars and awnings.
      aoPass.radius.value = 1.6;
      aoPass.scale.value = 1.6;
      aoPass.distanceFallOff.value = 1;
      aoPass.thickness.value = 1.5;
      aoPass.samples.value = p.ao >= 0.75 ? 16 : p.ao >= 0.5 ? 12 : 8;
      aoPass.useTemporalFiltering = taa;
      // Few samples a pixel leave a speckle that repeats every few pixels: averaged away over four taps,
      // each counting only if it lies on the same surface (so no halos round a car or a post).
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const aoTex = aoPass.getTextureNode() as any, inv = uniform(this.camera.projectionMatrixInverse);
      const smooth = Fn(() => {
        const at = uv(), px = vec2(1).div(vec2(textureSize(aoTex) as never));
        const z = getViewPosition(at, depth.sample(at).r, inv).z.toVar();
        const sum = aoTex.sample(at).r.mul(0.5).toVar(), w = float(0.5).toVar();
        for (const [x, y] of [[-1.5, -0.5], [0.5, -1.5], [1.5, 0.5], [-0.5, 1.5]]) {
          const q = at.add(px.mul(vec2(x, y)));
          const k = max(float(1).sub(abs(getViewPosition(q, depth.sample(q).r, inv).z.sub(z)).div(z.negate().mul(0.02).add(0.05))), 0).toVar();
          sum.addAssign(aoTex.sample(q).r.mul(k));
          w.addAssign(k);
        }
        return sum.div(w);
      })();
      const occ = mix(float(1), smooth, this.aoStrength);
      const c = scenePass.getTextureNode('output');
      color = vec4(c.rgb.mul(occ), c.a);
    }
    if (taa) {
      color = own(traa(color, depth, scenePass.getTextureNode('velocity'), this.camera)) as never;
    }
    let hdr = color;
    const sceneTex = scenePass.getTextureNode('output');
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    let air: any = null;
    if (this.mist) {
      const m = own(new MistPass(this.mist, this.camera, this.quality === 'low' ? 0.4 : 0.5));
      this.mist.attach(scenePass.renderTarget.depthTexture as THREE.DepthTexture, this.camera);
      air = m.getTextureNode('output');
    }
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const under = (c: any) => (air ? vec4(c.rgb.mul(float(1).sub(air.a)).add(air.rgb), c.a) : c);
    if (p.bloom) {
      this.bloomNode = own(bloom(under(color) as never, 0.32, 0.45, 0.88));
      if (!air) hdr = color.add(this.bloomNode) as typeof color;
    }
    // Rain: reflections in the wet road, then drops on the lens.
    hdr = this.wetReflections(hdr, sceneTex, depth) as never;
    if (air) {
      hdr = under(hdr) as never;
      if (this.bloomNode) hdr = (hdr as ReturnType<typeof vec4>).add(this.bloomNode) as never;
    }
    hdr = this.lensDrops(hdr, sceneTex, air) as never;
    // Tone map + sRGB, then grade in display space.
    // (Water marks itself with an alpha of 0, which bloom covers up; without bloom the lakes would come out black.)
    const out = renderOutput(p.bloom ? hdr : vec4((hdr as ReturnType<typeof vec4>).rgb, 1));
    const g = this.grade;
    const graded = (() => {
      const warm = this.graded(out.rgb);
      const d = length(uv().sub(0.5).mul(vec4(1.15, 1, 0, 0).xy));
      const vig = float(1).sub(smoothstep(0.35, 0.85, d).mul(g.vignette));
      return vec4(warm.mul(vig), 1);
    })();
    // TAA softens, so it gets a firmer sharpen; SMAA keeps edges crisp and a light
    // sharpen brings out texture detail.
    pipeline.outputNode =
      p.aa === 'fxaa' ? fxaa(graded) : p.aa === 'taa' ? own(sharpen(graded, 0.8, true)) : p.aa === 'smaa' ? own(sharpen(own(smaa(graded)) as never, 0.35, false)) : graded;
    this.pipeline = pipeline;
  }

  /**
   * Wet-road reflections, the way GTA-style rain reads at night: on flat, upward-facing
   * ground (normal from the depth buffer) a ray is marched up the mirror direction through
   * the depth buffer (14 growing steps, 4 refinement); what it hits is mixed in by Fresnel,
   * strongest in the puddles (the same pattern the road material uses). Lights also smear
   * into vertical streaks through the bloom texture, as they do on real wet asphalt.
   * Skipped entirely (one uniform branch) when the roads are dry.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private wetReflections(hdr: any, sceneTex: any, depth: any) {
    const cam = this.camera;
    const projInv = uniform(cam.projectionMatrixInverse);
    const proj = uniform(cam.projectionMatrix);
    const camWorld = uniform(cam.matrixWorld);
    const viewM = uniform(cam.matrixWorldInverse);
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const glow = this.preset.bloom && this.bloomNode ? (this.bloomNode as unknown as { getTextureNode(): any }).getTextureNode() : null;
    return Fn(() => {
      const res = vec4(hdr).toVar();
      const uvc = uv();
      // Ponds and fountains mark themselves with an alpha of 0 (Water.ts); they mirror in any weather.
      const lake = float(1).sub(clamp(sceneTex.sample(uvc).a, 0, 1)).toVar();
      If(wetU.wet.greaterThan(0.03).or(lake.greaterThan(0.5)), () => {
        const vp = getViewPosition(uvc, depth.sample(uvc).r, projInv).toVar();
        const nv = normalize(cross(dFdx(vp), dFdy(vp)));
        const upV = viewM.mul(vec4(0, 1, 0, 0)).xyz.toVar();
        const wp = camWorld.mul(vec4(vp, 1)).xyz;
        const camY = camWorld.mul(vec4(0, 0, 0, 1)).y;
        const dist = vp.z.negate();
        const flat = max(smoothstep(0.94, 0.99, abs(dot(nv, upV))), smoothstep(0.5, 0.9, lake))
          .mul(smoothstep(camY.sub(0.25), camY.sub(0.6), wp.y))
          .mul(smoothstep(260, 90, dist));
        const V = normalize(vp);
        const cosV = max(dot(V.negate(), upV), 0);
        const fres = float(0.02).add(pow(float(1).sub(cosV), 5).mul(0.98));
        const pud = puddleMask(wp.xz, wetU.puddle);
        const k = flat.mul(fres).mul(mix(wetU.wet.mul(0.3).add(pud.mul(wetU.wet).mul(0.6)), float(1.15), lake)).min(1).toVar();
        // (At the circuit only: the dry line doesn't mirror.)
        if (this.mist) k.mulAssign(float(1).sub(texture(lineMap, wp.xz.sub(lineU.box.xy).mul(lineU.box.zw), 0).r.mul(lineU.k).mul(lineU.on)));
        // Water is never a perfect mirror: a slow sideways wobble (more on the bare wet asphalt).
        const wob = vec2(0).toVar();
        If(k.greaterThan(0.01), () => {
          If(lake.greaterThan(0.5), () => {
            const s = waterSlope(wp.xz), sv = viewM.mul(vec4(s.x, 0, s.y, 0));
            wob.assign(vec2(sv.x.mul(0.35), sv.z.mul(-0.5)));
          }).Else(() => {
            wob.x.assign(mx_noise_float(vec3(wp.x.mul(2.2), 0, wp.z.mul(2.2))).mul(mix(0.009, 0.003, pud)));
          });
          const R = reflect(V, upV).toVar();
          const pos = vp.add(upV.mul(0.04)).toVar();
          const prev = vec3(pos).toVar();
          const stepLen = float(0.3).add(dist.mul(0.01)).toVar();
          const hit = float(0).toVar();
          const hitUV = vec2(0).toVar();
          Loop(14, () => {
            prev.assign(pos);
            pos.addAssign(R.mul(stepLen));
            stepLen.mulAssign(1.33);
            const suv = getScreenPosition(pos, proj).toVar();
            If(suv.x.lessThan(0).or(suv.x.greaterThan(1)).or(suv.y.lessThan(0)).or(suv.y.greaterThan(1)).or(pos.z.greaterThan(-0.1)), () => {
              Break();
            });
            const sz = getViewPosition(suv, depth.sample(suv).r, projInv).z;
            const diff = sz.sub(pos.z);
            If(diff.greaterThan(0).and(diff.lessThan(stepLen.mul(0.9).add(0.5))), () => {
              // Refine between the last two steps.
              const a = vec3(prev).toVar();
              const b = vec3(pos).toVar();
              Loop(4, () => {
                const m = a.add(b).mul(0.5).toVar();
                const muv = getScreenPosition(m, proj);
                const mz = getViewPosition(muv, depth.sample(muv).r, projInv).z;
                If(mz.greaterThan(m.z), () => {
                  b.assign(m);
                }).Else(() => {
                  a.assign(m);
                });
              });
              hitUV.assign(getScreenPosition(b, proj));
              hit.assign(1);
              Break();
            });
          });
          If(hit.greaterThan(0), () => {
            const edge = smoothstep(0, 0.06, min(min(hitUV.x, hitUV.y), min(float(1).sub(hitUV.x), float(1).sub(hitUV.y))));
            const kk = k.mul(edge);
            // Blurred along the screen's vertical, the way reflections smear on a wet road.
            const huv = hitUV.add(wob);
            const refl = sceneTex.sample(huv).rgb.mul(0.4)
              .add(sceneTex.sample(huv.add(vec2(0, 0.012))).rgb.mul(0.3))
              .add(sceneTex.sample(huv.sub(vec2(0, 0.012))).rgb.mul(0.3));
            res.rgb.assign(mix(res.rgb, refl, kk));
            if (glow) {
              // Lights stretch into streaks down the road (rough, rippled water).
              const st = glow.sample(huv).rgb.mul(0.6)
                .add(glow.sample(huv.add(vec2(0, 0.04))).rgb.mul(0.45))
                .add(glow.sample(huv.sub(vec2(0, 0.04))).rgb.mul(0.45));
              res.rgb.addAssign(st.mul(kk).mul(1.4));
            }
          });
          // Floodlights, lamps of stands and cars are too small for the march above to find. On a circuit's wet asphalt
          // their glow is looked up where a mirror would show it, and drawn out towards the eye. (Not on the grass.)
          if (this.mist && glow) If(R.z.lessThan(-0.15).and(lake.lessThan(0.5)), () => {
            const m = getScreenPosition(R.mul(300), proj), c = res.rgb, sum = vec3(0).toVar();
            // (Close enough together to be a streak and not a row of lamps, a little broken by the roughness of the road.)
            const h = fract(sin(dot(floor(uvc.mul(vec2(this.aspect, 1).mul(540))), vec2(127.1, 311.7))).mul(43758.5453)).sub(0.5).mul(0.016);
            for (const [o, w] of [[-0.03, 0.3], [0, 0.4], [0.03, 0.38], [0.06, 0.34], [0.09, 0.3], [0.125, 0.26], [0.16, 0.2], [0.2, 0.14], [0.24, 0.08]]) {
              const at = m.sub(vec2(0, h.add(o))).add(wob.mul(1.6));
              sum.addAssign(glow.sample(at).rgb.mul(step(0, at.y)).mul(step(0, at.x)).mul(step(at.x, 1)).mul(w));
            }
            const grass = smoothstep(1.08, 1.25, c.g.div(max(c.r, c.b).add(0.001)));
            res.rgb.addAssign(sum.mul(flat).mul(wetU.wet).mul(fres.mul(0.9).add(0.09)).mul(mix(0.8, 1.2, pud)).mul(float(1).sub(grass))
              .mul(float(1).sub(texture(lineMap, wp.xz.sub(lineU.box.xy).mul(lineU.box.zw), 0).r.mul(lineU.k).mul(lineU.on))));
          });
        });
      });
      return res;
    })();
  }

  /**
   * Raindrops on the camera lens (chase cameras): small round drops that bead up, refract
   * the street behind them upside-down, slide a little and evaporate; two sizes on a grid.
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private lensDrops(hdr: any, sceneTex: any, air: any = null) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const h21 = (p: any) => fract(sin(dot(p, vec2(127.1, 311.7))).mul(43758.5453));
    return Fn(() => {
      const res = vec4(hdr).toVar();
      If(wetU.lens.greaterThan(0.01), () => {
        const uvc = uv();
        const off = vec2(0).toVar();
        const mask = float(0).toVar();
        for (const [scale, seed, slide] of [[6, 0, 0.012], [11, 37, 0.02]] as const) {
          const q = vec2(uvc.x.mul(this.aspect), uvc.y).mul(scale).toVar();
          // Some columns of drops creep down the lens.
          const colH = h21(vec2(floor(q.x), seed + 3));
          q.y.subAssign(time.mul(slide * scale).mul(colH.greaterThan(0.7).select(colH, float(0))));
          const cell = floor(q);
          const f = fract(q).sub(0.5);
          const h1 = h21(cell.add(seed));
          const h2 = h21(cell.add(seed + 11.3));
          const life = fract(time.mul(h1.mul(0.08).add(0.04)).add(h2));
          const present = smoothstep(0.02, 0, h1.sub(wetU.lens.mul(0.12)));
          const c = vec2(h2.sub(0.5), h1.sub(0.5)).mul(0.45);
          const r = h2.mul(0.12).add(0.1).mul(smoothstep(1, 0.55, life)).mul(smoothstep(0, 0.04, life));
          const dv = f.sub(c).mul(vec2(1, 0.88));
          const d = length(dv);
          const m = smoothstep(r, r.mul(0.7), d).mul(present);
          off.addAssign(dv.div(max(r, 0.01)).mul(m).mul(-0.9 / scale));
          mask.assign(max(mask, m));
        }
        if (air) this.visorStreaks(uvc, off, mask, h21);
        const ruv = uvc.add(off.mul(vec2(1, this.aspect)).mul(0.5));
        let refr = sceneTex.sample(ruv).rgb;
        if (air) refr = refr.mul(float(1).sub(air.sample(ruv).a)).add(air.sample(ruv).rgb);
        // Mostly clear water: a light bend of the view, not dark rings.
        res.rgb.assign(mix(res.rgb, refr, mask.mul(0.55)));
      });
      return res;
    })();
  }

  /**
   * Water on a visor at speed: beads the wind drives from the middle outwards, each drawing a wet trail
   * behind it, that let go at the edge. (On the lens of the chase camera there is none of it.)
   */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  private visorStreaks(uvc: any, off: any, mask: any, h21: any) {
    If(wetU.visor.greaterThan(0.02), () => {
      const c = vec2(uvc.x.sub(0.5).mul(this.aspect), uvc.y.sub(0.36)).toVar(), r = length(c).toVar(), dir = c.div(max(r, 0.001)).toVar();
      // Lanes fanning out from where the wind meets the visor.
      for (const [lanes, seed, sp] of [[44, 5, 0.32], [71, 23, 0.5]] as const) {
        const a = dir.y.div(abs(dir.x).add(abs(dir.y))).mul(dir.x.sign()).add(dir.x.sign().mul(2)).add(4).mul(lanes / 8).toVar();
        const lane = floor(a), h = h21(vec2(lane, seed)), h2 = h21(vec2(lane, seed + 9.1));
        const t = fract(r.mul(1.1).sub(time.mul(wetU.visor.mul(sp).mul(h.mul(0.8).add(0.6)))).add(h2)).toVar();
        // The head of the bead (t near 1) and the trail it leaves.
        const across = fract(a).sub(0.5).mul(2), wide = r.mul(0.5).add(0.2);
        const head = smoothstep(0.93, 0.965, t).mul(smoothstep(1, 0.985, t)), trail = smoothstep(0.35, 0.95, t).mul(smoothstep(0.97, 0.94, t)).mul(0.4);
        const body = smoothstep(0.75, 0.1, abs(across).div(wide)).mul(head.add(trail)).mul(smoothstep(0.1, 0.3, r)).mul(smoothstep(0, 0.05, wetU.lens.mul(0.75).sub(h))).toVar();
        off.addAssign(vec2(dir.y.negate(), dir.x).mul(across).mul(body).mul(-0.05));
        mask.assign(max(mask, body));
      }
    });
  }

  /** Weather/time can push the grade (e.g. greyer in the rain, warm in dust). */
  setGrade(saturation: number, warmth: number) {
    this.grade.saturation.value = saturation;
    this.grade.warmth.value = warmth;
  }

  /** Rain and fog flatten the light, so contact shadows soften too. */
  setAO(strength: number) {
    this.aoStrength.value = strength;
  }

  setBloom(strength: number) {
    if (this.bloomNode) this.bloomNode.strength.value = strength;
  }

  /** Extra resolution for close looks at a small scene (the garage), and the dynamic scale to go back to. */
  private extra = 1;
  private dynBefore = 1;
  detail(k: number) {
    if (k === this.extra) return;
    if (k > 1) this.dynBefore = this.dyn;
    this.dyn = k > 1 ? 1 : this.dynBefore;
    this.extra = k;
    this.applySize();
  }

  applySize() {
    // (Not under the feet of a compile that goes on over several frames: it is for the pictures as they are.)
    if ((this.resize = this.compiling > 0)) return;
    const base = Math.min(window.devicePixelRatio || 1, this.preset.pr);
    const pr = Math.max(base, Math.min(2, base * this.extra)) * this.dyn;
    this.renderer.setPixelRatio(pr);
    this.renderer.setSize(window.innerWidth, window.innerHeight, false);
    this.camera.aspect = window.innerWidth / window.innerHeight;
    this.aspect.value = this.camera.aspect;
    this.camera.updateProjectionMatrix();
  }

  /** The last drop in resolution, until it is known whether it helped; seconds left of not trying again. */
  private trial: { dyn: number; avg: number } | null = null;
  private pinned = 0;

  /** Call once per frame with the last frame's duration (ms). */
  private failScale = 1;
  private slow = 0;
  /** One step lighter (see lighten); all the way. */
  private light = false;
  private shed = false;
  private failAge = 99;

  /**
   * How much of the scene to thin out when fewer pixels aren't enough, because the processor and not
   * the graphics chip is what's slow: 0 nothing, 1 far street detail, 2 also part of the crowd and
   * traffic. The game applies it (see Game.setTrim).
   */
  trim: 0 | 1 | 2 = 0;
  private late = 0;
  private early = 0;
  /** Seconds of calm before trying the next level up; doubles when that turns out too much. */
  private patience = 20;

  private thin(dt: number) {
    this.late = this.frameAvg > 20 ? this.late + dt : 0;
    this.early = this.frameAvg < 17.4 && pacing.divisor === 1 ? this.early + dt : 0;
    if (this.trim < 2 && this.late > 3 && (this.dyn <= 0.851 || this.pinned > 0)) {
      if (this.trimAge < 15) this.patience = Math.min(300, this.patience * 2);
      this.trim++;
      this.late = this.trimAge = 0;
      this.remember();
    } else if (this.trim > 0 && this.early > this.patience) {
      this.trim--;
      this.early = this.trimAge = 0;
      this.remember();
    }
    this.trimAge += dt;
  }
  private trimAge = 99;

  adapt(frameMs: number, dt: number) {
    if (!this.dynamic || this.busy || this.compiling) return;
    // Judge frames against the cadence the loop is holding (see pacing.ts), in 60 Hz terms:
    // at a steady 30 on a 60 Hz screen, a 33 ms frame is on time.
    const norm = (frameMs * (1000 / 60)) / (pacing.divisor * pacing.vsyncMs);
    this.frameAvg += (Math.min(norm, 100) - this.frameAvg) * Math.min(1, dt * 2);
    this.thin(dt);
    // Fewer pixels weren't enough: drop ambient occlusion and multisampling (about 5 ms on a modest GPU) until the quality changes.
    if (!this.shed && (this.preset.ao > 0 || this.preset.msaa > 0) && this.dyn <= 0.851 && this.frameAvg > 20) {
      this.slow += dt;
      if (this.slow > 1.5) {
        this.lighten();
        this.build();
        this.remember();
        this.slow = 0;
        console.info(`Post: ${this.preset.ao ? 'lighter' : 'no'} ambient occlusion and no multisampling, to hold the frame rate`);
      }
    } else this.slow = 0;
    this.pinned -= dt;
    this.holdTimer -= dt;
    if (this.holdTimer > 0) return;
    // frameMs is the frame interval, so at vsync it sits near 16.7 ms: drop
    // when frames are being missed, creep back up after a calm spell, and
    // remember the scale that failed so it doesn't oscillate.
    this.failAge += dt;
    // Did fewer pixels help? If frames take as long as before, the processor is what's slow: a blurred picture
    // would buy nothing, so take the sharp one back and leave it for a while (thin() cuts the work instead).
    const was = this.trial;
    if (was) {
      this.trial = null;
      if (this.frameAvg > was.avg * 0.93) {
        this.dyn = was.dyn;
        this.pinned = 45;
        this.holdTimer = 2;
        this.applySize();
        this.remember();
        return;
      }
    }
    if (this.pinned > 0) {
      pacing.resAtFloor = this.trim === 2;
      return;
    }
    let next = this.dyn;
    // With the street already thinned out too (a laptop saving battery, say), half resolution beats a slideshow.
    const floor = this.shed || this.preset.ao === 0 ? (this.trim === 2 ? 0.5 : 0.65) : 0.8;
    // Only the last step counts: ambient occlusion already off and resolution at 65%.
    pacing.resAtFloor = floor < 0.8 && this.dyn <= floor + 0.001 && this.trim === 2;
    if (this.frameAvg > 19.5) {
      // Every change rebuilds the frame's buffers, a small hitch of its own: far off the mark, go there
      // in one step (the graphics chip's time goes with the number of pixels).
      const jump = Math.round(this.dyn * Math.sqrt(17 / Math.min(this.frameAvg, 34)) * 20) / 20;
      next = Math.max(floor, Math.min(this.dyn - 0.05, jump));
      this.failScale = this.dyn;
      this.failAge = 0;
    } else if (this.frameAvg < 17.6 && this.dyn < 1) {
      // At a reduced cadence, stay near the floor so the full rate stays within reach.
      const cap = Math.min(this.failAge < 25 ? this.failScale - 0.02 : 1, pacing.divisor > 1 ? 0.8 : 1);
      if (this.dyn + 0.08 <= cap || cap === 1) next = Math.min(1, this.dyn + 0.08);
    }
    if (next !== this.dyn) {
      this.trial = next < this.dyn ? { dyn: this.dyn, avg: this.frameAvg } : null;
      this.holdTimer = next < this.dyn ? 2.5 : 4;
      this.dyn = next;
      this.applySize();
      this.remember();
    }
  }

  get scale() {
    return this.dyn;
  }

  /**
   * Compiles the scene's shaders in the background, for the target they will really be drawn to.
   * Compiled for the screen instead, they would all be built again, one by one, in the first frames.
   */
  async warm() {
    const p = this.scenePass;
    if (p) {
      p.renderTarget.texture.type = this.renderer.getOutputBufferType();
      await p.compileAsync(this.renderer);
    } else await this.renderer.compileAsync(this.scene, this.camera);
    await this.warmFrame();
  }

  /**
   * The shaders of `kinds` (see wake.ts), while the game goes on: made by the driver, then drawn once in
   * a frame that a proper one replaces before anyone sees it (for shadows, which the compiler leaves out).
   * All at once while `calm` (a menu is up). On the move that would take the picture down to a few frames
   * a second: then one or two now and then, and the drawing waits for a menu, or else for the end.
   */
  async warmRest(kinds: THREE.Object3D[], calm: () => boolean) {
    const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));
    // (A street the car has since left is gone.)
    const here = (o: THREE.Object3D) => {
      while (o.parent) o = o.parent;
      return o === this.scene;
    };
    const draw = async (some: THREE.Object3D[]) => {
      const sleep = wake(some.filter(here)), drawn = this.warmFrame();
      sleep();
      this.render();
      await drawn;
    };
    let undrawn: THREE.Object3D[] = [];
    try {
      for (let i = 0; i < kinds.length; ) {
        // (Slow frames at full tilt say nothing about the machine: no lower settings for them.)
        const quiet = (this.busy = calm()), some = kinds.slice(i, (i += quiet ? 40 : 2)).filter(here);
        // (Gathered for the compiler alone: they stay where they are.)
        const list = new THREE.Object3D();
        list.children = some;
        await this.compile(() => wake(some), list);
        undrawn.push(...some);
        if (quiet) {
          await draw(undrawn);
          undrawn = [];
          await wait(0);
        } else for (let k = 0; k < 4 && !calm(); k++) await wait(100);
      }
      while (undrawn.length) {
        for (let k = 0; k < 20 && !calm(); k++) await wait(100);
        await draw(undrawn.splice(0, calm() ? 40 : 12));
      }
    } finally {
      this.busy = false;
    }
  }
  private busy = false;
  /** Compiles under way, and a change of size that waits for them. */
  private compiling = 0;
  private resize = false;
  private rebuild = false;
  private turn: Promise<void> = Promise.resolve();

  /** Compiles the shaders of what the scene (or just `part` of it) holds between `show` and the function it returns. */
  async compile(show: () => () => void, part: THREE.Object3D = this.scene) {
    // One after another: two at a time would each put back the other's drawing target, and the picture stands still.
    const before = this.turn;
    let done!: () => void;
    this.turn = new Promise((r) => (done = r));
    await before;
    try {
      await this.compileNow(show, part);
    } finally {
      done();
    }
  }

  private async compileNow(show: () => () => void, part: THREE.Object3D) {
    const r = this.renderer, p = this.scenePass as (NonNullable<typeof this.scenePass> & { _mrt?: THREE.MRTNode | null }) | null;
    // (As PassNode.compileAsync does, but nothing stays set while the game draws in between.)
    if (p) {
      r.getDrawingBufferSize(this.pixels);
      // (The size changed since the last frame: the pass gets its new pictures by drawing. Resized here, it would have
      // none while the compiler asks for their formats, and hold on to the old ones afterwards.)
      if (p.renderTarget.width !== this.pixels.x || p.renderTarget.height !== this.pixels.y) this.render();
      p.renderTarget.samples = p.options.samples ?? r.samples;
      p.renderTarget.texture.type = r.getOutputBufferType();
    }
    // (The game draws to the screen, whatever is set just now: the circuit's bake compiles with a target of its own set
    // over many frames, and taking that for the game's would leave the picture standing still.)
    // (After each step three puts back the target it was called with, the pass's: the game's next frame would be drawn into that.)
    const inner = r as unknown as { _finishPreCompile(): void }, finish = inner._finishPreCompile;
    inner._finishPreCompile = function () {
      finish.call(this);
      r.setRenderTarget(null);
      r.setMRT(null);
    };
    if (p) {
      r.setRenderTarget(p.renderTarget);
      r.setMRT(p._mrt ?? null);
    }
    const sleep = show();
    const compiled = r.compileAsync(part, this.camera, this.scene);
    sleep();
    r.setRenderTarget(null);
    r.setMRT(null);
    this.compiling++;
    try {
      await compiled;
    } finally {
      inner._finishPreCompile = finish;
      this.compiling--;
      if (this.rebuild) this.build();
      if (this.resize) this.applySize();
    }
  }
  private pixels = new THREE.Vector2();

  /**
   * One frame drawn under the splash for what compileAsync leaves out (shadows, bloom and the other
   * screen passes). Its shaders all go to the driver together; what isn't ready is simply not drawn.
   * Otherwise the first real frame builds them one at a time, with the page frozen for each.
   */
  private warmFrame() {
    return this.warmDraw(() => this.render());
  }

  /** Draws once with all the shaders it needs made at the same time (see warmFrame). */
  async warmDraw(draw: () => void) {
    const backend = this.renderer.backend as unknown as { createRenderPipeline(o: unknown, promises: Promise<void>[] | null): void };
    const create = backend.createRenderPipeline, pending: Promise<void>[] = [];
    backend.createRenderPipeline = (o, promises) => create.call(backend, o, promises ?? pending);
    try {
      draw();
    } finally {
      backend.createRenderPipeline = create;
    }
    await Promise.all(pending);
  }

  render() {
    // (The new shadow picture is only made during the next frames, some of it once shaders are rebuilt: until then
    // objects that sit still must not go on with the old one, which is gone.)
    if (this.fresh > 0) {
      this.fresh--;
      stillness.epoch++;
    }
    if (this.pipeline) this.pipeline.render();
    else this.renderer.render(this.scene, this.camera);
    this.overlay?.();
  }
}
