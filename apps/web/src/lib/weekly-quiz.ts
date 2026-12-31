/**
 * Weekly quiz / competency gate — Neon/Vercel path (no Render dependency).
 *
 * Same methodology as `/app/quiz` custom tests: profile-attributed exam style
 * (open multi-part Bagrut / university), never recognition MCQ. Questions come
 * from the authored exam corpus and lesson bank, limited to the week's topics.
 * AI (`buildCustomQuiz`) takes 1 to 2 minutes on the free plan, so it only
 * writes questions when fewer than two authored ones fit.
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { createHash, randomUUID } from 'node:crypto';
import {
  advanceRollingPlanWindow,
  appendLearnerPersonaLine,
  fetchOpenLessonQuestions,
  getLearnerProfile,
} from './neon-db';
import { countGateAttempts, GATE_PASS_THRESHOLD } from './test-attempts';
import {
  GATE_BANK_FORMAT_VERSION,
  type GateQuestionKind,
} from './gate-bank-format';
import { listExamStyleItems } from './exam-style-corpus';
import { catalogDedupeKey } from './concept-aliases';
import { loadStudentPicture } from './student-picture-load';
import {
  learnerTrack,
  pickAuthoredQuestions,
  testHabits,
  type AuthoredPick,
} from './weekly-question-bank';
import { logger } from './logger';
import { loggableError } from './loggable-error';
import { getAcceptedAnswers, numericClose } from './answer-normalize';
import { shortAnswerMatches } from './math-equal';
import { llmCompleteJson } from '@/lib/llm-provider';
import {
  buildCustomQuiz,
  minutesPerExamQuestion,
  topicsForTest,
  type CustomQuizQuestion,
} from '@/lib/quiz-builder';
import { heldOutForLearner } from '@/lib/quiz-concept-filter';
import kg from './kg-data.json';
import type {
  QuizStartResponse,
  QuizQuestion,
  QuizSubmitResponse,
} from '@asf/schemas/learning_path';
import { canonicalConceptId, sanitizeConceptIds } from '@/lib/plan-catalog';
import { getFrontier } from '@/lib/plan-pacing';
import { conceptIdsFromWorkItems, parseWorkItemToken } from '@/lib/plan-work-items';
import { stemWithParts } from '@/lib/assessment-grading-logic';

neonConfig.fetchConnectionCache = true;

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

const ADAPT_WEAK_THRESHOLD = 0.4;
const SCHOOL_TOPIC_LEVELS = new Set(['3pt', '4pt', '5pt', 'hs_physics']);
const QUESTION_COUNT = 4;
/** With fewer authored questions than this, AI is asked for the missing ones. */
const MIN_QUESTIONS = 2;
const MCQ_LETTERS = ['A', 'B', 'C', 'D'] as const;

export interface WeeklyQuizAnswer {
  item_id: string;
  chosen: string;
  time_spent_s?: number | null;
}

interface KgConcept {
  id: string;
  name: string;
  name_he: string | null;
  subject: string;
  level: string;
  prerequisites: string[];
  points_levels?: string[];
  skill_atoms?: string[];
  bagrut_chapter?: string | null;
  level_scope?: Record<string, string>;
}
const kgById: Record<string, KgConcept> = (kg as unknown as { byId: Record<string, KgConcept> }).byId;

// ── Stored shape (with answers, never sent to client) ─────────────────────────

export interface StoredWeeklyPart {
  label: string;
  body: string;
  points?: number;
}

export interface StoredWeeklyQuestion {
  id: string;
  topic: string;
  subject: string;
  difficulty: number;
  kind: GateQuestionKind;
  stem: string;
  options: { key: string; text: string }[];
  parts?: StoredWeeklyPart[];
  total_points?: number;
  correct?: string;
  correct_answer?: string | null;
  acceptable_answers?: string[];
  any_form?: boolean;
  rubric?: string | null;
  model_answer?: string | null;
  source_question_id?: string;
  source: 'lesson_bank' | 'llm_fallback' | 'exam_corpus';
  format_version: typeof GATE_BANK_FORMAT_VERSION;
}

function difficultyToGate(d: CustomQuizQuestion['difficulty']): number {
  if (d === 'hard') return 0.9;
  if (d === 'medium') return 0.75;
  return 0.55;
}

/** Map a custom-quiz item onto the weekly gate storage shape (same exam methodology). */
export function customQuizQuestionToWeekly(
  q: CustomQuizQuestion,
  locale: 'he' | 'en',
): StoredWeeklyQuestion {
  const he = locale === 'he';
  const parts = (q.parts ?? []).map((p) => ({
    label: p.label,
    body: he ? p.body_he : p.body_en,
    points: p.points,
  }));
  return {
    id: randomUUID(),
    topic: q.concept_id,
    subject: kgById[q.concept_id]?.subject === 'physics' ? 'physics' : 'math',
    difficulty: difficultyToGate(q.difficulty),
    kind: 'open',
    stem: (he ? q.stem_he : q.stem_en).trim(),
    options: [],
    parts: parts.length > 0 ? parts : undefined,
    total_points: q.total_points,
    rubric: he ? q.rubric_he : q.rubric_en,
    model_answer: he ? q.sample_solution_he : q.sample_solution_en,
    source: 'llm_fallback',
    format_version: GATE_BANK_FORMAT_VERSION,
  };
}

/**
 * True when a cached weekly quiz matches custom-test methodology:
 * open / derivation / multi-part exam items — no recognition MCQ or true/false.
 */
export function isExamAlignedGateQuiz(
  questions: Array<{ kind?: string; parts?: unknown[] }>,
): boolean {
  if (questions.length === 0) return false;
  return questions.every((q) => {
    if (q.kind === 'mcq' || q.kind === 'true_false') return false;
    const openish = q.kind === 'open' || q.kind === 'derivation';
    const multipart = Array.isArray(q.parts) && q.parts.length >= 2;
    return openish || multipart;
  });
}

/** The same question in the same test always gets the same id (UUID-shaped). */
function questionId(quizKey: string, sourceId: string): string {
  const h = createHash('sha256').update(`${quizKey}|${sourceId}`).digest('hex');
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
}

function fromAuthored(
  pick: AuthoredPick,
  locale: 'he' | 'en',
  quizKey: string,
): StoredWeeklyQuestion {
  const he = locale === 'he';
  const { item } = pick;
  const base = {
    id: questionId(quizKey, item.id),
    topic: pick.concept_id,
    subject: kgById[pick.concept_id]?.subject === 'physics' ? 'physics' : 'math',
    kind: 'open' as const,
    stem: (he ? item.stem_he : item.stem_en).trim(),
    options: [],
    rubric: he ? item.rubric_he : item.rubric_en,
    source_question_id: item.id,
    source: pick.source,
    format_version: GATE_BANK_FORMAT_VERSION,
  };
  if (pick.source === 'lesson_bank') {
    return {
      ...base,
      difficulty: pick.item.difficulty === 'hard' ? 0.9 : 0.75,
      model_answer: he ? pick.item.explanation_he : pick.item.explanation_en,
    };
  }
  return {
    ...base,
    difficulty: pick.item.difficulty === 'very_hard' ? 0.95 : 0.88,
    parts: pick.item.parts.map((p) => ({
      label: p.label,
      body: he ? p.body_he : p.body_en,
      points: p.points,
    })),
    total_points: pick.item.total_points,
    model_answer: he ? pick.item.sample_solution_he : pick.item.sample_solution_en,
  };
}

function normalizeStored(raw: unknown): StoredWeeklyQuestion | null {
  if (!raw || typeof raw !== 'object') return null;
  const q = raw as Record<string, unknown>;
  if (typeof q.id !== 'string' || typeof q.stem !== 'string' || typeof q.topic !== 'string') {
    return null;
  }
  const kind = (typeof q.kind === 'string' ? q.kind : 'mcq') as GateQuestionKind;
  const options = Array.isArray(q.options)
    ? (q.options as { key: string; text: string }[])
    : [];
  return {
    id: q.id,
    topic: q.topic,
    subject: typeof q.subject === 'string' ? q.subject : 'math',
    difficulty: typeof q.difficulty === 'number' ? q.difficulty : 0.6,
    kind,
    stem: q.stem,
    options,
    correct: typeof q.correct === 'string' ? q.correct : undefined,
    correct_answer: typeof q.correct_answer === 'string' ? q.correct_answer : null,
    acceptable_answers: Array.isArray(q.acceptable_answers)
      ? q.acceptable_answers.filter((a): a is string => typeof a === 'string')
      : undefined,
    ...(q.any_form === true && { any_form: true }),
    rubric: typeof q.rubric === 'string' ? q.rubric : null,
    model_answer: typeof q.model_answer === 'string' ? q.model_answer : null,
    source_question_id: typeof q.source_question_id === 'string' ? q.source_question_id : undefined,
    parts: (() => {
      if (!Array.isArray(q.parts)) return undefined;
      const out: StoredWeeklyPart[] = [];
      for (const p of q.parts) {
        if (!p || typeof p !== 'object') continue;
        const part = p as Record<string, unknown>;
        if (typeof part.label !== 'string' || typeof part.body !== 'string') continue;
        out.push({
          label: part.label,
          body: part.body,
          points: typeof part.points === 'number' ? part.points : undefined,
        });
      }
      return out.length > 0 ? out : undefined;
    })(),
    total_points: typeof q.total_points === 'number' ? q.total_points : undefined,
    source:
      q.source === 'lesson_bank' || q.source === 'llm_fallback' || q.source === 'exam_corpus'
        ? q.source
        : 'llm_fallback',
    format_version: GATE_BANK_FORMAT_VERSION,
  };
}

/** Force option keys to A–D and map correct answer to a letter the client can send back. */
export function normalizeWeeklyMcqOptions(
  options: unknown[],
  correctRaw: string,
): { options: { key: string; text: string }[]; correct: string } | null {
  const texts: string[] = [];
  const origKeys: string[] = [];
  for (const opt of options.slice(0, 4)) {
    if (!opt || typeof opt !== 'object') return null;
    const o = opt as Record<string, unknown>;
    const text =
      typeof o.text === 'string'
        ? o.text
        : typeof o.label === 'string'
          ? o.label
          : null;
    if (!text?.trim()) return null;
    texts.push(text.trim());
    origKeys.push(
      typeof o.key === 'string' ? o.key.trim().toUpperCase() : String(texts.length),
    );
  }
  if (texts.length !== 4) return null;

  const normalizedOptions = MCQ_LETTERS.map((key, i) => ({
    key,
    text: texts[i]!,
  }));

  let correct = correctRaw.trim().toUpperCase();
  if (!MCQ_LETTERS.includes(correct as (typeof MCQ_LETTERS)[number])) {
    const idxByKey = origKeys.findIndex((k) => k === correct);
    if (idxByKey >= 0) {
      correct = MCQ_LETTERS[idxByKey]!;
    } else if (/^[1-4]$/.test(correctRaw.trim())) {
      correct = MCQ_LETTERS[parseInt(correctRaw.trim(), 10) - 1]!;
    } else {
      return null;
    }
  }

  return { options: normalizedOptions, correct };
}

/** The topics of this plan week, and of the weeks before it with the latest first. */
async function fetchPlanWeekTopics(
  learnerId: string,
  planId: string,
  weekNum: number,
): Promise<{ week: string[]; earlier: string[] }> {
  if (!sql) return { week: [], earlier: [] };
  try {
    const rows = (await sql`
      SELECT pw.concepts, pw.week_number
      FROM plan_weeks pw
      JOIN learning_plans lp ON lp.id = pw.plan_id
      WHERE lp.id = ${planId}::uuid
        AND lp.learner_id = ${learnerId}
        AND pw.week_number <= ${weekNum}
      ORDER BY pw.week_number DESC
    `) as Array<{ concepts: unknown; week_number: number }>;
    // Near the exam most of a week is practice entries, like `train:logarithms:12`.
    const topicsOf = (row: { concepts: unknown }) =>
      Array.isArray(row.concepts)
        ? sanitizeConceptIds(
            conceptIdsFromWorkItems(
              row.concepts.filter((c): c is string => typeof c === 'string').map(parseWorkItemToken),
            ),
          )
        : [];
    return {
      week: rows.filter((r) => r.week_number === weekNum).flatMap(topicsOf),
      earlier: rows.filter((r) => r.week_number < weekNum).flatMap(topicsOf),
    };
  } catch {
    return { week: [], earlier: [] };
  }
}

/**
 * Bank questions in this week's earlier tests, in either language, and when last
 * asked. `earlierWeeks` adds the tests of the weeks before it.
 */
async function fetchAskedQuestionIds(
  userId: string,
  planId: string,
  weekNum: number,
  rotation: number,
  earlierWeeks: boolean,
): Promise<Map<string, number>> {
  if (!sql) return new Map();
  try {
    const rows = (await sql`
      SELECT q->>'source_question_id' AS id, MAX(week_num * 1000 + rotation)::int AS last
      FROM weekly_quizzes_ai, jsonb_array_elements(questions) AS q
      WHERE user_id = ${userId}
        AND plan_id = ${planId}
        AND ((week_num = ${weekNum} AND rotation < ${rotation})
          OR (${earlierWeeks}::boolean AND week_num < ${weekNum}))
        AND q->>'source_question_id' IS NOT NULL
      GROUP BY 1
    `) as Array<{ id: string; last: number }>;
    return new Map(rows.map((r) => [r.id, r.last]));
  } catch (err) {
    logger.warn('weekly test: earlier questions could not be read', { err: loggableError(err) });
    return new Map();
  }
}

// ── Grading ──────────────────────────────────────────────────────────────────

function gradeClosedItem(q: StoredWeeklyQuestion, chosenRaw: string): boolean {
  const chosen = chosenRaw.trim();
  if (!chosen) return false;
  switch (q.kind) {
    case 'mcq':
    case 'true_false':
      return Boolean(q.correct) && chosen.toUpperCase() === q.correct!.toUpperCase();
    case 'numeric':
      return Boolean(q.correct_answer) && numericClose(chosen, q.correct_answer!);
    case 'short_answer': {
      const accepted = getAcceptedAnswers(q.acceptable_answers, q.correct_answer ?? undefined);
      return shortAnswerMatches(chosen, accepted, q);
    }
    default:
      return false;
  }
}

/**
 * LLM rubric judge for open/derivation gate items. Fail-closed: ungraded → incorrect
 * so a flaky judge cannot advance the plan.
 */
export async function gradeOpenGateItems(
  items: Array<{ id: string; stem: string; rubric?: string | null; model_answer?: string | null; response: string }>,
  locale: 'he' | 'en',
): Promise<Record<string, boolean>> {
  const result: Record<string, boolean> = {};
  if (items.length === 0) return result;

  const system = `You are a strict exam grader for Israeli high-school / university math & physics.
Grade each learner response against the rubric / model answer.
Return ONLY JSON: { "grades": [ { "id": "...", "correct": true|false, "brief": "..." } ] }
Rules:
- correct=true only if the response shows genuine understanding of the required steps/concepts.
- Partial credit does NOT count as correct for a competency gate — require a substantially complete answer.
- Empty, off-topic, or single-word guesses → correct=false.
- Language: learner may answer in Hebrew or English.`;

  const payload = items.map((it) => ({
    id: it.id,
    stem: it.stem.slice(0, 600),
    rubric: (it.rubric ?? '').slice(0, 500),
    model_answer: (it.model_answer ?? '').slice(0, 500),
    response: it.response.slice(0, 2000),
  }));

  const parsed = await llmCompleteJson<{ grades?: unknown }>({
    system,
    messages: [
      {
        role: 'user',
        content: `Locale hint: ${locale}\nGrade these ${payload.length} items:\n${JSON.stringify(payload)}`,
      },
    ],
    maxTokens: 2000,
    temperature: 0.1,
    timeoutMs: 25_000,
    modelTier: 'primary',
    jsonMode: true,
  });

  if (!parsed || !Array.isArray(parsed.json.grades)) {
    for (const it of items) result[it.id] = false;
    return result;
  }
  for (const g of parsed.json.grades) {
    if (!g || typeof g !== 'object') continue;
    const row = g as { id?: unknown; correct?: unknown };
    if (typeof row.id === 'string') result[row.id] = row.correct === true;
  }
  for (const it of items) {
    if (result[it.id] === undefined) result[it.id] = false;
  }
  return result;
}

export function scoreWeeklyQuizAnswers(
  storedQuestions: StoredWeeklyQuestion[],
  answers: WeeklyQuizAnswer[],
  openGrades: Record<string, boolean> = {},
): { score: number; per_topic: Record<string, number>; weak_concepts: string[] } {
  const answerMap = new Map(answers.map((a) => [a.item_id, a.chosen]));
  const topicCorrect: Record<string, number> = {};
  const topicTotal: Record<string, number> = {};

  for (const item of storedQuestions) {
    topicTotal[item.topic] = (topicTotal[item.topic] ?? 0) + 1;
    const chosen = answerMap.get(item.id) ?? '';
    let ok = false;
    if (item.kind === 'open' || item.kind === 'derivation') {
      ok = openGrades[item.id] === true;
    } else {
      ok = gradeClosedItem(item, chosen);
    }
    if (ok) topicCorrect[item.topic] = (topicCorrect[item.topic] ?? 0) + 1;
  }

  const per_topic: Record<string, number> = {};
  for (const [topic, total] of Object.entries(topicTotal)) {
    const correct = topicCorrect[topic] ?? 0;
    per_topic[topic] = total > 0 ? Math.round((correct / total) * 10_000) / 10_000 : 0;
  }

  const correctTotal = Object.values(topicCorrect).reduce((sum, n) => sum + n, 0);
  const score =
    storedQuestions.length > 0
      ? Math.round((correctTotal / storedQuestions.length) * 10_000) / 10_000
      : 0;
  const weak_concepts = Object.entries(per_topic)
    .filter(([, s]) => s < ADAPT_WEAK_THRESHOLD)
    .map(([topic]) => topic);

  return { score, per_topic, weak_concepts };
}

async function ensureWeeklyQuizSubmitColumns(): Promise<void> {
  if (!sql) return;
  try {
    await sql`ALTER TABLE weekly_quizzes_ai ADD COLUMN IF NOT EXISTS submitted_at TIMESTAMPTZ`;
    await sql`ALTER TABLE weekly_quizzes_ai ADD COLUMN IF NOT EXISTS score DOUBLE PRECISION`;
    await sql`ALTER TABLE weekly_quizzes_ai ADD COLUMN IF NOT EXISTS per_topic JSONB`;
  } catch {
    // Concurrent DDL — reads/writes may still work.
  }
}

/**
 * `takenAt` is set when the test is graded long after it was taken. The score
 * then counts from that time, and never replaces mastery the learner earned since.
 */
async function updateTopicMasteryFromQuiz(
  learnerId: string,
  conceptId: string,
  topicScore: number,
  takenAt: string | null = null,
): Promise<void> {
  if (!sql) return;
  await sql`
    INSERT INTO concept_mastery (learner_id, concept_id, score, data_points, last_activity, created_at)
    VALUES (${learnerId}, ${conceptId}, ${topicScore}, 1, COALESCE(${takenAt}::timestamptz, NOW()), NOW())
    ON CONFLICT (learner_id, concept_id) DO UPDATE SET
      score = EXCLUDED.score,
      last_activity = EXCLUDED.last_activity
    WHERE ${takenAt}::timestamptz IS NULL
       OR concept_mastery.last_activity IS NULL
       OR concept_mastery.last_activity <= ${takenAt}::timestamptz
  `;
}

function buildClientResponse(
  quizId: string,
  planId: string,
  weekNum: number,
  storedQuestions: StoredWeeklyQuestion[],
  weekStartStr: string,
  minutesPerQuestion = 22,
): QuizStartResponse {
  const clientQuestions: QuizQuestion[] = storedQuestions.map((q) => ({
    id: q.id,
    topic: q.topic,
    subject: q.subject,
    difficulty: q.difficulty,
    stem: q.stem,
    options: q.options ?? [],
    kind: q.kind,
    parts: q.parts,
    total_points: q.total_points,
  }));

  // Multi-part items as on /app/quiz (22 min Bagrut, 35 min university); a
  // question without parts is about half of one. Cap 90.
  const minutes = storedQuestions.reduce(
    (sum, q) => sum + ((q.parts?.length ?? 0) >= 2 ? minutesPerQuestion : minutesPerQuestion / 2),
    0,
  );
  const time_limit_s = Math.min(90, Math.max(minutesPerQuestion, minutes)) * 60;

  return {
    quiz_id: quizId,
    week_id: quizId,
    plan_id: planId,
    week_number: weekNum,
    time_limit_s,
    questions: clientQuestions,
    started_at: `${weekStartStr}T00:00:00Z`,
  };
}

// ── Main export ──────────────────────────────────────────────────────────────

/**
 * Generates (or returns cached) a weekly quiz for the given learner.
 * Same methodology as custom tests: profile-level open exam items.
 * Closed-question caches are ignored so they regenerate.
 */
export async function generateWeeklyQuizForUser(
  userId: string,
  planId: string,
  weekNum: number,
  locale: 'he' | 'en' = 'he',
): Promise<QuizStartResponse | null> {
  if (!sql) return null;

  const now = new Date();
  const dow = now.getUTCDay();
  const daysToMonday = dow === 0 ? 6 : dow - 1;
  const weekStart = new Date(now);
  weekStart.setUTCDate(weekStart.getUTCDate() - daysToMonday);
  const weekStartStr = weekStart.toISOString().slice(0, 10);

  const profile = await getLearnerProfile(userId).catch(() => null);
  const minutesPer = minutesPerExamQuestion(profile);

  try {
    await sql`
      CREATE TABLE IF NOT EXISTS weekly_quizzes_ai (
        id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
        user_id     TEXT NOT NULL,
        week_start  DATE NOT NULL,
        plan_id     TEXT,
        week_num    INT,
        locale      TEXT NOT NULL DEFAULT 'he',
        questions   JSONB NOT NULL,
        created_at  TIMESTAMPTZ DEFAULT NOW(),
        UNIQUE (user_id, week_start)
      )
    `;
    await sql`ALTER TABLE weekly_quizzes_ai ADD COLUMN IF NOT EXISTS locale TEXT NOT NULL DEFAULT 'he'`;
    await sql`ALTER TABLE weekly_quizzes_ai ADD COLUMN IF NOT EXISTS rotation INT NOT NULL DEFAULT 0`;
    await sql`ALTER TABLE weekly_quizzes_ai DROP CONSTRAINT IF EXISTS weekly_quizzes_ai_user_id_week_start_key`;
    await sql`DROP INDEX IF EXISTS weekly_quizzes_ai_user_week_plan_locale_idx`;
    await sql`
      CREATE UNIQUE INDEX IF NOT EXISTS weekly_quizzes_ai_user_week_plan_locale_rot_idx
      ON weekly_quizzes_ai (user_id, week_start, plan_id, week_num, locale, rotation)
    `;
  } catch {
    // If DDL fails (e.g. concurrent creation), fall through — the select will work.
  }

  const rotation = await countGateAttempts(userId, planId, weekNum).catch(() => 0);

  let seen: unknown = null;
  let saved: { id: string; questions: StoredWeeklyQuestion[] } | null = null;
  try {
    const cached = (await sql`
      SELECT id::text, questions
      FROM weekly_quizzes_ai
      WHERE user_id = ${userId}
        AND week_start = ${weekStartStr}::date
        AND plan_id = ${planId}
        AND week_num = ${weekNum}
        AND locale = ${locale}
        AND rotation = ${rotation}
      LIMIT 1
    `) as Array<{ id: string; questions: unknown }>;

    if (cached.length > 0 && cached[0]) {
      seen = cached[0].questions;
      const rawList = Array.isArray(cached[0].questions) ? cached[0].questions : [];
      const normalized = rawList.map(normalizeStored).filter((q): q is StoredWeeklyQuestion => q != null);
      // Ignore pre-bank easy-MCQ caches so learners are not stuck on trivial gates.
      if (normalized.length > 0 && isExamAlignedGateQuiz(normalized)) {
        saved = { id: cached[0].id, questions: normalized };
      }
    }
  } catch {
    // Cache read failed — proceed to generate.
  }
  const openSaved = () =>
    saved &&
    buildClientResponse(saved.id, planId, weekNum, saved.questions, weekStartStr, minutesPer);
  // AI used to leave tests with a single question. Those are filled below.
  const cutShort =
    saved != null &&
    saved.questions.length < QUESTION_COUNT &&
    saved.questions.every((q) => q.source === 'llm_fallback');
  if (saved && !cutShort) return openSaved();

  const { week: weekConceptIds, earlier } = await fetchPlanWeekTopics(userId, planId, weekNum);

  const track = learnerTrack(profile);
  // Plans saved earlier hold the university topic instead of the two school ones
  // it stood for.
  const schoolTopics = (ids: string[]) => [
    ...new Set(
      ids.flatMap((id) =>
        id === 'integrals_applications' && /^[45]pt$/.test(track.pointsGroup ?? '')
          ? ['areas_between_curves', 'integrals_polynomial_rational']
          : [id],
      ),
    ),
  ].filter((id) => Boolean(kgById[id]));
  // Those plans put it in a new 4-unit learner's first weeks. Don't test a
  // beginner on it.
  const without = (ids: string[], early: boolean) =>
    schoolTopics(early ? ids.filter((id) => id !== 'integrals_applications') : ids);
  const fourUnits = track.pointsGroup === '4pt';
  const weekValid = without(weekConceptIds, fourUnits && weekNum <= 2 && weekConceptIds.length > 1);
  const byProfile = topicsForTest(weekValid, profile);
  const profileSubjects = new Set(profile?.subjects ?? []);
  const bySubject = weekValid.filter((id) => {
    if (heldOutForLearner(id, profile)) return false;
    if (profileSubjects.size === 0) return true;
    return profileSubjects.has(kgById[id]!.subject);
  });
  let selectedConcepts = (byProfile.length > 0 ? byProfile : bySubject).slice(0, 8);
  const goBack = selectedConcepts.length === 0 && weekConceptIds.length > 0;
  if (goBack) {
    // An older plan can have a week with nothing from the learner's exams. Ask about
    // the weeks before it, or, if there is nothing there, where their course begins.
    const before = topicsForTest(without(earlier, fourUnits && weekNum <= 3), profile);
    const courseStart = track.goalKeys.flatMap((key) =>
      (getFrontier(key)?.core ?? []).flatMap((c) => canonicalConceptId(c.id) ?? []),
    );
    selectedConcepts = [...new Set(before.length > 0 ? before : courseStart)].slice(0, 3);
  }
  if (selectedConcepts.length === 0) return openSaved();

  const [lessonQuestions, picture, asked] = await Promise.all([
    fetchOpenLessonQuestions(selectedConcepts, track.pointsGroup).catch((err) => {
      logger.warn('weekly test: lesson questions could not be read', { err: loggableError(err) });
      return [];
    }),
    // The plan is not needed here: the week's topics are already known.
    loadStudentPicture(userId, { profile, plan: null }).catch((err) => {
      logger.warn('weekly test: student picture could not be read', { err: loggableError(err) });
      return null;
    }),
    rotation > 0 || goBack
      ? fetchAskedQuestionIds(userId, planId, weekNum, rotation, goBack)
      : new Map<string, number>(),
  ]);
  const standings = new Map(
    (picture?.concepts ?? []).map((c) => [
      catalogDedupeKey(c.conceptId),
      // One right answer is not enough to put a topic last.
      c.standing === 'strong' && c.evidence !== 'solid' ? 'unknown' : c.standing,
    ]),
  );
  const quizKey = [userId, planId, weekNum, weekStartStr, locale, rotation].join('|');
  const generated: StoredWeeklyQuestion[] = pickAuthoredQuestions({
    conceptIds: selectedConcepts,
    prerequisitesOf: (id) => kgById[id]?.prerequisites ?? [],
    isUniversityTopic: (id) =>
      !(kgById[id]?.points_levels ?? []).some((l) => SCHOOL_TOPIC_LEVELS.has(l)),
    ...track,
    examItems: listExamStyleItems(),
    lessonQuestions,
    count: QUESTION_COUNT,
    asked,
    standingOf: (id) => standings.get(catalogDedupeKey(id)) ?? 'unknown',
    habits: testHabits(picture?.howTheyLearn),
  }).map((pick) => fromAuthored(pick, locale, quizKey));

  if (saved && generated.length <= saved.questions.length) return openSaved();

  if (generated.length < MIN_QUESTIONS) {
    const envelope = await buildCustomQuiz(userId, {
      topics: selectedConcepts,
      time_limit_min: (MIN_QUESTIONS - generated.length) * minutesPer,
    });
    for (const q of envelope?.questions ?? []) {
      if (q.kind !== 'open') continue;
      const mapped = customQuizQuestionToWeekly(q, locale);
      if (mapped.stem.length >= 12) generated.push(mapped);
    }
  }
  logger.info('weekly test: written', {
    questions: generated.length,
    byAi: generated.filter((q) => q.source === 'llm_fallback').length,
    topics: selectedConcepts.length,
  });

  if (generated.length === 0) return null;

  let quizId: string = randomUUID();
  try {
    const inserted = (await sql`
      INSERT INTO weekly_quizzes_ai (user_id, week_start, plan_id, week_num, locale, rotation, questions)
      VALUES (
        ${userId},
        ${weekStartStr}::date,
        ${planId},
        ${weekNum},
        ${locale},
        ${rotation},
        ${JSON.stringify(generated)}::jsonb
      )
      ON CONFLICT (user_id, week_start, plan_id, week_num, locale, rotation) DO UPDATE
        -- Only replace what was read above. If another click saved its test in the
        -- meantime, open that one, so both tabs hold the same questions.
        SET questions = CASE
          WHEN weekly_quizzes_ai.questions = ${seen == null ? null : JSON.stringify(seen)}::jsonb
          THEN EXCLUDED.questions
          ELSE weekly_quizzes_ai.questions
        END
      RETURNING id::text, questions
    `) as Array<{ id: string; questions: unknown }>;
    if (inserted[0]?.id) {
      quizId = inserted[0].id;
      const stored = (Array.isArray(inserted[0].questions) ? inserted[0].questions : generated)
        .map(normalizeStored)
        .filter((q): q is StoredWeeklyQuestion => q != null);
      return buildClientResponse(
        quizId,
        planId,
        weekNum,
        stored.length ? stored : generated,
        weekStartStr,
        minutesPer,
      );
    }
  } catch {
    // Cache write failed — still return the freshly-generated questions.
  }

  return buildClientResponse(quizId, planId, weekNum, generated, weekStartStr, minutesPer);
}

/**
 * Grades a cached weekly quiz on Neon (no Render).
 * Feedback-first: if any open items exist, returns pending (score=null) until
 * process review completes via grade-next.
 */
export async function submitWeeklyQuizForUser(
  userId: string,
  quizId: string,
  args: {
    planId: string;
    weekNum: number;
    answers: WeeklyQuizAnswer[];
    locale?: 'he' | 'en';
  },
): Promise<QuizSubmitResponse | null> {
  if (!sql) return null;
  await ensureWeeklyQuizSubmitColumns();

  type QuizRow = {
    id: string;
    questions: unknown;
    submitted_at: string | null;
    score: number | null;
    per_topic: Record<string, number> | null;
    plan_id: string | null;
    week_num: number | null;
    locale: string | null;
  };

  let row: QuizRow | null = null;
  try {
    const rows = (await sql`
      SELECT id::text, questions, submitted_at, score, per_topic, plan_id, week_num, locale
      FROM weekly_quizzes_ai
      WHERE id = ${quizId}::uuid
        AND user_id = ${userId}
      LIMIT 1
    `) as QuizRow[];
    row = rows[0] ?? null;
  } catch {
    return null;
  }

  if (!row) return null;

  const stored = (Array.isArray(row.questions) ? row.questions : [])
    .map(normalizeStored)
    .filter((q): q is StoredWeeklyQuestion => q != null);
  if (stored.length === 0) return null;

  const locale = (args.locale ?? row.locale ?? 'he') === 'en' ? 'en' : 'he';
  const answerByItem = new Map(args.answers.map((a) => [a.item_id, a.chosen]));
  // Answers to questions this test does not have would be graded as empty.
  const known = new Set(stored.map((q) => q.id));
  if (args.answers.some((a) => !known.has(a.item_id))) {
    logger.warn('weekly test: answers are for other questions, not graded', { quizId });
    return null;
  }

  const closedScores: Record<string, number> = {};
  for (const q of stored) {
    if (q.kind === 'open' || q.kind === 'derivation') continue;
    closedScores[q.id] = gradeClosedItem(q, answerByItem.get(q.id) ?? '') ? 1 : 0;
  }

  const { createPendingAttempt } = await import('./assessment-grading');
  const view = await createPendingAttempt({
    learnerId: userId,
    kind: 'weekly_gate',
    // Ownership from quiz row only — do not trust client plan_id for gate metadata.
    planId: row.plan_id,
    weekNum: row.week_num ?? args.weekNum,
    quizId,
    locale,
    questions: stored.map((q) => ({
      id: q.id,
      topic: q.topic,
      subject: q.subject,
      stem: stemWithParts(q.stem, q.parts, locale),
      kind: q.kind,
      options: q.options,
      correct: q.correct,
      correct_answer: q.correct_answer,
      acceptable_answers: q.acceptable_answers,
      rubric: q.rubric,
      model_answer: q.model_answer,
      total_points: q.total_points ?? (q.kind === 'open' || q.kind === 'derivation' ? 20 : 5),
    })),
    answers: stored.map((q) => ({
      item_id: q.id,
      chosen: answerByItem.get(q.id) ?? '',
    })),
    closedScores,
    passThreshold: GATE_PASS_THRESHOLD,
  });

  if (!view) return null;

  try {
    await sql`
      UPDATE weekly_quizzes_ai
      SET submitted_at = NOW(),
          score = ${view.score ?? null},
          per_topic = ${JSON.stringify(view.per_topic ?? {})}::jsonb
      WHERE id = ${quizId}::uuid
        AND user_id = ${userId}
    `;
  } catch {
    // best-effort
  }

  // Closed-only complete path: mark week completed, then roll the window so the
  // next week becomes active (mark alone leaves no 'active' week).
  // Prefer stored quiz ownership only — never advance from client plan_id alone.
  let planAdapted = false;
  if (view.grading_status === 'complete' && view.passed) {
    if (row.plan_id) {
      const marked = await markWeekCompleted(
        userId,
        row.plan_id,
        row.week_num ?? args.weekNum,
      );
      if (marked) {
        const rolled = await advanceRollingPlanWindow(userId).catch(() => ({
          advanced: false,
        }));
        planAdapted = rolled.advanced;
      }
    }
    if (view.score != null) {
      const pct = Math.round(view.score * 100);
      const personaLine =
        locale === 'en'
          ? `Week ${row.week_num ?? args.weekNum} gate: scored ${pct}% (passed).`
          : `שער שבוע ${row.week_num ?? args.weekNum}: ציון ${pct}% (עבר/ה).`;
      void appendLearnerPersonaLine(
        userId,
        locale === 'en' ? 'Recent observations' : 'תצפיות אחרונות',
        personaLine,
      ).catch(() => null);
    }
  }

  return {
    quiz_id: quizId,
    score: view.score,
    per_topic: view.per_topic,
    weak_concepts: view.weak_concepts,
    plan_adapted: planAdapted,
    next_week_concepts: null,
    passed: view.passed,
    pass_threshold: GATE_PASS_THRESHOLD,
    attempt_id: view.attempt_id,
    grading_status: view.grading_status,
    item_feedback: view.item_feedback,
    item_scores: view.item_scores,
    open_pending: view.open_pending,
    open_total: view.open_total,
    graded_open: view.graded_open,
    busy: view.busy,
    message: view.message,
  };
}

async function markWeekCompleted(
  learnerId: string,
  planId: string,
  weekNum: number,
): Promise<boolean> {
  if (!sql) return false;
  try {
    // Defense-in-depth: join learning_plans so a known plan UUID cannot
    // complete another learner's active week (mirrors fetchPlanWeekTopics).
    const updated = (await sql`
      UPDATE plan_weeks pw
      SET status = 'completed'
      FROM learning_plans lp
      WHERE pw.plan_id = lp.id
        AND lp.id = ${planId}::uuid
        AND lp.learner_id = ${learnerId}
        AND pw.week_number = ${weekNum}
        AND pw.status = 'active'
      RETURNING pw.id
    `) as Array<{ id: string }>;
    return updated.length > 0;
  } catch {
    return false;
  }
}

/** Continue chunked process grading for a weekly-gate attempt. */
export async function continueWeeklyQuizGrading(
  userId: string,
  attemptId: string,
  opts?: {
    /** True for the scheduled job, which may grade long after the test was taken. */
    scheduled?: boolean;
    onItemGraded?: (status: 'pending' | 'graded' | 'failed') => void;
  },
): Promise<QuizSubmitResponse | null> {
  const { gradeNextOpenItem } = await import('./assessment-grading');
  const view = await gradeNextOpenItem(userId, attemptId, {
    onItemGraded: opts?.onItemGraded,
    onPassed: async ({ planId, weekNum, score }) => {
      if (!planId || weekNum == null) return false;
      const ok = await markWeekCompleted(userId, planId, weekNum);
      if (ok) {
        const rolled = await advanceRollingPlanWindow(userId).catch(() => ({
          advanced: false,
        }));
        const personaLine = `שער שבוע ${weekNum}: ציון ${Math.round(score * 100)}% (עבר/ה) — לאחר בדיקת תהליך.`;
        void appendLearnerPersonaLine(userId, 'תצפיות אחרונות', personaLine).catch(() => null);
        return rolled.advanced;
      }
      return false;
    },
  });
  if (!view) return null;

  let quizId = attemptId;
  let takenAt: string | null = null;
  try {
    if (sql) {
      const rows = (await sql`
        SELECT quiz_id, created_at::text AS taken_at FROM test_attempts
        WHERE id = ${attemptId}::uuid AND learner_id = ${userId}
        LIMIT 1
      `) as Array<{ quiz_id: string | null; taken_at: string }>;
      takenAt = rows[0]?.taken_at ?? null;
      if (rows[0]?.quiz_id) quizId = rows[0].quiz_id;

      if (view.grading_status === 'complete' && view.score != null && rows[0]?.quiz_id) {
        await sql`
          UPDATE weekly_quizzes_ai
          SET score = ${view.score},
              per_topic = ${JSON.stringify(view.per_topic ?? {})}::jsonb,
              submitted_at = COALESCE(submitted_at, NOW())
          WHERE id = ${rows[0].quiz_id}::uuid AND user_id = ${userId}
        `;
      }
    }
  } catch {
    // best-effort sync
  }

  // Without the time it was taken, a late score could replace newer mastery.
  const mayUpdateMastery = !opts?.scheduled || takenAt != null;
  if (view.grading_status === 'complete' && view.per_topic && mayUpdateMastery) {
    for (const [topic, topicScore] of Object.entries(view.per_topic)) {
      try {
        await updateTopicMasteryFromQuiz(
          userId,
          topic,
          topicScore,
          opts?.scheduled ? takenAt : null,
        );
      } catch {
        // ignore
      }
    }
  }

  return {
    quiz_id: quizId,
    score: view.score,
    per_topic: view.per_topic,
    weak_concepts: view.weak_concepts,
    plan_adapted: view.plan_adapted,
    next_week_concepts: null,
    passed: view.passed,
    pass_threshold: view.pass_threshold,
    attempt_id: view.attempt_id,
    grading_status: view.grading_status,
    item_feedback: view.item_feedback,
    item_scores: view.item_scores,
    open_pending: view.open_pending,
    open_total: view.open_total,
    graded_open: view.graded_open,
    busy: view.busy,
    message: view.message,
  };
}
