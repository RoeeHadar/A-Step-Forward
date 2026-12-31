/** A test a teacher writes: its questions, points and states. Pure. */
import { joinSectionAnswers, stemWithParts } from '@/lib/assessment-grading-logic';
import { storable } from '@/lib/storable';

export type Lang = 'he' | 'en';
export type TestLevel = 'easy' | 'exam' | 'hard';

export interface TestPart {
  label: string;
  body: string;
  points: number;
}

export interface TestQuestion {
  id: string;
  /** The site's topic, when one fits. Results count for the student there. */
  topic: string | null;
  stem: string;
  parts: TestPart[];
  solution: string;
  rubric: string;
  /** `site`: from the site's own questions. `ai`: written for this test. `own`: the teacher's words. */
  source: 'site' | 'ai' | 'own';
  /** For `ai`: whether a separate solve reached the same results. Null: not checked. */
  checked: boolean | null;
}

export interface TestSetup {
  /** Every student gets their own questions. */
  perStudent: boolean;
  topics: string[];
  /** The teacher's text. When it is not empty, questions are written from it. */
  material: string;
  level: TestLevel;
  /** "3pt", "5pt", "hs_physics" and so on; null when the students have no goal yet. */
  group: string | null;
  wanted: number;
  lang: Lang;
}

/** By question, then by section label. */
export type TestAnswers = Record<string, Record<string, string>>;

export interface Suggestion {
  points: number;
  good: string;
  missing: string;
  why: string;
  next: string;
  /** The check did not work. The teacher marks this one alone. */
  failed?: boolean;
}

export interface Mark {
  points: number;
  note: string;
}

export const MAX_QUESTIONS = 10;
/** The grader reads 4,000 characters of an answer, labels included. */
export const ANSWER_CHARS = 3800;
/** An answer that was on its way when the time ended still counts. */
export const GRACE_MINUTES = 2;
/** The school pass mark in Israel. */
export const PASS_MARK = 0.55;

export const questionPoints = (q: Pick<TestQuestion, 'parts'>) =>
  q.parts.reduce((sum, p) => sum + p.points, 0);

export const testPoints = (qs: Array<Pick<TestQuestion, 'parts'>>) =>
  qs.reduce((sum, q) => sum + questionPoints(q), 0);

export const partLabel = (i: number, lang: Lang) => (lang === 'he' ? 'אבגדהוזח' : 'abcdefgh')[i]!;

export const questionText = (q: Pick<TestQuestion, 'stem' | 'parts'>, lang: Lang) =>
  stemWithParts(q.stem, q.parts, lang);

/** One text for a question, for the grader and the results page. */
export function answerText(
  q: Pick<TestQuestion, 'id' | 'parts'>,
  answers: TestAnswers,
  lang: Lang,
): string {
  const by = answers[q.id];
  if (q.parts.length === 1) return (by?.[q.parts[0]!.label] ?? '').trim();
  return joinSectionAnswers(
    q.parts.map((p) => p.label),
    by,
    lang,
  );
}

/** Keeps only sections the test has, each at a length the grader can read. */
export function cleanAnswers(
  questions: Array<Pick<TestQuestion, 'id' | 'parts'>>,
  answers: TestAnswers,
): TestAnswers {
  return Object.fromEntries(
    questions.map((q) => {
      const max = Math.floor(ANSWER_CHARS / q.parts.length);
      return [
        q.id,
        Object.fromEntries(
          q.parts.map((p) => [p.label, storable((answers[q.id]?.[p.label] ?? '').slice(0, max))]),
        ),
      ];
    }),
  );
}

/** What a student may see of a question before the results: no solution and no rubric. */
export type OpenQuestion = Pick<TestQuestion, 'id' | 'stem' | 'parts'>;
export const forStudent = (q: TestQuestion): OpenQuestion => ({
  id: q.id,
  stem: q.stem,
  parts: q.parts,
});

/** Why a question cannot be sent yet, or null. */
export function questionProblem(q: TestQuestion): 'text' | 'points' | 'solution' | null {
  if (!q.stem.trim() && q.parts.every((p) => !p.body.trim())) return 'text';
  // One part may be the question itself. With several, each has to ask something.
  if (q.parts.length > 1 && q.parts.some((p) => !p.body.trim())) return 'text';
  if (q.parts.some((p) => !(p.points > 0))) return 'points';
  // Points are suggested by comparing with the solution.
  return q.solution.trim() ? null : 'solution';
}

/** `new`: not started. `sent`: waits for the teacher. `checked`: marked, not released. */
export type TestState = 'new' | 'working' | 'sent' | 'checked' | 'released';

export function testState(row: {
  startedAt: string | null;
  submittedAt: string | null;
  checkedAt: string | null;
  releasedAt: string | null;
}): TestState {
  if (row.releasedAt) return 'released';
  if (row.checkedAt) return 'checked';
  if (row.submittedAt) return 'sent';
  return row.startedAt ? 'working' : 'new';
}

export const endsAt = (startedAt: string, minutes: number) =>
  new Date(Date.parse(startedAt) + minutes * 60_000).toISOString();

/** The share of the points earned, weighted by what each question is worth. */
export function testScore(
  questions: TestQuestion[],
  marks: Record<string, Mark>,
): { score: number; byQuestion: Record<string, number> } {
  const total = testPoints(questions);
  const earned = questions.reduce((s, q) => s + (marks[q.id]?.points ?? 0), 0);
  const round = (n: number) => Math.round(n * 10_000) / 10_000;
  return {
    score: total > 0 ? round(earned / total) : 0,
    byQuestion: Object.fromEntries(
      questions.map((q) => [
        q.id,
        round((marks[q.id]?.points ?? 0) / Math.max(1, questionPoints(q))),
      ]),
    ),
  };
}
