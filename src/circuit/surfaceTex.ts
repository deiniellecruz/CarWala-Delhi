/** The ground's noise and stones as bare pixels: worked out in the worker. */
export interface Pictures { noise: Uint8Array; stones: Uint8Array; pebbles: Uint8Array; lawn: Uint8Array }

export function rng(seed: number) { let s = seed; return () => ((s = (s * 16807) % 2147483647) / 2147483647); }

/** Smooth noise that repeats: several lattices added up, into f. */
function lattice(f: Float32Array, S: number, rnd: () => number, octaves: [number, number][]) {
  for (const [n, amp] of octaves) {
    const L = Float32Array.from({ length: n * n }, () => rnd() - 0.5), e = (t: number) => t * t * (3 - 2 * t);
    for (let y = 0; y < S; y++) {
      const fy = (y / S) * n, y0 = Math.floor(fy), v = e(fy - y0), r0 = (y0 % n) * n, r1 = ((y0 + 1) % n) * n;
      for (let x = 0; x < S; x++) {
        const fx = (x / S) * n, x0 = Math.floor(fx), u = e(fx - x0), a = x0 % n, b = (x0 + 1) % n;
        f[y * S + x] += amp * ((L[r0 + a] * (1 - u) + L[r0 + b] * u) * (1 - v) + (L[r1 + a] * (1 - u) + L[r1 + b] * u) * v);
      }
    }
  }
}

/** Grit, mottling, broad patches, and thin wandering cracks (alpha). */
function noise() {
  const S = 256, px = new Uint8Array(S * S * 4), rnd = rng(71);
  ([[[56, 0.7], [120, 0.6]], [[13, 1], [27, 0.7], [50, 0.35]], [[3, 1], [7, 0.7], [15, 0.35]]] as [number, number][][]).forEach((o, c) => {
    const f = new Float32Array(S * S);
    lattice(f, S, rnd, o);
    let sq = 0, sum = 0;
    for (const v of f) { sq += v * v; sum += v; }
    const mean = sum / f.length, k = 0.21 / Math.sqrt(sq / f.length - mean * mean);
    for (let i = 0; i < f.length; i++) px[i * 4 + c] = Math.max(0, Math.min(1, 0.5 + (f[i] - mean) * k)) * 255;
  });
  for (let i = 0; i < 4; i++) {
    let x = rnd() * S, y = rnd() * S, a = rnd() * 6.28;
    for (let k = 120 + rnd() * 160; k > 0; k--) {
      a += (rnd() - 0.5) * 0.36; x += Math.cos(a); y += Math.sin(a);
      for (const [dx, dy, v] of [[0, 0, 255], [1, 0, 110], [0, 1, 110]]) { const o = (((Math.round(y) + dy + S * 8) % S) * S + ((Math.round(x) + dx + S * 8) % S)) * 4 + 3; px[o] = Math.max(px[o], v); }
    }
  }
  return px;
}

/** Loose or bound stones seen from above, `size` pixels across: their relief (rg), how light each is (b) and its height (a). */
function stones(S: number, count: number, size: [number, number], seed: number) {
  const h = new Float32Array(S * S), tone = new Float32Array(S * S).fill(0.42), rnd = rng(seed), px = new Uint8Array(S * S * 4);
  for (let i = 0; i < count; i++) {
    const cx = rnd() * S, cy = rnd() * S, R = size[0] + (size[1] - size[0]) * rnd() ** 2, k = 0.65 + rnd() * 0.35, a = rnd() * 3.14, ca = Math.cos(a), sa = Math.sin(a), t = 0.2 + 0.75 * rnd(), lift = 0.55 + 0.45 * rnd();
    for (let y = Math.floor(-R); y <= R; y++) for (let x = Math.floor(-R); x <= R; x++) {
      const u = (x * ca + y * sa) / R, v = (y * ca - x * sa) / (R * k), q = u * u + v * v;
      if (q >= 1) continue;
      const o = ((Math.floor(cy + y) + S) % S) * S + ((Math.floor(cx + x) + S) % S), z = lift * Math.pow(1 - q, 0.35);
      if (z > h[o]) { h[o] = z; tone[o] = t; }
    }
  }
  for (let y = 0; y < S; y++) for (let x = 0; x < S; x++) {
    const o = y * S + x, dx = h[y * S + ((x + 1) % S)] - h[y * S + ((x + S - 1) % S)], dy = h[((y + 1) % S) * S + x] - h[((y + S - 1) % S) * S + x];
    px[o * 4] = 127.5 - Math.max(-1, Math.min(1, dx)) * 127; px[o * 4 + 1] = 127.5 - Math.max(-1, Math.min(1, dy)) * 127; px[o * 4 + 2] = tone[o] * 255; px[o * 4 + 3] = h[o] * 255;
  }
  return px;
}

/** Mown grass from above: blades lying every way, thatch between them. (Lines drawn by hand: a canvas would have to be on the page's own thread.) */
function lawn(S: number) {
  const px = new Uint8Array(S * S * 4), rnd = rng(5);
  for (let i = 0; i < px.length; i += 4) { px[i] = 91; px[i + 1] = 90; px[i + 2] = 52; px[i + 3] = 255; }
  for (let i = 0; i < 26000; i++) {
    const x = rnd() * S, y = rnd() * S, a = rnd() * 6.28, l = 4 + rnd() * 9, dry = rnd() < 0.24, lum = (24 + rnd() * 34 * (0.35 + (0.65 * i) / 26000) + (dry ? 8 : 0)) / 100;
    const hue = dry ? 44 + rnd() * 10 : 74 + rnd() * 26, sat = (dry ? 30 + rnd() * 18 : 32 + rnd() * 22) / 100, C = (1 - Math.abs(2 * lum - 1)) * sat, m = lum - C / 2, X = C * (1 - Math.abs(((hue / 60) % 2) - 1));
    const R = (hue < 60 ? C : X) + m, G = (hue < 60 ? X : C) + m, dx = Math.cos(a), dy = Math.sin(a);
    for (let k = 0; k <= l; k += 0.7) {
      // each dot shared out over the four pixels it touches
      const u = x + dx * k + S, v = y + dy * k + S, u0 = Math.floor(u), v0 = Math.floor(v), fu = u - u0, fv = v - v0;
      for (let j = 0; j < 4; j++) {
        const w = (j & 1 ? fu : 1 - fu) * (j & 2 ? fv : 1 - fv), o = (((v0 + (j >> 1)) % S) * S + ((u0 + (j & 1)) % S)) * 4;
        px[o] += (R * 255 - px[o]) * w; px[o + 1] += (G * 255 - px[o + 1]) * w; px[o + 2] += (m * 255 - px[o + 2]) * w;
      }
    }
  }
  return px;
}

export const pictures = (): Pictures => ({ noise: noise(), stones: stones(512, 52000, [1.6, 4.4], 3), pebbles: stones(512, 7000, [4, 13], 9), lawn: lawn(512) });
