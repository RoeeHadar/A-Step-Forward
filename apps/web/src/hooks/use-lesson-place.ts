'use client';

import { useLayoutEffect } from 'react';
import { usePathname, useSearchParams } from 'next/navigation';
import { enterLesson, lessonKey, resumeNext, savePlace, type LessonPlace } from '@/lib/lesson-trail';

/** Just under the sticky header, where the eye is after a heading is opened. */
const LINE = 120;
/**
 * The rest of the lesson is typeset after load, which moves everything below it.
 * The page has settled when that is done and its height has not changed for this long.
 */
const SETTLE_MS = 1500;

function readPlace(sectionIds: string[]): LessonPlace {
  let place: LessonPlace = { section: null, offset: window.scrollY };
  for (const id of sectionIds) {
    const top = document.getElementById(id)?.getBoundingClientRect().top;
    if (top === undefined || top > LINE) break;
    place = { section: id, offset: LINE - top };
  }
  return place;
}

function scrollToPlace({ section, offset }: LessonPlace): void {
  const el = section ? document.getElementById(section) : null;
  const top = el ? window.scrollY + el.getBoundingClientRect().top - LINE + offset : offset;
  if (Math.abs(top - window.scrollY) > 1) window.scrollTo({ top, behavior: 'instant' });
}

/** Remembers where the learner is in this lesson, and returns there when asked to. */
export function useLessonPlace(title: { he: string; en: string }, sectionIds: string[]): void {
  const pathname = usePathname();
  const search = useSearchParams().toString();
  const { he, en } = title;
  const ids = sectionIds.join('|');

  useLayoutEffect(() => {
    const key = lessonKey(pathname);
    if (!key) return;
    const sections = ids ? ids.split('|') : [];
    const lesson = {
      key,
      href: search ? `${pathname}?${search}` : pathname,
      title: { he, en },
    };
    const target = enterLesson(lesson);
    let place = target ?? readPlace(sections);
    let settling = target !== null;

    const settle = () => {
      if (settling && target) scrollToPlace(target);
    };
    let timer = 0;
    const wait = () => {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (document.querySelector('[data-typeset]')) stop();
        else wait(); // a slow phone is still typesetting the rest
      }, SETTLE_MS);
    };
    const observer = new ResizeObserver(() => {
      settle();
      wait();
    });
    const stop = () => {
      settling = false;
      observer.disconnect();
    };
    if (settling) {
      settle();
      observer.observe(document.body);
    }

    const onScroll = () => {
      // Until the learner moves, only the browser's own adjustments scroll the page.
      if (settling) settle();
      else place = readPlace(sections);
    };
    const save = () => savePlace(key, place);
    // Back can show the page exactly as it was left, without running it again.
    const onPageShow = (e: PageTransitionEvent) => {
      if (!e.persisted) return;
      resumeNext(key);
      enterLesson(lesson);
    };
    // The learner takes over: never pull the page away from under them.
    const gestures = ['wheel', 'touchstart', 'pointerdown', 'keydown'] as const;
    for (const type of gestures) window.addEventListener(type, stop, { passive: true });
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('pagehide', save);
    window.addEventListener('pageshow', onPageShow);
    return () => {
      window.clearTimeout(timer);
      stop();
      for (const type of gestures) window.removeEventListener(type, stop);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('pagehide', save);
      window.removeEventListener('pageshow', onPageShow);
      save();
    };
  }, [pathname, search, he, en, ids]);
}
