import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

await import('./traffic-sim-hooks.mjs');

const nothing: unknown = new Proxy(function () {}, {
  get: (_, k) => (k === Symbol.toPrimitive ? () => 0 : nothing),
  apply: () => nothing,
  set: () => true,
});
const canvas = { width: 0, height: 0, style: {}, getContext: () => nothing };
let savedJson: string | null = null;
Object.assign(globalThis, {
  window: {},
  document: { createElement: () => canvas, body: { append() {}, dataset: {}, classList: { toggle() {}, add() {}, remove() {}, contains: () => false } } },
  localStorage: {
    getItem: (k: string) => (k === 'carwala.save' ? savedJson : null),
    setItem: (k: string, v: string) => {
      if (k === 'carwala.save') savedJson = v;
    },
    removeItem() {},
  },
});

const { defaultSettings, SaveStore } = await import('../src/game/Save.ts');

const defaults = defaultSettings() as unknown as Record<string, unknown>;
assert.equal(defaults.subtitleSize, 'normal', 'defaultSettings().subtitleSize must be "normal"');

savedJson = JSON.stringify({ version: 1, coins: 100, settings: { subtitles: true } });
const legacyStore = new SaveStore();
await legacyStore.load();
assert.equal((legacyStore.data.settings as unknown as Record<string, unknown>).subtitleSize, 'normal', 'legacy saves without subtitleSize must migrate to "normal"');

savedJson = JSON.stringify({ version: 1, coins: 100, settings: { subtitleSize: 'xl' } });
const xlStore = new SaveStore();
await xlStore.load();
assert.equal((xlStore.data.settings as unknown as Record<string, unknown>).subtitleSize, 'xl', 'saved subtitleSize "xl" must round-trip through SaveStore.load()');

savedJson = JSON.stringify({ version: 1, coins: 100, settings: { subtitleSize: 'giant' } });
const badStore = new SaveStore();
await badStore.load();
assert.equal((badStore.data.settings as unknown as Record<string, unknown>).subtitleSize, 'normal', 'invalid subtitleSize must fall back to "normal"');

const menuTs = readFileSync(new URL('../src/ui/Menu.ts', import.meta.url), 'utf8');
const accessMatch = menuTs.match(/row\('Subtitles for NPCs'[\s\S]{0,300}row\('Colour-blind HUD'/);
assert.ok(accessMatch, 'Accessibility section in Menu.ts should contain Subtitles for NPCs and Colour-blind HUD');
assert.match(accessMatch[0], /select\('subtitleSize',\s*\[\s*\['normal',/, 'Menu.ts must place subtitleSize selector beside Subtitles for NPCs with "normal" first');

const gameTs = readFileSync(new URL('../src/game/Game.ts', import.meta.url), 'utf8');
assert.match(gameTs, /document\.body\.dataset\.subtitleSize\s*=\s*s\.subtitleSize/, 'Game.applySettings() must apply s.subtitleSize to document.body.dataset');

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const baseSub = css.match(/\.subtitle\s*\{([^}]+)\}/);
assert.ok(baseSub, '.subtitle rule must exist in src/style.css');
assert.match(baseSub[1], /font-size:\s*17px/, 'Default .subtitle font-size must remain 17px');
assert.match(css, /body\[data-subtitle-size=['"]large['"]\]\s+\.subtitle\s*\{[^}]*font-size:\s*[^;]+/, 'Large subtitle size rule must exist');
assert.match(css, /body\[data-subtitle-size=['"]xl['"]\]\s+\.subtitle\s*\{[^}]*font-size:\s*[^;]+/, 'Extra large subtitle size rule must exist');
assert.match(css, /body\.in-cockpit\s+\.subtitle\s*\{\s*bottom:\s*40vh;\s*\}/, 'Driver-seat subtitle positioning must stay intact');

console.log('ok   subtitle-size-check passed');
