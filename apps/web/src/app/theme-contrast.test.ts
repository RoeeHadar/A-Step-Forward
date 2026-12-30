/** Reads the real colours from globals.css and checks that text on each surface meets WCAG AA (4.5:1). */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const css = readFileSync(path.join(__dirname, 'globals.css'), 'utf8');

function tokens(selector: string): Record<string, string> {
  const block = css.split(`  ${selector} {`)[1]!.split('\n  }')[0]!;
  return Object.fromEntries([...block.matchAll(/--([\w-]+): ([^;]+);/g)].map((m) => [m[1]!, m[2]!]));
}

const light = tokens(':root');
const themes = { light, dark: { ...light, ...tokens('.dark') } };

function luminance(theme: Record<string, string>, name: string): number {
  const value = theme[name]!;
  const alias = value.match(/^var\(--([\w-]+)\)$/);
  if (alias) return luminance(theme, alias[1]!);
  const [h, s, l] = value.split(' ').map((part) => parseFloat(part)) as [number, number, number];
  const a = (s / 100) * Math.min(l / 100, 1 - l / 100);
  const channel = (n: number) => {
    const k = (n + h / 30) % 12;
    const c = l / 100 - a * Math.max(-1, Math.min(k - 3, 9 - k, 1));
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * channel(0) + 0.7152 * channel(8) + 0.0722 * channel(4);
}

function contrast(theme: Record<string, string>, a: string, b: string): number {
  const [hi, lo] = [luminance(theme, a), luminance(theme, b)].sort((x, y) => y - x) as [number, number];
  return (hi + 0.05) / (lo + 0.05);
}

const pairs = [
  ...['background', 'card', 'surface-2'].flatMap((surface) =>
    ['foreground', 'muted-foreground', 'primary', 'destructive'].map((text) => [text, surface]),
  ),
  ['accent-amber', 'background'],
  ['accent-amber', 'card'],
  ['band-foreground', 'band'],
  ['mark', 'band'],
  ['mark-foreground', 'mark'],
  ['primary-foreground', 'primary'],
  ['destructive-foreground', 'destructive'],
] as [string, string][];

describe.each(Object.entries(themes))('%s theme', (_name, theme) => {
  it.each(pairs)('%s is readable on %s', (text, surface) => {
    expect(contrast(theme, text, surface)).toBeGreaterThanOrEqual(4.5);
  });
});

it('the measure itself knows black on white and grey on white', () => {
  const sample = { black: '0 0% 0%', white: '0 0% 100%', grey: '0 0% 60%' };
  expect(contrast(sample, 'black', 'white')).toBeCloseTo(21, 1);
  expect(contrast(sample, 'grey', 'white')).toBeLessThan(4.5);
});
