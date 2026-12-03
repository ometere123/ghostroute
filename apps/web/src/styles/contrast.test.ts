import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { tokens } from '../tokens';

// **Validates: Requirements 17.1, 17.4** (WCAG 2.1 AA contrast)

const c = { ...tokens.color, ...tokens.derived };
type Name = keyof typeof c;

function rgb(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
}

function luminance(color: [number, number, number]): number {
  const [r, g, b] = color.map((v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  }) as [number, number, number];
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

function ratio(a: [number, number, number], b: [number, number, number]): number {
  const [hi, lo] = [luminance(a), luminance(b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

/** Composite `fg` at `alpha` over `bg` (used for bg-inkCharcoal/10 disabled fills). */
function blend(fg: string, alpha: number, bg: string): [number, number, number] {
  const f = rgb(fg);
  const b = rgb(bg);
  return [0, 1, 2].map((i) => Math.round(f[i]! * alpha + b[i]! * (1 - alpha))) as [number, number, number];
}

const ink = c.inkCharcoal;
const disabledOnCream = blend(ink, 0.1, c.warmCream);
const disabledOnPaper = blend(ink, 0.1, c.white);

// [foreground, background, where used]
const textPairs: Array<[Name, Name | [number, number, number], string]> = [
  ['inkCharcoal', 'warmCream', 'body text'],
  ['inkCharcoal', 'white', 'Card, Input, secondary Button, info Badge'],
  ['inkCharcoal', 'tangerine', 'primary Button'],
  ['inkCharcoal', 'coral', 'danger Button'],
  ['inkCharcoal', 'sunshine', 'stale Badge'],
  ['inkCharcoal', 'sunshineTint', 'sunshine Card, secondary Button hover'],
  ['inkCharcoal', 'leafGreenTint', 'confirmed Badge'],
  ['inkCharcoal', 'oceanBlueTint', 'current Badge, ocean Card'],
  ['inkCharcoal', 'ghostPurpleTint', 'uncertain Badge, ghost Card'],
  ['inkCharcoal', 'coralTint', 'blocked Badge'],
  ['inkMuted', 'warmCream', 'descriptions, counter'],
  ['inkMuted', 'white', 'placeholder, descriptions on inputs'],
  ['coralInk', 'warmCream', 'error text, counter at limit'],
  ['coralInk', 'white', 'error text on cards'],
  ['leafGreenInk', 'warmCream', 'success text'],
  ['tangerineInk', 'warmCream', 'accent text'],
  ['oceanBlueInk', 'warmCream', 'link text'],
  ['ghostPurpleInk', 'warmCream', 'ghost text'],
  ['oceanBlueInk', 'white', 'map attribution links on the paper chip'],
  ['inkCharcoal', 'sunshine', 'selected-state chip and Route Updated badge'],
  ['inkMuted', disabledOnCream, 'disabled Button / field text'],
  ['inkMuted', disabledOnPaper, 'disabled Button / field text on paper'],
];

const uiPairs: Array<[Name, Name, string]> = [
  ['inkCharcoal', 'warmCream', '2px ink borders and focus ring on cream'],
  ['inkCharcoal', 'white', 'ink borders on paper'],
  ['coralInk', 'white', 'invalid field border'],
  ['coralInk', 'warmCream', 'invalid field border on cream'],
  ['ghostPurpleInk', 'ghostPurpleTint', 'ghost fallback panel border on its tint'],
  ['ghostPurpleInk', 'white', 'ghost fallback panel border on paper'],
  ['inkMuted', 'warmCream', 'dashed empty-state border on cream'],
  ['inkCharcoal', 'oceanBlueTint', 'map frame and GPS panel ink border on ocean tint'],
  ['inkCharcoal', 'sunshineTint', 'drafts panel and AI toggle ink border'],
  ['inkCharcoal', 'leafGreenTint', 'published banner and saved-point panel ink border'],
  ['inkCharcoal', 'coralTint', 'not-published banner ink border'],
];

const resolve = (v: Name | [number, number, number]) => (typeof v === 'string' ? rgb(c[v]) : v);

describe('colour contrast (WCAG 2.1 AA)', () => {
  it.each(textPairs)('text %s on %s (%s) is at least 4.5:1', (fg, bg) => {
    expect(ratio(rgb(c[fg]), resolve(bg))).toBeGreaterThanOrEqual(4.5);
  });

  it.each(uiPairs)('UI component %s against %s (%s) is at least 3:1', (fg, bg) => {
    expect(ratio(rgb(c[fg]), rgb(c[bg]))).toBeGreaterThanOrEqual(3);
  });

  it('documents why raw palette colours cannot carry small text on cream', () => {
    for (const name of ['sunshine', 'oceanBlue', 'tangerine', 'ghostPurple', 'coral'] as const) {
      expect(ratio(rgb(c[name]), rgb(c.warmCream))).toBeLessThan(4.5);
    }
  });
});

describe('tokens.css matches tokens.ts', () => {
  const css = readFileSync(join(__dirname, 'tokens.css'), 'utf8').toLowerCase();
  const kebab = (s: string) => s.replace(/[A-Z]/g, (m) => `-${m.toLowerCase()}`);

  it.each(Object.entries(c))('defines %s with the same hex', (name, hex) => {
    expect(css).toContain(`--color-${kebab(name)}: ${hex.toLowerCase()};`);
  });
});
