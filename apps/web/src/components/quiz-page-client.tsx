'use client';

/**
 * Custom AI quiz: builder ➜ runner ➜ process grading ➜ results.
 *
 * Flow:
 *   test that fits now ── POST /api/quiz/custom ──► running ── submit ──► grading ──► results
 *
 * Open answers go through chunked process review (`/api/quiz/custom/submit` +
 * `/api/quiz/grade-next` and/or cron `/api/cron/grade-attempts`). Score and
 * feedback are sealed until the Grader agent releases the attempt.
 */

import { useMemo, useState, useEffect } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MarkdownMath } from '@/components/markdown-math';
import { AgentSidePanel } from '@/components/agent-side-panel';
import { TestsHome } from '@/components/tests-home';
import { maxGradeNextPolls } from '@/lib/assessment-grading-logic';
import {
  ChevronLeft,
  ChevronRight,
  Clock,
  Loader2,
  Check,
  X,
} from 'lucide-react';
import { Button } from '@asf/ui/button';
import { Badge } from '@asf/ui/badge';
import { Textarea } from '@asf/ui/textarea';
import { Progress } from '@asf/ui/progress';
import { cn } from '@asf/ui';
import { useLanguagePreference } from '@/hooks/use-language-preference';
import type { TestsPlan } from '@/lib/test-plan';

interface QuizQuestionPart {
  label: string;
  body_en: string;
  body_he: string;
  points: number;
}

interface CustomQuizQuestion {
  id?: string;
  ord: number;
  kind: 'open' | 'mcq' | 'true_false' | 'numeric' | 'short_answer'; // legacy kinds gracefully handled
  difficulty: 'easy' | 'medium' | 'hard';
  concept_id: string;
  skill_atoms: string[];
  stem_en: string;
  stem_he: string;
  // Multi-part structure (Bagrut / university style)
  parts?: QuizQuestionPart[];
  total_points: number;
  /** Present only after grade reveal — never on start envelope. */
  sample_solution_en?: string;
  sample_solution_he?: string;
  rubric_en?: string;
  rubric_he?: string;
  // MCQ only (university_mixed mode)
  options_en?: string[];
  options_he?: string[];
  correct_index?: number;
  explanation_en?: string;
  explanation_he?: string;
  // Legacy fallback fields
  correct_bool?: boolean;
  correct_answer?: string;
  acceptable_answers?: string[];
}

interface CustomQuizEnvelope {
  quiz_id: string;
  kind_mix: string;
  mode?: 'bagrut_open' | 'university_open' | 'university_mixed';
  time_limit_s: number;
  concepts: Array<{ id: string; name: string; name_he: string | null; subject: string }>;
  questions: CustomQuizQuestion[];
  picked_reason: 'user_topics' | 'plan_week' | 'weakest_mastery' | 'subject_bootstrap';
  model?: string;
}

const STR = {
  he: {
    title: 'מבחן',
    genError: 'המבחן לא מוכן כרגע. אפשר לנסות שוב בעוד כמה דקות, או לתרגל בינתיים.',
    questionOf: 'שאלה {i} מתוך {n}',
    timeLeft: 'נשאר',
    timesUp: 'נגמר הזמן — עוד אפשר להגיש',
    submit: 'הגש תשובות',
    submitting: 'מגיש…',
    truen: 'נכון',
    falsen: 'לא נכון',
    writeAnswer: 'כתוב/י את הפתרון כאן — הראה/י את כל השלבים…',
    showWorkHint: 'הראה/י את כל שלבי הפתרון כדי לקבל ניקוד מלא',
    rubricLabel: 'קריטריוני הניקוד',
    selfAssess: 'כמה ניקוד מגיע לך?',
    selfCorrect: 'ניקוד מלא',
    selfPartial: 'חלקי',
    selfWrong: 'עוד צריך לתרגל',
    revealSolution: 'הצג פתרון מלא',
    hideSolution: 'הסתר פתרון',
    sampleSolution: 'פתרון לדוגמה',
    markingScheme: 'סכמת ניקוד',
    resultsTitle: 'תוצאות',
    resultsScore: 'ציון (לאחר בדיקת תהליך)',
    resultsTime: 'זמן',
    resultsPerConcept: 'לפי נושא',
    yourAnswer: 'הפתרון שלך',
    buildAnother: 'חזרה למבחנים',
    newQuiz: 'לעזוב את המבחן',
    part: 'חלק',
    points: 'נקודות',
    partHint: 'הראה/י את כל שלבי הפתרון לחלק זה',
    selfAssessTitle: 'הערכה עצמית לפני ציון',
    selfAssessHint: 'דרג/י כל שאלה פתוחה — כך נחשב את הניקוד.',
    selfAssessConfirm: 'הצג תוצאות',
  },
  en: {
    title: 'Test',
    genError: 'The test is not ready right now. Try again in a few minutes, or practise meanwhile.',
    questionOf: 'Question {i} of {n}',
    timeLeft: 'Left',
    timesUp: "Time's up — you can still submit",
    submit: 'Submit answers',
    submitting: 'Submitting…',
    truen: 'True',
    falsen: 'False',
    writeAnswer: 'Write your solution here — show all steps…',
    showWorkHint: 'Show all steps of your solution for full marks',
    rubricLabel: 'Marking criteria',
    selfAssess: 'How many points did you earn?',
    selfCorrect: 'Full marks',
    selfPartial: 'Partial',
    selfWrong: 'Need more practice',
    revealSolution: 'Show full solution',
    hideSolution: 'Hide solution',
    sampleSolution: 'Sample solution',
    markingScheme: 'Marking scheme',
    resultsTitle: 'Results',
    resultsScore: 'Score (after process review)',
    resultsTime: 'Time',
    resultsPerConcept: 'By concept',
    yourAnswer: 'Your solution',
    buildAnother: 'Back to tests',
    newQuiz: 'Leave the test',
    selfAssessTitle: 'Self-assess before scoring',
    selfAssessHint: 'Rate each open question so we can calculate your score.',
    selfAssessConfirm: 'Show results',
    part: 'Part',
    points: 'points',
    partHint: 'Show all steps for this part',
  },
} as const;

function MarkdownInline({ content, dir }: { content: string; dir: 'rtl' | 'ltr' }) {
  return <MarkdownMath dir={dir}>{content}</MarkdownMath>;
}

function fmtT(s: number): string {
  const sign = s < 0 ? '-' : '';
  const abs = Math.abs(s);
  const m = Math.floor(abs / 60);
  const sec = (abs % 60).toString().padStart(2, '0');
  return `${sign}${m}:${sec}`;
}

function tx(s: string, params: Record<string, string | number>): string {
  return Object.entries(params).reduce(
    (acc, [k, v]) => acc.replaceAll(`{${k}}`, String(v)),
    s,
  );
}



interface AnswerState {
  mcq?: number;
  bool?: boolean;
  text?: string;
  // Multi-part answers: keyed by part label (e.g. "א", "ב", "ג")
  parts?: Record<string, string>;
  self?: 'correct' | 'partial' | 'wrong';
  // Whether the sample solution has been revealed for this question
  solutionRevealed?: boolean;
}

type Phase = 'builder' | 'generating' | 'running' | 'grading' | 'self_assess' | 'results';

const QUIZ_SESSION_KEY = 'asf-quiz-session';

interface QuizSessionPersist {
  phase: 'running' | 'results';
  envelope: CustomQuizEnvelope;
  answers: AnswerState[];
  cursor: number;
  secondsLeft: number;
  startedAt: number | null;
  results: {
    correctCount: number;
    total: number;
    perConcept: Record<string, { correct: number; total: number }>;
    secondsUsed: number;
  } | null;
}

function saveQuizSession(data: QuizSessionPersist) {
  try {
    sessionStorage.setItem(QUIZ_SESSION_KEY, JSON.stringify(data));
  } catch {
    // ignore quota / private mode
  }
}

function clearQuizSession() {
  try {
    sessionStorage.removeItem(QUIZ_SESSION_KEY);
  } catch {
    // ignore
  }
}

export function QuizPageClient({ plan }: { plan: TestsPlan }) {
  const router = useRouter();
  const [language] = useLanguagePreference();
  const lang = language === 'he' ? 'he' : 'en';
  const t = STR[lang];
  const isHe = lang === 'he';
  const dir: 'rtl' | 'ltr' = isHe ? 'rtl' : 'ltr';

  const [phase, setPhase] = useState<Phase>('builder');
  const [genError, setGenError] = useState<string | null>(null);

  const [envelope, setEnvelope] = useState<CustomQuizEnvelope | null>(null);
  const [answers, setAnswers] = useState<AnswerState[]>([]);
  const [cursor, setCursor] = useState(0);
  const [submitting, setSubmitting] = useState(false);
  const [results, setResults] = useState<null | {
    correctCount: number;
    total: number;
    perConcept: Record<string, { correct: number; total: number }>;
    secondsUsed: number;
  }>(null);
  const [secondsLeft, setSecondsLeft] = useState(0);
  const [startedAt, setStartedAt] = useState<number | null>(null);
  const [hydrated, setHydrated] = useState(false);

  useEffect(() => {
    try {
      const raw = sessionStorage.getItem(QUIZ_SESSION_KEY);
      if (raw) {
        const saved = JSON.parse(raw) as QuizSessionPersist;
        if (
          saved.envelope?.questions?.length &&
          (saved.phase === 'running' || saved.phase === 'results')
        ) {
          setEnvelope(saved.envelope);
          setAnswers(
            saved.answers?.length === saved.envelope.questions.length
              ? saved.answers
              : saved.envelope.questions.map(() => ({} as AnswerState)),
          );
          setCursor(saved.cursor ?? 0);
          setSecondsLeft(saved.secondsLeft ?? saved.envelope.time_limit_s);
          setStartedAt(saved.startedAt ?? null);
          setResults(saved.results ?? null);
          setPhase(saved.phase);
        }
      }
    } catch {
      clearQuizSession();
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (!hydrated || !envelope || phase === 'builder' || phase === 'generating') return;
    saveQuizSession({
      phase: phase === 'results' ? 'results' : 'running',
      envelope,
      answers,
      cursor,
      secondsLeft,
      startedAt,
      results,
    });
  }, [
    hydrated,
    phase,
    envelope,
    answers,
    cursor,
    secondsLeft,
    startedAt,
    results,
  ]);

  useEffect(() => {
    if (phase !== 'running' || !envelope) return;
    const id = setInterval(() => {
      setSecondsLeft((prev) => (prev <= -3600 ? prev : prev - 1));
    }, 1000);
    return () => clearInterval(id);
  }, [phase, envelope]);

  async function generate(topics: string[], minutes: number) {
    setGenError(null);
    setPhase('generating');
    try {
      const resp = await fetch('/api/quiz/custom', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          kind_mix: 'open',
          time_limit_min: minutes,
          topics,
        }),
      });
      if (!resp.ok) {
        setGenError(t.genError);
        setPhase('builder');
        return;
      }
      const env = (await resp.json()) as CustomQuizEnvelope;
      setEnvelope(env);
      setAnswers(env.questions.map(() => ({} as AnswerState)));
      setCursor(0);
      setSecondsLeft(env.time_limit_s);
      setStartedAt(Date.now());
      setResults(null);
      setPhase('running');
    } catch {
      setGenError(t.genError);
      setPhase('builder');
    }
  }

  function isOpenQuestion(q: CustomQuizQuestion): boolean {
    return q.kind !== 'mcq';
  }

  function hasWrittenAnswer(q: CustomQuizQuestion, a: AnswerState): boolean {
    if (q.parts && q.parts.length > 0) {
      return q.parts.some((p) => Boolean(a.parts?.[p.label]?.trim()));
    }
    return Boolean(a.text?.trim());
  }

  function questionPoints(q: CustomQuizQuestion, a: AnswerState): number | null {
    // MCQ correctness comes from server grade only (keys are not on the client).
    if (q.kind === 'mcq') {
      return null;
    }
    if (
      q.kind === 'open' ||
      q.kind === 'short_answer' ||
      q.kind === 'numeric' ||
      q.kind === 'true_false'
    ) {
      if (!a.self) return null;
      if (a.self === 'correct') return 1;
      if (a.self === 'partial') return 0.5;
      return 0;
    }
    return null;
  }

  function handleAttemptSubmit() {
    if (!envelope) return;
    void submitQuiz();
  }

  const [gradeView, setGradeView] = useState<{
    attempt_id?: string | null;
    grading_status?: string;
    score?: number | null;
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
        process_score: number;
      }
    >;
    item_scores?: Record<string, number>;
    per_topic?: Record<string, number>;
    open_total?: number;
    graded_open?: number;
    message?: string;
    reveal?: Record<
      string,
      {
        sample_solution_en: string;
        sample_solution_he: string;
        rubric_en: string;
        rubric_he: string;
        correct_index?: number;
        explanation_en?: string;
        explanation_he?: string;
      }
    >;
  } | null>(null);

  const displayResults = useMemo(() => {
    if (!envelope || !results) return results;
    if (gradeView?.grading_status === 'complete' && gradeView.score != null) {
      const perConcept: Record<string, { correct: number; total: number }> = {};
      for (const [topic, score] of Object.entries(gradeView.per_topic ?? {})) {
        perConcept[topic] = { correct: score, total: 1 };
      }
      return {
        ...results,
        correctCount: Math.round(gradeView.score * envelope.questions.length * 10) / 10,
        perConcept: Object.keys(perConcept).length > 0 ? perConcept : results.perConcept,
      };
    }
    return results;
  }, [envelope, results, gradeView]);

  async function submitQuiz() {
    if (!envelope) return;
    setSubmitting(true);
    setPhase('grading');
    try {
      const answerRows = envelope.questions.map((q, i) => {
        const a = answers[i] ?? {};
        const written =
          q.parts && q.parts.length > 0 && a.parts
            ? q.parts.map((p) => `${p.label}: ${a.parts?.[p.label] ?? ''}`).join('\n')
            : (a.text ?? '');
        const mcqChosen =
          q.kind === 'mcq' && typeof a.mcq === 'number'
            ? String.fromCharCode(65 + a.mcq)
            : '';
        return {
          item_id: q.id ?? `cq-${i}-${q.concept_id}`,
          chosen: written.trim() || mcqChosen,
        };
      });

      const res = await fetch('/api/quiz/custom/submit', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          quiz_id: envelope.quiz_id,
          locale: lang,
          answers: answerRows,
        }),
      });
      if (!res.ok) {
        setGenError(isHe ? 'שליחת המבחן נכשלה.' : 'Quiz submit failed.');
        setPhase('running');
        return;
      }
      let data = (await res.json()) as NonNullable<typeof gradeView>;
      setGradeView(data);

      const attemptId = data.attempt_id;
      const maxPolls = maxGradeNextPolls(data.open_total ?? envelope.questions.length);
      let polls = 0;
      while (
        attemptId &&
        data.grading_status !== 'complete' &&
        data.grading_status !== 'failed' &&
        polls < maxPolls
      ) {
        polls += 1;
        await new Promise((r) => setTimeout(r, data.message ? 3000 : 500));
        const gRes = await fetch('/api/quiz/grade-next', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ attempt_id: attemptId }),
        });
        if (!gRes.ok) continue;
        data = (await gRes.json()) as NonNullable<typeof gradeView>;
        setGradeView(data);
      }

      if (data.grading_status !== 'complete') {
        setGenError(
          isHe
            ? 'לא הצלחנו לסיים את בדיקת התהליך. נסו שוב.'
            : 'Could not finish process review. Please try again.',
        );
        setPhase('running');
        return;
      }

      const secondsUsed = startedAt ? Math.round((Date.now() - startedAt) / 1000) : 0;
      const score = data.score ?? 0;
      const perConcept: Record<string, { correct: number; total: number }> = {};
      for (const [topic, s] of Object.entries(data.per_topic ?? {})) {
        perConcept[topic] = { correct: s, total: 1 };
      }
      setResults({
        correctCount: Math.round(score * envelope.questions.length * 10) / 10,
        total: envelope.questions.length,
        perConcept,
        secondsUsed,
      });
      setPhase('results');
      clearQuizSession();

      // Best-effort mastery sync from process scores
      void Promise.allSettled(
        envelope.questions.map((q, i) => {
          const id = q.id ?? `cq-${i}-${q.concept_id}`;
          const ps = data.item_scores?.[id] ?? data.item_feedback?.[id]?.process_score ?? 0;
          return fetch('/api/lesson/answer', {
            method: 'POST',
            headers: { 'content-type': 'application/json' },
            body: JSON.stringify({
              lesson_id: envelope.quiz_id,
              question_id: `${envelope.quiz_id}:${q.concept_id}`,
              concept_id: q.concept_id,
              correct: ps >= 0.5,
              skill_atoms: q.skill_atoms ?? [],
              user_answer: answerRows[i]?.chosen ?? '',
              kind: q.kind,
            }),
          });
        }),
      );
    } catch {
      setGenError(isHe ? 'שליחת המבחן נכשלה.' : 'Quiz submit failed.');
      setPhase('running');
    } finally {
      setSubmitting(false);
    }
  }

  function resetToBuilder() {
    clearQuizSession();
    setEnvelope(null);
    setAnswers([]);
    setResults(null);
    setCursor(0);
    setPhase('builder');
    router.refresh();
  }

  // ---------- choosing ------------------------------------------------------
  if (phase === 'builder' || phase === 'generating') {
    return (
      <TestsHome
        plan={plan}
        he={isHe}
        busy={phase === 'generating'}
        error={genError}
        onStart={(topics, minutes) => void generate(topics, minutes)}
      />
    );
  }

  // ---------- running ------------------------------------------------------
  if (phase === 'running' && envelope) {
    const q = envelope.questions[cursor];
    if (!q) return null;
    const a = answers[cursor] ?? {};
    const total = envelope.questions.length;
    const stem = isHe ? q.stem_he : q.stem_en;
    const options = isHe ? q.options_he : q.options_en;
    const overdue = secondsLeft < 0;
    const about = envelope.concepts
      .map((c) => (isHe && c.name_he ? c.name_he : c.name))
      .join(', ');

    function setAnswer(patch: AnswerState) {
      setAnswers((prev) => {
        const copy = [...prev];
        copy[cursor] = { ...(copy[cursor] ?? {}), ...patch };
        return copy;
      });
    }

    function setPartAnswer(label: string, value: string) {
      setAnswers((prev) => {
        const copy = [...prev];
        const current = copy[cursor] ?? {};
        copy[cursor] = {
          ...current,
          parts: { ...(current.parts ?? {}), [label]: value },
        };
        return copy;
      });
    }

    // Determine if ALL parts of the current question have text entered
    const allPartsAnswered =
      q.kind === 'open' && q.parts && q.parts.length > 0
        ? q.parts.every((p) => (a.parts?.[p.label] ?? '').trim().length > 0)
        : q.kind === 'open'
          ? (a.text ?? '').trim().length > 0
          : true;

    return (
      <div className="max-w-3xl" dir={dir}>
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <h1 className="font-display text-2xl font-bold">{t.title}</h1>
            <p className="mt-1 text-xs text-muted-foreground">{about}</p>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <Button variant="ghost" size="sm" onClick={resetToBuilder}>
              {t.newQuiz}
            </Button>
            <div
              className={cn(
                'inline-flex items-center gap-2 rounded-md border px-3 py-1.5 tabular-nums',
                overdue
                  ? 'border-destructive bg-destructive/10 text-destructive'
                  : 'border-border bg-muted/40 text-foreground',
              )}
            >
              <Clock className="h-4 w-4" aria-hidden />
              <span>{overdue ? t.timesUp : `${t.timeLeft} ${fmtT(secondsLeft)}`}</span>
            </div>
          </div>
        </header>

        <Progress
          value={((cursor + 1) / total) * 100}
          className="mb-6"
        />

        <section>
          <div className="mb-4 flex flex-wrap items-center gap-2">
            <span className="font-display text-lg font-bold">{tx(t.questionOf, { i: cursor + 1, n: total })}</span>
            {q.total_points > 0 ? (
              <span className="text-muted-foreground">
                {q.total_points} {t.points}
              </span>
            ) : null}
          </div>

          {/* Question stem — shared context / scenario */}
          <div className="mb-5 text-lg">
            <MarkdownInline content={stem} dir={dir} />
          </div>

          {/* MCQ (university_mixed only) */}
          {q.kind === 'mcq' && options ? (
            <ul className="space-y-2">
              {options.map((opt, idx) => {
                const selectedNow = a.mcq === idx;
                return (
                  <li key={idx}>
                    <button
                      type="button"
                      onClick={() => setAnswer({ mcq: idx })}
                      className={cn(
                        'w-full rounded-lg border px-4 py-3 text-start transition-colors',
                        selectedNow
                          ? 'border-primary bg-primary/10'
                          : 'border-border bg-card hover:bg-muted',
                      )}
                      aria-pressed={selectedNow}
                    >
                      <MarkdownInline content={opt} dir={dir} />
                    </button>
                  </li>
                );
              })}
            </ul>
          ) : null}

          {/* Open question — multi-part (Bagrut / university style) */}
          {(q.kind === 'open' || q.kind === 'short_answer' || q.kind === 'numeric' || q.kind === 'true_false') ? (
            <div className="space-y-5">
              {/* Show work hint */}
              <p className="text-muted-foreground">{t.showWorkHint}</p>

              {/* Multi-part structure */}
              {q.parts && q.parts.length > 0 ? (
                <div className="space-y-4">
                  {q.parts.map((part) => {
                    const partBody = isHe ? part.body_he : part.body_en;
                    const partValue = a.parts?.[part.label] ?? '';
                    return (
                      <div key={part.label} className="border-t border-border pt-4">
                        <div className="mb-3 flex items-center gap-3">
                          <span className="font-display text-lg font-bold text-primary">
                            {part.label}
                          </span>
                          <div className="flex-1">
                            <MarkdownInline content={partBody} dir={dir} />
                          </div>
                          <Badge variant="outline" className="shrink-0 text-xs">
                            {part.points} {t.points}
                          </Badge>
                        </div>
                        <Textarea
                          rows={5}
                          value={partValue}
                          onChange={(e) => setPartAnswer(part.label, e.target.value)}
                          placeholder={t.writeAnswer}
                          dir="auto"
                          className="resize-y text-sm"
                        />
                      </div>
                    );
                  })}
                </div>
              ) : (
                /* Flat open question (no parts) */
                <Textarea
                  rows={8}
                  value={a.text ?? ''}
                  onChange={(e) => setAnswer({ text: e.target.value })}
                  placeholder={t.writeAnswer}
                  dir="auto"
                  className="resize-y text-sm"
                />
              )}

              {/* Rubrics/solutions are server-revealed after grading only (Sec-F1). */}
            </div>
          ) : null}
        </section>

        {/* Navigation */}
        <div className="mt-6 flex items-center justify-between gap-2">
          <Button
            variant="outline"
            onClick={() => setCursor((c) => Math.max(0, c - 1))}
            disabled={cursor === 0}
            className="gap-2"
          >
            {isHe ? <ChevronRight className="h-4 w-4" aria-hidden /> : <ChevronLeft className="h-4 w-4" aria-hidden />}
            {isHe ? 'הקודמת' : 'Previous'}
          </Button>
          {cursor < total - 1 ? (
            <Button onClick={() => setCursor((c) => Math.min(total - 1, c + 1))} className="gap-2">
              {isHe ? 'הבאה' : 'Next'}
              {isHe ? <ChevronLeft className="h-4 w-4" aria-hidden /> : <ChevronRight className="h-4 w-4" aria-hidden />}
            </Button>
          ) : (
            <Button onClick={handleAttemptSubmit} disabled={submitting || !allPartsAnswered} className="gap-2">
              {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
              {submitting ? t.submitting : t.submit}
            </Button>
          )}
        </div>
      </div>
    );
  }

  // ---------- grading (process review) ------------------------------------
  if (phase === 'grading' && envelope) {
    return (
      <div className="max-w-3xl py-12 text-center" dir={dir}>
        <Loader2 className="mx-auto h-12 w-12 animate-spin text-primary" />
        <h1 className="mt-4 font-display text-2xl font-bold">
          {isHe ? 'בודקים את הפתרונות שלכם…' : 'Reviewing your solutions…'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isHe
            ? 'הציון יופיע רק אחרי בדיקת תהליך מלא.'
            : 'Score appears only after full process review.'}
        </p>
        {(gradeView?.open_total ?? 0) > 0 ? (
          <p className="mt-1 text-sm text-muted-foreground">
            {isHe
              ? `נבדקו ${gradeView?.graded_open ?? 0} מתוך ${gradeView?.open_total}`
              : `Reviewed ${gradeView?.graded_open ?? 0} of ${gradeView?.open_total}`}
          </p>
        ) : null}
        {gradeView?.item_feedback
          ? Object.entries(gradeView.item_feedback)
              .filter(([, f]) => f.status === 'graded')
              .map(([id, f]) => (
                <div
                  key={id}
                  className="mt-4 rounded-xl border border-border p-4 text-start text-sm"
                >
                  <p className="font-medium">
                    {f.points_earned}/{f.points_available}
                  </p>
                  {f.strengths ? <p className="mt-1">{f.strengths}</p> : null}
                  {f.next_fix ? (
                    <p className="mt-1 text-destructive">{f.next_fix}</p>
                  ) : null}
                </div>
              ))
          : null}
      </div>
    );
  }

  // ---------- self-assess (legacy; unused after process grading) ------------
  if (phase === 'self_assess' && envelope) {
    const toRate = envelope.questions
      .map((q, i) => ({ q, i }))
      .filter(({ q, i }) => isOpenQuestion(q) && hasWrittenAnswer(q, answers[i] ?? {}));
    const allRated = toRate.every(({ i }) => answers[i]?.self);

    return (
      <div className="max-w-3xl" dir={dir}>
        <header className="mb-6">
          <h1 className="font-display text-3xl font-bold sm:text-4xl">{t.selfAssessTitle}</h1>
          <p className="mt-2 text-muted-foreground">{t.selfAssessHint}</p>
        </header>
        <ul className="panel mb-6 space-y-4 rounded-2xl p-6">
          {toRate.map(({ q, i }) => {
            const stem = isHe ? q.stem_he : q.stem_en;
            return (
              <li key={i} className="border-b border-border pb-4 last:border-b-0">
                <p className="mb-2 text-xs font-semibold text-muted-foreground">
                  {t.questionOf.replace('{i}', String(i + 1)).replace('{n}', String(envelope.questions.length))}
                </p>
                <div className="mb-3 text-lg">
                  <MarkdownInline content={stem} dir={dir} />
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-xs text-muted-foreground">{t.selfAssess}</span>
                  {(['correct', 'partial', 'wrong'] as const).map((s) => {
                    const label =
                      s === 'correct' ? t.selfCorrect : s === 'partial' ? t.selfPartial : t.selfWrong;
                    const active = answers[i]?.self === s;
                    return (
                      <button
                        key={s}
                        type="button"
                        onClick={() => {
                          setAnswers((prev) => {
                            const copy = [...prev];
                            copy[i] = { ...(copy[i] ?? {}), self: s };
                            return copy;
                          });
                        }}
                        className={`min-h-11 min-w-11 rounded-md border px-3 py-1 transition-colors ${
                          active
                            ? 'border-primary bg-primary/10 text-primary'
                            : 'border-border bg-card text-muted-foreground hover:bg-muted'
                        }`}
                      >
                        {label}
                      </button>
                    );
                  })}
                </div>
              </li>
            );
          })}
        </ul>
        <Button
          onClick={() => void submitQuiz()}
          disabled={!allRated || submitting}
          className="gap-2"
        >
          {submitting ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden /> : null}
          {submitting ? t.submitting : t.selfAssessConfirm}
        </Button>
      </div>
    );
  }

  // ---------- results ------------------------------------------------------
  if (phase === 'results' && envelope && displayResults) {
    const share = (id: string) => {
      const b = displayResults.perConcept[id];
      return b && b.total > 0 ? b.correct / b.total : 1;
    };
    const weakest = envelope.concepts
      .filter((c) => share(c.id) < 0.7)
      .sort((a, b) => share(a.id) - share(b.id))[0];
    return (
      <div className="max-w-3xl" dir={dir}>
        <header className="mb-6">
          <h1 className="font-display text-3xl font-bold sm:text-4xl">{t.resultsTitle}</h1>
        </header>

        <section className="mb-6 rounded-lg bg-card p-5 md:p-7">
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3">
            <Stat
              label={t.resultsScore}
              value={`${displayResults.correctCount.toFixed(1)}/${displayResults.total}`}
            />
            <Stat label={t.resultsTime} value={fmtT(displayResults.secondsUsed)} />
          </div>
        </section>

        <section className="mb-6 rounded-lg bg-card p-5 md:p-7">
          <h2 className="font-display text-xl font-bold">
            {t.resultsPerConcept}
          </h2>
          <ul className="mt-3 space-y-2">
            {envelope.concepts.map((c) => {
              const bucket = displayResults.perConcept[c.id];
              if (!bucket) return null;
              const pct = bucket.total > 0 ? Math.round((bucket.correct / bucket.total) * 100) : 0;
              const name = isHe && c.name_he ? c.name_he : c.name;
              return (
                <li key={c.id} className="space-y-1">
                  <div className="flex items-center justify-between gap-2">
                    <span className="truncate text-sm" dir="auto">{name}</span>
                    <Badge variant={pct >= 70 ? 'success' : 'secondary'}>
                      {pct}%
                    </Badge>
                  </div>
                  <Progress
                    value={pct}
                    className="h-1.5"
                  />
                </li>
              );
            })}
          </ul>
        </section>

        {/* Per-question review with sample solution reveal */}
        <section className="mb-6 rounded-lg bg-card p-5 md:p-7">
          <h2 className="mb-4 font-display text-xl font-bold">
            {isHe ? 'סקירת שאלות' : 'Question Review'}
          </h2>
          <ul className="space-y-6">
            {envelope.questions.map((q, i) => {
              const a = answers[i] ?? {};
              const itemId = q.id ?? `cq-${i}-${q.concept_id}`;
              const processScore =
                gradeView?.item_scores?.[itemId] ??
                gradeView?.item_feedback?.[itemId]?.process_score;
              const points =
                processScore != null
                  ? processScore
                  : questionPoints(q, a);
              const fb = gradeView?.item_feedback?.[itemId];
              const stem = isHe ? q.stem_he : q.stem_en;
              const revealedKeys = gradeView?.reveal?.[itemId];
              const sampleSolution = revealedKeys
                ? isHe
                  ? revealedKeys.sample_solution_he
                  : revealedKeys.sample_solution_en
                : isHe
                  ? (q.sample_solution_he ?? '')
                  : (q.sample_solution_en ?? '');
              const rubric = revealedKeys
                ? isHe
                  ? revealedKeys.rubric_he
                  : revealedKeys.rubric_en
                : isHe
                  ? (q.rubric_he ?? '')
                  : (q.rubric_en ?? '');
              const revealed = a.solutionRevealed ?? false;

              function toggleReveal() {
                setAnswers((prev) => {
                  const copy = [...prev];
                  copy[i] = { ...(copy[i] ?? {}), solutionRevealed: !revealed };
                  return copy;
                });
              }

              return (
                <li key={i} className="border-b border-border pb-6 last:border-b-0">
                  {/* Question header */}
                  <div className="mb-3 flex items-center gap-2">
                    <span className="font-display text-lg font-bold">{i + 1}</span>
                    {q.total_points > 0 && (
                      <Badge variant="outline" className="text-xs">{q.total_points} {t.points}</Badge>
                    )}
                    {points != null && points >= 0.85 ? (
                      <Badge variant="success" className="gap-1">
                        <Check className="h-3 w-3" aria-hidden />
                        {t.selfCorrect}
                      </Badge>
                    ) : points != null && points <= 0.15 ? (
                      <Badge variant="secondary" className="gap-1 bg-destructive/15 text-destructive">
                        <X className="h-3 w-3" aria-hidden />
                        {t.selfWrong}
                      </Badge>
                    ) : points != null ? (
                      <Badge variant="secondary" className="gap-1">
                        {Math.round(points * 100)}%
                      </Badge>
                    ) : (
                      <Badge variant="secondary">—</Badge>
                    )}
                  </div>

                  {fb && fb.status === 'graded' ? (
                    <div className="mb-3 space-y-1 rounded-lg border border-border p-3 text-xs">
                      {fb.strengths ? <p>{fb.strengths}</p> : null}
                      {fb.steps_skipped ? <p>{fb.steps_skipped}</p> : null}
                      {fb.next_fix ? (
                        <p className="text-destructive">{fb.next_fix}</p>
                      ) : null}
                    </div>
                  ) : null}

                  {/* Stem */}
                  <div className="mb-3 text-lg">
                    <MarkdownInline content={stem} dir={dir} />
                  </div>

                  {/* Student's written answers */}
                  {q.parts && q.parts.length > 0 ? (
                    <div className="mb-3 space-y-2">
                      <p className="text-xs font-semibold text-muted-foreground">{t.yourAnswer}</p>
                      {q.parts.map((part) => {
                        const partAnswer = a.parts?.[part.label] ?? '';
                        const partBody = isHe ? part.body_he : part.body_en;
                        return (
                          <div key={part.label} className="rounded-lg border border-border p-3 text-sm">
                            <div className="mb-1 flex items-center gap-2">
                              <span className="font-display font-bold">
                                {part.label}
                              </span>
                              <span className="text-xs text-muted-foreground" dir="auto">{partBody}</span>
                            </div>
                            <div className="mt-1 whitespace-pre-wrap text-sm" dir="auto">
                              {partAnswer || <span className="text-muted-foreground italic">{isHe ? '(לא נענה)' : '(not answered)'}</span>}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : a.text ? (
                    <div className="mb-3">
                      <p className="mb-1 text-xs font-semibold text-muted-foreground">{t.yourAnswer}</p>
                      <div className="rounded-lg border border-border p-3 text-sm whitespace-pre-wrap" dir="auto">
                        {a.text}
                      </div>
                    </div>
                  ) : null}

                  {/* Self-assessment (only for open questions in results) */}
                  {q.kind !== 'mcq' && !a.self ? (
                    <div className="mb-3 flex flex-wrap items-center gap-2">
                      <span className="text-xs text-muted-foreground">{t.selfAssess}</span>
                      {(['correct', 'partial', 'wrong'] as const).map((s) => {
                        const label = s === 'correct' ? t.selfCorrect : s === 'partial' ? t.selfPartial : t.selfWrong;
                        return (
                          <button
                            key={s}
                            type="button"
                            onClick={() => {
                              setAnswers((prev) => {
                                const copy = [...prev];
                                copy[i] = { ...(copy[i] ?? {}), self: s };
                                return copy;
                              });
                            }}
                            className="rounded-md border border-border bg-card px-3 py-1 text-xs text-muted-foreground transition-colors hover:bg-muted"
                          >
                            {label}
                          </button>
                        );
                      })}
                    </div>
                  ) : null}

                  {/* Rubric */}
                  {rubric ? (
                    <div className="mb-3 rounded-lg border border-dashed border-border p-3 text-xs text-muted-foreground">
                      <p className="mb-1 font-semibold">{t.markingScheme}</p>
                      <MarkdownInline content={rubric} dir={dir} />
                    </div>
                  ) : null}

                  {/* Sample solution reveal */}
                  {sampleSolution ? (
                    <div>
                      <button
                        type="button"
                        onClick={toggleReveal}
                        className="inline-flex items-center gap-2 rounded-lg border border-primary/30 bg-primary/5 px-3 py-1.5 text-xs font-medium text-primary transition-colors hover:bg-primary/10"
                      >
                        {revealed ? t.hideSolution : t.revealSolution}
                      </button>
                      {revealed ? (
                        <div className="mt-3 rounded-xl border border-primary/30 bg-primary/5 p-4">
                          <p className="mb-2 text-xs font-semibold text-primary">
                            {t.sampleSolution}
                          </p>
                          <MarkdownInline content={sampleSolution} dir={dir} />
                        </div>
                      ) : null}
                    </div>
                  ) : null}
                </li>
              );
            })}
          </ul>
        </section>

        <div className="flex flex-wrap items-center gap-3">
          {weakest ? (
            <Button asChild>
              <Link href={`/app/practice?concept=${encodeURIComponent(weakest.id)}`}>
                {isHe ? 'לתרגל את מה שחסר: ' : 'Practise what was missing: '}
                <bdi>{isHe && weakest.name_he ? weakest.name_he : weakest.name}</bdi>
              </Link>
            </Button>
          ) : null}
          <Button variant="outline" onClick={resetToBuilder}>
            {t.buildAnother}
          </Button>
        </div>
        <AgentSidePanel
          topic={(weakest ?? envelope.concepts[0])?.id}
          fabLabel={{ he: 'שאל את הסוכן על התוצאות', en: 'Ask an agent about results' }}
        />
      </div>
    );
  }

  return null;
}

function Stat({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 font-display text-2xl font-bold">{value}</p>
      {sub ? <p className="text-xs text-muted-foreground">{sub}</p> : null}
    </div>
  );
}
