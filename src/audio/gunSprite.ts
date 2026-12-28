/** Where each clip is in public/audio/guns.ogg: [start, length] in seconds. Written by scripts/sounds/build-guns.mjs. */
export const GUN_CLIPS = {
  hmg1: [0, 0.62], hmg2: [0.66, 0.7], hmg3: [1.4, 0.46], pistol1: [1.9, 0.6],
  pistol2: [2.54, 0.6], pistol3: [3.18, 0.6], katta: [3.82, 1.1], cannon1: [4.96, 2.9],
  cannon2: [7.9, 2.35], boom: [10.29, 4.6], missile: [14.93, 2.2], ric1: [17.17, 0.4],
  ric2: [17.61, 0.46], ric3: [18.11, 0.42], brass1: [18.57, 0.5], brass2: [19.11, 0.36],
  brass3: [19.51, 0.45], brass4: [20, 0.6], whip: [20.64, 0.079], dirt1: [20.759, 0.32],
  dirt2: [21.119, 0.19], dirt3: [21.349, 0.4], dirt4: [21.789, 0.4], dirt5: [22.229, 0.3],
  metal1: [22.569, 0.26], metal2: [22.869, 0.26], metal3: [23.169, 0.26],
} satisfies Record<string, [number, number]>;
