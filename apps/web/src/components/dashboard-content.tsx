'use client';

import { Fragment, useEffect, useMemo, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { Button } from '@asf/ui/button';
import { cn } from '@asf/ui';
import type { LearningPlan, PlanConcept } from '@asf/schemas/learning_path';
import { useI18n } from '@/providers/i18n-provider';
import { DueReviewsWidget } from '@/components/due-reviews-widget';
import { TeacherChip } from '@/components/teacher-chip';
import { currentActiveWeek } from '@/lib/learning-path-types';
import { examPrepContext } from '@/lib/exam-prep';
import { ExamPrepQuizBanner } from '@/components/exam-prep-quiz-banner';
import { learnConceptHrefFromProfile } from '@/lib/learn-routes';
import { pickConceptTitle, resolveConceptTitles } from '@/lib/concept-display-names';
import { goalCountdownLabel, isBagrutTrack } from '@/lib/goal-track';
import type { LearnerStreak } from '@/lib/neon-db';
import { AskTutorBox } from '@/components/ask-tutor-box';
import { WeekPath } from '@/components/week-path';
import { WeekTrainingCard, type ClientWeekTrainingSpec } from '@/components/week-training-card';
import lessonsIndex from '@/lib/lessons-index.generated.json';

interface LessonIndexEntry {
  id: string;
  est_minutes: number;
}

const lessonsById = new Map(
  (lessonsIndex as LessonIndexEntry[]).map((l) => [l.id, l]),
);

const STR = {
  he: {
    nextFor: (name: string) => (name ? `${name}, הצעד הבא שלך` : 'הצעד הבא שלך'),
    viewFullPlan: 'התוכנית המלאה עד היעד',
    streak: (n: number) => (n === 1 ? 'למדת היום או אתמול' : `${n} ימי לימוד ברצף`),
    estGrade: (g: number) => `ציון משוער: בערך ${g}`,
    readinessPct: (p: number) => `מוכנות ליעד: בערך ${p}%`,
    kindLesson: 'שיעור',
    kindTrain: 'תרגול',
    kindRest: 'מנוחה',
    minutes: (n: number) => `${n} דקות`,
    mastery: (p: number) => `השליטה שלך בנושא: ${p}%.`,
    weekSteps: (n: number, total: number) => `השבוע, צעד ${n} מתוך ${total}`,
    weekDone: 'השבוע, כל הצעדים הושלמו',
    done: 'הושלם',
    startLesson: 'להתחיל את השיעור',
    continueLesson: 'להמשיך את השיעור',
    startPractice: 'להתחיל תרגול',
    weekDoneTitle: 'סיימת את הצעדים של השבוע',
    weekDoneBody: 'אפשר לחזור על מה שלמדת, או לבחור נושא חדש.',
    weekDoneCta: 'לתרגל את נושאי השבוע',
    noPlanTitle: 'עוד אין לך תוכנית לשבוע',
    noPlanBlurb: 'כמה שאלות קצרות על המטרה והזמן שלך, ומקבלים תוכנית.',
    noPlanBlurbHasProfile: 'המטרות שלך כבר שמורות. נשאר ליצור מהן תוכנית.',
    startNow: 'לענות על השאלות',
    createPlan: 'ליצור תוכנית',
    browseLearn: 'לבחור נושא לבד',
    dueReviews: 'חזרות להיום',
    askTutor: 'שאלה למורה',
    otherAgents: 'או לדבר עם',
    goal: 'היעד שלך',
    // R4: overflow honesty notice
    overflowTitle: 'לא ייכנס עד היעד',
    overflowBody: (names: string) => `${names}. אפשר לדחות את היעד או להוסיף שעות לימוד.`,
    overflowCta: 'לדבר על זה עם המורה',
    // R5: post-goal re-plan CTA
    replanTitle: 'התוכנית הסתיימה',
    replanBody: 'זה הזמן לתוכנית חדשה, לפי מה שכבר למדת.',
    replanCta: 'ליצור תוכנית חדשה',
    nextWeekLocked: 'השבוע הבא ייפתח כשתסיימו את השבוע הזה.',
  },
  en: {
    nextFor: (name: string) => (name ? `${name}, your next step` : 'Your next step'),
    viewFullPlan: 'The full plan to your goal',
    streak: (n: number) => (n === 1 ? 'You studied today or yesterday' : `${n} study days in a row`),
    estGrade: (g: number) => `Estimated grade: about ${g}`,
    readinessPct: (p: number) => `Ready for your goal: about ${p}%`,
    kindLesson: 'Lesson',
    kindTrain: 'Practice',
    kindRest: 'Rest',
    minutes: (n: number) => `${n} minutes`,
    mastery: (p: number) => `Your mastery of this topic: ${p}%.`,
    weekSteps: (n: number, total: number) => `This week, step ${n} of ${total}`,
    weekDone: 'This week, every step is done',
    done: 'Done',
    startLesson: 'Start the lesson',
    continueLesson: 'Continue the lesson',
    startPractice: 'Start practising',
    weekDoneTitle: "You finished this week's steps",
    weekDoneBody: 'Go over what you learned, or pick something new.',
    weekDoneCta: "Practise this week's topics",
    noPlanTitle: "You don't have a plan for the week yet",
    noPlanBlurb: 'A few short questions about your goal and your time, and you get a plan.',
    noPlanBlurbHasProfile: 'Your goals are saved. All that is left is to turn them into a plan.',
    startNow: 'Answer the questions',
    createPlan: 'Create my plan',
    browseLearn: 'Pick a topic myself',
    dueReviews: "Today's reviews",
    askTutor: 'Ask the tutor',
    otherAgents: 'Or talk to the',
    goal: 'Your goal',
    // R4: overflow honesty notice
    overflowTitle: "Won't fit before your goal",
    overflowBody: (names: string) => `${names}. You can move the goal date or add study hours.`,
    overflowCta: 'Talk it over with the tutor',
    // R5: post-goal re-plan CTA
    replanTitle: 'Your plan has ended',
    replanBody: 'Time for a new one, based on what you have already learned.',
    replanCta: 'Create a new plan',
    nextWeekLocked: 'Next week opens when you finish this one.',
  },
} as const;

const OTHER_AGENTS = [
  { agent: 'mentor', he: 'המנטור', en: 'mentor' },
  { agent: 'coach', he: 'המאמן', en: 'coach' },
  { agent: 'reviewer', he: 'המבקר', en: 'reviewer' },
] as const;

const DONE_AT = 0.7;

function firstName(displayName: string): string {
  const trimmed = displayName.trim();
  if (!trimmed) return displayName;
  return trimmed.split(/\s+/)[0] ?? trimmed;
}

function conceptDisplayName(concept: PlanConcept, locale: 'he' | 'en'): string {
  const titles = resolveConceptTitles(concept.concept_id, {
    title_en: concept.name,
    title_he: concept.name_he ?? null,
  });
  return pickConceptTitle(titles, locale);
}

function EstimatedGrade({ isHe }: { isHe: boolean }) {
  const [label, setLabel] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    void fetch('/api/progress/estimated-grade')
      .then((res) => (res.ok ? res.json() : null))
      .then((data) => {
        if (cancelled || !data) return;
        const avg = Number(data.masteryAvg ?? 0);
        const metric = typeof data.metric === 'string' ? data.metric : 'estimated_grade';
        const est = data.estimatedGrade;
        if (typeof est !== 'number') return;
        const t = STR[isHe ? 'he' : 'en'];
        if (metric === 'goal_readiness') {
          const pct =
            typeof data.readinessPct === 'number' ? data.readinessPct : Math.round(est);
          setLabel(t.readinessPct(pct));
          return;
        }
        if (avg >= 0.3) setLabel(t.estGrade(est));
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [isHe]);

  return label == null ? null : <p>{label}</p>;
}

type Step = {
  concept: PlanConcept;
  title: string;
  href: string;
  kind: 'lesson' | 'train' | 'rest';
  minutes: number | null;
  mastery: number | null;
  done: boolean;
};

function toStep(
  concept: PlanConcept,
  locale: 'he' | 'en',
  pointsGroup?: string | null,
  subjects?: string[] | null,
): Step {
  const kind = concept.kind ?? 'lesson';
  const mastery = concept.mastery ?? null;
  return {
    concept,
    kind,
    mastery,
    title: conceptDisplayName(concept, locale),
    href:
      kind === 'train'
        ? `/app/practice?concept=${encodeURIComponent(concept.concept_id)}`
        : kind === 'rest'
          ? '/app/plan'
          : learnConceptHrefFromProfile(
              concept.concept_id,
              concept.subject,
              pointsGroup,
              subjects,
            ),
    minutes: kind === 'lesson' ? (lessonsById.get(concept.concept_id)?.est_minutes ?? null) : null,
    done: mastery != null && mastery >= DONE_AT,
  };
}

function StepRow({ step, isCurrent, isHe }: { step: Step; isCurrent: boolean; isHe: boolean }) {
  const t = STR[isHe ? 'he' : 'en'];
  const kindLabel =
    step.kind === 'train' ? t.kindTrain : step.kind === 'rest' ? t.kindRest : t.kindLesson;
  const detail = step.done
    ? t.done
    : step.minutes != null
      ? `${kindLabel}, ${t.minutes(step.minutes)}`
      : kindLabel;

  return (
    <li>
      <Link
        href={step.href}
        prefetch={false}
        aria-current={isCurrent ? 'step' : undefined}
        className="group grid grid-cols-[1.375rem_minmax(0,1fr)_auto] items-center gap-3 border-t border-border py-4"
      >
        <span
          aria-hidden
          className={cn(
            'h-5 w-5 rounded-full border-2',
            step.done
              ? 'border-primary bg-primary'
              : isCurrent
                ? 'border-foreground bg-mark'
                : 'border-muted-foreground',
          )}
        />
        <strong
          dir="auto"
          className={cn(
            'text-start text-lg leading-snug group-hover:text-primary group-hover:underline group-hover:underline-offset-4',
            step.done && 'font-semibold text-muted-foreground',
          )}
        >
          {step.title}
        </strong>
        <span className="text-sm text-muted-foreground sm:text-base">{detail}</span>
      </Link>
    </li>
  );
}

/**
 * R4: Bilingual overflow-honesty notice.
 * Shown below the plan section when the BFS engine cut concepts that didn't
 * fit the learner's horizon × capacity. Purely informational — one restrained
 * card, no alarmist language, with a CTA to /plan-setup to update the goal.
 */
function OverflowNotice({
  overflowConceptIds,
  isHe,
}: {
  overflowConceptIds: string[];
  isHe: boolean;
}) {
  const t = STR[isHe ? 'he' : 'en'];
  const locale = isHe ? 'he' : 'en';
  if (overflowConceptIds.length === 0) return null;

  const names = overflowConceptIds
    .slice(0, 5)
    .map((id) => {
      const titles = resolveConceptTitles(id, null);
      return pickConceptTitle(titles, locale);
    })
    .join(', ');
  const moreCount = overflowConceptIds.length - 5;
  const displayNames = moreCount > 0 ? `${names} +${moreCount}` : names;

  return (
    <p className="mt-6 max-w-2xl" role="note">
      <strong>{t.overflowTitle}:</strong> {t.overflowBody(displayNames)}{' '}
      {/* Goal editing happens in Tutor chat; /plan-setup has no goal UI. */}
      <Link href="/app/chat/tutor" className="text-link">
        {t.overflowCta}
      </Link>
    </p>
  );
}

/**
 * R5: Bilingual post-goal re-plan CTA.
 * Shown when plan.needs_replan === true (today > plan.end_date).
 * Routes to /plan-setup — does NOT auto-regenerate.
 */
function ReplanBanner({ isHe }: { isHe: boolean }) {
  const t = STR[isHe ? 'he' : 'en'];
  return (
    <div className="panel flex flex-wrap items-center justify-between gap-4 p-5" role="alert">
      <div>
        <p className="font-display text-lg">{t.replanTitle}</p>
        <p className="mt-1 text-muted-foreground">{t.replanBody}</p>
      </div>
      {/* ?replan=1 makes /plan-setup skip its plan-exists shortcut (the expired
          plan is still status='active') and force a fresh bootstrap. */}
      <Button asChild>
        <Link href="/plan-setup?replan=1">{t.replanCta}</Link>
      </Button>
    </div>
  );
}

const bandButtonClass =
  'inline-flex min-h-12 items-center rounded-md bg-mark px-6 font-bold text-mark-foreground transition-[filter] hover:brightness-105';

export function DashboardContent({
  displayName,
  plan,
  nextTestDate,
  finalGoalDate,
  streak,
  pointsGroup,
  subjects,
  goal,
  goalKey,
  teacher,
  teacherTasks,
  weekSpec,
  hasProfile = false,
  notices,
}: {
  displayName: string;
  plan: LearningPlan | null;
  nextTestDate?: string | null;
  finalGoalDate?: string | null;
  streak?: LearnerStreak;
  pointsGroup?: string | null;
  subjects?: string[] | null;
  goal?: string | null;
  goalKey?: string | null;
  teacher?: { real_name: string; username: string } | null;
  /** Tasks from the student's teacher. They come before the week. */
  teacherTasks?: ReactNode;
  weekSpec?: ClientWeekTrainingSpec | null;
  hasProfile?: boolean;
  /** One-off messages about the plan, shown under the next step. */
  notices?: ReactNode;
}) {
  const { locale } = useI18n();
  const isHe = locale === 'he';
  const t = STR[isHe ? 'he' : 'en'];
  const name = firstName(displayName);

  const countdown = useMemo(() => {
    const countdownDate =
      finalGoalDate &&
      (!nextTestDate || new Date(finalGoalDate).getTime() > new Date(nextTestDate).getTime())
        ? finalGoalDate
        : nextTestDate;
    if (!countdownDate) return null;
    const daysLeft = Math.ceil(
      (new Date(countdownDate).getTime() - Date.now()) / (1000 * 60 * 60 * 24),
    );
    return {
      daysLeft,
      label: goalCountdownLabel(isHe ? 'he' : 'en', daysLeft, {
        isBagrut: isBagrutTrack({ goalKey, goal }),
      }),
    };
  }, [nextTestDate, finalGoalDate, goal, goalKey, isHe]);

  const week = plan ? currentActiveWeek(plan) : undefined;
  const steps = (week?.concepts ?? []).map((concept) =>
    toStep(concept, isHe ? 'he' : 'en', pointsGroup, subjects),
  );
  const nextIndex = steps.findIndex((step) => !step.done && step.kind !== 'rest');
  const next = nextIndex >= 0 ? steps[nextIndex] : undefined;
  const nextWeekEmpty =
    !!week &&
    !(plan?.weeks ?? []).find(
      (w) => w.week_number === week.week_number + 1 && w.concepts.length > 0,
    );
  const examPrep = useMemo(
    () => examPrepContext(plan, nextTestDate, finalGoalDate),
    [plan, nextTestDate, finalGoalDate],
  );

  const hasPath = steps.length > 1;
  const nextButton = next ? (
    <Link href={next.href} className={cn(bandButtonClass, hasPath ? 'mt-6' : 'justify-self-start')}>
      {next.kind === 'train'
        ? t.startPractice
        : next.mastery
          ? t.continueLesson
          : t.startLesson}
    </Link>
  ) : null;

  const streakDays = streak?.current_days ?? 0;

  return (
    <div dir={isHe ? 'rtl' : 'ltr'}>
      {/* The next step */}
      <header className="band full-bleed -mt-8 lg:-mt-12">
        <div
          className={cn(
            'grid items-center gap-8 py-9 md:py-12',
            // One step has no path to draw, so its button takes the other side.
            hasPath || !next
              ? 'md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]'
              : 'gap-y-6 md:grid-cols-[minmax(0,1fr)_auto] md:gap-x-16',
          )}
        >
          {next ? (
            <>
              <div>
                <p className="text-lg">{t.nextFor(name)}</p>
                <h1 className="mb-3 mt-1.5 text-4xl font-bold leading-tight md:text-5xl" dir="auto">
                  {next.title}
                </h1>
                <p className="text-lg">
                  {[
                    `${next.kind === 'train' ? t.kindTrain : t.kindLesson}${
                      next.minutes != null ? `, ${t.minutes(next.minutes)}` : ''
                    }.`,
                    next.mastery ? t.mastery(Math.round(next.mastery * 100)) : null,
                  ]
                    .filter(Boolean)
                    .join(' ')}
                </p>
                {hasPath ? nextButton : null}
              </div>
              {hasPath ? (
                <WeekPath steps={steps.map((step) => step.done)} current={nextIndex} />
              ) : (
                nextButton
              )}
            </>
          ) : (
            <div className="md:col-span-2">
              <h1 className="text-4xl font-bold leading-tight md:text-5xl">
                {steps.length > 0 ? t.weekDoneTitle : t.noPlanTitle}
              </h1>
              <p className="mt-3 text-lg">
                {steps.length > 0
                  ? t.weekDoneBody
                  : hasProfile
                    ? t.noPlanBlurbHasProfile
                    : t.noPlanBlurb}
              </p>
              <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
                <Link
                  href={
                    steps.length > 0 ? '/app/practice' : hasProfile ? '/plan-setup' : '/onboarding'
                  }
                  className={bandButtonClass}
                >
                  {steps.length > 0 ? t.weekDoneCta : hasProfile ? t.createPlan : t.startNow}
                </Link>
                <Link href="/learn" className="font-bold underline underline-offset-4">
                  {t.browseLearn}
                </Link>
              </div>
            </div>
          )}
        </div>
      </header>

      <div className="mt-8 space-y-4 empty:hidden">
        {notices}
        {examPrep ? <ExamPrepQuizBanner ctx={examPrep} /> : null}
        {/* R5: shown when the plan has expired */}
        {plan?.needs_replan ? <ReplanBanner isHe={isHe} /> : null}
      </div>

      <div className="mt-10 grid gap-12 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-20">
        <div className="space-y-12">
          {teacherTasks}
          {steps.length > 0 ? (
            <section>
              <h2 className="mb-3 text-2xl font-bold">
                {next ? t.weekSteps(nextIndex + 1, steps.length) : t.weekDone}
              </h2>
              <ol className="rows">
                {steps.map((step, i) => (
                  <StepRow
                    key={step.concept.concept_id}
                    step={step}
                    isCurrent={i === nextIndex}
                    isHe={isHe}
                  />
                ))}
              </ol>
              {/* R4: say which concepts did not fit the time left */}
              {(plan?.overflow_concepts?.length ?? 0) > 0 ? (
                <OverflowNotice overflowConceptIds={plan!.overflow_concepts!} isHe={isHe} />
              ) : null}
              <p className="mt-5">
                <Link href="/app/plan" className="text-link">
                  {t.viewFullPlan}
                </Link>
              </p>
              {nextWeekEmpty ? (
                <p className="mt-2 text-sm text-muted-foreground">{t.nextWeekLocked}</p>
              ) : null}
            </section>
          ) : null}

          {/* Derived from the active week; every row opens an existing page. */}
          {weekSpec ? <WeekTrainingCard spec={weekSpec} /> : null}
        </div>

        <aside className="space-y-6">
          {countdown ? (
            <section className="rounded-lg bg-surface-2 p-5">
              <h2 className="mb-1.5 text-xl font-bold" dir="auto">
                {goal ?? t.goal}
              </h2>
              {countdown.daysLeft > 0 ? (
                <p>
                  <span className="font-display block text-5xl tabular-nums leading-none">
                    {countdown.daysLeft}
                  </span>
                  <span className="sr-only"> </span>
                  {countdown.label.replace(String(countdown.daysLeft), '').trim()}
                </p>
              ) : (
                <p className="text-lg font-bold">{countdown.label}</p>
              )}
            </section>
          ) : goal ? (
            <section className="rounded-lg bg-surface-2 p-5">
              <h2 className="mb-1.5 text-xl font-bold">{t.goal}</h2>
              <p dir="auto">{goal}</p>
            </section>
          ) : null}

          <div className="space-y-1 empty:hidden">
            {streakDays > 0 ? <p>{t.streak(streakDays)}</p> : null}
            <EstimatedGrade isHe={isHe} />
            {teacher ? (
              <TeacherChip realName={teacher.real_name} username={teacher.username} />
            ) : null}
          </div>

          <DueReviewsWidget sectionTitle={t.dueReviews} />

          <section className="rounded-lg bg-card p-5">
            <h2 className="mb-3 text-xl font-bold">{t.askTutor}</h2>
            <AskTutorBox />
            <p className="mt-3 text-sm text-muted-foreground">
              {t.otherAgents}{' '}
              {OTHER_AGENTS.map((item, i) => (
                <Fragment key={item.agent}>
                  {i > 0 ? ', ' : ''}
                  <Link
                    href={`/app/chat/${item.agent}`}
                    prefetch={false}
                    className="text-primary underline underline-offset-4"
                  >
                    {isHe ? item.he : item.en}
                  </Link>
                </Fragment>
              ))}
            </p>
          </section>
        </aside>
      </div>
    </div>
  );
}
