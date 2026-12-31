/**
 * Ready questions for a teacher's test, from the site's exam bank and its
 * lessons. They are already written and solved, and cost no AI. A question is
 * used only where it is what the teacher asked for: the topic, the sort and the
 * difficulty. Otherwise the model writes one.
 */
import 'server-only';
import { createHash } from 'node:crypto';
import { resolveCorrectBool } from '@/lib/answer-normalize';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { resolveConceptSubject } from '@/lib/concept-scope';
import { listExamStyleItems, type ExamStyleItem } from '@/lib/exam-style-corpus';
import mockTopics from '@/lib/mock-exam-topics.json';
import type { LessonQuestionKind, LessonQuestionRow } from '@/lib/neon-db';
import { stemLooksLanguageMixed, stemLooksVagueOrMeta } from '@/lib/practice-arena';
import {
  hasParts,
  partLabel,
  scalePoints,
  type Lang,
  type QuestionAsk,
  type QuestionKind,
  type TestLevel,
  type TestQuestion,
} from '@/lib/teacher-test';
import { questionFitsLevel, standsInTest } from '@/lib/weekly-question-bank';

const GOALS: Record<string, string> = {
  '3pt': 'bagrut_math_3',
  '4pt': 'bagrut_math_4',
  '5pt': 'bagrut_math_5',
  hs_physics: 'bagrut_physics',
  calc1: 'calculus1',
  la: 'linear_algebra',
};

/** What a question already in the test, or shown and swapped away, is known by. */
export interface Known {
  id: string;
  stem: string;
}

export type LessonQuestion = Pick<
  LessonQuestionRow,
  | 'id'
  | 'kind'
  | 'difficulty'
  | 'stem_he'
  | 'stem_en'
  | 'explanation_he'
  | 'explanation_en'
  | 'options_he'
  | 'options_en'
  | 'correct_index'
  | 'answer_payload'
  | 'points_level_min'
> & { concept_id: string };

/** The lessons' sorts of question that tests use. */
export const LESSON_KINDS: LessonQuestionKind[] = ['open', 'numeric', 'mcq', 'true_false'];

export const words = (text: string) => text.replace(/\s+/g, ' ').trim();
export const isPhysics = (topic: string | null, group: string | null) =>
  topic ? resolveConceptSubject(topic) === 'physics' : group === 'hs_physics';

/** Students type their answers, so nothing can ask them to draw. */
export const ASKS_TO_DRAW =
  /סרטט|שרטטו|ציירו|סקצו|בסרטוט|\b(?:sketch|draw|plot)\b(?!\s+(?:a\s+)?(?:conclusion|card|ball))/i;

const MOCK_TOPICS = new Map<string, string>(
  Object.entries(mockTopics as Record<string, Record<string, string>>).flatMap(([exam, topics]) =>
    Object.entries(topics).map(([q, topic]): [string, string] => [
      `mockextract_${exam}_${q}`,
      topic,
    ]),
  ),
);

/** Questions from the full exams carry no topic of their own. */
const topicsOf = (it: ExamStyleItem): string[] => {
  // week_topics is where a reader filed the item; [] means it fits no topic well.
  if (it.week_topics) return it.week_topics;
  const mock = MOCK_TOPICS.get(it.id);
  return it.concept_ids.length > 0 ? it.concept_ids : mock ? [mock] : [];
};

const mild = (difficulty: string) => difficulty === 'easy' || difficulty === 'medium';

/**
 * The bank calls all its one-part questions hard, and the lessons call some
 * one-step ones hard. Read on Dec 31, 2026: in physics they all put numbers into
 * one formula or ask for a definition; in maths "medium" and "hard" are at most
 * what an exam asks in one part.
 */
function smallFits(level: TestLevel, difficulty: string, physics: boolean): boolean {
  if (level === 'easy') return physics || mild(difficulty);
  return level === 'exam' && !physics && difficulty !== 'easy';
}

const NEEDS_WORDS =
  /נסחו|מה קורה|סדרו|הסבירו|נמקו|מדוע|למה |תארו|\b(?:explain|why|justify|describe)\b/i;
/** Left in a solution while it was being written. */
const DRAFT = /\bwait\b|\bhmm\b/i;
/** The place of such an answer matters, so the answers cannot be mixed. */
const ABOUT_OTHERS =
  /כל התשובות|כל האפשרויות|אף (?:תשובה|אחת)|תשובות? [אבגד]|לא זה ולא זה|\b(?:all|none|both) of\b|neither/i;
const L_HOPITAL = /לופיטל|h[oô]p?ital/i;

const numbers = (text: string) => [
  ...[...text.matchAll(/(-?)\\[dt]?frac\{(-?\d+(?:\.\d+)?)\}\{(\d+(?:\.\d+)?)\}/g)].map(
    (m) => (m[1] ? -1 : 1) * (Number(m[2]) / Number(m[3])),
  ),
  ...[...text.matchAll(/(-?\d+(?:\.\d+)?)\s*(?:\\times|\\cdot)\s*10\^\{?(-?\d+)\}?/g)].map(
    (m) => Number(m[1]) * 10 ** Number(m[2]),
  ),
  ...[...text.replace(/\{,\}|(?<=\d),(?=\d{3})/g, '').matchAll(/-?\d+(?:\.\d+)?/g)].map((m) =>
    Number(m[0]),
  ),
];

/** The solution's last lines reach the number the site marks as right. */
export function solutionReaches(solution: string, value: number): boolean {
  const end = solution.slice(-160);
  return numbers(end).some((n) => Math.abs(n - value) <= Math.max(1e-9, Math.abs(value) * 0.011));
}

const RIGHT = /(?<!לא\s)(?<!אינו\s)נכון|\btrue\b/i;
const WRONG = /לא נכון|שגוי|\bfalse\b/i;

export interface BankInput {
  ask: QuestionAsk;
  lang: Lang;
  group: string | null;
  /** In the test already, swapped away, or answered by one of the students. */
  known: Known[];
  lessons: LessonQuestion[];
  seed: string;
}

const digest = (text: string) => createHash('sha256').update(text).digest('hex');

/** The same order for the same test, and another one for the next. */
function shuffled<T>(items: T[], seed: string): T[] {
  return items
    .map((item, i) => ({ item, key: digest(`${seed}:${i}`) }))
    .sort((a, b) => a.key.localeCompare(b.key))
    .map((x) => x.item);
}

/** Whether a true or false question should be true: about half of them are. */
export const wantsTrue = (seed: string) =>
  parseInt(digest(`${seed}:truth`).slice(0, 2), 16) % 2 === 0;

/** Puts the right answer among the wrong ones, in an order that depends on `seed`. */
export function mixOptions(right: string, wrong: string[], seed: string) {
  const options = shuffled([right, ...wrong], seed);
  return { options, correct: options.indexOf(right) };
}

export const trueFalse = (isTrue: boolean, lang: Lang) => ({
  options: lang === 'he' ? ['נכון', 'לא נכון'] : ['True', 'False'],
  correct: isTrue ? 0 : 1,
});

/** Rubrics name points. When the question is worth something else here, say so. */
function rubricFor(rubric: string, was: number, now: number, lang: Lang): string {
  if (!/\d/.test(rubric) || Math.round(was) === now) return rubric;
  const total = Math.round(was * 100) / 100;
  return lang === 'he'
    ? `החלוקה כאן היא מתוך ${total} נקודות. במבחן הזה השאלה שווה ${now}, באותם יחסים.\n\n${rubric}`
    : `This list counts out of ${total} points. Here the question is worth ${now}, in the same proportions.\n\n${rubric}`;
}

function fromExam(it: ExamStyleItem, ask: QuestionAsk, lang: Lang): TestQuestion {
  const stem = it[`stem_${lang}`];
  const total = it.total_points || 20;
  const parts = it.parts.map((p, i) => ({
    label: partLabel(i, lang),
    // A one-part item repeats its question in the part.
    body: words(p[`body_${lang}`]) === words(stem) ? '' : p[`body_${lang}`],
    points: p.points,
  }));
  const scaled = scalePoints(
    parts.length > 0 ? parts : [{ label: partLabel(0, lang), body: '', points: total }],
    ask.points,
  );
  const now = scaled.reduce((s, p) => s + p.points, 0);
  return {
    id: it.id,
    topic: ask.topic,
    stem,
    parts: scaled,
    solution: it[`sample_solution_${lang}`],
    rubric: rubricFor(it[`rubric_${lang}`] ?? '', total, now, lang),
    source: 'site',
    checked: true,
    ask,
  };
}

/** "(Number only.)" is for the lesson's answer box. A test wants the steps too. */
const lessonStem = (q: LessonQuestion, lang: Lang) =>
  q[`stem_${lang}`]
    .replace(/\s*\((?:מספר בלבד|number only)[^)]*\)/i, '')
    .replace(
      /^(?:נכון או לא(?: נכון)?|נכון\/לא(?: נכון)?|true or false|true\/false|t\/f)\s*:\s*/i,
      '',
    )
    .trim();

const NAMES_AN_OPTION =
  /\b(?:[Oo]ptions?|[Cc]hoices?|[Aa]nswers?|[Dd]istractors?)\s+\(?(?:[A-F]|[1-6](?!\/))\b|(?:^|[.;:,]\s*|\band\s+)\(?[A-F]\)?\s+(?:is|says|has|gives|forgets|flips|uses|would|comes|confuses|adds|drops|ignores|omits|swaps)\b|(?:אפשרות|אפשרויות|תשובה|תשובות|מסיח|מסיחים)\s+\(?(?:[א-ו]|[A-F]|[1-6])(?![\p{L}\d./])/mu;

function fromLesson(
  q: LessonQuestion,
  ask: QuestionAsk,
  lang: Lang,
  seed: string,
): TestQuestion | null {
  const stem = lessonStem(q, lang);
  const solution = q[`explanation_${lang}`]?.trim() ?? '';
  if (!stem || DRAFT.test(solution)) return null;
  const made: TestQuestion = {
    id: q.id,
    topic: ask.topic,
    stem,
    parts: [{ label: partLabel(0, lang), body: '', points: Math.max(1, Math.round(ask.points)) }],
    solution,
    rubric: '',
    source: 'lesson',
    checked: true,
    ask,
  };
  if (q.kind === 'mcq') {
    const options = (q[`options_${lang}`] ?? []).map((o) => o.trim());
    const right = options[q.correct_index ?? -1];
    const distinct = new Set(options.map(words)).size === options.length;
    if (!right || options.length < 3 || options.length > 6 || !distinct) return null;
    if (options.some((o) => ABOUT_OTHERS.test(o) || !o)) return null;
    // The options are mixed, so "option C" would point at another one.
    if (NAMES_AN_OPTION.test(solution)) return null;
    const wrong = options.filter((o) => o !== right);
    return { ...made, ...mixOptions(right, wrong, seed + q.id) };
  }
  if (q.kind === 'true_false') {
    const isTrue = resolveCorrectBool(q.answer_payload, {});
    if (isTrue === null) return null;
    // The solution must not say the opposite of what is marked right.
    const says = { right: RIGHT.test(solution), wrong: WRONG.test(solution) };
    if (isTrue ? says.wrong && !says.right : says.right && !says.wrong) return null;
    return { ...made, ...trueFalse(isTrue, lang) };
  }
  if (!solution) return null;
  if (q.kind === 'numeric') {
    const value = Number((q.answer_payload as { value?: unknown } | null)?.value ?? NaN);
    if (!Number.isFinite(value) || !solutionReaches(solution, value)) return null;
  }
  return made;
}

const lessonKind = (q: LessonQuestion): QuestionKind | null =>
  q.kind === 'mcq'
    ? 'choice'
    : q.kind === 'true_false'
      ? 'truefalse'
      : q.kind === 'numeric'
        ? 'short'
        : q.kind === 'open'
          ? NEEDS_WORDS.test(q.stem_he + q.stem_en)
            ? 'explain'
            : 'short'
          : null;

/** Whether a question is one of these. */
export function metIn(known: Known[]) {
  const ids = new Set(known.map((k) => k.id));
  const stems = known.map((k) => words(k.stem)).filter(Boolean);
  // Answered questions are kept with their parts, or only with their start.
  return (id: string, stem: string) => {
    const text = words(stem);
    return (
      ids.has(id) || stems.some((s) => s.startsWith(text) || (s.length >= 60 && text.startsWith(s)))
    );
  };
}

/** The least a question must have to pass for a long one. */
export const LONG_PARTS = 5;

/** A ready question that is what was asked for, or null. */
export function bankQuestion(input: BankInput): TestQuestion | null {
  const { ask, lang, group, lessons, seed } = input;
  // Nothing tells whether a ready question is about "exactly this".
  if (!ask.topic || ask.focus.trim()) return null;
  const keys = [ask.topic, ask.also ?? ask.topic].map(catalogDedupeKey);
  const physics = isPhysics(ask.topic, group);
  const goal = physics ? 'bagrut_physics' : GOALS[group ?? ''];
  const school = ['3pt', '4pt', '5pt', 'hs_physics'].includes(group ?? '');
  const met = metIn(input.known);
  const order = (id: string) => digest(seed + id);

  const exam = listExamStyleItems()
    .filter((it) => {
      const several = it.parts.length >= 2;
      const text = [it.stem_he, it.stem_en, ...it.parts.flatMap((p) => [p.body_he, p.body_en])];
      return (
        goal &&
        it.goal_keys.includes(goal) &&
        it.parts.length <= 8 &&
        (hasParts(ask.kind)
          ? // Three direct parts are no Bagrut question, whatever their level.
            it.parts.length >= (ask.kind === 'long' ? LONG_PARTS : 2) &&
            (ask.level === 'exam' || mild(it.difficulty) === (ask.level === 'easy'))
          : ask.kind === 'short' && !several && smallFits(ask.level, it.difficulty, physics)) &&
        keys.every((key) => topicsOf(it).some((c) => catalogDedupeKey(c) === key)) &&
        it[`sample_solution_${lang}`]?.trim() &&
        it[`stem_${lang}`]?.trim() &&
        !ASKS_TO_DRAW.test(text.join(' ')) &&
        !(school && L_HOPITAL.test(text.join(' '))) &&
        !met(it.id, it[`stem_${lang}`])
      );
    })
    .sort(
      (a, b) =>
        // The weekly test draws on these, so students are likelier to meet them there.
        Number(a.style_tags.includes('weekly')) - Number(b.style_tags.includes('weekly')) ||
        order(a.id).localeCompare(order(b.id)),
    );
  if (exam[0]) return fromExam(exam[0], ask, lang);

  const ready = lessons
    .filter(
      (q) =>
        catalogDedupeKey(q.concept_id) === keys[0] &&
        lessonKind(q) === ask.kind &&
        // Explaining is never one step, whatever its label says.
        (ask.kind === 'explain'
          ? ask.level !== 'hard'
          : smallFits(ask.level, q.difficulty, physics)) &&
        questionFitsLevel(q.points_level_min, group, !school) &&
        standsInTest(q, school) &&
        !(school && L_HOPITAL.test(q.stem_he + q.stem_en)) &&
        !ASKS_TO_DRAW.test(q.stem_he + q.stem_en) &&
        !stemLooksVagueOrMeta(q.stem_he) &&
        !stemLooksVagueOrMeta(q.stem_en) &&
        !(lang === 'he' && stemLooksLanguageMixed(q.stem_he)) &&
        !met(q.id, lessonStem(q, lang)),
    )
    .sort((a, b) => order(a.id).localeCompare(order(b.id)))
    .flatMap((q) => fromLesson(q, ask, lang, seed) ?? []);
  // Most of the lessons' statements are true, and a test of only true ones tests nothing.
  return (
    ready.find((q) => ask.kind !== 'truefalse' || (q.correct === 0) === wantsTrue(seed)) ?? null
  );
}

/** A few of the site's own questions on a topic, for the model to see the level and style. */
export function examplesOf(
  topic: string,
  input: Pick<BankInput, 'group' | 'lang' | 'lessons'>,
): string[] {
  const key = catalogDedupeKey(topic);
  const goal = isPhysics(topic, input.group) ? 'bagrut_physics' : GOALS[input.group ?? ''];
  const full = listExamStyleItems()
    .filter(
      (it) =>
        it.parts.length >= 2 &&
        goal &&
        it.goal_keys.includes(goal) &&
        topicsOf(it).some((c) => catalogDedupeKey(c) === key),
    )
    .slice(0, 1)
    .map((it) =>
      [it[`stem_${input.lang}`], ...it.parts.map((p) => p[`body_${input.lang}`])]
        .join(' ')
        // What a written question may not ask for is no example of one.
        .split(/(?<=[.?!:])\s+/)
        .filter((sentence) => !ASKS_TO_DRAW.test(sentence))
        .join(' ')
        .slice(0, 700),
    );
  const short = input.lessons
    .filter(
      (q) =>
        catalogDedupeKey(q.concept_id) === key &&
        q.difficulty !== 'easy' &&
        ['open', 'numeric', 'mcq'].includes(q.kind) &&
        standsInTest(q, true) &&
        !stemLooksVagueOrMeta(q.stem_he),
    )
    .slice(0, full.length > 0 ? 2 : 3)
    .map((q) => lessonStem(q, input.lang).slice(0, 200));
  return [...full, ...short].filter(Boolean);
}
