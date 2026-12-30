import { describe, expect, it } from 'vitest';
import { APP_NAV_ITEMS, isAppNavItemActive } from './app-nav-items';

const activeFor = (pathname: string) =>
  APP_NAV_ITEMS.filter((item) => isAppNavItemActive(pathname, item)).map((item) => item.labelKey);

describe('learner menu', () => {
  it.each([
    ['/app', ['dashboard']],
    ['/app/plan', ['dashboard']],
    ['/learn/calculus_1/concept/limits_intro', ['learn']],
    ['/app/lessons/l/7', ['learn']],
    ['/app/practice/history', ['practice']],
    ['/app/quiz/mock-exam', ['tests']],
    ['/app/tests/12', ['tests']],
    ['/quiz/week-3', ['tests']],
    ['/app/chat/coach', ['chat']],
    // In the profile menu, so no main item may claim them.
    ['/app/progress', []],
    ['/app/friends', []],
    // A path that only starts with the same letters.
    ['/learning', []],
  ])('%s marks %j', (pathname, expected) => {
    expect(activeFor(pathname)).toEqual(expected);
  });
});
