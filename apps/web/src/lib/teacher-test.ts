/** A test a teacher writes: its questions, points and states. Pure. */
import { joinSectionAnswers, stemWithParts } from '@/lib/assessment-grading-logic';
import { storable } from '@/lib/storable';

export type Lang = 'he' | 'en';
export type TestLevel = 'easy' | 'exam' | 'hard';

/**
 * `long`: as long as a question of the Bagrut. `full`: a few parts. `short`: one
 * calculation. `explain`: in words. The last two are answered by choosing, and are
 * marked without AI.
 */
export const QUESTION_KINDS = ['long', 'full', 'short', 'explain', 'choice', 'truefalse'] as const;
export type QuestionKind = (typeof QUESTION_KINDS)[number];
/** One situation with several parts, written and checked by itself. */
export const hasParts = (kind: QuestionKind) => kind === 'long' || kind === 'full';

/** What a question starts with, before the teacher changes it. */
export const KIND_DEFAULTS: Record<QuestionKind, { points: number; minutes: number }> = {
  // Three of them make a mechanics exam of an hour and three quarters.
  long: { points: 33, minutes: 35 },
  full: { points: 25, minutes: 20 },
  short: { points: 10, minutes: 6 },
  explain: { points: 10, minutes: 6 },
  choice: { points: 5, minutes: 2 },
  truefalse: { points: 4, minutes: 1 },
};

/** One question the teacher asked for. */
export interface QuestionAsk {
  kind: QuestionKind;
  /** Null for the teacher's own material. */
  topic: string | null;
  /** A second topic, for a question with parts that needs both. */
  also?: string | null;
  level: TestLevel;
  points: number;
  /** In the teacher's words, for example "two blocks and a pulley". */
  focus: string;
  /** Its place in what was asked for. Questions added later have none. */
  slot?: number;
}

/** Several questions of one sort. `topic: null` goes through the chosen topics in turn. */
export interface TestLine extends Omit<QuestionAsk, 'slot'> {
  count: number;
}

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
  /** Answers to choose from. The student sends the number of one of them. */
  options?: string[];
  /** The right one of `options`. Never sent to a student before the results. */
  correct?: number;
  /** `site`: the site's exam bank. `lesson`: a lesson's question. `ai`: written for this test. */
  source: 'site' | 'lesson' | 'ai' | 'own';
  /** For `ai`: whether a separate solve reached the same results. Null: not checked. */
  checked: boolean | null;
  /** The results the writer had, when a second solve, now the solution, reached others. */
  other?: string;
  /** The teacher went over a solution that no second solve confirmed. */
  approved?: boolean;
  /** What the teacher asked for here, so that a swap brings the same sort. */
  ask?: QuestionAsk;
}

export interface TestSetup {
  /** Every student gets their own questions. */
  perStudent: boolean;
  topics: string[];
  /** The teacher's text. When it is not empty, questions are written from it. */
  material: string;
  /** The course: "3pt", "5pt", "hs_physics" and so on; null when it is not known. */
  group: string | null;
  lines: TestLine[];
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
  /** Points by section, when the question has several. */
  parts?: Array<{ label: string; points: number }>;
  /** The check did not work. The teacher marks this one alone. */
  failed?: boolean;
}

export interface Mark {
  points: number;
  note: string;
}

export const MAX_QUESTIONS = 20;
/** One request to the model writes or checks this many small questions, or writes one full one. */
export const ASKS_AT_ONCE = 3;
/** The grader reads 4,000 characters of an answer, labels included. */
export const ANSWER_CHARS = 3800;
/** An answer that was on its way when the time ended still counts. */
export const GRACE_MINUTES = 2;
/** The school pass mark in Israel. */
export const PASS_MARK = 0.55;

/** What was asked for, one entry for each question. */
export function slotsOf(setup: Pick<TestSetup, 'lines' | 'topics'>): QuestionAsk[] {
  const asks = (setup.lines ?? [])
    .flatMap(({ count, ...ask }) => Array.from({ length: count }, () => ask))
    .slice(0, MAX_QUESTIONS);
  // Topics go on from line to line, so that a few lines cover all of them, first
  // those no line names. With fewer questions than these, the last ones with parts
  // take two each.
  const named = new Set(asks.flatMap((a) => [a.topic, a.also]));
  const alone = setup.topics.filter((t) => !named.has(t));
  const pool = [...alone, ...setup.topics.filter((t) => named.has(t))];
  const open = asks.filter((a) => !a.topic);
  const extra = alone.length - open.length;
  const roomy = open.flatMap((a, i) => (hasParts(a.kind) && !a.also ? [i] : []));
  const two = new Set(extra > 0 ? roomy.slice(-extra) : []);
  let turn = 0;
  let at = 0;
  const next = () => pool[turn++ % Math.max(1, pool.length)] ?? null;
  return asks.map((ask, slot) => {
    if (ask.topic) return { ...ask, slot };
    const topic = next();
    return { ...ask, topic, ...(two.has(at++) ? { also: next() } : {}), slot };
  });
}

export const missingSlots = (
  setup: Pick<TestSetup, 'lines' | 'topics'>,
  questions: Array<Pick<TestQuestion, 'ask'>>,
): QuestionAsk[] => {
  const have = new Set(questions.map((q) => q.ask?.slot));
  return slotsOf(setup).filter((ask) => !have.has(ask.slot));
};

/** Groups that are asked for together. */
export function askGroups(asks: QuestionAsk[]): QuestionAsk[][] {
  const groups: QuestionAsk[][] = [];
  for (const ask of asks) {
    const last = groups.at(-1);
    const joins =
      last && last.length < ASKS_AT_ONCE && !hasParts(last[0]!.kind) && !hasParts(ask.kind);
    if (joins) last.push(ask);
    else groups.push([ask]);
  }
  return groups;
}

/** One check request each: questions with options together, solved ones two at a
 * time, and those with parts alone, because the check also writes their solution. */
export function checkGroups(questions: TestQuestion[]): TestQuestion[][] {
  const choices = questions.filter((q) => q.options);
  const isLong = (q: TestQuestion) => !q.options && q.parts.length > 1;
  const solved = questions.filter((q) => !q.options && !isLong(q));
  const inGroups = (qs: TestQuestion[], size: number) =>
    Array.from({ length: Math.ceil(qs.length / size) }, (_, i) =>
      qs.slice(i * size, (i + 1) * size),
    );
  return [
    ...inGroups(choices, ASKS_AT_ONCE),
    ...inGroups(solved, 2),
    ...inGroups(questions.filter(isLong), 1),
  ];
}

/** Puts new questions where they were asked for; what the teacher added stays in place. */
export function placeQuestions(have: TestQuestion[], made: TestQuestion[]): TestQuestion[] {
  const out = [...have];
  for (const q of made) {
    const slot = q.ask?.slot;
    const at = slot === undefined ? -1 : out.findIndex((x) => (x.ask?.slot ?? -1) > slot);
    out.splice(at < 0 ? out.length : at, 0, q);
  }
  return out;
}

/**
 * Whether `q` is still the one a new question was asked for in place of: it may be
 * minutes until that one comes, and what the teacher wrote or approved by then stays.
 */
export const isUntouched = (q: TestQuestion | undefined, then: TestQuestion): boolean => {
  const text = (x: TestQuestion) =>
    // The solution of an AI question can also change by its check.
    JSON.stringify([x.source, x.approved, x.stem, x.parts, x.source === 'ai' || x.solution]);
  return q?.id === then.id && text(q) === text(then);
};

/** Whole points that add up to `total`, in the same proportions. */
export function scalePoints<T extends { points: number }>(parts: T[], total: number): T[] {
  const sum = parts.reduce((s, p) => s + p.points, 0);
  const goal = Math.max(parts.length, Math.round(total));
  const shares = parts.map((p) => (sum > 0 ? (p.points / sum) * goal : goal / parts.length));
  const points = shares.map((s) => Math.max(1, Math.floor(s)));
  const over = () => points.reduce((s, p) => s + p, 0) - goal;
  while (over() < 0) {
    const i = shares.reduce((b, s, n) => (s - points[n]! > shares[b]! - points[b]! ? n : b), 0);
    points[i]! += 1;
  }
  while (over() > 0) points[points.indexOf(Math.max(...points))]! -= 1;
  return parts.map((p, i) => ({ ...p, points: points[i]! }));
}

export const questionPoints = (q: Pick<TestQuestion, 'parts'>) =>
  q.parts.reduce((sum, p) => sum + p.points, 0);

export const testPoints = (qs: Array<Pick<TestQuestion, 'parts'>>) =>
  qs.reduce((sum, q) => sum + questionPoints(q), 0);

export const partLabel = (i: number, lang: Lang) => (lang === 'he' ? 'אבגדהוזח' : 'abcdefgh')[i]!;

const optionText = (q: Pick<TestQuestion, 'options'>, i: number, lang: Lang) =>
  `${partLabel(i, lang)}. ${q.options?.[i] ?? ''}`;

export const questionText = (q: Pick<TestQuestion, 'stem' | 'parts' | 'options'>, lang: Lang) =>
  [
    stemWithParts(q.stem, q.parts, lang),
    ...(q.options ?? []).map((_, i) => optionText(q, i, lang)),
  ].join('\n\n');

/** The solution as a student gets it. A question to choose in starts with the right answer. */
export const solutionText = (
  q: Pick<TestQuestion, 'solution' | 'options' | 'correct'>,
  lang: Lang,
) =>
  q.options && q.correct !== undefined
    ? [
        `${lang === 'he' ? 'התשובה הנכונה' : 'The right answer'}: ${optionText(q, q.correct, lang)}`,
        q.solution.trim(),
      ]
        .filter(Boolean)
        .join('\n\n')
    : q.solution;

const chosen = (q: Pick<TestQuestion, 'parts' | 'options'>, by?: Record<string, string>) => {
  const n = by?.[q.parts[0]!.label]?.trim();
  return q.options && n && /^\d$/.test(n) && Number(n) < q.options.length ? Number(n) : null;
};

/** All the points or none, for a question with answers to choose from. Null for any other. */
export function choiceSuggestion(
  q: Pick<TestQuestion, 'id' | 'parts' | 'options' | 'correct'>,
  answers: TestAnswers,
  lang: Lang,
): Suggestion | null {
  if (!q.options || q.correct === undefined) return null;
  const he = lang === 'he';
  const pick = chosen(q, answers[q.id]);
  const right = pick === q.correct;
  return {
    points: right ? questionPoints(q) : 0,
    good: right ? (he ? 'נבחרה התשובה הנכונה.' : 'The right answer was chosen.') : '',
    missing: right
      ? ''
      : pick === null
        ? he
          ? 'לא נבחרה תשובה.'
          : 'No answer was chosen.'
        : he
          ? 'נבחרה תשובה לא נכונה.'
          : 'A wrong answer was chosen.',
    why: '',
    next: '',
  };
}

/** One text for a question, for the grader and the results page. */
export function answerText(
  q: Pick<TestQuestion, 'id' | 'parts' | 'options'>,
  answers: TestAnswers,
  lang: Lang,
): string {
  const by = answers[q.id];
  if (q.options) {
    const pick = chosen(q, by);
    return pick === null ? '' : optionText(q, pick, lang);
  }
  if (q.parts.length === 1) return (by?.[q.parts[0]!.label] ?? '').trim();
  return joinSectionAnswers(
    q.parts.map((p) => p.label),
    by,
    lang,
  );
}

/** Keeps only sections the test has, each at a length the grader can read. */
export function cleanAnswers(
  questions: Array<Pick<TestQuestion, 'id' | 'parts' | 'options'>>,
  answers: TestAnswers,
): TestAnswers {
  return Object.fromEntries(
    questions.map((q) => {
      if (q.options) {
        const pick = chosen(q, answers[q.id]);
        return [q.id, pick === null ? {} : { [q.parts[0]!.label]: String(pick) }];
      }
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
export type OpenQuestion = Pick<TestQuestion, 'id' | 'stem' | 'parts' | 'options'>;
export const forStudent = (q: TestQuestion): OpenQuestion => ({
  id: q.id,
  stem: q.stem,
  parts: q.parts,
  ...(q.options ? { options: q.options } : {}),
});

export type QuestionProblem = 'text' | 'points' | 'solution' | 'options' | 'unchecked';

/** Why a question cannot be sent yet, or null. */
export function questionProblem(q: TestQuestion): QuestionProblem | null {
  if (!q.stem.trim() && q.parts.every((p) => !p.body.trim())) return 'text';
  // One part may be the question itself. With several, each has to ask something.
  if (q.parts.length > 1 && q.parts.some((p) => !p.body.trim())) return 'text';
  if (q.parts.some((p) => !(p.points > 0))) return 'points';
  if (q.options) {
    const texts = q.options.map((o) => o.replace(/\s+/g, ' ').trim());
    const clear = texts.length >= 2 && texts.every(Boolean) && new Set(texts).size === texts.length;
    if (!clear || q.parts.length !== 1 || q.correct === undefined || !texts[q.correct]) {
      return 'options';
    }
  } else if (!q.solution.trim()) {
    // Points are suggested by comparing with the solution.
    return 'solution';
  }
  // What the AI wrote reaches students only when a second solve or the teacher confirmed it.
  return q.source === 'ai' && q.checked !== true && !q.approved ? 'unchecked' : null;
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
