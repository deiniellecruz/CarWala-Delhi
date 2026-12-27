/**
 * The Yamuna beside Old Delhi, in the city's metres (+x west, +z north): its banks, and how far one can go.
 * OpenStreetMap has the river's middle (way 24944222) but no outline here, so the two banks are drawn from it by
 * hand. No three.js: the map build (scripts/map/river.ts) and the game both read it.
 */
export type XZ = [number, number];

/** Seeded, so that the build and the game get the same banks. */
const wave = (s: number, k: number) => Math.sin(s / 61 + k) * 0.5 + Math.sin(s / 23 + k * 2.7) * 0.3 + Math.sin(s / 137 + k * 5.1) * 0.6;

/** The city's bank and the far one, downstream. */
const WEST: XZ[] = [
  [-5400, 7510], [-5560, 7310], [-5740, 7100], [-5900, 7008], [-6100, 6976], [-6300, 6956], [-6400, 6950], [-6470, 6932], [-6522, 6862], [-6625, 6810], [-6735, 6757], [-6868, 6695],
  [-7000, 6630], [-7135, 6562], [-7270, 6490], [-7405, 6372], [-7520, 6300], [-7625, 6225], [-7735, 6150], [-7850, 6035], [-7940, 5900], [-7990, 5800], [-8010, 5690], [-8022, 5560],
  // A tongue of sand the water has thrown up, then in towards the Ring Road.
  [-8040, 5420], [-8078, 5300], [-8088, 5210], [-8052, 5120], [-7995, 5040], [-7960, 4950], [-7905, 4850], [-7820, 4750], [-7746, 4655], [-7706, 4570], [-7692, 4450], [-7690, 4340], [-7693, 4240],
  [-7680, 4100], [-7655, 3950], [-7520, 3710], [-7360, 3520], [-7215, 3340], [-7130, 3180], [-7075, 2830], [-7062, 2530], [-7110, 2290], [-7165, 2110], [-7250, 1580], [-7355, 950], [-7480, 610], [-7620, 300], [-7770, 60], [-8330, -500], [-8950, -1040],
];
const EAST: XZ[] = [
  [-5620, 7700], [-5790, 7480], [-5960, 7290], [-6120, 7215], [-6300, 7185], [-6500, 7160], [-6660, 7125], [-6785, 7078], [-6870, 7022], [-6970, 6972], [-7100, 6932], [-7240, 6896],
  [-7400, 6852], [-7570, 6785], [-7705, 6690], [-7820, 6590], [-7925, 6470], [-8015, 6330], [-8095, 6170], [-8165, 6000], [-8225, 5830], [-8262, 5640], [-8300, 5450], [-8330, 5260],
  [-8345, 5060], [-8335, 4880], [-8300, 4700], [-8262, 4540], [-8232, 4400], [-8200, 4240], [-8130, 4040], [-8020, 3830], [-7830, 3560], [-7610, 3280], [-7480, 3120], [-7395, 2800], [-7385, 2540], [-7440, 2290], [-7485, 2110],
  [-7580, 1600], [-7690, 1000], [-7860, 600], [-8060, 280], [-8620, -270], [-9180, -790],
];

/** A smooth line through the points, one every `step` metres (Catmull-Rom, uneven by up to `rough` m). */
function smooth(p: XZ[], rough: number, seed: number): XZ[] {
  const out: XZ[] = [];
  let s = 0;
  for (let i = 0; i < p.length - 1; i++) {
    const a = p[Math.max(0, i - 1)], b = p[i], c = p[i + 1], d = p[Math.min(p.length - 1, i + 2)], L = Math.hypot(c[0] - b[0], c[1] - b[1]);
    // Close together where one can get to, further apart beyond.
    const near = Math.max(b[1], c[1]) > 4200 && Math.min(b[0], c[0]) < -6350, n = Math.max(1, Math.round(L / (near ? 16 : 95)));
    for (let k = 0; k < n; k++) {
      const t = k / n, t2 = t * t, t3 = t2 * t;
      const f = (j: 0 | 1) => 0.5 * (2 * b[j] + (c[j] - a[j]) * t + (2 * a[j] - 5 * b[j] + 4 * c[j] - d[j]) * t2 + (3 * b[j] - a[j] - 3 * c[j] + d[j]) * t3);
      const x = f(0), z = f(1), w = near ? wave(s + L * t, seed) * rough : 0;
      out.push([Math.round((x + ((c[1] - b[1]) / L) * w) * 10) / 10, Math.round((z - ((c[0] - b[0]) / L) * w) * 10) / 10]);
    }
    s += L;
  }
  out.push(p[p.length - 1]);
  return thin(out, 0.7);
}
/** A line without the points that are within `tol` m of the straight. */
function thin(l: readonly XZ[], tol: number): XZ[] {
  const keep = [l[0]], run = (i: number, j: number) => {
    const a = l[i], b = l[j], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    let k = -1, far = tol;
    for (let m = i + 1; m < j; m++) {
      const d = Math.abs((l[m][0] - a[0]) * dz - (l[m][1] - a[1]) * dx) / L;
      if (d > far) {
        far = d;
        k = m;
      }
    }
    if (k < 0) return void keep.push(b);
    run(i, k);
    run(k, j);
  };
  run(0, l.length - 1);
  return keep;
}
/** The same line with a point at least every `step` m. */
export const dense = (l: readonly XZ[], step: number): XZ[] => l.flatMap((p, i): XZ[] => {
  const q = l[i + 1], n = q ? Math.ceil(Math.hypot(q[0] - p[0], q[1] - p[1]) / step) : 1;
  return Array.from({ length: n }, (_, k) => (q ? [p[0] + ((q[0] - p[0]) * k) / n, p[1] + ((q[1] - p[1]) * k) / n] : p));
});

export const YAMUNA = {
  name: 'Yamuna',
  /** Typical width here (m). */
  width: 330,
  west: smooth(WEST, 4, 1.3),
  east: smooth(EAST, 5, 4.2),
  /** The city wall's last towers by the river. */
  towers: [[-6418, 6935.5], [-7676, 4236.5]] as XZ[],
};
/**
 * Its surface, one ring. Its corners stand closer together south of the city's edge, so that their middle is out
 * there: the game takes such water for a river that no street tile draws, and lays its surface itself (Wading.rivers).
 */
export const outlineOf = (): XZ[] => [YAMUNA.west, [...YAMUNA.east].reverse()].flatMap((l) => l.flatMap((p, i) => (l[i + 1] && Math.max(p[1], l[i + 1][1]) < 4100 ? dense([p, l[i + 1]], 50).slice(0, -1) : [p])));
/** The middle, downstream. */
export function midstream(every = 120): XZ[] {
  const along = (l: XZ[]) => {
    const cum = [0];
    for (let i = 1; i < l.length; i++) cum.push(cum[i - 1] + Math.hypot(l[i][0] - l[i - 1][0], l[i][1] - l[i - 1][1]));
    return (t: number): XZ => {
      const d = t * cum[cum.length - 1];
      let i = 1;
      while (i < l.length - 1 && cum[i] < d) i++;
      const f = Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1));
      return [l[i - 1][0] + (l[i][0] - l[i - 1][0]) * f, l[i - 1][1] + (l[i][1] - l[i - 1][1]) * f];
    };
  };
  const w = along(YAMUNA.west), e = along(YAMUNA.east), n = Math.round(11000 / every), out: XZ[] = [];
  for (let k = 0; k <= n; k++) {
    // (Straight across from the city's bank: the far one is longer round the bends.)
    const a = w(k / n);
    let b = e(k / n), bd = Infinity;
    for (const q of dense(YAMUNA.east, 30)) {
      const d = Math.hypot(q[0] - a[0], q[1] - a[1]);
      if (d < bd) {
        bd = d;
        b = q;
      }
    }
    out.push([Math.round((a[0] + b[0]) / 2), Math.round((a[1] + b[1]) / 2)]);
  }
  return out;
}

/** The far bank's embankment stands this far back from the water (m), and it is as far as one gets. */
export const BUND = 17;
/** `off` metres to the side of a line's points (left of its direction in x–z, as perp in scripts/map/geo.ts). */
export function beside(l: XZ[], off: number): XZ[] {
  return l.map((p, i) => {
    const a = l[Math.max(0, i - 2)], b = l[Math.min(l.length - 1, i + 2)], dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1;
    return [p[0] - (dz / L) * off, p[1] + (dx / L) * off];
  });
}
/** Which way is land from each bank, for `beside`. */
export const LAND = { west: 1, east: -1 } as const;

/** Floating booms close the river above the old iron bridge and at the city's southern edge. */
export const BOOMS: [XZ, XZ][] = [[[-6431, 6962], [-6762, 7113]], [[-8213, 4252], [-7688, 4252]]];

/** The end of the world on this side, from the city wall's northern end round the river to its southern one. */
export const EDGE: XZ[] = (() => {
  const bund = beside(dense(YAMUNA.east, 16), BUND * LAND.east), i = bund.findIndex((p) => p[0] < BOOMS[0][1][0] - 8), j = bund.findIndex((p) => p[1] < BOOMS[1][0][1] + 8 && p[0] < -8000);
  return [YAMUNA.towers[0], ...BOOMS[0], ...bund.slice(i, j), ...BOOMS[1], YAMUNA.towers[1]];
})();
const ROOM: XZ[] = [...EDGE, [-7600, 4300], [-7000, 5600], [-6430, 6800]];
const BEYOND: XZ[] = [...EDGE, [-7676, 4100], [-9900, 4100], [-9900, 8000], [-6418, 8000]];

function within(p: XZ[], x: number, z: number) {
  let c = false;
  for (let i = 0, j = p.length - 1; i < p.length; j = i++)
    if (p[i][1] > z !== p[j][1] > z && x < ((p[j][0] - p[i][0]) * (z - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c;
  return c;
}
/** 1: on the river or its banks, inside the edge; -1: past the edge; 0: elsewhere (the parts' own bounds say). */
export function riverside(x: number, z: number): 1 | -1 | 0 {
  if (x > -6400 || z < 4100 || x < -9900 || z > 8000) return 0;
  return within(ROOM, x, z) ? 1 : within(BEYOND, x, z) ? -1 : 0;
}
/** A side of the city wall as it stops at the river: what is left of it, or null where there is none (the far bank is the edge there). */
export function wallByRiver(a: XZ, b: XZ): [XZ, XZ] | null {
  for (const t of YAMUNA.towers) {
    if (Math.abs(a[1] - t[1]) > 4 || Math.abs(b[1] - t[1]) > 4) continue;
    if (Math.max(a[0], b[0]) <= t[0]) return null;
    return [[Math.max(a[0], t[0]), a[1]], [Math.max(b[0], t[0]), b[1]]];
  }
  return Math.max(a[0], b[0]) < -8400 && Math.max(a[1], b[1]) > 4200 ? null : [a, b];
}
/** The edge by the river as straight runs (within 0.8 m): what is solid there. */
export const edgeRuns = (): [XZ, XZ][] => thin(EDGE, 0.8).flatMap((p, i, l): [XZ, XZ][] => (i ? [[l[i - 1], p]] : []));
/** Is a point in the city: in one of its parts (`m` metres in) or by the river, and not past the river's edge? */
export function inCity(rects: readonly (readonly number[])[], x: number, z: number, m = 0) {
  const r = riverside(x, z);
  return r ? r > 0 : rects.some((q) => x > q[0] + m && x < q[2] - m && z > q[1] + m && z < q[3] - m);
}
