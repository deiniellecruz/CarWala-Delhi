/**
 * Checks that the Colour-blind HUD setting hint in src/ui/Menu.ts names the
 * colour families actually applied by body.colorblind CSS rules.
 *
 *   node scripts/colorblind-check.ts
 */
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

function cssFiles(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...cssFiles(full));
    else if (entry.name.endsWith('.css')) out.push(full);
  }
  return out;
}

function classifyHex(hex: string): string {
  const full = hex.length === 3 ? [...hex].map((c) => c + c).join('') : hex;
  const r = parseInt(full.slice(0, 2), 16) / 255;
  const g = parseInt(full.slice(2, 4), 16) / 255;
  const b = parseInt(full.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  if (d < 0.08) return 'grey';
  let h = 0;
  if (max === r) h = ((g - b) / d + 6) % 6;
  else if (max === g) h = (b - r) / d + 2;
  else h = (r - g) / d + 4;
  h *= 60;
  if (h < 15 || h >= 345) return 'red';
  if (h < 42) return 'orange';
  if (h < 68) return 'yellow';
  if (h < 165) return 'green';
  if (h < 255) return 'blue';
  return 'purple';
}

const colourWords = ['red', 'orange', 'yellow', 'green', 'blue', 'purple'];
const actualColours = new Set<string>();
const hexes = new Set<string>();

for (const file of cssFiles('src')) {
  const css = readFileSync(file, 'utf8');
  for (const match of css.matchAll(/body\.colorblind[^{]*\{([^}]+)\}/g)) {
    for (const colorMatch of match[1].matchAll(/#([0-9a-f]{3}|[0-9a-f]{6})\b/gi)) {
      const hex = colorMatch[1].toLowerCase();
      hexes.add(`#${hex}`);
      actualColours.add(classifyHex(hex));
    }
  }
}

assert.ok(actualColours.size > 0, 'Expected at least one body.colorblind CSS colour');

const menu = readFileSync('src/ui/Menu.ts', 'utf8');
const rowMatch = menu.match(/row\(\s*'Colour-blind HUD'\s*,\s*toggle\('colorblind'\)\s*,\s*'([^']+)'\s*\)/);
assert.ok(rowMatch, 'Expected Colour-blind HUD toggle row with hint in src/ui/Menu.ts');

const hint = rowMatch[1];
const describedColours = new Set(
  colourWords.filter((word) => new RegExp(`\\b${word}\\b`, 'i').test(hint)),
);

const actual = [...actualColours].sort();
const described = [...describedColours].sort();
assert.deepEqual(
  described,
  actual,
  `Colour-blind HUD hint "${hint}" names [${described.join(', ')}], but body.colorblind CSS uses [${actual.join(', ')}] (${[...hexes].sort().join(', ')})`,
);

console.log(`ok   Colour-blind HUD hint "${hint}" matches body.colorblind CSS (${actual.join(', ')})`);
