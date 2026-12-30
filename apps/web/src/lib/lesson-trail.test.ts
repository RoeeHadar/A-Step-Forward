import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import {
  clearTrail,
  enterLesson,
  forgetLesson,
  lessonBefore,
  lessonKey,
  parseTrail,
  plainTitle,
  resumeNext,
  savePlace,
  trailSnapshot,
} from './lesson-trail';

beforeEach(() => {
  const store = new Map<string, string>();
  vi.useFakeTimers();
  vi.stubGlobal('sessionStorage', {
    getItem: (k: string) => store.get(k) ?? null,
    setItem: (k: string, v: string) => void store.set(k, v),
  });
});
afterEach(() => {
  vi.runAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const path = (key: string) => `/learn/calculus_1/concept/${key}`;
const open = (key: string) => {
  const place = enterLesson({ key, href: path(key), title: { he: key, en: key } });
  vi.runAllTimers();
  return place;
};
const goBackTo = (key: string) => {
  resumeNext(key);
  return open(key);
};
const keys = () => parseTrail(trailSnapshot()).map((lesson) => lesson.key);
const offered = (pathname: string) => lessonBefore(parseTrail(trailSnapshot()), pathname)?.key;

it('leads back from the tutor, and from another lesson, to the saved place', () => {
  open('limits');
  expect(offered(path('limits'))).toBeUndefined();
  savePlace('limits', { section: 'section-4', offset: 130 });

  expect(offered('/app/chat/tutor')).toBe('limits');
  open('derivatives');
  expect(offered(path('derivatives'))).toBe('limits');
  expect(offered('/app/chat/tutor')).toBe('derivatives');

  expect(goBackTo('limits')).toEqual({ section: 'section-4', offset: 130 });
  expect(keys()).toEqual(['limits']);
});

it('opens a lesson from its start when it is reached by an ordinary link', () => {
  open('limits');
  savePlace('limits', { section: 'section-4', offset: 130 });
  open('derivatives');
  // A prerequisite read earlier: the way back is to the lesson that linked to it.
  expect(open('limits')).toBeNull();
  expect(offered(path('limits'))).toBe('derivatives');
});

it('uses a return only once', () => {
  open('limits');
  savePlace('limits', { section: 'section-4', offset: 130 });
  open('derivatives');
  goBackTo('limits');
  open('derivatives');
  expect(open('limits')).toBeNull();
});

it('forgets a return that was called off', () => {
  open('limits');
  savePlace('limits', { section: 'section-4', offset: 130 });
  resumeNext('limits');
  resumeNext(null);
  expect(open('limits')).toBeNull();
});

it('keeps the place when the open lesson is loaded again', () => {
  open('limits');
  savePlace('limits', { section: 'section-2', offset: 5 });
  open('limits');
  expect(parseTrail(trailSnapshot())[0]?.place).toEqual({ section: 'section-2', offset: 5 });
});

it('offers nothing after the lesson is finished or the link is closed', () => {
  open('limits');
  forgetLesson('limits');
  savePlace('limits', { section: null, offset: 0 });
  expect(keys()).toEqual([]);

  open('limits');
  open('derivatives');
  clearTrail(path('derivatives'));
  expect(keys()).toEqual(['derivatives']);
  clearTrail('/app/chat/tutor');
  expect(keys()).toEqual([]);
});

it('stays out of tests, where leaving loses the answers', () => {
  open('limits');
  for (const page of ['/app/quiz', '/app/quiz/mock-exam', '/quiz/7']) {
    expect(offered(page), page).toBeUndefined();
  }
  expect(offered('/app/practice')).toBe('limits');
});

it('treats one lesson under two subjects as the same lesson', () => {
  expect(lessonKey('/learn/math/concept/limits')).toBe(lessonKey(path('limits')));
  expect(lessonKey('/learn/math')).toBeNull();
});

it('survives a browser that blocks storage, and damaged data', () => {
  expect(parseTrail('{oops')).toEqual([]);
  vi.stubGlobal('sessionStorage', undefined);
  expect(open('limits')).toBeNull();
  expect(trailSnapshot()).toBeNull();
});

it('leaves formulas out of the link, in every lesson title', async () => {
  const { default: index } = await import('./lessons-index.generated.json');
  const titles = Object.values(index).flatMap((l) => [l.title_he, l.title_en]).filter(Boolean);
  expect(titles.length).toBeGreaterThan(300);
  expect(titles.map(plainTitle).filter((t) => !t || t.includes('$'))).toEqual([]);
  expect(plainTitle('Analytic Geometry — Parabola ($y^2=2px$)')).toBe('Analytic Geometry — Parabola');
  expect(plainTitle('Limits (basics)')).toBe('Limits (basics)');
});
