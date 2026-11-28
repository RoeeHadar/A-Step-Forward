'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { MarkdownMath } from '@/components/markdown-math';
import { Clock, CheckCircle2, ArrowLeft } from 'lucide-react';
import { OpenWrittenQuestion } from '@/components/open-written-question';
import { maxGradeNextPolls } from '@/lib/assessment-grading-logic';
import type { SeedMockExam, MockExamIndexEntry } from '@/lib/mock-exam-seed-types';
import { getMessages } from '@/i18n/messages';
import { useOptionalI18n } from '@/providers/i18n-provider';

type Lang = 'he' | 'en';

function formatTime(totalSeconds: number): string {
  const h = Math.floor(totalSeconds / 3600);
  const m = Math.floor((totalSeconds % 3600) / 60);
  const s = totalSeconds % 60;
  if (h > 0) {
    return `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
  }
  return `${m}:${String(s).padStart(2, '0')}`;
}

function ExamMarkdown({ content, dir }: { content: string; dir: 'ltr' | 'rtl' }) {
  return <MarkdownMath dir={dir}>{content}</MarkdownMath>;
}

function MockExamRunner({
  exam,
  lang,
  onBack,
}: {
  exam: SeedMockExam;
  lang: Lang;
  onBack: () => void;
}) {
  const isHe = lang === 'he';
  const dir = isHe ? 'rtl' : 'ltr';
  const totalSeconds = exam.duration_min * 60;

  const [secondsLeft, setSecondsLeft] = useState(totalSeconds);
  const [started, setStarted] = useState(false);
  const [finished, setFinished] = useState(false);
  const [persistState, setPersistState] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [selectedBySection, setSelectedBySection] = useState<Record<string, Set<string>>>({});
  const [revealedSections, setRevealedSections] = useState<Set<string>>(new Set());
  const [gradingView, setGradingView] = useState<{
    attempt_id?: string | null;
    grading_status?: string;
    score?: number | null;
    passed?: boolean | null;
    graded_open?: number;
    open_total?: number;
    message?: string;
    item_feedback?: Record<
      string,
      {
        status: string;
        strengths: string;
        steps_present: string;
        steps_skipped: string;
        logic: string;
        material_anchoring: string;
        points_earned: number;
        points_available: number;
        next_fix: string;
      }
    >;
  } | null>(null);
  const persistStarted = useRef(false);
  const answersRef = useRef(answers);
  answersRef.current = answers;

  function finishExam() {
    setFinished(true);
  }

  useEffect(() => {
    if (!started || finished) return;
    const id = window.setInterval(() => {
      setSecondsLeft((s) => {
        if (s <= 1) {
          setFinished(true);
          return 0;
        }
        return s - 1;
      });
    }, 1000);
    return () => window.clearInterval(id);
  }, [started, finished]);

  // Persist once when the exam ends, then chunk process grading.
  useEffect(() => {
    if (!finished || persistStarted.current) return;
    persistStarted.current = true;
    setPersistState('saving');
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;

    void (async () => {
      try {
        const res = await fetch('/api/quiz/mock-exam/seed-submit', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            exam_id: exam.id,
            answers: answersRef.current,
            locale: lang,
          }),
        });
        if (!res.ok) {
          if (!cancelled) setPersistState('error');
          return;
        }
        const data = (await res.json()) as NonNullable<typeof gradingView> & {
          attempt_id: string | null;
        };
        if (cancelled) return;
        setGradingView(data);
        setPersistState('saved');

        const attemptId = data.attempt_id;
        if (!attemptId) return;

        const maxPolls = maxGradeNextPolls(data.open_total ?? 8);
        let polls = 0;

        const tick = async () => {
          if (cancelled) return;
          if (polls >= maxPolls) {
            setGradingView((prev) =>
              prev
                ? {
                    ...prev,
                    grading_status: 'failed',
                    message:
                      lang === 'he'
                        ? 'בדיקה ארכה מדי — נסו לרענן.'
                        : 'Grading took too long — try refreshing.',
                  }
                : prev,
            );
            return;
          }
          polls += 1;
          const gRes = await fetch('/api/quiz/grade-next', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ attempt_id: attemptId }),
          });
          if (!gRes.ok) {
            timer = setTimeout(() => void tick(), 2500);
            return;
          }
          const next = (await gRes.json()) as NonNullable<typeof gradingView>;
          if (cancelled) return;
          setGradingView(next);
          const st = next.grading_status ?? 'complete';
          if (st !== 'complete' && st !== 'failed') {
            timer = setTimeout(() => void tick(), next.message ? 3000 : 400);
          }
        };

        if ((data.grading_status ?? 'pending') !== 'complete') {
          timer = setTimeout(() => void tick(), 200);
        }
      } catch {
        if (!cancelled) setPersistState('error');
      }
    })();

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
    };
  }, [finished, exam.id, lang]);

  const title = isHe ? exam.title_he : exam.title_en;
  const instructions = isHe ? exam.instructions_he : exam.instructions_en;

  function toggleQuestion(sectionId: string, questionId: string, choose: number) {
    setSelectedBySection((prev) => {
      const current = new Set(prev[sectionId] ?? []);
      if (current.has(questionId)) current.delete(questionId);
      else if (current.size < choose) current.add(questionId);
      return { ...prev, [sectionId]: current };
    });
  }

  if (!started) {
    return (
      <div className="mx-auto max-w-2xl" dir={dir}>
        <button
          type="button"
          onClick={onBack}
          className="mb-6 inline-flex items-center gap-2 text-sm text-muted-foreground hover:text-foreground"
        >
          <ArrowLeft className="h-4 w-4" />
          {isHe ? 'חזרה לרשימה' : 'Back to list'}
        </button>
        <article className="rounded-2xl border-2 border-border bg-card p-8 shadow-sm">
          <header className="border-b border-border pb-6 text-center">
            <p className="text-xs font-semibold uppercase tracking-widest text-muted-foreground">
              {isHe ? 'מבחן מדומה' : 'Mock Exam'}
            </p>
            <h1 className="mt-2 font-display text-2xl font-bold">{title}</h1>
            <p className="mt-2 flex items-center justify-center gap-2 text-sm text-muted-foreground">
              <Clock className="h-4 w-4" />
              {exam.duration_min} {isHe ? 'דקות' : 'minutes'}
            </p>
          </header>
          <div className="mt-6 text-sm leading-relaxed text-foreground/90">
            <ExamMarkdown content={instructions} dir={dir} />
          </div>
          <ul className="mt-6 space-y-2 text-sm text-muted-foreground">
            {exam.sections.map((sec) => (
              <li
                key={sec.id}
                className="flex justify-between gap-4 border-b border-dashed border-border/60 pb-2"
              >
                <span>{isHe ? sec.title_he : sec.title_en}</span>
                <span className="shrink-0 font-mono text-xs">{sec.points} pts</span>
              </li>
            ))}
          </ul>
          <button
            type="button"
            onClick={() => setStarted(true)}
            className="mt-8 w-full rounded-xl bg-primary py-3 text-sm font-semibold text-primary-foreground hover:bg-primary/90"
          >
            {isHe ? 'התחילו מבחן' : 'Start Exam'}
          </button>
        </article>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-3xl pb-16" dir={dir}>
      <div className="sticky top-0 z-10 mb-6 flex flex-wrap items-center justify-between gap-3 rounded-xl border border-border bg-background/95 px-4 py-3 backdrop-blur">
        <div>
          <p className="text-xs font-semibold uppercase text-muted-foreground">{title}</p>
          <p className="text-sm font-medium">
            {finished ? (isHe ? 'המבחן הסתיים' : 'Exam finished') : isHe ? 'זמן שנותר' : 'Time remaining'}
          </p>
        </div>
        <span
          className={`font-mono text-lg font-bold tabular-nums ${
            secondsLeft < 600 && !finished ? 'text-destructive' : 'text-foreground'
          }`}
        >
          {finished ? '0:00' : formatTime(secondsLeft)}
        </span>
        {!finished ? (
          <button
            type="button"
            onClick={finishExam}
            className="rounded-lg border border-border px-3 py-1.5 text-xs font-semibold hover:border-primary/40"
          >
            {isHe ? 'סיימו מבחן' : 'Finish Exam'}
          </button>
        ) : null}
      </div>

      <div className="mb-8 rounded-xl border border-border/60 bg-muted/30 px-5 py-4 text-sm">
        <ExamMarkdown content={instructions} dir={dir} />
      </div>

      {exam.sections.map((section, si) => {
        const secTitle = isHe ? section.title_he : section.title_en;
        const secInstr = isHe ? section.instructions_he : section.instructions_en;
        const selected = selectedBySection[section.id] ?? new Set<string>();
        const solutionsVisible = revealedSections.has(section.id) || finished;
        const canSelect = section.choose < section.questions.length;

        return (
          <section
            key={section.id}
            className="mb-10 rounded-2xl border-2 border-border bg-card p-6 shadow-sm"
          >
            <header className="mb-4 border-b border-border pb-4">
              <p className="text-xs font-semibold uppercase tracking-wider text-muted-foreground">
                {isHe ? `פרק ${si + 1}` : `Section ${si + 1}`} · {section.points}{' '}
                {isHe ? 'נקודות' : 'points'}
              </p>
              <h2 className="mt-1 font-display text-xl font-bold">{secTitle}</h2>
              <p className="mt-2 text-sm text-muted-foreground">{secInstr}</p>
            </header>

            <div className="space-y-6">
              {section.questions.map((q, qi) => {
                const isChosen = !canSelect || selected.has(q.id);
                return (
                  <div key={q.id} className="space-y-3">
                    {canSelect ? (
                      <label className="flex cursor-pointer items-center gap-2 text-sm font-medium">
                        <input
                          type="checkbox"
                          checked={selected.has(q.id)}
                          disabled={
                            finished || (!selected.has(q.id) && selected.size >= section.choose)
                          }
                          onChange={() => toggleQuestion(section.id, q.id, section.choose)}
                          className="h-4 w-4 rounded border-border"
                        />
                        <span>{isHe ? `בחרו שאלה ${qi + 1}` : `Select question ${qi + 1}`}</span>
                      </label>
                    ) : null}

                    {isChosen ? (
                      <OpenWrittenQuestion
                        lang={lang}
                        allowReveal={false}
                        forceRevealed={solutionsVisible}
                        questionLabel={`${isHe ? 'שאלה' : 'Question'} ${qi + 1}`}
                        content={{
                          body: isHe ? q.body_he : q.body_en,
                          points: q.points,
                          expectedSteps: solutionsVisible
                            ? isHe
                              ? q.expected_steps_he
                              : q.expected_steps_en
                            : undefined,
                          sampleSolution: solutionsVisible
                            ? isHe
                              ? q.sample_solution_he
                              : q.sample_solution_en
                            : undefined,
                          rubric: solutionsVisible
                            ? isHe
                              ? q.rubric_he
                              : q.rubric_en
                            : undefined,
                        }}
                        answer={answers[q.id] ?? ''}
                        onAnswerChange={(v) => setAnswers((prev) => ({ ...prev, [q.id]: v }))}
                      />
                    ) : null}
                  </div>
                );
              })}
            </div>

            {!finished ? (
              <button
                type="button"
                onClick={() => setRevealedSections((prev) => new Set(prev).add(section.id))}
                className="mt-6 inline-flex items-center gap-2 rounded-lg border border-border px-4 py-2 text-xs font-semibold hover:border-primary/40"
              >
                <CheckCircle2 className="h-4 w-4" />
                {isHe ? 'סיימתי פרק — חשפו פתרונות' : 'Section done — reveal solutions'}
              </button>
            ) : null}
          </section>
        );
      })}

      {finished ? (
        <div className="rounded-xl border border-emerald-500/40 bg-emerald-500/5 p-6 text-center">
          {gradingView?.grading_status === 'complete' && gradingView.score != null ? (
            <>
              <p className="font-display text-3xl font-bold">
                {Math.round(gradingView.score * 100)}%
              </p>
              <p className="mt-2 font-semibold text-emerald-700 dark:text-emerald-400">
                {gradingView.passed
                  ? isHe
                    ? 'עברתם את רף המוכנות (לאחר בדיקת תהליך).'
                    : 'You met the readiness bar (after process review).'
                  : isHe
                    ? 'מתחת לרף — המשיכו לחזק לפי המשוב.'
                    : 'Below the bar — strengthen using the feedback below.'}
              </p>
            </>
          ) : (
            <>
              <p className="font-semibold text-emerald-700 dark:text-emerald-400">
                {isHe ? 'בודקים את הפתרונות שלכם…' : 'Reviewing your solutions…'}
              </p>
              <p className="mt-1 text-xs text-muted-foreground">
                {isHe
                  ? 'הציון יופיע רק אחרי בדיקת תהליך מלא.'
                  : 'Score appears only after full process review.'}
              </p>
              {(gradingView?.open_total ?? 0) > 0 ? (
                <p className="mt-1 text-xs text-muted-foreground">
                  {isHe
                    ? `נבדקו ${gradingView?.graded_open ?? 0} מתוך ${gradingView?.open_total}`
                    : `Reviewed ${gradingView?.graded_open ?? 0} of ${gradingView?.open_total}`}
                </p>
              ) : null}
            </>
          )}
          <p className="mt-2 text-xs text-muted-foreground" aria-live="polite">
            {persistState === 'saving'
              ? isHe
                ? 'שומר את המבחן…'
                : 'Saving attempt…'
              : persistState === 'error'
                ? isHe
                  ? 'השמירה נכשלה — נסו לרענן או לפנות לתמיכה.'
                  : 'Save failed — try refresh or contact support.'
                : null}
          </p>
          {gradingView?.item_feedback
            ? Object.entries(gradingView.item_feedback)
                .filter(([, f]) => f.status === 'graded')
                .map(([id, f]) => (
                  <div
                    key={id}
                    className="mt-3 rounded-lg border border-border bg-background/60 p-3 text-start text-xs"
                  >
                    <p className="font-medium">
                      {f.points_earned}/{f.points_available}
                    </p>
                    {f.strengths ? <p className="mt-1">{f.strengths}</p> : null}
                    {f.steps_skipped ? <p className="mt-1">{f.steps_skipped}</p> : null}
                    {f.next_fix ? (
                      <p className="mt-1 text-amber-700 dark:text-amber-400">{f.next_fix}</p>
                    ) : null}
                  </div>
                ))
            : null}
          <div className="mt-4 flex flex-wrap items-center justify-center gap-3">
            <Link href="/app/tests" className="text-sm text-primary hover:underline">
              {isHe ? 'המבחנים שלי' : 'My Tests'}
            </Link>
            <Link href="/app/progress" className="text-sm text-primary hover:underline">
              {isHe ? 'התקדמות' : 'Progress'}
            </Link>
            <button type="button" onClick={onBack} className="text-sm text-muted-foreground hover:underline">
              {isHe ? 'בחרו מבחן אחר' : 'Choose another exam'}
            </button>
          </div>
        </div>
      ) : null}
    </div>
  );
}

export function MockExamClient({
  exams,
  examsById,
  initialExamId,
}: {
  exams: MockExamIndexEntry[];
  examsById: Record<string, SeedMockExam>;
  initialExamId?: string | null;
}) {
  // AS-176: start in the app locale (was hard-coded 'he', so EN showed Hebrew); the toggle still switches.
  const appLocale = useOptionalI18n()?.locale;
  const [lang, setLang] = useState<Lang>(appLocale ?? 'he');
  const [activeId, setActiveId] = useState<string | null>(initialExamId ?? null);
  const isHe = lang === 'he';
  const t = getMessages(lang).mockExam;
  const activeExam = activeId ? (examsById[activeId] ?? null) : null;

  return (
    <div className="min-h-[60vh] p-4 md:p-6">
      <div className="mb-6 flex flex-wrap items-center justify-between gap-3">
        <div className="inline-flex rounded-full border border-border bg-surface-1/50 p-1">
          <button
            type="button"
            onClick={() => setLang('he')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
              lang === 'he' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
            }`}
          >
            עברית
          </button>
          <button
            type="button"
            onClick={() => setLang('en')}
            className={`rounded-full px-4 py-1.5 text-xs font-semibold ${
              lang === 'en' ? 'bg-primary text-primary-foreground' : 'text-muted-foreground'
            }`}
          >
            English
          </button>
        </div>
        <Link href="/app/quiz" className="text-sm text-muted-foreground hover:text-foreground">
          {t.backToQuiz}
        </Link>
      </div>

      {activeExam ? (
        <MockExamRunner exam={activeExam} lang={lang} onBack={() => setActiveId(null)} />
      ) : (
        <div className="mx-auto max-w-2xl">
          <header className="mb-8 text-center">
            <h1 className="font-display text-2xl font-bold">{t.title}</h1>
            <p className="mt-2 text-sm text-muted-foreground">{t.subtitle}</p>
          </header>
          <ul className="space-y-3">
            {exams.map((e) => (
              <li key={e.id}>
                <button
                  type="button"
                  onClick={() => setActiveId(e.id)}
                  className="flex w-full items-center justify-between gap-4 rounded-xl border border-border bg-card px-5 py-4 text-left transition hover:border-primary/40 hover:shadow-sm"
                  dir={isHe ? 'rtl' : 'ltr'}
                >
                  <div>
                    <p className="font-semibold">{isHe ? e.title_he : e.title_en}</p>
                    <p className="mt-1 text-xs text-muted-foreground">{e.subject}</p>
                  </div>
                  <span className="flex shrink-0 items-center gap-1 text-xs text-muted-foreground">
                    <Clock className="h-3.5 w-3.5" />
                    {e.duration_min} {t.minutesShort}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}
