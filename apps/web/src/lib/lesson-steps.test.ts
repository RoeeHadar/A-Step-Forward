import { describe, expect, it } from 'vitest';
import bundle from '@/lib/lessons-bundle.generated.json';
import {
  checkTry,
  fillValues,
  heightAt,
  isStepLesson,
  valueOf,
  type LessonFigure,
  type LessonTry,
  type TreeBranch,
} from './lesson-steps';
import type { LessonSection, LessonWithQuestions } from './neon-db';

const item = (accept: string[], slips?: LessonTry['slips']): LessonTry => ({
  prompt_he: 'ש', prompt_en: 'q', hint_he: 'ר', hint_en: 'h', right_he: 'כ', right_en: 'r', accept, slips,
});
const right = (key: string, typed: string) => checkTry(item([key]), typed).right;

describe('checking a typed answer', () => {
  it.each([
    ['32/3', '10.67'], ['32/3', '32/3'], ['32/3', ' 10.667 '], ['12', '12 ליטר'], ['12', 'x=12'],
    ['30', '30°'], ['1250', '1,250'], ['1250', '1250 ש"ח'], ['1250', '₪1250'], ['20%', '20'],
    ['20', '20%'], ['2.5', '2,5'], ['2.5', '5/2'], ['-3', '−3'], ['2x', '2*x'], ['2x+1', '1+2x'], ['x=3', '3'],
  ])('%s accepts %s', (key, typed) => expect(right(key, typed)).toBe(true));

  it.each([
    ['32/3', '10.2'], ['12', '-12'], ['12', '1'], ['12', ''], ['12', 'ליטר'], ['2x', '2'], ['1250', '1.25'],
    ['3', 'x'],
  ])('%s refuses %s', (key, typed) => expect(right(key, typed)).toBe(false));

  it('names the known slip', () => {
    const slip = { answer: '-4/3', say_he: 'א', say_en: 'a' };
    expect(checkTry(item(['4/3'], [slip]), '-1.33')).toEqual({ right: false, slip });
    expect(checkTry(item(['4/3'], [slip]), '7').slip).toBeUndefined();
  });
});

describe('values that follow the slider', () => {
  it('fills formulas in t', () => {
    expect(fillValues('{t^2} m, {-t} m', 3)).toBe('9 m, −3 m');
    expect(valueOf('2t+1', 4)).toBe(9);
    expect(heightAt('t*x', 2, 5)).toBe(10);
  });
});

/** Every number a figure needs, with a name to find it by. */
function numbersOf(figure: LessonFigure, t: number): Array<[string, number]> {
  const out: Array<[string, number]> = [];
  const add = (name: string, n: number | string) => out.push([name, valueOf(n, t)]);
  const walk = (value: unknown, name: string) => {
    if (typeof value === 'string') {
      for (const m of value.matchAll(/\{([^{}]+)\}/g)) add(`${name} {${m[1]}}`, m[1]!);
    } else if (Array.isArray(value)) value.forEach((v, i) => walk(v, `${name}[${i}]`));
    else if (value && typeof value === 'object') {
      for (const [key, v] of Object.entries(value)) {
        if (['from', 'to', 'at'].includes(key)) {
          (Array.isArray(v) ? v : [v]).forEach((n, i) => add(`${name}.${key}[${i}]`, n as number));
        } else if (key === 'points' && Array.isArray(v) && Array.isArray(v[0])) {
          v.flat().forEach((n, i) => add(`${name}.points[${i}]`, n as number));
        } else if (['r', 'value', 'level', 'flow'].includes(key)) add(`${name}.${key}`, v as number);
        else walk(v, `${name}.${key}`);
      }
    }
  };
  walk(figure, figure.type);
  return out;
}

/** Curves with no height anywhere in the picture: a formula the page cannot read. */
function emptyCurves(figure: LessonFigure, t: number): string[] {
  if (figure.type !== 'plot') return [];
  const [x0, x1] = figure.x;
  const formulas = [
    ...(figure.curves ?? []).map((c) => c.f),
    ...(figure.areas ?? []).flatMap((a) => (a.g ? [a.f, a.g] : [a.f])),
  ];
  return formulas.filter((f) => {
    for (let i = 0; i <= 40; i++) {
      const y = heightAt(f, x0 + ((x1 - x0) * i) / 40, t);
      if (y >= figure.y[0] && y <= figure.y[1]) return false;
    }
    return true;
  });
}

const branches = (list: TreeBranch[]): TreeBranch[] => list.flatMap((b) => [b, ...branches(b.then ?? [])]);

const stepLessons = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>).filter(
  ([, data]) => isStepLesson(data.lesson.sections),
);

describe('step lessons', () => {
  const each = (check: (section: LessonSection) => string[]) =>
    stepLessons.flatMap(([id, { lesson }]) =>
      lesson.sections.flatMap((s, i) => check(s).map((text) => `${id} screen ${i + 1}: ${text}`)),
    );
  const figuresOf = (s: LessonSection) => [
    ...(s.step?.figures ?? []),
    ...(s.step?.views ?? []).flatMap((v) => v.figure ?? []),
  ];

  it('exist', () => expect(stepLessons.length).toBeGreaterThan(0));

  it('accept their own answers and none of their named slips', () => {
    expect(
      each((s) =>
        (s.step?.tries ?? []).flatMap((q) => [
          ...(q.accept ?? []).filter((a) => !checkTry(q, a).right).map((a) => `refuses ${a}`),
          ...(q.slips ?? [])
            .filter((slip) => checkTry(q, slip.answer).slip !== slip)
            .map((slip) => `slip ${slip.answer} is not recognised`),
        ]),
      ),
    ).toEqual([]);
  });

  it('draw every picture from numbers that exist, at both ends of the slider', () => {
    expect(
      each((s) => {
        const slider = s.step?.slider;
        const times = slider ? [slider.min, slider.start, slider.max] : [0];
        return times.flatMap((t) => [
          ...(s.step?.readouts ?? [])
            .filter((r) => !Number.isFinite(valueOf(r.value, t)))
            .map((r) => `read-out ${r.value} at ${t}`),
          ...figuresOf(s).flatMap((f) => [
            ...numbersOf(f, t).filter(([, n]) => !Number.isFinite(n)).map(([name]) => `${name} at ${t}`),
            ...(t === (slider?.start ?? 0) ? emptyCurves(f, t).map((c) => `curve ${c} is not in the picture`) : []),
          ]),
        ]);
      }),
    ).toEqual([]);
  });

  it('have probabilities that add up to one at every fork', () => {
    expect(
      each((s) =>
        figuresOf(s).flatMap((f) => {
          if (f.type !== 'tree') return [];
          const forks = [f.branches, ...branches(f.branches).flatMap((b) => (b.then ? [b.then] : []))];
          return forks
            .filter((fork) => fork.every((b) => b.p && Number.isFinite(valueOf(b.p))))
            .map((fork) => fork.reduce((sum, b) => sum + valueOf(b.p!), 0))
            .filter((sum) => Math.abs(sum - 1) > 0.011)
            .map((sum) => `a fork adds up to ${sum}`);
        }),
      ),
    ).toEqual([]);
  });
});
