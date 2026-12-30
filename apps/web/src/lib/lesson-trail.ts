/**
 * The lessons opened in this browser tab, oldest first, with the place the
 * learner reached in each. The lesson on screen is always the last one.
 */
export type LessonPlace = {
  /** Section element id; null while still above the first section. */
  section: string | null;
  /** Pixels between that section's top (or the page's top) and the reading line. */
  offset: number;
};

export type TrailLesson = {
  key: string;
  href: string;
  title: { he: string; en: string };
  place: LessonPlace | null;
};

const KEY = 'asf-lesson-trail';
const MAX_LESSONS = 20;
const listeners = new Set<() => void>();

/** The same lesson can be opened under several subjects, so the subject is left out. */
export function lessonKey(pathname: string): string | null {
  return pathname.match(/^\/learn\/[^/]+\/concept\/([^/]+)\/?$/)?.[1] ?? null;
}

/**
 * Links inside lesson text load the whole page, so Back from them does too. That
 * return, and a reload, are known only from how the browser says it got here.
 */
function keyBroughtBackByBrowser(): string | null {
  if (typeof window === 'undefined') return null;
  const [load] = performance.getEntriesByType('navigation') as PerformanceNavigationTiming[];
  if (load?.type !== 'back_forward' && load?.type !== 'reload') return null;
  return lessonKey(new URL(load.name).pathname);
}
let resumeKey = keyBroughtBackByBrowser();
/** The page can be scrolled long before this code runs; then it must stay put. */
let returnedByLoad = resumeKey !== null;

/** A few titles end in a formula, which a one-line link cannot typeset. */
export function plainTitle(title: string): string {
  return title.replace(/\s*[—(][^—(]*\$.*$/, '');
}

/** Going back to a lesson from a running test would throw the answers away. */
export function hidesWayBack(pathname: string): boolean {
  return /^\/(app\/quiz|quiz|identity|onboarding|plan-setup|educator|admin)(\/|$)/.test(pathname);
}

export function parseTrail(raw: string | null): TrailLesson[] {
  try {
    const value: unknown = JSON.parse(raw ?? '[]');
    return Array.isArray(value) ? (value as TrailLesson[]) : [];
  } catch {
    return [];
  }
}

/** Raw text, so that an unchanged trail is an equal snapshot. */
export function trailSnapshot(): string | null {
  try {
    return sessionStorage.getItem(KEY);
  } catch {
    return null;
  }
}

export function subscribeTrail(listener: () => void): () => void {
  listeners.add(listener);
  return () => void listeners.delete(listener);
}

function write(trail: TrailLesson[]): void {
  try {
    sessionStorage.setItem(KEY, JSON.stringify(trail.slice(-MAX_LESSONS)));
  } catch {
    // Storage is blocked or full: the site works, only without a way back.
  }
  listeners.forEach((listener) => listener());
}

/** The lesson to offer a way back to from this page. */
export function lessonBefore(trail: TrailLesson[], pathname: string): TrailLesson | null {
  if (hidesWayBack(pathname)) return null;
  const current = lessonKey(pathname);
  return trail.filter((lesson) => lesson.key !== current).at(-1) ?? null;
}

/** The next opening of this lesson is a return: it goes to the saved place. Null calls it off. */
export function resumeNext(key: string | null): void {
  resumeKey = key;
  returnedByLoad = false;
}

/**
 * Puts the opened lesson at the end of the trail. Returns the place to scroll to
 * when this is a return, or null when the lesson should open as usual.
 */
export function enterLesson(lesson: Omit<TrailLesson, 'place'>): LessonPlace | null {
  const trail = parseTrail(trailSnapshot());
  const at = trail.findIndex((other) => other.key === lesson.key);
  const known = trail[at];
  const returning = known !== undefined && resumeKey === lesson.key;
  // Not at once: React's development mode runs every effect twice.
  setTimeout(() => (resumeKey = null), 0);

  if (returning) {
    write([...trail.slice(0, at), { ...known, ...lesson }]);
    const moved = returnedByLoad && (window as { asfMoved?: boolean }).asfMoved;
    return moved ? null : known.place;
  }
  const stillOpen = known !== undefined && at === trail.length - 1;
  write([
    ...trail.filter((other) => other.key !== lesson.key),
    { ...lesson, place: stillOpen ? known.place : null },
  ]);
  return null;
}

export function savePlace(key: string, place: LessonPlace): void {
  const trail = parseTrail(trailSnapshot());
  if (!trail.some((lesson) => lesson.key === key)) return;
  write(trail.map((lesson) => (lesson.key === key ? { ...lesson, place } : lesson)));
}

/** For a finished lesson: nobody needs a way back to it. */
export function forgetLesson(key: string): void {
  write(parseTrail(trailSnapshot()).filter((lesson) => lesson.key !== key));
}

/** Closes the way back; the lesson on screen, if any, is still followed. */
export function clearTrail(pathname: string): void {
  const current = lessonKey(pathname);
  write(parseTrail(trailSnapshot()).filter((lesson) => lesson.key === current));
}
