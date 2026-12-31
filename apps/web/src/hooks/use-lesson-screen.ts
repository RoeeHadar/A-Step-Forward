'use client';

import { useEffect, useRef, useState, type RefObject } from 'react';

const PREFIX = 'asf:lesson-screen:';

/** The saved screen, or the first one when nothing usable is saved. */
export function savedScreen(raw: string | null, count: number): number {
  const saved = Number(raw);
  return Number.isInteger(saved) && saved > 0 && saved < count ? saved : 0;
}

export function forgetScreen(lesson: string): void {
  try {
    localStorage.removeItem(PREFIX + lesson);
  } catch {
    // Storage is blocked, so nothing was saved either.
  }
}

/** Which screen of a step lesson is open. Remembered on this device. */
export function useLessonScreen(
  lesson: string,
  count: number,
): { current: number; go: (to: number) => void; heading: RefObject<HTMLHeadingElement | null> } {
  const [current, setCurrent] = useState(0);
  const heading = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);

  useEffect(() => {
    if (count === 0) return;
    try {
      setCurrent(savedScreen(localStorage.getItem(PREFIX + lesson), count));
    } catch {
      // Storage is blocked: start at the first screen.
    }
  }, [lesson, count]);

  useEffect(() => {
    // Opening a saved screen is not a move: only a press takes the focus and the scroll.
    if (!moved.current) return;
    moved.current = false;
    heading.current?.focus({ preventScroll: true });
    heading.current?.scrollIntoView({ block: 'start' });
  }, [current]);

  const go = (to: number) => {
    moved.current = to !== current;
    setCurrent(to);
    try {
      localStorage.setItem(PREFIX + lesson, String(to));
    } catch {
      // The lesson still works, it only forgets the place.
    }
  };
  return { current: Math.min(current, Math.max(0, count - 1)), go, heading };
}
