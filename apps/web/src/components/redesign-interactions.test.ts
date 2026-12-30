import { expect, it } from 'vitest';
import { sectionAt } from './lesson-contents';
import { settle, stepForward } from './tangent-lab';

it('marks the section whose heading passed the line last', () => {
  expect(sectionAt([400, 1200, 2000], 250)).toBe(0);
  expect(sectionAt([-900, 200, 900], 250)).toBe(1);
  expect(sectionAt([-3000, -2000, -100], 250)).toBe(2);
});

it('lands exactly on the turning points and stays on the graph', () => {
  expect(settle(0.97)).toBe(1);
  expect(settle(-1.03)).toBe(-1);
  expect(settle(0.5)).toBe(0.5);
  expect(settle(99)).toBe(-settle(-99));
});

it('walks the whole graph and starts over', () => {
  const start = settle(-99);
  let x = start;
  const seen: number[] = [];
  do seen.push((x = stepForward(x)));
  while (x !== start && seen.length < 100);
  expect(x).toBe(start);
  expect(Math.max(...seen)).toBeGreaterThan(1);
  expect(seen).toContain(1);
});
