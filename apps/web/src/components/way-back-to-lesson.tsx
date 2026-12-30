'use client';

import { useEffect, useSyncExternalStore } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { ArrowLeft, X } from 'lucide-react';
import { useI18n } from '@/providers/i18n-provider';
import {
  clearTrail,
  lessonBefore,
  lessonKey,
  parseTrail,
  resumeNext,
  subscribeTrail,
  trailSnapshot,
} from '@/lib/lesson-trail';

/** A strip under the menu that leads back to the lesson the learner left. */
export function WayBackToLesson() {
  const pathname = usePathname();
  const { locale } = useI18n();
  const raw = useSyncExternalStore(subscribeTrail, trailSnapshot, () => null);
  const lesson = lessonBefore(parseTrail(raw), pathname);
  const isHe = locale === 'he';

  // The browser's own Back button returns to the same place as the strip.
  useEffect(() => {
    // Went elsewhere before the lesson opened: that return is off.
    if (!lessonKey(pathname)) resumeNext(null);
    const onPopState = () => {
      const key = lessonKey(window.location.pathname);
      if (key && key !== lessonKey(pathname)) resumeNext(key);
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, [pathname]);

  if (!lesson) return null;

  return (
    <div data-way-back className="h-11 border-b border-border bg-card text-foreground">
      <div className="mx-auto flex h-full max-w-[75rem] items-center gap-2 px-5">
        <Link
          href={lesson.href}
          prefetch={false}
          scroll={false}
          onNavigate={() => resumeNext(lesson.key)}
          className="flex h-full min-w-0 items-center gap-2 font-semibold hover:underline hover:underline-offset-4"
        >
          <ArrowLeft className="h-5 w-5 shrink-0 text-primary rtl:rotate-180" aria-hidden />
          <span className="truncate">
            {isHe ? 'חזרה לשיעור: ' : 'Back to lesson: '}
            <bdi>{lesson.title[locale]}</bdi>
          </span>
        </Link>
        <button
          type="button"
          onClick={() => clearTrail(pathname)}
          aria-label={isHe ? 'להסתיר את הקישור לשיעור' : 'Hide the link to the lesson'}
          className="-me-3 ms-auto inline-flex h-11 w-11 shrink-0 items-center justify-center text-muted-foreground hover:text-foreground"
        >
          <X className="h-4 w-4" aria-hidden />
        </button>
      </div>
    </div>
  );
}
