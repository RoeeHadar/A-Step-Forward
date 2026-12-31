'use client';

import { useState, type ReactNode } from 'react';
import Link from 'next/link';
import { usePathname, useSearchParams } from 'next/navigation';
import { cn } from '@asf/ui';
import type { LessonWithQuestions, LessonPointsLevel } from '@/lib/neon-db';
import { useLanguagePreference } from '@/hooks/use-language-preference';
import { useLessonPlace } from '@/hooks/use-lesson-place';
import { forgetScreen, useLessonScreen } from '@/hooks/use-lesson-screen';
import { lessonTextDir, pickLessonText } from '@/lib/lesson-locale';
import { isStepLesson } from '@/lib/lesson-steps';
import { forgetLesson, lessonKey, plainTitle } from '@/lib/lesson-trail';
import { AgentSidePanel } from './agent-side-panel';
import { LessonCompleteButton } from './lesson-complete-button';
import { LessonContents } from './lesson-contents';
import { LessonQuizPanel } from './lesson-quiz-panel';
import { LessonSteps } from './lesson-steps';
import { LessonReader, sectionAnchor, sectionTitle, sectionsForLevel } from './lesson-reader';
import { ThreePtCompletionMessage, getLessonEngagementTrack } from './three-pt-lesson-engagement';

const MATH_TRACK_LEVELS = ['3pt', '4pt', '5pt'];

const LEVEL_LABEL: Record<string, { he: string; en: string }> = {
  '3pt': { he: '3 יח״ל', en: '3 units' },
  '4pt': { he: '4 יח״ל', en: '4 units' },
  '5pt': { he: '5 יח״ל', en: '5 units' },
  uni: { he: 'אוניברסיטה', en: 'University' },
};

/** Switches the lesson to the version for another exam track. */
function LevelLinks({
  levels,
  active,
  isHe,
}: {
  levels: string[];
  active: string | null;
  isHe: boolean;
}) {
  const pathname = usePathname();
  const searchParams = useSearchParams();
  if (levels.length < 2) return null;
  const current = active && levels.includes(active) ? active : levels[0];

  return (
    <nav
      className="flex flex-wrap items-center gap-x-1"
      aria-label={isHe ? 'רמת השיעור' : 'Lesson level'}
    >
      {levels.map((level) => {
        const params = new URLSearchParams(searchParams.toString());
        params.set('level', level);
        return (
          <Link
            key={level}
            href={`${pathname}?${params.toString()}`}
            prefetch={false}
            scroll={false}
            aria-current={level === current ? 'true' : undefined}
            className={cn(
              'px-2 py-1',
              level === current
                ? 'bg-mark font-bold text-mark-foreground'
                : 'text-muted-foreground hover:text-foreground hover:underline',
            )}
          >
            {LEVEL_LABEL[level]?.[isHe ? 'he' : 'en'] ?? level}
          </Link>
        );
      })}
    </nav>
  );
}

export function LessonPageClient({
  data,
  conceptId,
  learnerLevel,
  variantTracks,
  header,
  subjectLink,
}: {
  data: LessonWithQuestions;
  conceptId: string;
  learnerLevel?: LessonPointsLevel | null;
  /** Tracks that have their own version of this lesson. */
  variantTracks: string[];
  /** Breadcrumb, title and prerequisites. */
  header: ReactNode;
  subjectLink: ReactNode;
}) {
  const pathname = usePathname();
  const [lang, setLang] = useLanguagePreference('he');
  const [showMotivation, setShowMotivation] = useState(false);
  const isHe = lang === 'he';
  const { lesson } = data;
  const level = learnerLevel ?? null;

  const subjectFromPath =
    pathname.match(/\/learn\/([^/]+)/)?.[1] ??
    pathname.match(/\/app\/lessons\/([^/]+)/)?.[1] ??
    null;
  const engagementTrack = getLessonEngagementTrack({
    pathname,
    subject: subjectFromPath,
    levelMin: lesson.level,
    mathTrack: lesson.math_track,
    learnerLevel: level,
  });

  const sections = sectionsForLevel(lesson.sections, level);
  const inSteps = isStepLesson(sections);
  const screen = useLessonScreen(lesson.concept_id, inSteps ? sections.length : 0);
  const atEnd = !inSteps || screen.current === sections.length - 1;
  useLessonPlace(
    {
      he: plainTitle(pickLessonText('he', lesson.title_he, lesson.title_en)),
      en: plainTitle(pickLessonText('en', lesson.title_he, lesson.title_en)),
    },
    // One screen at a time: its number is remembered by useLessonScreen.
    inSteps ? [] : sections.map((_, i) => sectionAnchor(i)),
  );
  const levels =
    variantTracks.length > 1
      ? variantTracks
      : MATH_TRACK_LEVELS.filter((track) => lesson.math_track.includes(track));
  const tutorHref = `/app/chat/tutor?topic=${encodeURIComponent(conceptId)}`;

  return (
    <div className="grid grid-cols-1 gap-x-16 lg:grid-cols-[15rem_minmax(0,42.5rem)] xl:gap-x-24">
      <div className="lg:col-start-2" dir={lessonTextDir(lang)}>
        {header}
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1 text-muted-foreground">
          <span>{isHe ? `כ־${lesson.est_minutes} דקות` : `About ${lesson.est_minutes} minutes`}</span>
          <button
            type="button"
            lang={isHe ? 'en' : 'he'}
            onClick={() => setLang(isHe ? 'en' : 'he')}
            className="underline underline-offset-4 hover:text-foreground"
          >
            {isHe ? 'Read in English' : 'לקריאה בעברית'}
          </button>
          <LevelLinks levels={levels} active={level} isHe={isHe} />
        </div>
      </div>

      <aside
        className="mt-6 lg:col-start-1 lg:row-span-2 lg:row-start-1 lg:mt-0"
        dir={lessonTextDir(lang)}
      >
        <div className="lg:sticky lg:top-24 lg:max-h-[calc(100vh-7rem)] lg:overflow-y-auto lg:ps-2.5">
          <LessonContents
            isHe={isHe}
            screen={inSteps ? screen : undefined}
            items={sections.map((section, i) => ({
              id: sectionAnchor(i),
              title: sectionTitle(section, lang),
            }))}
          />
        </div>
      </aside>

      <article className="-mx-2 mt-6 rounded-lg bg-card px-5 py-7 sm:mx-0 md:px-12 md:py-11 lg:col-start-2" dir={lessonTextDir(lang)}>
        {inSteps ? (
          <LessonSteps
            lessonId={lesson.concept_id}
            sections={sections}
            titles={sections.map((section) => sectionTitle(section, lang))}
            lang={lang}
            current={screen.current}
            onMove={screen.go}
            heading={screen.heading}
          />
        ) : (
          <LessonReader lesson={lesson} sections={sections} lang={lang} learnerLevel={level} />
        )}

        {atEnd ? (
          <LessonQuizPanel
            key={lesson.concept_id}
            data={data}
            lang={lang}
            conceptId={conceptId}
            learnerLevel={level}
            batch={inSteps ? 4 : undefined}
          />
        ) : null}

        <div className={cn('mt-14 border-t border-border pt-8', !atEnd && 'hidden')}>
          <div className="flex flex-wrap items-center gap-3">
            <Link
              href={`/app/practice?concept=${encodeURIComponent(conceptId)}`}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-md bg-primary px-5 font-bold text-primary-foreground transition-[filter] hover:brightness-110"
            >
              {isHe ? 'לתרגל את הנושא' : 'Practise this topic'}
            </Link>
            <LessonCompleteButton
              conceptId={conceptId}
              lessonId={lesson.id}
              locale={lang}
              variant="outline"
              navigateOnComplete={!engagementTrack}
              onComplete={() => {
                forgetScreen(lesson.concept_id);
                forgetLesson(lessonKey(pathname) ?? conceptId);
                if (engagementTrack) setShowMotivation(true);
              }}
            />
          </div>
          {engagementTrack && showMotivation ? (
            <ThreePtCompletionMessage lang={lang} track={engagementTrack} />
          ) : null}
          <p className="mt-6 flex flex-wrap gap-x-7 gap-y-2">
            <Link href={tutorHref} prefetch={false} className="text-link">
              {isHe ? 'לשאול את המורה על השיעור' : 'Ask the tutor about this lesson'}
            </Link>
            {subjectLink}
          </p>
        </div>
      </article>

      <AgentSidePanel topic={conceptId} />
    </div>
  );
}
