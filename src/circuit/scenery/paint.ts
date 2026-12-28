/**
 * The pictures everything round the circuit is covered with: one stack of 512 x 512 squares, painted at load. Those
 * that repeat are pale, so that the faces' own tint sets the colour. The boards carry made-up Delhi brands.
 */
export const LAYER = {
  plain: 0, concrete: 1, cladding: 2, ribs: 3, seats: 4, glass: 5, cheque: 6, rear: 7, garage: 8, paving: 9, shell: 10, leaves: 11, membrane: 12,
  boards: 13, boards2: 14, misc: 15, fence: 16, rail: 17, cloth: 18, grass: 19,
} as const;
export const SIZE = 512, COUNT = 20;

/** Bands of the two board pictures, 8 each, 512 x 64: [Latin, Hindi, background, letters, accent]. */
export const BRANDS: readonly [string, string, string, string, string][] = [
  ['MASALA COLA', 'मसाला कोला', '#8a1526', '#ffffff', '#f5c542'], ['DILLI TYRES', 'दिल्ली टायर्स', '#f2c21a', '#151515', '#c4161c'],
  ['CHAI TYM', 'चाय टाइम', '#0f5c3a', '#fff4d8', '#f08a24'], ['HATHI BATTERY', 'हाथी बैटरी', '#10264f', '#ffffff', '#f2a71b'],
  ['PATANG AIR', 'पतंग एयर', '#e8621a', '#ffffff', '#123a7a'], ['JANTAR OIL', 'जंतर ऑयल', '#f4f2ec', '#b3151d', '#1c1c1c'],
  ['SHARMA SWEETS', 'शर्मा स्वीट्स', '#b81f5a', '#fff2c9', '#ffd23e'], ['BIJLI ENERGY', 'बिजली एनर्जी', '#101417', '#c8f031', '#ffffff'],
  ['RAJ MOBILE', 'राज मोबाइल', '#1a62c4', '#ffffff', '#9fd4ff'], ['LOTUS CEMENT', 'लोटस सीमेंट', '#dfe3e6', '#1d3f78', '#d3382c'],
  ['TANDOOR EXPRESS', 'तंदूर एक्सप्रेस', '#2a1410', '#ffb13d', '#e2401f'], ['PURANI DILLI HALWAI', 'पुरानी दिल्ली हलवाई', '#7c1720', '#ffe6b0', '#e9a227'],
  ['MOR PAINTS', 'मोर पेंट्स', '#0b6f7c', '#ffffff', '#7ee0c2'], ['LASSI KING', 'लस्सी किंग', '#fbf7ea', '#0c5fa5', '#f29a1f'],
  ['DILLI BANK', 'दिल्ली बैंक', '#0d2f66', '#ffffff', '#e23b2e'], ['RICKSHAW PAY', 'रिक्शा पे', '#1f7a3d', '#ffffff', '#ffd83b'],
];
/** Where board `i` is: its picture and [u0, v0, u1, v1]. */
export const board = (i: number) => {
  const k = ((i % BRANDS.length) + BRANDS.length) % BRANDS.length, r = k % 8;
  return { l: k < 8 ? LAYER.boards : LAYER.boards2, uv: [0.004, 1 - (r + 0.97) / 8, 0.996, 1 - (r + 0.03) / 8] as [number, number, number, number] };
};
/** Pieces of LAYER.misc: [u0, v0, u1, v1]. */
export const MISC = {
  name: [0, 0.875, 1, 1], hindi: [0, 0.75, 1, 0.875], pit: [0, 0.625, 0.5, 0.75], medical: [0.5, 0.625, 1, 0.75], paddock: [0, 0.5, 0.5, 0.625], heli: [0.5, 0.25, 0.75, 0.5], welcome: [0, 0.375, 0.5, 0.5],
  sector: [0.75, 0.25, 1, 0.5], podium: [0, 0, 0.5, 0.25], doors: [0.5, 0, 1, 0.25],
} as const;

type G = CanvasRenderingContext2D;
export const FONT_LATIN = "'Barlow Condensed', 'Arial Narrow', Arial, sans-serif";
const FONT = "'Barlow Condensed', 'Arial Narrow', Arial, sans-serif", HINDI = "'Noto Sans Devanagari', 'Noto Sans Devanagari Sign', 'Nirmala UI', Mangal, sans-serif";

function rng(seed: number) {
  let s = seed;
  return () => ((s = (s * 16807) % 2147483647) / 2147483647);
}
const grey = (v: number, a = 1) => `rgba(${v | 0},${v | 0},${v | 0},${a})`;

/** Soft blotches over the whole square, that repeat at its edges. */
function mottle(g: G, r: () => number, n: number, lo: number, hi: number, size: number, a: number) {
  for (let i = 0; i < n; i++) {
    const x = r() * SIZE, y = r() * SIZE, s = size * (0.4 + r()), v = lo + r() * (hi - lo);
    for (const ox of [0, -SIZE, SIZE]) for (const oy of [0, -SIZE, SIZE]) {
      if (x + ox < -s || x + ox > SIZE + s || y + oy < -s || y + oy > SIZE + s) continue;
      const q = g.createRadialGradient(x + ox, y + oy, 0, x + ox, y + oy, s);
      q.addColorStop(0, grey(v, a));
      q.addColorStop(1, grey(v, 0));
      g.fillStyle = q;
      g.fillRect(x + ox - s, y + oy - s, s * 2, s * 2);
    }
  }
}
const speck = (g: G, r: () => number, n: number, lo: number, hi: number, a: number, s = 1.5) => {
  for (let i = 0; i < n; i++) {
    g.fillStyle = grey(lo + r() * (hi - lo), a);
    g.fillRect(r() * SIZE, r() * SIZE, s, s);
  }
};
/** Fits text into a width. */
function fit(g: G, text: string, x: number, y: number, w: number, px: number, font: string, weight = 800) {
  let s = px;
  do g.font = `${weight} ${s}px ${font}`;
  while (g.measureText(text).width > w && (s -= 1) > 8);
  g.fillText(text, x, y);
}

const PAINT: Record<number, (g: G) => void> = {
  [LAYER.plain](g) {
    const r = rng(3);
    g.fillStyle = grey(242);
    g.fillRect(0, 0, SIZE, SIZE);
    mottle(g, r, 40, 205, 255, 120, 0.3);
    speck(g, r, 2500, 190, 255, 0.25);
  },
  // Cast concrete: panels a quarter of the picture high, tie holes, runs of dirt below the joints.
  [LAYER.concrete](g) {
    const r = rng(11);
    g.fillStyle = grey(226);
    g.fillRect(0, 0, SIZE, SIZE);
    mottle(g, r, 90, 165, 255, 90, 0.35);
    speck(g, r, 6000, 150, 255, 0.22);
    for (let i = 0; i < 46; i++) {
      const x = r() * SIZE, y = Math.floor(r() * 2) * 256, h = 40 + r() * 200, q = g.createLinearGradient(0, y, 0, y + h);
      q.addColorStop(0, grey(105, 0.3 * r()));
      q.addColorStop(1, grey(105, 0));
      g.fillStyle = q;
      g.fillRect(x, y, 3 + r() * 16, h);
    }
    g.fillStyle = grey(120, 0.7);
    for (const v of [0, 256]) {
      g.fillRect(0, v, SIZE, 2.5);
      g.fillRect(v, 0, 2.5, SIZE);
    }
    g.fillStyle = grey(110, 0.6);
    for (const x of [64, 192, 320, 448]) for (const y of [64, 192, 320, 448]) {
      g.beginPath();
      g.arc(x, y, 3.4, 0, 7);
      g.fill();
    }
  },
  // Flat metal panels, joints up and across.
  [LAYER.cladding](g) {
    const r = rng(23);
    for (let i = 0; i < 4; i++) for (let j = 0; j < 2; j++) {
      g.fillStyle = grey(228 + r() * 16);
      g.fillRect(i * 128, j * 256, 128, 256);
      const q = g.createLinearGradient(i * 128, 0, i * 128 + 128, 0);
      q.addColorStop(0, grey(255, 0.25));
      q.addColorStop(1, grey(150, 0.18));
      g.fillStyle = q;
      g.fillRect(i * 128, j * 256, 128, 256);
      g.fillStyle = grey(95, 0.75);
      g.fillRect(i * 128, j * 256, 3, 256);
      g.fillRect(i * 128, j * 256, 128, 2);
      g.fillStyle = grey(255, 0.5);
      g.fillRect(i * 128 + 3, j * 256, 1.5, 256);
    }
    mottle(g, r, 24, 190, 255, 130, 0.16);
  },
  // Ribbed sheet, ribs running up the picture.
  [LAYER.ribs](g) {
    for (let x = 0; x < SIZE; x++) {
      const f = (x / 32) % 1;
      g.fillStyle = grey(f < 0.12 ? 255 : f < 0.24 ? 150 : 218 + 14 * Math.sin(f * 6.28));
      g.fillRect(x, 0, 1, SIZE);
    }
    const r = rng(31);
    mottle(g, r, 40, 170, 255, 120, 0.2);
    g.fillStyle = grey(140, 0.35);
    g.fillRect(0, 0, SIZE, 2);
  },
  // Two rows of bucket seats, 16 across, red, white and green at random, seen from in front: the riser below each row.
  [LAYER.seats](g) {
    const r = rng(47), C = ['#c43a2b', '#e9e6da', '#1d7a45'];
    g.fillStyle = '#8f8c86';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let row = 0; row < 4; row++) {
      const y = row * 128;
      g.fillStyle = '#b9b6ae';
      g.fillRect(0, y + 96, SIZE, 32);
      g.fillStyle = 'rgba(30,28,26,.55)';
      g.fillRect(0, y + 82, SIZE, 14);
      for (let i = 0; i < 16; i++) {
        const x = i * 32 + 3;
        g.fillStyle = C[Math.floor(r() * 3)];
        g.beginPath();
        g.roundRect(x, y + 10, 26, 58, 7);
        g.fill();
        g.fillStyle = 'rgba(0,0,0,.28)';
        g.fillRect(x, y + 58, 26, 5);
        g.fillStyle = 'rgba(255,255,255,.2)';
        g.fillRect(x + 4, y + 14, 5, 38);
        g.fillStyle = 'rgba(0,0,0,.18)';
        g.fillRect(x, y + 63, 26, 14);
      }
    }
  },
  // Curtain wall: tall panes, dark, a paler sky in some.
  [LAYER.glass](g) {
    const r = rng(59);
    g.fillStyle = '#20302f';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 8; i++) {
      const x = i * 64, q = g.createLinearGradient(x, 0, x + 40, SIZE), v = r();
      q.addColorStop(0, `rgba(${120 + v * 60},${150 + v * 50},${150 + v * 50},${0.3 + v * 0.35})`);
      q.addColorStop(0.55, `rgba(50,72,72,${0.4 + v * 0.3})`);
      q.addColorStop(1, 'rgba(20,32,32,.6)');
      g.fillStyle = q;
      g.fillRect(x, 0, 64, SIZE);
      // A blind or a lit ceiling here and there.
      if (r() < 0.45) {
        g.fillStyle = `rgba(226,222,205,${0.1 + r() * 0.25})`;
        g.fillRect(x + 4, 0, 56, 60 + r() * 120);
      }
      g.fillStyle = '#8d9694';
      g.fillRect(x, 0, 3.5, SIZE);
    }
    g.fillStyle = '#7d8684';
    g.fillRect(0, 0, SIZE, 5);
    g.fillRect(0, 150, SIZE, 3);
  },
  [LAYER.cheque](g) {
    for (let i = 0; i < 8; i++) for (let j = 0; j < 8; j++) {
      g.fillStyle = (i + j) % 2 ? '#1a1b1d' : '#f1f1ee';
      g.fillRect(i * 64, j * 64, 64, 64);
    }
  },
  // One bay of the main stand's back: an open stair climbing in zigzags, a bay of windows and open decks, a blank one.
  [LAYER.rear](g) {
    const r = rng(71);
    g.fillStyle = '#e8e7e2';
    g.fillRect(0, 0, SIZE, SIZE);
    mottle(g, r, 60, 190, 255, 80, 0.25);
    // Stair, 0..90.
    g.fillStyle = '#6d6c69';
    g.fillRect(6, 40, 78, 472);
    for (let i = 0; i < 7; i++) {
      const y = 60 + i * 64;
      g.fillStyle = '#f1f0eb';
      g.beginPath();
      const a = i % 2 ? 8 : 82, b = i % 2 ? 82 : 8;
      g.moveTo(a, y); g.lineTo(b, y + 40); g.lineTo(b, y + 64); g.lineTo(a, y + 24);
      g.fill();
      g.fillRect(Math.min(b, 82) - (b > 40 ? 18 : 0), y + 40, 18, 22);
    }
    // Windows and decks, 100..290.
    for (let k = 0; k < 6; k++) {
      const y = 48 + k * 78, open = k === 0 || k === 1 || k === 3;
      for (let i = 0; i < 3; i++) {
        g.fillStyle = open ? '#3d3f40' : k === 5 ? '#4a4b49' : '#5c7478';
        g.fillRect(108 + i * 62, y, 54, 50);
        if (!open && k !== 5) {
          g.fillStyle = 'rgba(255,255,255,.3)';
          g.fillRect(110 + i * 62, y + 2, 24, 46);
          g.fillStyle = '#e8e7e2';
          g.fillRect(134 + i * 62, y, 3, 50);
        } else {
          g.fillStyle = 'rgba(235,235,230,.85)';
          g.fillRect(108 + i * 62, y + 34, 54, 3);
        }
      }
    }
    // Blank wall with joints, 306..512, a loading door below.
    g.fillStyle = 'rgba(120,118,112,.5)';
    for (const x of [96, 300, 508]) g.fillRect(x, 0, 4, SIZE);
    for (const y of [120, 250, 380]) g.fillRect(304, y, 204, 2);
    g.fillStyle = '#4c4d4c';
    g.fillRect(320, 440, 170, 72);
    g.fillStyle = '#35505e';
    g.fillRect(330, 452, 60, 60);
  },
  // Inside of a team's garage, seen through its door: cabinets, screens, tools, tyres on the back wall under strip lights.
  [LAYER.garage](g) {
    const r = rng(83);
    g.fillStyle = '#c9ccd0';
    g.fillRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#f7f8f8';
    g.fillRect(0, 0, SIZE, 70);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) g.fillRect(20 + i * 128, 20, 88, 14);
    // Overhead boom and hoses.
    g.fillStyle = '#50555b';
    g.fillRect(0, 84, SIZE, 10);
    // Screens.
    for (let i = 0; i < 5; i++) {
      const x = 26 + i * 96;
      g.fillStyle = '#0c0f13';
      g.fillRect(x, 120, 80, 50);
      for (let k = 0; k < 7; k++) {
        g.fillStyle = ['#3fd46a', '#e8d23a', '#e5482f', '#6fb7ff', '#dfe5ea'][Math.floor(r() * 5)];
        g.fillRect(x + 5, 126 + k * 6, 18 + r() * 50, 2.6);
      }
    }
    // Cabinets with a row of drawers, a workbench.
    for (let i = 0; i < 8; i++) {
      g.fillStyle = i % 3 === 1 ? '#8c9299' : '#aeb4ba';
      g.fillRect(i * 64 + 2, 250, 60, 180);
      g.fillStyle = 'rgba(30,34,40,.55)';
      for (let k = 0; k < 6; k++) g.fillRect(i * 64 + 6, 258 + k * 28, 52, 2);
    }
    g.fillStyle = '#23272c';
    g.fillRect(0, 238, SIZE, 12);
    for (let i = 0; i < 26; i++) {
      g.fillStyle = ['#d23a2a', '#2c2f33', '#e4b52c', '#49637c', '#e6e6e2'][Math.floor(r() * 5)];
      const w = 8 + r() * 20, h = 8 + r() * 30;
      g.fillRect(r() * 490, 238 - h, w, h);
    }
    g.fillStyle = '#5b6066';
    g.fillRect(0, 430, SIZE, 82);
  },
  // Paved yard: big slabs of asphalt, patches, oil.
  [LAYER.paving](g) {
    const r = rng(97);
    g.fillStyle = grey(206);
    g.fillRect(0, 0, SIZE, SIZE);
    mottle(g, r, 70, 150, 245, 100, 0.3);
    speck(g, r, 16000, 120, 255, 0.28, 1.3);
    g.strokeStyle = grey(120, 0.4);
    g.lineWidth = 1.2;
    for (let i = 0; i < 9; i++) {
      g.beginPath();
      let x = r() * SIZE, y = r() * SIZE;
      g.moveTo(x, y);
      for (let k = 0; k < 7; k++) g.lineTo((x += (r() - 0.5) * 70), (y += (r() - 0.5) * 70));
      g.stroke();
    }
  },
  // A tower left half built: bare floors and columns, some bricked up.
  [LAYER.shell](g) {
    const r = rng(101);
    g.fillStyle = '#4a4a4a';
    g.fillRect(0, 0, SIZE, SIZE);
    for (let j = 0; j < 8; j++) for (let i = 0; i < 6; i++) {
      const x = i * 85.3, y = j * 64, v = r();
      g.fillStyle = v < 0.34 ? '#a5644a' : v < 0.5 ? '#c9c4ba' : v < 0.75 ? '#3b3b3c' : '#565552';
      g.fillRect(x + 8, y + 8, 70, 50);
      if (v < 0.5) {
        g.fillStyle = '#2c2c2d';
        g.fillRect(x + 28, y + 18, 28, 26);
      }
    }
    g.fillStyle = '#bcb8ae';
    for (let j = 0; j < 8; j++) g.fillRect(0, j * 64, SIZE, 10);
    for (let i = 0; i < 6; i++) g.fillRect(i * 85.3, 0, 9, SIZE);
  },
  [LAYER.leaves](g) {
    const r = rng(113);
    g.fillStyle = grey(120);
    g.fillRect(0, 0, SIZE, SIZE);
    for (let i = 0; i < 2600; i++) {
      const x = r() * SIZE, y = r() * SIZE, v = 90 + r() * 165;
      g.fillStyle = grey(v);
      g.beginPath();
      g.ellipse(x, y, 4 + r() * 8, 2.5 + r() * 4, r() * 6.3, 0, 7);
      g.fill();
    }
  },
  // White stretched membrane: seams, a little sag shade between the hoops.
  [LAYER.membrane](g) {
    for (let x = 0; x < SIZE; x++) {
      const f = (x / 128) % 1;
      g.fillStyle = grey(255 - 26 * Math.pow(Math.abs(f - 0.5) * 2, 2) - (f < 0.02 ? 40 : 0));
      g.fillRect(x, 0, 1, SIZE);
    }
    const r = rng(127);
    mottle(g, r, 30, 200, 255, 120, 0.2);
  },
  [LAYER.boards]: (g) => boards(g, 0),
  [LAYER.boards2]: (g) => boards(g, 8),
  [LAYER.misc](g) {
    g.fillStyle = '#ffffff';
    g.fillRect(0, 0, SIZE, SIZE);
    g.textBaseline = 'middle';
    g.textAlign = 'center';
    const line = (x: number, y: number, w: number, h: number, bg: string, fg: string, t: string, font = FONT) => {
      g.fillStyle = bg;
      g.fillRect(x, y, w, h);
      g.fillStyle = fg;
      fit(g, t, x + w / 2, y + h * 0.54, w * 0.92, h * 0.78, font);
    };
    line(0, 0, 512, 64, '#f4f4f2', '#1a2c52', 'BUDDH INTERNATIONAL CIRCUIT');
    line(0, 64, 512, 64, '#f4f4f2', '#1a2c52', 'बुद्ध इंटरनेशनल सर्किट', HINDI);
    line(0, 128, 256, 64, '#1f64ae', '#ffffff', 'PIT LANE  80 km/h');
    line(256, 128, 256, 64, '#ffffff', '#c1201f', '+ MEDICAL CENTRE');
    line(0, 192, 256, 64, '#1f64ae', '#ffffff', 'PADDOCK  पैडॉक');
    line(256, 192, 256, 64, '#1f64ae', '#ffffff', 'STAND  स्टैंड');
    line(0, 256, 256, 64, '#23272c', '#ffffff', 'GREATER NOIDA');
    // Helipad.
    g.fillStyle = '#77787a';
    g.fillRect(256, 256, 128, 128);
    g.strokeStyle = '#f2f2ee';
    g.lineWidth = 5;
    g.beginPath();
    g.arc(320, 320, 54, 0, 7);
    g.stroke();
    g.fillStyle = '#f2f2ee';
    g.font = `800 74px ${FONT}`;
    g.fillText('H', 320, 324);
    // Bright rows for a screen that is off duty.
    g.fillStyle = '#0b0e12';
    g.fillRect(384, 256, 128, 128);
    // Podium wall.
    g.fillStyle = '#b01a28';
    g.fillRect(0, 384, 256, 128);
    g.fillStyle = '#ffffff';
    for (let i = 0; i < 4; i++) for (let j = 0; j < 4; j++) {
      g.font = `800 15px ${i + j & 1 ? HINDI : FONT}`;
      g.fillText(i + j & 1 ? 'मसाला कोला' : 'BUDDH', 32 + i * 64, 400 + j * 32);
    }
    // Shutters.
    for (let y = 384; y < 512; y += 8) {
      g.fillStyle = y % 16 ? '#8b9096' : '#a6abb0';
      g.fillRect(256, y, 256, 8);
    }
  },
  // Welded mesh between posts; the picture is 4 m wide.
  [LAYER.fence](g) {
    g.clearRect(0, 0, SIZE, SIZE);
    g.strokeStyle = '#7b8083';
    g.lineWidth = 2.6;
    for (let i = 0; i <= 32; i++) {
      g.beginPath(); g.moveTo(i * 16, 0); g.lineTo(i * 16, SIZE); g.stroke();
      if (i % 2 === 0) { g.beginPath(); g.moveTo(0, i * 16); g.lineTo(SIZE, i * 16); g.stroke(); }
    }
    g.fillStyle = '#6a6f72';
    g.fillRect(0, 0, 14, SIZE);
    g.fillRect(498, 0, 14, SIZE);
  },
  // Steel handrail: posts every 2 m, four rails.
  [LAYER.rail](g) {
    g.clearRect(0, 0, SIZE, SIZE);
    g.fillStyle = '#d5d8da';
    for (const y of [4, 130, 256, 382]) g.fillRect(0, y, SIZE, y === 4 ? 40 : 22);
    g.fillRect(0, 0, 18, SIZE);
    g.fillRect(256, 0, 18, SIZE);
  },
  // Flags: the tricolour, chequered, yellow, green, blue, and plain team cloth, in a 3 x 2 grid.
  [LAYER.cloth](g) {
    const w = SIZE / 4, h = SIZE / 4;
    g.fillStyle = '#ff8a2b'; g.fillRect(0, 0, w, h / 3 + 1);
    g.fillStyle = '#ffffff'; g.fillRect(0, h / 3, w, h / 3 + 1);
    g.fillStyle = '#13803a'; g.fillRect(0, (2 * h) / 3, w, h / 3);
    g.strokeStyle = '#1a2f8a';
    g.lineWidth = 2.5;
    g.beginPath(); g.arc(w / 2, h / 2, h / 7.5, 0, 7); g.stroke();
    for (let i = 0; i < 12; i++) {
      const a = (i * Math.PI) / 6;
      g.lineWidth = 1;
      g.beginPath(); g.moveTo(w / 2, h / 2); g.lineTo(w / 2 + Math.cos(a) * h / 7.5, h / 2 + Math.sin(a) * h / 7.5); g.stroke();
    }
    for (let i = 0; i < 8; i++) for (let j = 0; j < 6; j++) { g.fillStyle = (i + j) % 2 ? '#111' : '#fff'; g.fillRect(w + (i * w) / 8, (j * h) / 6, w / 8 + 0.5, h / 6 + 0.5); }
    ['#ffd400', '#12a84a'].forEach((c, i) => { g.fillStyle = c; g.fillRect((2 + i) * w, 0, w, h); });
    ['#1b57d8', '#ffffff', '#e32222', '#ff8a2b'].forEach((c, i) => { g.fillStyle = c; g.fillRect(i * w, h, w, h); });
    // The rest: hanging banners in brand colours.
    for (let i = 0; i < 8; i++) {
      const b = BRANDS[i], x = (i % 8) * (SIZE / 8);
      g.fillStyle = b[2];
      g.fillRect(x, h * 2, SIZE / 8, h * 2);
      g.save();
      g.translate(x + SIZE / 16, h * 3);
      g.rotate(-Math.PI / 2);
      g.fillStyle = b[3];
      g.textAlign = 'center';
      g.textBaseline = 'middle';
      fit(g, b[0], 0, 0, h * 1.85, 46, FONT);
      g.restore();
    }
  },
  // Rough grass, pale: tinted green or straw.
  [LAYER.grass](g) {
    const r = rng(139);
    g.fillStyle = grey(190);
    g.fillRect(0, 0, SIZE, SIZE);
    mottle(g, r, 80, 120, 255, 80, 0.35);
    for (let i = 0; i < 9000; i++) {
      g.strokeStyle = grey(110 + r() * 145, 0.5);
      const x = r() * SIZE, y = r() * SIZE;
      g.beginPath(); g.moveTo(x, y); g.lineTo(x + (r() - 0.5) * 5, y - 3 - r() * 7); g.stroke();
    }
  },
};

function boards(g: G, from: number) {
  for (let i = 0; i < 8; i++) {
    const [en, hi, bg, fg, acc] = BRANDS[from + i], y = i * 64;
    g.fillStyle = bg;
    g.fillRect(0, y, SIZE, 64);
    // A mark of its own at the left: plain shapes.
    g.save();
    g.translate(36, y + 32);
    g.fillStyle = acc;
    g.beginPath();
    if (i % 4 === 0) g.arc(0, 0, 19, 0, 7);
    else if (i % 4 === 1) { g.moveTo(-18, 15); g.lineTo(0, -19); g.lineTo(18, 15); }
    else if (i % 4 === 2) g.roundRect(-17, -17, 34, 34, 9);
    else { g.moveTo(0, -20); g.lineTo(20, 0); g.lineTo(0, 20); g.lineTo(-20, 0); }
    g.fill();
    g.fillStyle = bg;
    g.beginPath();
    g.arc(5, 3, 8, 0, 7);
    g.fill();
    g.restore();
    g.fillStyle = fg;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    fit(g, en, 66, y + 34, 250, 50, FONT);
    fit(g, hi, 332, y + 33, 172, 36, HINDI, 700);
  }
}

/** Paints them all, a picture at a time, into one block of RGBA bytes. Runs in a worker (pictures.worker.ts), or here where that can't be. */
export function* painter(c: HTMLCanvasElement | OffscreenCanvas): Generator<void, Uint8Array> {
  c.width = c.height = SIZE;
  const g = c.getContext('2d', { willReadFrequently: true }) as CanvasRenderingContext2D, bytes = SIZE * SIZE * 4, all = new Uint8Array(bytes * COUNT);
  for (let l = 0; l < COUNT; l++) {
    g.save();
    g.clearRect(0, 0, SIZE, SIZE);
    PAINT[l]?.(g);
    g.restore();
    const d = g.getImageData(0, 0, SIZE, SIZE).data;
    // Rows turned over: v runs up.
    for (let y = 0; y < SIZE; y++) all.set(d.subarray(y * SIZE * 4, (y + 1) * SIZE * 4), l * bytes + (SIZE - 1 - y) * SIZE * 4);
    yield;
  }
  // (Holes keep the colour of what is round them, or their edges would be black from afar.)
  for (const l of [LAYER.fence, LAYER.rail]) for (let i = l * bytes; i < (l + 1) * bytes; i += 4) if (all[i + 3] < 8) all[i] = all[i + 1] = all[i + 2] = 150;
  return all;
}
/** The two typefaces on the boards, to be ready before anything is painted (the system's own will do if they aren't). */
export async function fontsReady(fonts: FontFaceSet) {
  try {
    await Promise.race([Promise.all([fonts.load(`800 40px ${FONT}`), fonts.load("700 30px 'Noto Sans Devanagari Sign'", 'दिल्ली')]), new Promise((r) => setTimeout(r, 1500))]);
  } catch { /* the system's own will do */ }
}
