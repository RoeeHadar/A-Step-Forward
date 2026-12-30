'use client';

import Link from 'next/link';
import { Button } from '@asf/ui/button';
import type { LearningPlan, PlanConcept } from '@asf/schemas/learning_path';
import { currentActiveWeek } from '@/lib/learning-path-types';
import { examPrepContext } from '@/lib/exam-prep';
import { ExamPrepQuizBanner } from '@/components/exam-prep-quiz-banner';
import { learnConceptHrefFromProfile } from '@/lib/learn-routes';
import { getSubjectLabel } from '@/lib/subject-labels';
import { pickConceptTitle, resolveConceptTitles } from '@/lib/concept-display-names';
import { useLanguagePreference, type Lang } from '@/hooks/use-language-preference';

/**
 * The learner's current weekly plan, rendered fully bilingual.
 *
 * Hebrew is the default UI on this platform (`useLanguagePreference('he')`).
 * Concept display names prefer `concept.name_he` when language is `he` and
 * fall through to `concept.name` (English) when no Hebrew name is available
 * for that concept. Mastery percentages and progress bars are language-agnostic.
 *
 * Subjects (`math` / `physics`) get a tiny localised label map. Anything else
 * (e.g. the free-text `plan.goal` the learner wrote during onboarding) is
 * shown verbatim — `dir="auto"` lets the browser pick a sensible direction
 * per string.
 */

const STR = {
  he: {
    title: 'תכנית הלימוד שלך',
    week: (n: number) => `שבוע ${n}`,
    week_status: (n: number, status: string) => `${n} מושגים, ${statusHe(status)}`,
    start_week_quiz: 'התחל מבחן שבועי',
    all_weeks: 'כל השבועות',
    no_weeks: 'אין עדיין שבועות בתכנית.',
    progress: 'התקדמות',
    not_assessed: 'טרם הוערך',
    mastery_pct: (p: number) => `${p}% שליטה`,
    kindTrain: 'אימון',
    kindRest: 'מנוחה',
    target_date: (d: string) => `יעד: ${d}`,
    plan_horizon: (start: string, end: string) => `תקופת התוכנית: ${start} – ${end}`,
    week_until: (d: string) => `עד ${d}`,
    projected_note:
      'השבועות הבאים עשויים להשתנות לפי ציונים, מבחנים והתקדמות בפועל.',
    readiness_title: 'מוכנות ליעד',
    readiness_pct: (p: number) => `${p}% מוכנות`,
    pace_ahead: 'מקדים/ה את הקצב',
    pace_on_track: 'בקצב הנכון',
    pace_at_risk: 'מאחור מול היעד',
    concepts_left: (n: number) => `נותרו ${n} מושגים ליעד`,
    weeks_to_goal: (n: number) => `~${n} שבועות ליעד`,
    readiness_humble: 'המספר הוא הערכה בלבד, והוא לא מבטיח הצלחה. המשיכו להתאמן עד יום המבחן.',
    readiness_final_phase: 'שלב אחרון: התמקדו בסימולציות מלאות ובחזרה ממוקדת על נקודות התורפה.',
    readiness_day_before:
      'יום לפני המבחן: רק חזרה על התיאוריה ושיחה עם המנטור להרגעה, בלי חומר חדש.',
    readiness_exam_ready: 'אתם קרובים מאוד, אבל אי אפשר להבטיח תוצאה. המשיכו לתרגל עד הסוף.',
    readiness_needs_mock: 'כדי להעלות את המוכנות, עברו סימולציה מלאה בתנאי מבחן.',
  },
  en: {
    title: 'Your learning plan',
    week: (n: number) => `Week ${n}`,
    week_status: (n: number, status: string) => `${n} concepts, ${statusEn(status)}`,
    start_week_quiz: 'Take the week’s test',
    all_weeks: 'All weeks',
    no_weeks: 'No weeks in this plan yet.',
    progress: 'Progress',
    not_assessed: 'Not assessed',
    mastery_pct: (p: number) => `${p}% mastery`,
    kindTrain: 'Practice',
    kindRest: 'Rest',
    target_date: (d: string) => `Target: ${d}`,
    plan_horizon: (start: string, end: string) => `Plan period: ${start} – ${end}`,
    week_until: (d: string) => `Through ${d}`,
    projected_note:
      'This is a projected plan: upcoming weeks may change based on quizzes and mastery.',
    readiness_title: 'Goal readiness',
    readiness_pct: (p: number) => `${p}% ready`,
    pace_ahead: 'Ahead of pace',
    pace_on_track: 'On track',
    pace_at_risk: 'Behind pace',
    concepts_left: (n: number) => `${n} concepts left to goal`,
    weeks_to_goal: (n: number) => `~${n} weeks to goal`,
    readiness_humble:
      'This number is only an estimate and cannot promise success. Keep practicing until exam day.',
    readiness_final_phase:
      'Final phase: focus on full mock exams and targeted review of your weak spots.',
    readiness_day_before:
      'Day before the exam: just a theory review and a calming talk with your Mentor, with no new material.',
    readiness_exam_ready:
      "You're very close, but no one can guarantee a result. Keep practicing to the end.",
    readiness_needs_mock: 'To raise your readiness, sit a full mock exam under exam conditions.',
  },
} as const;

const STATUS_HE: Record<string, string> = {
  active: 'פעיל',
  upcoming: 'עתידי',
  completed: 'הושלם',
  skipped: 'דולג',
};

const STATUS_EN: Record<string, string> = {
  active: 'in progress',
  upcoming: 'upcoming',
  completed: 'done',
  skipped: 'skipped',
};

function statusHe(status: string): string {
  return STATUS_HE[status.toLowerCase()] ?? status;
}

function statusEn(status: string): string {
  return STATUS_EN[status.toLowerCase()] ?? status;
}

function masteryLabel(score: number | null | undefined, lang: Lang): string {
  const t = STR[lang];
  if (score == null) return t.not_assessed;
  return t.mastery_pct(Math.round(score * 100));
}

function displayName(concept: PlanConcept, lang: Lang): string {
  const titles = resolveConceptTitles(concept.concept_id, {
    title_en: concept.name,
    title_he: concept.name_he ?? null,
  });
  return pickConceptTitle(titles, lang);
}

function ConceptCard({ concept, lang }: { concept: PlanConcept; lang: Lang }) {
  const t = STR[lang];
  const kind = concept.kind ?? 'lesson';
  const mastery = concept.mastery ?? 0;
  const progressPct = Math.round(mastery * 100);
  const name = displayName(concept, lang);
  const href =
    kind === 'train'
      ? `/app/practice?concept=${encodeURIComponent(concept.concept_id)}`
      : kind === 'rest'
        ? '/app/plan'
        : learnConceptHrefFromProfile(concept.concept_id, concept.subject);
  const subjectName = getSubjectLabel(concept.subject, lang);
  const note = [subjectName, kind === 'train' ? t.kindTrain : kind === 'rest' ? t.kindRest : null]
    .filter(Boolean)
    .join(', ');

  return (
    <li className="border-t border-border last:border-b">
      <Link
        href={href}
        prefetch={false}
        className="group grid gap-x-8 gap-y-2 py-4 sm:grid-cols-[minmax(0,1fr)_11rem] sm:items-center"
      >
        <span>
          <strong
            className="block text-lg leading-snug group-hover:text-primary group-hover:underline group-hover:underline-offset-4"
            dir="auto"
          >
            {name}
          </strong>
          <span className="text-muted-foreground">{note}</span>
          {kind === 'lesson' && concept.suggested_sections.length > 0 ? (
            <span className="block text-sm text-muted-foreground" dir="auto">
              {concept.suggested_sections
                .slice(0, 3)
                .map((section) => section.title)
                .join(', ')}
            </span>
          ) : null}
        </span>
        {kind === 'lesson' ? (
          <span>
            <span className="text-sm text-muted-foreground">{masteryLabel(concept.mastery, lang)}</span>
            <span
              className="mt-1 block h-1.5 bg-surface-2"
              role="progressbar"
              aria-valuenow={progressPct}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`${name} ${t.progress.toLowerCase()}`}
            >
              <span className="block h-full bg-primary" style={{ width: `${progressPct}%` }} />
            </span>
          </span>
        ) : null}
      </Link>
    </li>
  );
}

type PlanPacing = NonNullable<LearningPlan['pacing']>;

function PacingBanner({
  pacing,
  lang,
  hasDeadline,
}: {
  pacing: PlanPacing;
  lang: Lang;
  hasDeadline: boolean;
}) {
  const t = STR[lang];
  const isHe = lang === 'he';
  // Show the humble, mock-gated, concave readiness (ADR-0010 Stream E) when present;
  // fall back to raw coverage on older payloads.
  const readinessValue = pacing.readiness ?? pacing.goal_readiness ?? 0;
  const readinessPct = Math.round(readinessValue * 100);
  const readinessNote =
    pacing.readiness_message_key === 'day_before'
      ? t.readiness_day_before
      : pacing.readiness_message_key === 'final_phase'
        ? t.readiness_final_phase
        : pacing.exam_ready
          ? t.readiness_exam_ready
          : pacing.readiness != null && pacing.mock_passed === false && (pacing.critical_coverage ?? 0) >= 0.5
            ? t.readiness_needs_mock
            : t.readiness_humble;

  const paceMeta =
    pacing.status === 'ahead'
      ? { label: t.pace_ahead, text: 'text-primary', bar: 'bg-primary' }
      : pacing.status === 'at_risk'
        ? { label: t.pace_at_risk, text: 'text-accent-amber', bar: 'bg-accent-amber' }
        : { label: t.pace_on_track, text: '', bar: 'bg-primary' };

  return (
    <section dir={isHe ? 'rtl' : 'ltr'}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1">
        <h2 className="font-display text-2xl font-bold">{t.readiness_pct(readinessPct)}</h2>
        <p className={paceMeta.text}>
          {paceMeta.label}
          {hasDeadline ? <span className="text-muted-foreground">, {t.weeks_to_goal(pacing.weeks_left)}</span> : null}
        </p>
      </div>
      <div
        className="mt-3 h-2 bg-surface-2"
        role="progressbar"
        aria-valuenow={readinessPct}
        aria-valuemin={0}
        aria-valuemax={100}
        aria-label={t.readiness_title}
      >
        <div className={`h-full ${paceMeta.bar}`} style={{ width: `${readinessPct}%` }} />
      </div>
      <p className="mt-3 max-w-[65ch] text-muted-foreground">
        {t.concepts_left(pacing.remaining_scope)}. {readinessNote}
      </p>
    </section>
  );
}

function formatShortDate(iso: string, lang: Lang): string {
  try {
    return new Date(iso).toLocaleDateString(lang === 'he' ? 'he-IL' : 'en-US', {
      month: 'short',
      day: 'numeric',
      year: 'numeric',
    });
  } catch {
    return iso;
  }
}

export function LearningPlanDashboard({
  plan,
  finalGoalDate,
  nextTestDate,
}: {
  plan: LearningPlan;
  finalGoalDate?: string | null;
  nextTestDate?: string | null;
}) {
  const [lang] = useLanguagePreference('he');
  const t = STR[lang];
  const isHe = lang === 'he';
  const week = currentActiveWeek(plan);
  const planEnd = plan.end_date ?? finalGoalDate ?? null;
  const examPrep = examPrepContext(plan, nextTestDate, finalGoalDate);

  return (
    <div className="space-y-12" dir={isHe ? 'rtl' : 'ltr'}>
      <header>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">{t.title}</h1>
        <p className="mt-2 text-lg font-medium" dir="auto">
          {plan.goal}
        </p>
        {plan.start_date && planEnd ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {t.plan_horizon(
              formatShortDate(plan.start_date, lang),
              formatShortDate(planEnd, lang),
            )}
          </p>
        ) : null}
        {finalGoalDate && !nextTestDate ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {t.target_date(formatShortDate(finalGoalDate, lang))}
          </p>
        ) : null}
      </header>

      {plan.pacing ? (
        <PacingBanner
          pacing={plan.pacing}
          lang={lang}
          hasDeadline={Boolean(nextTestDate || finalGoalDate)}
        />
      ) : null}

      {examPrep ? <ExamPrepQuizBanner ctx={examPrep} /> : null}

      {week ? (
        <section className="space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold">{t.week(week.week_number)}</h2>
              <p className="text-muted-foreground">
                {t.week_status(week.concepts.length, week.status)}
              </p>
            </div>
            <Button asChild>
              <Link
                href={`/quiz/${week.id}?plan_id=${plan.id}&week_num=${week.week_number}`}
              >
                {t.start_week_quiz}
              </Link>
            </Button>
          </div>

          <ul className="rows">
            {week.concepts.map((concept) => (
              <ConceptCard
                key={concept.concept_id}
                concept={concept}
                lang={lang}
              />
            ))}
          </ul>
        </section>
      ) : (
        <p className="text-muted-foreground">{t.no_weeks}</p>
      )}

      {plan.weeks.length > 1 ? (
        <section className="space-y-4">
          <h2 className="font-display text-2xl font-bold">{t.all_weeks}</h2>
          <p className="max-w-[65ch] text-muted-foreground">{t.projected_note}</p>
          <ol className="rows">
            {plan.weeks.map((w) => (
              <li
                key={w.id}
                className="grid gap-x-8 gap-y-1 border-t border-border py-4 last:border-b sm:grid-cols-[11rem_minmax(0,1fr)]"
              >
                <div>
                  <h3 className="font-display text-lg font-bold">
                    <span className={w.status === 'active' ? 'bg-mark px-1 text-mark-foreground' : undefined}>
                      {t.week(w.week_number)}
                    </span>
                  </h3>
                  <p className="text-sm text-muted-foreground">
                    {w.quiz_due_at
                      ? t.week_until(formatShortDate(w.quiz_due_at, lang))
                      : isHe
                        ? statusHe(w.status)
                        : statusEn(w.status)}
                  </p>
                </div>
                <p dir="auto">{w.concepts.map((c) => displayName(c, lang)).join(', ')}</p>
              </li>
            ))}
          </ol>
        </section>
      ) : null}
    </div>
  );
}
