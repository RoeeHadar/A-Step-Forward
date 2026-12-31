/**
 * Unified Neon access layer for Vercel server actions / API routes.
 *
 * All reads + writes that the free-tier UI needs go through this module.
 * The Render backend is treated as an optional accelerator — when present
 * it can override stuff (e.g. provide real CAT diagnostic logic) but its
 * absence must not break the user flow.
 *
 * Uses @neondatabase/serverless (HTTP, no TCP pool).
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { randomUUID } from 'node:crypto';
import type { LearnerDashboard } from '@asf/schemas/curriculum';
import type { MemoryRecord } from '@asf/schemas/memory';
import { isHeldOut } from './school-scope';
import kg from './kg-data.json';
import { logger } from './logger';
import {
  localizePersonaMarkdown,
  personaNeedsDiagnosticMigration,
} from './localize-persona';
import { addPersonaLine, fitPersona } from './persona-text';
import { resolveConceptTitles } from './concept-display-names';
import {
  computePacing,
  getFrontier,
  hasFrontier,
  MASTERY_THRESHOLD,
  selectNextConcepts,
  type PaceStatus,
  type PacingResult,
} from './plan-pacing';
import { provenTopics, type ProvenTopics } from './proven-topics';
import { computeReadiness } from './readiness';
import {
  countGateAttempts,
  ensureTestAttemptsTable,
  getLatestGateWeakConcepts,
} from './test-attempts';
import { isExamForGroup } from './test-plan';
import mockExams from './mock-exams/index.json';
import {
  canonicalConceptId,
  goalKeyToPointsGroup,
  inferGoalKeyFromGoalText,
  sanitizeConceptIds,
} from './plan-catalog';
import {
  buildFastPlanConceptOrder,
  bootstrapConceptsForProfile,
  buildUnifiedPlanConceptOrder,
  chunkConceptsIntoWeeks,
  CONCEPTS_PER_ROLLING_WEEK,
  PLAN_SCHEMA_VERSION,
  resolveGoalConceptId,
  ROLLING_VISIBLE_WEEKS,
} from './plan-worklist';
import { daysUntilIso, resolveGoalDeadlineIso, toIsoDateOnly } from './goal-track';
import {
  conceptsPerWeekFromHours,
  isPlanExpired,
  planHorizon,
} from './plan-capacity';
import {
  computePlanMode,
  fractionTimeUsed,
  phaseFromFraction,
  TRAIN_DOMINANT_DAYS,
  trainTargetCount,
  type PlanStudyMode,
  type PlanTimePhase,
} from './plan-mode';
import {
  applyTrainDominantOverlay,
  buildWeekWorkItems,
  encodeWeekWorkItems,
  parseWorkItemToken,
  type PlanWorkItem,
} from './plan-work-items';
import {
  clipHorizonWeeks,
  clipMaterializedWeeks,
  filterWeekGroupsBeforeGoal,
  weekStartsAfterGoal,
} from './plan-horizon';
import { countStrongPracticeSignals } from './plan-train-signals';
import { buildPlanLiveSnapshot, type PlanLiveSnapshot } from './plan-live-snapshot';
import {
  applyWellbeingOverlay,
  canPersistWellbeingRewrite,
  evaluateWellbeingSignals,
  mergeBiasIntoProfile,
  pickPrimaryWellbeingTrigger,
  recordWellbeingPersistedRewrite,
  selectMoraleConcepts,
  wellbeingPlanBiasFromProfile,
  type WellbeingPlanBias,
  type WellbeingPlanBiasStored,
} from './wellbeing-plan-bias';
import { conceptMatchesSubjects } from './concept-scope';
import { resolveConceptAlias } from './concept-aliases';
import { questionsByTopic, resolveLessonConceptId, resolveVariantLessonId } from './lesson-concept-resolve';
import { bundledLessonId, lessonNeedsBundle } from './lesson-bundle-digest';
import { hasMeaningfulAgentHints } from './lesson-content-score';
import {
  answersMatch,
  coerceBooleanAnswer,
  coerceOptionIndex,
  getAcceptedAnswers,
  isMatchAnswerCorrect,
  numericClose,
  resolveCorrectBool,
  resolveMatchKey,
} from './answer-normalize';
import { shortAnswerMatches } from './math-equal';

neonConfig.fetchConnectionCache = true;

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
export const dbConfigured = Boolean(url);
const sql = dbConfigured ? neon(url) : null;

function requireSql() {
  if (!sql) {
    throw new Error(
      'DATABASE_URL is not set on this Vercel deployment. Add it in Project Settings → Environment Variables.',
    );
  }
  return sql;
}

/** Thrown when a Neon read helper fails (API routes should map to 503). */
export class NeonQueryFailedError extends Error {
  constructor(operation: string, cause?: unknown) {
    super(`${operation} failed`);
    this.name = 'NeonQueryFailedError';
    this.cause = cause;
  }
}

const PLAN_LOCK_BUSY = 'plan_update_in_progress';
const CONSOLIDATE_LOCK_BUSY = 'consolidation_in_progress';

type NeonSql = NonNullable<typeof sql>;

/** Key for `pg_try_advisory_xact_lock(hashtext(...))` — scoped per learner + operation. */
export function learnerAdvisoryLockKey(scope: string, learnerId: string): string {
  return `${scope}:${learnerId}`;
}

/** Detect lock contention from a rolled-back Neon transaction batch. */
export function isNeonLockContention(err: unknown, errCode: string): boolean {
  if (!(err instanceof Error)) return false;
  const msg = err.message;
  return msg.includes(errCode) || /division by zero/i.test(msg);
}

/**
 * First statement in a transaction batch: fails the whole batch if the lock is taken.
 * The division has to depend on the lock. Postgres works out a constant `1 / 0` while
 * planning, even in a CASE branch it never takes, so that form fails every time.
 */
function xactLockGuardQuery(txn: NeonSql, lockKey: string) {
  return txn`
    SELECT 1 / (CASE WHEN pg_try_advisory_xact_lock(hashtext(${lockKey})) THEN 1 ELSE 0 END) AS ok
  `;
}

/**
 * Atomically write consolidated persona + archive promoted notes.
 * Uses a transaction-level advisory lock (safe on Neon pooled HTTP connections).
 * Saves nothing when the text is no longer `readText`: a line was added while the
 * model was working, or the text could not be read in the first place.
 */
export async function persistConsolidationResult(
  learnerId: string,
  readText: string,
  personaText: string,
  archiveNoteIds: string[],
): Promise<{ ok: true } | { ok: false; reason: 'consolidation_in_progress' }> {
  const s = requireSql();
  const lockKey = learnerAdvisoryLockKey('consolidate', learnerId);
  const clamped = fitPersona(personaText);
  const queries = [
    xactLockGuardQuery(s, lockKey),
    s`
      SELECT 1 / (CASE WHEN COALESCE(learner_persona, '') = ${readText}::text THEN 1 ELSE 0 END) AS ok
      FROM learner_profiles WHERE learner_id = ${learnerId} FOR UPDATE
    `,
    s`
      UPDATE learner_profiles
      SET learner_persona = ${clamped},
          learner_persona_updated_at = NOW(),
          updated_at = NOW()
      WHERE learner_id = ${learnerId}
    `,
    ...archiveNoteIds.map(
      (id) =>
        s`UPDATE learner_agent_notes SET archived_at = NOW() WHERE id = ${id}::uuid`,
    ),
  ];
  try {
    await s.transaction(queries);
    return { ok: true };
  } catch (err) {
    if (isNeonLockContention(err, CONSOLIDATE_LOCK_BUSY)) {
      return { ok: false, reason: 'consolidation_in_progress' };
    }
    throw err;
  }
}

// ── Onboarding / learner profile ─────────────────────────────────────────────

export interface OnboardingPayload {
  goal: string;
  grade_level?: string | null;
  points_group?: string | null;
  subjects: string[];
  hours_per_week: number;
  preferred_style?: string | null;
  attention_span?: number | null;
  self_scores?: Record<string, number>;
  background_notes?: string | null;
  next_test_name?: string | null;
  next_test_date?: string | null; // ISO date
  final_goal_date?: string | null;
  mental_state?: Record<string, unknown> | null;
  personality_profile?: Record<string, unknown> | null;
  tutor_mode?: 'direct' | 'socratic' | null;
  adult_learner?: boolean;
  years_gap?: string | null;
}

export interface LearnerProfileRow {
  learner_id: string;
  goal: string;
  grade_level: string | null;
  points_group: string | null;
  subjects: string[];
  hours_per_week: number;
  preferred_style: string | null;
  attention_span: number | null;
  self_scores: Record<string, number> | null;
  background_notes: string | null;
  next_test_name: string | null;
  next_test_date: string | null;
  final_goal_date: string | null;
  mental_state: Record<string, unknown> | null;
  personality_profile: Record<string, unknown> | null;
  weak_concepts: string[] | null;
  strong_concepts: string[] | null;
  wellbeing_plan_bias: Record<string, unknown> | null;
  created_at: string;
  updated_at: string;
}

export async function upsertLearnerProfile(
  learnerId: string,
  p: OnboardingPayload,
  opts: { skipAdaptiveRefresh?: boolean } = {},
): Promise<void> {
  const s = requireSql();
  const personalityProfile = {
    ...(p.personality_profile ?? {}),
    ...(p.tutor_mode ? { tutor_mode: p.tutor_mode } : {}),
  };
  await s`
    INSERT INTO learner_profiles (
      learner_id, goal, grade_level, points_group, subjects, hours_per_week,
      preferred_style, attention_span, self_scores, background_notes,
      next_test_name, next_test_date, final_goal_date, mental_state, personality_profile,
      created_at, updated_at
    )
    VALUES (
      ${learnerId}, ${p.goal}, ${p.grade_level ?? null}, ${p.points_group ?? null},
      ${p.subjects}, ${p.hours_per_week},
      ${p.preferred_style ?? null}, ${p.attention_span ?? null},
      ${JSON.stringify(p.self_scores ?? {})}::jsonb, ${p.background_notes ?? null},
      ${p.next_test_name ?? null}, ${p.next_test_date ?? null}, ${p.final_goal_date ?? null},
      ${JSON.stringify(p.mental_state ?? {})}::jsonb,
      ${JSON.stringify(personalityProfile)}::jsonb,
      NOW(), NOW()
    )
    ON CONFLICT (learner_id) DO UPDATE SET
      goal = EXCLUDED.goal,
      grade_level = EXCLUDED.grade_level,
      points_group = EXCLUDED.points_group,
      subjects = EXCLUDED.subjects,
      hours_per_week = EXCLUDED.hours_per_week,
      preferred_style = EXCLUDED.preferred_style,
      attention_span = EXCLUDED.attention_span,
      self_scores = EXCLUDED.self_scores,
      background_notes = EXCLUDED.background_notes,
      next_test_name = EXCLUDED.next_test_name,
      next_test_date = EXCLUDED.next_test_date,
      final_goal_date = EXCLUDED.final_goal_date,
      mental_state = EXCLUDED.mental_state,
      personality_profile = EXCLUDED.personality_profile,
      updated_at = NOW()
  `;

  if (!opts.skipAdaptiveRefresh) {
    void import('./adaptive-plan-refresh').then(({ scheduleAdaptivePlanRefresh }) => {
      scheduleAdaptivePlanRefresh(learnerId, 'profile_mental_state');
    });
  }

  // Seed concept_mastery from self_scores (1-10 → 0.1-0.9)
  const entries = Object.entries(p.self_scores ?? {});
  for (const [conceptId, score] of entries) {
    const clamped = Math.max(1, Math.min(10, score));
    const mastery = 0.1 + ((clamped - 1) * 0.8) / 9;
    await s`
      INSERT INTO concept_mastery (learner_id, concept_id, score, data_points, last_activity, created_at)
      VALUES (${learnerId}, ${conceptId}, ${mastery}, 1, NOW(), NOW())
      ON CONFLICT (learner_id, concept_id) DO UPDATE SET
        score = EXCLUDED.score,
        last_activity = NOW()
    `;
  }
}

export async function getLearnerProfile(
  learnerId: string,
): Promise<LearnerProfileRow | null> {
  const s = requireSql();
  const rows = (await s`
    SELECT * FROM learner_profiles WHERE learner_id = ${learnerId} LIMIT 1
  `) as LearnerProfileRow[];
  return rows[0] ?? null;
}

export async function saveWellbeingPlanBias(
  learnerId: string,
  bias: WellbeingPlanBiasStored,
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  const personality = mergeBiasIntoProfile(profile?.personality_profile ?? null, bias);
  await s`
    UPDATE learner_profiles
    SET wellbeing_plan_bias = ${JSON.stringify(bias)}::jsonb,
        personality_profile = ${JSON.stringify(personality)}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

export {
  applyWellbeingOverlay,
  canPersistWellbeingRewrite,
  evaluateWellbeingSignals,
  mergeBiasIntoProfile,
  selectMoraleConcepts,
  wellbeingPlanBiasFromProfile,
  type WellbeingPlanBias,
  type WellbeingPlanBiasStored,
} from './wellbeing-plan-bias';
import { loggableError } from '@/lib/loggable-error';

export async function getConceptMastery(
  learnerId: string,
): Promise<Record<string, number>> {
  const s = requireSql();
  const rows = (await s`
    SELECT concept_id, score::float AS score FROM concept_mastery WHERE learner_id = ${learnerId}
  `) as Array<{ concept_id: string; score: number }>;
  const result: Record<string, number> = {};
  for (const r of rows) result[r.concept_id] = r.score;
  return result;
}

/** Baseline mastery when a learner marks a lesson as read/complete (before quiz). */
export async function markLessonComplete(learnerId: string, conceptId: string): Promise<number> {
  const { markLessonCompleteThin } = await import('./lesson-complete');
  const result = await markLessonCompleteThin(learnerId, conceptId);
  return result.new_mastery;
}

// ── Diagnostic ───────────────────────────────────────────────────────────────

export interface DiagnosticItem {
  id: string;
  topic: string;
  subject: string;
  difficulty: number;
  stem: string;
  options: { choices: string[]; correct: string };
  source_concept: string;
  /** Optional HE variants (migration 0015). Null → falls back to EN. */
  stem_he: string | null;
  options_he: { choices: string[]; correct: string } | null;
  explanation_he: string | null;
}

export interface DiagnosticQuestion {
  id: string;
  topic: string;
  subject: string;
  difficulty: number;
  stem: string;
  options: { key: string; text: string }[];
  /** Bilingual companion fields. When `stem_he`/`options_he` are present
   * the UI can render either language; the actual choice happens on the
   * client side from the persisted `asf_lang` preference. */
  stem_he: string | null;
  options_he: { key: string; text: string }[] | null;
}

export async function startDiagnosticSession(
  learnerId: string,
  subjects: string[],
  sessionResults: Record<string, unknown>,
): Promise<string> {
  const s = requireSql();
  const id = randomUUID();
  await s`
    INSERT INTO diagnostic_sessions (
      id, learner_id, status, topics, question_idx, results, created_at
    )
    VALUES (
      ${id}, ${learnerId}, 'active', ${subjects}, 0,
      ${JSON.stringify({ ...sessionResults, subjects })}::jsonb,
      NOW()
    )
  `;
  return id;
}

export async function updateDiagnosticSessionResults(
  sessionId: string,
  sessionResults: Record<string, unknown>,
): Promise<void> {
  const s = requireSql();
  await s`
    UPDATE diagnostic_sessions
    SET results = ${JSON.stringify(sessionResults)}::jsonb
    WHERE id = ${sessionId}
  `;
}

function isMissingDiagnosticColumnError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return /column .* does not exist/i.test(msg);
}

function isMissingRelationError(err: unknown, relation: string): boolean {
  const msg = err instanceof Error ? err.message : String(err);
  return new RegExp(`relation "${relation}" does not exist`, 'i').test(msg);
}

async function fetchSuggestedContentSections(
  subject: string,
): Promise<Array<{ id: string; title: string; chunk_index: number | null; page_start: number | null }>> {
  const s = requireSql();
  try {
    return (await s`
      SELECT id::text, title, chunk_index, page_start
      FROM content_sections WHERE subject = ${subject} ORDER BY chunk_index LIMIT 3
    `) as Array<{ id: string; title: string; chunk_index: number | null; page_start: number | null }>;
  } catch (err) {
    if (isMissingRelationError(err, 'content_sections')) return [];
    throw err;
  }
}

async function fetchRecommendedBagrutExams(
  subject: string,
): Promise<Array<{ display_name: string; file_url: string; year: number | null; exam_type: string | null }>> {
  const s = requireSql();
  try {
    return (await s`
      SELECT display_name, file_url, year, exam_type
      FROM bagrut_exams WHERE subject = ${subject} ORDER BY year DESC NULLS LAST LIMIT 2
    `) as Array<{ display_name: string; file_url: string; year: number | null; exam_type: string | null }>;
  } catch (err) {
    if (isMissingRelationError(err, 'bagrut_exams')) return [];
    throw err;
  }
}

export async function hasActiveLearningPlan(learnerId: string): Promise<boolean> {
  const s = requireSql();
  const rows = (await s`
    SELECT 1 AS ok
    FROM learning_plans
    WHERE learner_id = ${learnerId} AND status = 'active'
    LIMIT 1
  `) as Array<{ ok: number }>;
  return rows.length > 0;
}

// ---------------------------------------------------------------------------
// R3/R5: Plan v2 columns — idempotent DDL migration (one round-trip per cold start)
// ---------------------------------------------------------------------------

let _planV2ColumnsEnsured = false;

async function ensurePlanV2Columns(s: ReturnType<typeof requireSql>): Promise<void> {
  if (_planV2ColumnsEnsured) return;
  try {
    // overflow_concepts (R3): concept IDs that didn't fit the goal horizon.
    await s`ALTER TABLE learning_plans ADD COLUMN IF NOT EXISTS overflow_concepts jsonb`;
    _planV2ColumnsEnsured = true;
  } catch {
    // Column already exists or DB rejects idempotent DDL — non-fatal.
    _planV2ColumnsEnsured = true;
  }
}

// ---------------------------------------------------------------------------
// Memory claim columns — idempotent DDL migration (one round-trip per cold start)
// ---------------------------------------------------------------------------

let _memoryClaimColumnsEnsured = false;

/**
 * Ensures the cross-instance claim columns exist on `learner_profiles`.
 * Idempotent — runs at most once per cold start. Non-fatal on error.
 *
 * - `last_dreamed_at`          — held while a dream pass is in-flight.
 * - `consolidation_started_at` — held while a consolidation pass is in-flight.
 *
 * A conditional `UPDATE … WHERE … RETURNING` against these columns is the
 * atomic cross-instance claim — no advisory locks (they hang on Neon HTTP).
 */
export async function ensureMemoryClaimColumns(): Promise<void> {
  if (_memoryClaimColumnsEnsured) return;
  if (!sql) {
    _memoryClaimColumnsEnsured = true;
    return;
  }
  try {
    await sql`ALTER TABLE learner_profiles ADD COLUMN IF NOT EXISTS last_dreamed_at TIMESTAMPTZ`;
    await sql`ALTER TABLE learner_profiles ADD COLUMN IF NOT EXISTS consolidation_started_at TIMESTAMPTZ`;
    _memoryClaimColumnsEnsured = true;
  } catch {
    // Column already exists or DB rejects idempotent DDL — non-fatal.
    _memoryClaimColumnsEnsured = true;
  }
}

/** Lightweight plan read for onboarding — no textbook/Bagrut hydration. */
async function loadActivePlanStub(learnerId: string): Promise<LearningPlan | null> {
  const s = requireSql();
  await ensurePlanV2Columns(s);
  const planRows = (await s`
    SELECT id::text, learner_id, goal, start_date::text, end_date::text, status,
           plan_adjustment_kind, plan_last_adjusted_at::text,
           overflow_concepts
    FROM learning_plans
    WHERE learner_id = ${learnerId} AND status = 'active'
    LIMIT 1
  `) as Array<{
    id: string;
    learner_id: string;
    goal: string;
    start_date: string;
    end_date: string | null;
    status: string;
    plan_adjustment_kind: string | null;
    plan_last_adjusted_at: string | null;
    overflow_concepts: string[] | null;
  }>;
  const plan = planRows[0];
  if (!plan) return null;

  const weekRows = (await s`
    SELECT id::text, week_number, concepts, quiz_due_at, status
    FROM plan_weeks
    WHERE plan_id = ${plan.id}::uuid
    ORDER BY week_number
  `) as Array<{
    id: string;
    week_number: number;
    concepts: string[];
    quiz_due_at: string | null;
    status: string;
  }>;

  const profile = await getLearnerProfile(learnerId);
  const mastery = await getConceptMastery(learnerId);
  const subjects = profile?.subjects ?? [];

  // R5: Compute needs_replan at load time — never store it.
  const needs_replan = isPlanExpired(plan.end_date);

  return {
    ...plan,
    plan_adjustment_kind: plan.plan_adjustment_kind as LearningPlan['plan_adjustment_kind'],
    plan_last_adjusted_at: plan.plan_last_adjusted_at,
    overflow_concepts: plan.overflow_concepts ?? null,
    needs_replan,
    weeks: weekRows.map((w) => ({
      id: w.id,
      plan_id: plan.id,
      week_number: w.week_number,
      concepts: w.concepts.map((token) =>
        litePlanConceptFromToken(token, subjects, mastery, profile?.points_group),
      ),
      quiz_due_at: w.quiz_due_at,
      status: w.status,
    })),
  };
}

async function activePlanCreatedAt(learnerId: string): Promise<Date | null> {
  const s = requireSql();
  const rows = (await s`
    SELECT created_at
    FROM learning_plans
    WHERE learner_id = ${learnerId} AND status = 'active'
    ORDER BY created_at DESC
    LIMIT 1
  `) as Array<{ created_at: Date | string }>;
  const raw = rows[0]?.created_at;
  if (!raw) return null;
  return raw instanceof Date ? raw : new Date(raw);
}

/** Guard against adaptive refresh clobbering a plan created during onboarding. */
export async function isFreshOnboardingPlan(
  learnerId: string,
  maxAgeMs = 15 * 60 * 1000,
): Promise<boolean> {
  const createdAt = await activePlanCreatedAt(learnerId);
  if (!createdAt) return false;
  return Date.now() - createdAt.getTime() < maxAgeMs;
}

export function isTemplateDiagnosticStem(stem: string): boolean {
  return (
    /Which statement best describes|A statement that does not apply to|generic unrelated fact|עובדה כללית ולא קשורה|משפט שלא מתאים ל-|איזה משפט מתאר|\[Difficulty \d+\/10\]/i.test(
      stem,
    )
  );
}

function filterDiagnosticPool(rows: DiagnosticItem[], limit: number): DiagnosticItem[] {
  const quality = rows.filter((r) => !isTemplateDiagnosticStem(r.stem));
  const pool = quality.length >= Math.min(limit, 3) ? quality : rows;
  return pool.slice(0, limit);
}

export async function ensureDiagnosticItemRow(item: DiagnosticItem): Promise<void> {
  const s = requireSql();
  const bloom =
    item.difficulty <= 3
      ? 'remember'
      : item.difficulty <= 5
        ? 'understand'
        : item.difficulty <= 7
          ? 'apply'
          : 'analyze';
  try {
    await s`
      INSERT INTO diagnostic_items (
        id, topic, subject, difficulty, bloom_level, stem, options,
        explanation, source_concept, stem_he, options_he, explanation_he
      )
      VALUES (
        ${item.id}::uuid, ${item.topic}, ${item.subject}, ${item.difficulty},
        ${bloom}, ${item.stem}, ${JSON.stringify(item.options)}::jsonb,
        NULL, ${item.source_concept},
        ${item.stem_he}, ${item.options_he ? JSON.stringify(item.options_he) : null}::jsonb,
        ${item.explanation_he}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  } catch (err) {
    if (!isMissingDiagnosticColumnError(err)) throw err;
    await s`
      INSERT INTO diagnostic_items (
        id, topic, subject, difficulty, bloom_level, stem, options,
        explanation, source_concept
      )
      VALUES (
        ${item.id}::uuid, ${item.topic}, ${item.subject}, ${item.difficulty},
        ${bloom}, ${item.stem}, ${JSON.stringify(item.options)}::jsonb,
        NULL, ${item.source_concept}
      )
      ON CONFLICT (id) DO NOTHING
    `;
  }
}

export async function getDiagnosticItemById(itemId: string): Promise<DiagnosticItem | null> {
  const s = requireSql();
  try {
    const rows = (await s`
      SELECT id::text, topic, subject, difficulty::float AS difficulty,
             stem, options, source_concept,
             stem_he, options_he, explanation_he
      FROM diagnostic_items
      WHERE id = ${itemId}::uuid
      LIMIT 1
    `) as DiagnosticItem[];
    return rows[0] ?? null;
  } catch (err) {
    if (!isMissingDiagnosticColumnError(err)) throw err;
    const rows = (await s`
      SELECT id::text, topic, subject, difficulty::float AS difficulty,
             stem, options, source_concept
      FROM diagnostic_items
      WHERE id = ${itemId}::uuid
      LIMIT 1
    `) as Array<Omit<DiagnosticItem, 'stem_he' | 'options_he' | 'explanation_he'>>;
    const row = rows[0];
    if (!row) return null;
    return { ...row, stem_he: null, options_he: null, explanation_he: null };
  }
}

/** Pick one syllabus-scoped MCQ for a concept at ~target difficulty (profile-driven diagnostic). */
export async function fetchDiagnosticItemForConcept(
  conceptId: string,
  profile: LearnerProfileRow,
  excludeItemIds: string[],
  targetDifficulty: number,
  slotKind: 'basic' | 'medium' | 'hard' | 'verbal' | 'edge' = 'medium',
  excludeStemKeys: string[] = [],
): Promise<DiagnosticItem | null> {
  const { allowedLevelsForProfile, conceptAllowedForProfile } = await import(
    './quiz-concept-filter'
  );
  const { stemAllowedForProfile, stemMatchesSlotKind } = await import('./diagnostic-stem-filter');
  const { resolveConceptAliasCanonical } = await import('./concept-aliases');
  const { stemAlreadyAsked } = await import('./diagnostic-stem-dedupe');

  const topicId =
    canonicalConceptId(conceptId) === conceptId
      ? conceptId
      : resolveConceptAliasCanonical(conceptId);
  if (!conceptAllowedForProfile(topicId, profile)) return null;

  const s = requireSql();
  const subjects = (profile.subjects ?? []).filter((x) => x === 'math' || x === 'physics');
  const subjectFilter = subjects.length > 0 ? subjects : ['math'];
  const allowed = allowedLevelsForProfile(profile.points_group, profile.subjects);
  const exclude = excludeItemIds.length > 0 ? excludeItemIds : ['00000000-0000-0000-0000-000000000000'];
  const target = Math.max(1, Math.min(10, targetDifficulty));

  const pickFromRows = (rows: DiagnosticItem[]): DiagnosticItem | null => {
    const filtered = rows.filter(
      (row) =>
        !isTemplateDiagnosticStem(row.stem) &&
        !stemAlreadyAsked(row.stem, excludeStemKeys) &&
        stemAllowedForProfile(row.stem, profile) &&
        stemMatchesSlotKind(row.stem, slotKind),
    );
    const pool =
      filtered.length > 0
        ? filtered
        : rows.filter(
            (row) =>
              !isTemplateDiagnosticStem(row.stem) &&
              !stemAlreadyAsked(row.stem, excludeStemKeys) &&
              stemAllowedForProfile(row.stem, profile),
          );
    const row = pool[0];
    if (!row || isTemplateDiagnosticStem(row.stem)) return null;
    return row;
  };

  const runQuery = async (strictLevels: boolean, candidateLimit: number) => {
    if (strictLevels && allowed.size > 0) {
      const levels = [...allowed];
      return (await s`
        SELECT id::text, topic, subject, difficulty::float AS difficulty,
               stem, options, source_concept,
               stem_he, options_he, explanation_he
        FROM diagnostic_items
        WHERE topic = ${topicId}
          AND subject = ANY(${subjectFilter})
          AND id <> ALL(${exclude}::uuid[])
          AND NOT (stem LIKE 'Which statement best describes%')
          AND points_levels IS NOT NULL
          AND points_levels && ${levels}::text[]
        ORDER BY ABS(difficulty - ${target}), random()
        LIMIT ${candidateLimit}
      `) as DiagnosticItem[];
    }
    return (await s`
      SELECT id::text, topic, subject, difficulty::float AS difficulty,
             stem, options, source_concept,
             stem_he, options_he, explanation_he
      FROM diagnostic_items
      WHERE topic = ${topicId}
        AND subject = ANY(${subjectFilter})
        AND id <> ALL(${exclude}::uuid[])
        AND NOT (stem LIKE 'Which statement best describes%')
      ORDER BY ABS(difficulty - ${target}), random()
      LIMIT ${candidateLimit}
    `) as DiagnosticItem[];
  };

  try {
    let rows = await runQuery(true, 16);
    if (rows.length === 0 && allowed.size > 0) {
      rows = await runQuery(false, 16);
    }
    const picked = pickFromRows(rows);
    if (picked) return picked;

    if (slotKind === 'verbal' || slotKind === 'edge') {
      rows = await runQuery(false, 24);
      const relaxed = rows.find(
        (row) =>
          stemAllowedForProfile(row.stem, profile) &&
          !isTemplateDiagnosticStem(row.stem) &&
          !stemAlreadyAsked(row.stem, excludeStemKeys),
      );
      if (relaxed) return relaxed;
    }

    const { pickDiagnosticItemFromLessonBank } = await import('./diagnostic-lesson-bank');
    const fromBank = pickDiagnosticItemFromLessonBank(
      topicId,
      profile,
      excludeItemIds,
      target,
      slotKind,
      excludeStemKeys,
    );
    if (fromBank) return fromBank;

    return null;
  } catch (err) {
    if (!isMissingDiagnosticColumnError(err)) throw err;
    const rows = (await s`
      SELECT id::text, topic, subject, difficulty::float AS difficulty,
             stem, options, source_concept
      FROM diagnostic_items
      WHERE topic = ${topicId}
        AND subject = ANY(${subjectFilter})
        AND id <> ALL(${exclude}::uuid[])
      ORDER BY ABS(difficulty - ${target}), random()
      LIMIT 16
    `) as Array<Omit<DiagnosticItem, 'stem_he' | 'options_he' | 'explanation_he'>>;
    const mapped = rows.map((row) => ({
      ...row,
      stem_he: null,
      options_he: null,
      explanation_he: null,
    }));
    const picked = pickFromRows(mapped);
    if (picked) return picked;

    const { pickDiagnosticItemFromLessonBank } = await import('./diagnostic-lesson-bank');
    return pickDiagnosticItemFromLessonBank(
      topicId,
      profile,
      excludeItemIds,
      target,
      slotKind,
      excludeStemKeys,
    );
  }
}

async function fetchDiagnosticItemsLegacy(
  subjects: string[],
  limit: number,
): Promise<DiagnosticItem[]> {
  const s = requireSql();
  const rows = (await s`
    SELECT id::text, topic, subject, difficulty::float AS difficulty,
           stem, options, source_concept
    FROM diagnostic_items
    WHERE subject = ANY(${subjects})
    ORDER BY random()
    LIMIT ${Math.max(limit * 6, 24)}
  `) as Array<Omit<DiagnosticItem, 'stem_he' | 'options_he' | 'explanation_he'>>;

  return rows.map((row) => ({
    ...row,
    stem_he: null,
    options_he: null,
    explanation_he: null,
  }));
}

/**
 * Fetch diagnostic items filtered by subjects and optionally by points_level.
 * When `pointsLevel` is provided (e.g. '3pt', '4pt', '5pt'), we prefer items
 * whose `points_levels` column includes that level. Items without a
 * points_levels column value are included as fallback (NULL means all levels).
 *
 * Falls back to a legacy SELECT when production Neon has not yet applied
 * migrations 0015 (stem_he) / 0016 (points_levels).
 */
export async function fetchDiagnosticItems(
  subjects: string[],
  limit: number,
  pointsLevel?: string | null,
): Promise<DiagnosticItem[]> {
  const s = requireSql();
  const levelFilter = pointsLevel ?? null;

  try {
    const rows = (await s`
      SELECT id::text, topic, subject, difficulty::float AS difficulty,
             stem, options, source_concept,
             stem_he, options_he, explanation_he
      FROM diagnostic_items
      WHERE subject = ANY(${subjects})
        AND (
          ${levelFilter}::text IS NULL
          OR points_levels IS NULL
          OR ${levelFilter}::text = ANY(points_levels)
        )
      ORDER BY
        CASE WHEN ${levelFilter}::text IS NOT NULL AND ${levelFilter}::text = ANY(COALESCE(points_levels, ARRAY[]::text[]))
             THEN 0 ELSE 1 END,
        random()
      LIMIT ${Math.max(limit * 6, 24)}
    `) as DiagnosticItem[];

    return filterDiagnosticPool(rows, limit);
  } catch (err) {
    if (!isMissingDiagnosticColumnError(err)) throw err;
    console.warn(
      '[fetchDiagnosticItems] legacy schema detected — retrying without stem_he/points_levels columns',
    );
    const rows = await fetchDiagnosticItemsLegacy(subjects, limit);
    return filterDiagnosticPool(rows, limit);
  }
}

export async function fetchDiagnosticItemsWithFallback(
  subjects: string[],
  limit: number,
  pointsLevel?: string | null,
): Promise<DiagnosticItem[]> {
  let items = await fetchDiagnosticItems(subjects, limit, pointsLevel);
  if (items.length > 0) return items;

  if (pointsLevel) {
    items = await fetchDiagnosticItems(subjects, limit, null);
    if (items.length > 0) return items;
  }

  if (subjects.length === 1 && subjects[0] === 'physics') {
    items = await fetchDiagnosticItems(['math', 'physics'], limit, null);
    if (items.length > 0) return items;
  }

  if (subjects.length === 1 && subjects[0] === 'math') {
    items = await fetchDiagnosticItems(['math', 'physics'], limit, null);
  }

  return items;
}

export function itemToQuestion(item: DiagnosticItem): DiagnosticQuestion {
  const keys = ['A', 'B', 'C', 'D'];
  const toOptions = (opts: { choices: string[] } | null | undefined) =>
    (opts?.choices ?? []).slice(0, 4).map((text, i) => ({
      key: keys[i] ?? String(i),
      text,
    }));
  return {
    id: item.id,
    topic: item.topic,
    subject: item.subject,
    difficulty: item.difficulty,
    stem: item.stem,
    options: toOptions(item.options),
    // HE variants are returned to the client as soon as they exist in the
    // DB. UI picks which language to render based on `useLanguagePreference`.
    stem_he: item.stem_he,
    options_he: item.options_he ? toOptions(item.options_he) : null,
  };
}

export async function getDiagnosticSession(
  sessionId: string,
): Promise<{
  id: string;
  learner_id: string;
  status: string;
  topics: string[];
  question_idx: number;
  results: Record<string, unknown> | null;
} | null> {
  const s = requireSql();
  const rows = (await s`
    SELECT id::text, learner_id, status, topics, question_idx, results
    FROM diagnostic_sessions WHERE id = ${sessionId} LIMIT 1
  `) as Array<{
    id: string;
    learner_id: string;
    status: string;
    topics: string[];
    question_idx: number;
    results: Record<string, unknown> | null;
  }>;
  return rows[0] ?? null;
}

export async function findActiveDiagnosticSession(
  learnerId: string,
): Promise<{
  id: string;
  question_idx: number;
  results: Record<string, unknown> | null;
} | null> {
  const s = requireSql();
  const rows = (await s`
    SELECT id::text, question_idx, results
    FROM diagnostic_sessions
    WHERE learner_id = ${learnerId} AND status = 'active'
    ORDER BY created_at DESC
    LIMIT 1
  `) as Array<{
    id: string;
    question_idx: number;
    results: Record<string, unknown> | null;
  }>;
  return rows[0] ?? null;
}

export async function abandonActiveDiagnosticSessions(learnerId: string): Promise<void> {
  const s = requireSql();
  await s`
    UPDATE diagnostic_sessions
    SET status = 'abandoned', completed_at = NOW()
    WHERE learner_id = ${learnerId} AND status = 'active'
  `;
}

export async function recordDiagnosticAnswer(
  sessionId: string,
  itemId: string,
  chosen: string,
  correct: boolean,
  topic: string,
  learnerId: string,
): Promise<void> {
  const s = requireSql();
  await s`
    INSERT INTO quiz_responses (id, quiz_id, quiz_type, item_id, chosen, correct, created_at)
    VALUES (
      gen_random_uuid(), ${sessionId}::uuid, 'diagnostic', ${itemId}::uuid,
      ${chosen}, ${correct}, NOW()
    )
  `;

  // Update running mastery for this topic
  const newScore = correct ? 0.7 : 0.3;
  await s`
    INSERT INTO concept_mastery (learner_id, concept_id, score, data_points, last_activity, created_at)
    VALUES (${learnerId}, ${topic}, ${newScore}, 1, NOW(), NOW())
    ON CONFLICT (learner_id, concept_id) DO UPDATE SET
      score = (concept_mastery.score * concept_mastery.data_points + ${newScore}) /
              (concept_mastery.data_points + 1),
      data_points = concept_mastery.data_points + 1,
      last_activity = NOW()
  `;
}

export async function bumpDiagnosticIdx(sessionId: string): Promise<number> {
  const s = requireSql();
  const rows = (await s`
    UPDATE diagnostic_sessions SET question_idx = question_idx + 1 WHERE id = ${sessionId}
    RETURNING question_idx
  `) as Array<{ question_idx: number }>;
  return rows[0]?.question_idx ?? 0;
}

export async function completeDiagnostic(
  sessionId: string,
  learnerId: string,
  sessionResults?: Record<string, unknown>,
): Promise<Record<string, number>> {
  const s = requireSql();
  const mastery = await getConceptMastery(learnerId);
  const resultsPayload = {
    ...(sessionResults ?? {}),
    mastery_by_topic: mastery,
  };
  await s`
    UPDATE diagnostic_sessions
    SET status = 'completed',
        completed_at = NOW(),
        results = ${JSON.stringify(resultsPayload)}::jsonb
    WHERE id = ${sessionId}
  `;

  void import('./adaptive-plan-refresh').then(({ scheduleAdaptivePlanRefresh }) => {
    scheduleAdaptivePlanRefresh(learnerId, 'mastery_update');
  });

  return mastery;
}

/** Persist diagnostic summary + weak/strong lists for agents and plan generation. */
export async function persistDiagnosticSummary(
  learnerId: string,
  summary: import('./diagnostic-plan').DiagnosticSummary,
): Promise<void> {
  const s = requireSql();
  const rows = (await s`
    SELECT mental_state FROM learner_profiles WHERE learner_id = ${learnerId} LIMIT 1
  `) as Array<{ mental_state: Record<string, unknown> | null }>;
  const prior = rows[0]?.mental_state ?? {};
  const mental_state = {
    ...prior,
    diagnostic_summary: summary,
    diagnostic_completed_at: summary.completed_at,
  };

  await s`
    UPDATE learner_profiles
    SET mental_state = ${JSON.stringify(mental_state)}::jsonb,
        weak_concepts = ${summary.weak_concepts},
        strong_concepts = ${summary.strong_concepts},
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;

  // Hebrew-default product: persist the HE brief into the learner-facing persona.
  // English brief stays in mental_state.diagnostic_summary for agents / EN UI.
  const personaLine =
    `${summary.agent_brief_he.slice(0, 600)} ` +
    `(חלש: ${summary.weak_concepts.slice(0, 4).join(', ') || 'אין'}; ` +
    `חזק: ${summary.strong_concepts.slice(0, 3).join(', ') || 'אין'})`;
  await appendLearnerPersonaLine(learnerId, 'כיול אבחון', personaLine);
}

// ── Plan generation ──────────────────────────────────────────────────────────

interface KgConcept {
  id: string;
  name: string;
  name_he: string | null;
  subject: string;
  level: string;
  prerequisites: string[];
}
const kgById: Record<string, KgConcept> = (kg as { byId: Record<string, KgConcept> }).byId;

const PHYSICS_HINTS = new Set([
  'kinematics', 'dynamics', 'electricity', 'magnetism', 'waves', 'optics',
  'nuclear', 'momentum', 'energy', 'newton', 'rotation',
]);

function inferSubject(conceptId: string, subjects: string[]): string {
  if (!subjects.length) return 'math';
  if (subjects.length === 1) return subjects[0]!;
  const lower = conceptId.toLowerCase();
  for (const h of PHYSICS_HINTS) {
    if (lower.includes(h)) return subjects.includes('physics') ? 'physics' : subjects[0]!;
  }
  return subjects.includes('math') ? 'math' : subjects[0]!;
}

export interface PlanWeek {
  id: string;
  plan_id: string;
  week_number: number;
  concepts: PlanConcept[];
  quiz_due_at: string | null;
  status: string;
}

export interface PlanConcept {
  concept_id: string;
  name: string;
  /** Hebrew companion to `name` (from `kg-data.json`). UI prefers this when
   *  the learner's language preference is `he`. */
  name_he: string | null;
  subject: string;
  mastery: number | null;
  suggested_sections: Array<{ id: string; title: string; chunk_index: number | null; page_start: number | null }>;
  recommended_bagrut: Array<{ display_name: string; file_url: string; year: number | null; exam_type: string | null }>;
  /** Plan-train alignment work-item kind decoded from the persisted token. Absent → 'lesson'. */
  kind?: 'lesson' | 'train' | 'rest';
  /** For `kind: 'train'` — target closed-practice-item count for this session. */
  target_count?: number | null;
}

/**
 * Read-only goal-pacing overlay attached to the current plan (ADR-0009).
 * Computed from the derived goal-frontier manifest + concept mastery + deadline;
 * it frames the persisted plan against the goal (readiness, time-to-goal, pace),
 * without changing which concepts were selected. Null when the goal has no
 * frontier (e.g. free-text / adult goals) — the UI then hides the overlay.
 */
export interface PlanPacing {
  goal_key: string;
  status: PaceStatus;
  /** mastered_in_frontier / frontier_size, 0..1. */
  goal_readiness: number;
  weeks_left: number;
  remaining_scope: number;
  frontier_size: number;
  required_velocity: number;
  capacity: number;
  // Humble readiness overlay (ADR-0010 Stream E). Optional/back-compat: absent when
  // the goal has no frontier. `readiness` is the concave, mock-gated, sub-1.0 number
  // the UI (and plan-train alignment) should read instead of raw `goal_readiness`.
  readiness?: number;
  critical_coverage?: number;
  exam_ready?: boolean;
  mock_passed?: boolean;
  readiness_band?: 'foundational' | 'building' | 'approaching' | 'exam_ready';
  readiness_phase?: 'building' | 'final_phase' | 'day_before';
  days_to_exam?: number | null;
  readiness_message_key?: string;
}

export interface LearningPlan {
  id: string;
  learner_id: string;
  goal: string;
  start_date: string;
  end_date: string | null;
  status: string;
  weeks: PlanWeek[];
  plan_adjustment_kind?:
    | 'wellbeing'
    | 'learner_template'
    | 'mastery'
    | 'exam_window'
    | 'horizon_repair'
    | 'train_adapt'
    | null;
  plan_last_adjusted_at?: string | null;
  /** Goal-pacing overlay (ADR-0009). Present when the goal has a frontier. */
  pacing?: PlanPacing | null;
  /**
   * R3: Concept IDs that were scored and ordered by the BFS engine but
   * didn't fit within horizon × capacity. Stored as JSON in learning_plans.
   * UI (R4) renders a bilingual overflow notice when this is non-empty.
   */
  overflow_concepts?: string[] | null;
  /**
   * R5: Computed at load time (today > end_date). When true,
   * advanceRollingPlanWindow refuses to advance and the dashboard shows
   * a bilingual re-plan CTA routing to /plan-setup.
   */
  needs_replan?: boolean;
}

export interface GeneratePlanOptions {
  goalOverride?: string;
  priorityConcepts?: string[];
  prependConcepts?: string[];
  excludeConcepts?: string[];
  numWeeksOverride?: number;
  /** When true, plan only includes prepend + priority concepts (exam cram), not weak-mastery mix. */
  focusConceptsOnly?: boolean;
  planChangeReason?: string;
  /** Skip BFS plan builder — use in-memory worklist only (onboarding / diagnostic). */
  fastPath?: boolean;
  /**
   * Materialize only ROLLING_VISIBLE_WEEKS (default on fastPath / first plan).
   * Full multi-week calendars are built incrementally via advanceRollingPlanWindow.
   */
  rollingWindow?: boolean;
}

type SubjectContentCache = {
  sections: Map<string, Awaited<ReturnType<typeof fetchSuggestedContentSections>>>;
  bagrut: Map<string, Awaited<ReturnType<typeof fetchRecommendedBagrutExams>>>;
};

function emptySubjectContentCache(): SubjectContentCache {
  return { sections: new Map(), bagrut: new Map() };
}

async function cachedSuggestedSections(
  cache: SubjectContentCache,
  subject: string,
): Promise<Awaited<ReturnType<typeof fetchSuggestedContentSections>>> {
  const hit = cache.sections.get(subject);
  if (hit) return hit;
  const rows = await fetchSuggestedContentSections(subject);
  cache.sections.set(subject, rows);
  return rows;
}

async function cachedBagrutExams(
  cache: SubjectContentCache,
  subject: string,
): Promise<Awaited<ReturnType<typeof fetchRecommendedBagrutExams>>> {
  const hit = cache.bagrut.get(subject);
  if (hit) return hit;
  const rows = await fetchRecommendedBagrutExams(subject);
  cache.bagrut.set(subject, rows);
  return rows;
}

function litePlanConcept(
  cid: string,
  learnerSubjects: string[],
  mastery: Record<string, number>,
  pointsGroup?: string | null,
): PlanConcept {
  const kgInfo = kgById[cid];
  const subject = kgInfo?.subject ?? inferSubject(cid, learnerSubjects);
  const titles = resolveConceptTitles(cid, null, pointsGroup);
  return {
    concept_id: cid,
    name: titles.title_en,
    name_he: titles.title_he,
    subject,
    mastery: mastery[cid] ?? null,
    suggested_sections: [],
    recommended_bagrut: [],
  };
}

async function hydratePlanConcept(
  cid: string,
  learnerSubjects: string[],
  mastery: Record<string, number>,
  cache: SubjectContentCache,
  pointsGroup?: string | null,
): Promise<PlanConcept> {
  const kgInfo = kgById[cid];
  const subject = kgInfo?.subject ?? inferSubject(cid, learnerSubjects);
  const [sections, bagrut] = await Promise.all([
    cachedSuggestedSections(cache, subject),
    cachedBagrutExams(cache, subject),
  ]);
  const titles = resolveConceptTitles(cid, null, pointsGroup);
  return {
    concept_id: cid,
    name: titles.title_en,
    name_he: titles.title_he,
    subject,
    mastery: mastery[cid] ?? null,
    suggested_sections: sections,
    recommended_bagrut: bagrut,
  };
}

/** Sentinel PlanConcept rendered for a `rest` work-item token — no concept behind it. */
function restPlanConcept(): PlanConcept {
  return {
    concept_id: 'rest',
    name: 'Rest day',
    name_he: 'יום מנוחה',
    subject: 'general',
    mastery: null,
    suggested_sections: [],
    recommended_bagrut: [],
    kind: 'rest',
    target_count: null,
  };
}

/** Extract the `goal_key` set during onboarding from a profile row's personality JSON. */
function goalKeyFromProfileRow(profile: LearnerProfileRow | null | undefined): string | null {
  const key = (profile?.personality_profile as { goal_key?: unknown } | null)?.goal_key;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

/** Token-aware `litePlanConcept` — decodes `lesson`/`train:<id>:<n>`/`rest` tokens (plan-train alignment). */
function litePlanConceptFromToken(
  token: string,
  learnerSubjects: string[],
  mastery: Record<string, number>,
  pointsGroup?: string | null,
): PlanConcept {
  const item = parseWorkItemToken(token);
  if (item.kind === 'rest' || !item.concept_id) return restPlanConcept();
  const base = litePlanConcept(item.concept_id, learnerSubjects, mastery, pointsGroup);
  return { ...base, kind: item.kind, target_count: item.target_count ?? null };
}

/** Token-aware `hydratePlanConcept` — decodes `lesson`/`train:<id>:<n>`/`rest` tokens (plan-train alignment). */
async function hydratePlanConceptFromToken(
  token: string,
  learnerSubjects: string[],
  mastery: Record<string, number>,
  cache: SubjectContentCache,
  pointsGroup?: string | null,
): Promise<PlanConcept> {
  const item = parseWorkItemToken(token);
  if (item.kind === 'rest' || !item.concept_id) return restPlanConcept();
  const base = await hydratePlanConcept(item.concept_id, learnerSubjects, mastery, cache, pointsGroup);
  return { ...base, kind: item.kind, target_count: item.target_count ?? null };
}

/**
 * A goal date that has passed counts as no date, as in planHorizon. Otherwise every week
 * is "after the goal": a new plan would be empty, and a running one would get no next week.
 */
function withoutPassedGoalDate(profile: LearnerProfileRow): LearnerProfileRow {
  const daysLeft = daysUntilIso(
    resolveGoalDeadlineIso(profile.next_test_date, profile.final_goal_date),
  );
  if (daysLeft == null || daysLeft >= 0) return profile;
  return { ...profile, next_test_date: null, final_goal_date: null };
}

export async function generateLearningPlan(
  learnerId: string,
  options: GeneratePlanOptions = {},
): Promise<LearningPlan> {
  const storedProfile = await getLearnerProfile(learnerId);
  if (!storedProfile) {
    throw new Error('Complete onboarding before generating a learning plan');
  }
  const profile = withoutPassedGoalDate(storedProfile);

  const mastery = await getConceptMastery(learnerId);

  const excludeConcepts = sanitizeConceptIds(options.excludeConcepts);
  const prependConcepts = sanitizeConceptIds(options.prependConcepts);
  const diagnosticFocus = sanitizeConceptIds([
    ...(profile.weak_concepts ?? []),
    ...(
      (profile.mental_state as { diagnostic_summary?: { plan_focus_concepts?: string[] } } | null)
        ?.diagnostic_summary?.plan_focus_concepts ?? []
    ),
  ]);
  const priorityConcepts = sanitizeConceptIds([
    ...(options.priorityConcepts ?? []),
    ...diagnosticFocus,
  ]);

  const goalConceptId = resolveGoalConceptId(profile, mastery, {
    priorityConcepts,
    prependConcepts,
  });
  const effectivePrepend = sanitizeConceptIds([
    ...(goalConceptId ? [goalConceptId] : []),
    ...prependConcepts,
  ]);

  const goalText = options.goalOverride?.trim() || profile.goal;

  // R1 — Horizon derivation (single source of truth).
  // planHorizon() unifies next_test_date / final_goal_date → study weeks from today.
  // Falls back to 4 weeks when no goal date is set (same previous default).
  let horizonWeeks = planHorizon(profile) ?? 4;

  const useFastPath =
    options.fastPath === true ||
    (options.fastPath !== false && !(await hasActiveLearningPlan(learnerId)));

  const useRolling =
    options.rollingWindow === true ||
    (options.rollingWindow !== false && (useFastPath || options.numWeeksOverride == null));

  let numWeeks: number;
  if (options.numWeeksOverride != null) {
    numWeeks = options.numWeeksOverride;
  } else if (useRolling) {
    numWeeks = ROLLING_VISIBLE_WEEKS;
  } else {
    numWeeks = horizonWeeks;
  }

  // R2 — Capacity-aware week sizing.
  // conceptsPerWeekFromHours maps hours_per_week to [1, 5] concepts/week.
  const perWeek = conceptsPerWeekFromHours(profile.hours_per_week);

  // Plan-train alignment: never plan past the learner's own goal deadline.
  const goalDeadlineIsoForClip = resolveGoalDeadlineIso(
    profile.next_test_date,
    profile.final_goal_date,
  );
  const daysToGoalForClip = daysUntilIso(goalDeadlineIsoForClip);
  horizonWeeks = clipHorizonWeeks({ daysToGoal: daysToGoalForClip, horizonWeeks });
  numWeeks = clipMaterializedWeeks({ daysToGoal: daysToGoalForClip, requestedWeeks: numWeeks });

  const worklistOptions = {
    priorityConcepts,
    prependConcepts: effectivePrepend,
    excludeConcepts,
    focusConceptsOnly: options.focusConceptsOnly,
  };

  let sorted = useFastPath
    ? buildFastPlanConceptOrder({ profile, mastery, options: worklistOptions })
    : await buildUnifiedPlanConceptOrder({
        learnerId,
        profile,
        mastery,
        options: worklistOptions,
        numWeeks,
      });

  // A topic the learner asked for by name stays; the plan itself never adds one
  // that is outside their school exams.
  const { heldOutForLearner } = await import('./quiz-concept-filter');
  const inProgramme = (id: string) => !heldOutForLearner(id, profile);
  if (!options.focusConceptsOnly) sorted = sorted.filter(inProgramme);
  if (sorted.length === 0) {
    sorted = bootstrapConceptsForProfile(profile, mastery).filter(inProgramme);
  }

  if (sorted.length === 0) {
    throw new Error('Could not derive any concepts for your learning plan');
  }

  // R3 — Graph-driven compression to the plan horizon.
  // Total slots the learner can fill before their goal: horizonWeeks × perWeek.
  // Concepts beyond this cannot realistically be taught — they go to overflowConcepts
  // so the UI (R4) can explain what was cut and why.
  // Prerequisite order is preserved because the BFS ordering from buildLearningPlan /
  // buildFastPlanConceptOrder already emits prerequisites before dependents.
  const totalHorizonSlots = horizonWeeks * perWeek;
  const keptConcepts = sorted.slice(0, totalHorizonSlots);
  const overflowConcepts = sorted.slice(totalHorizonSlots);

  // Keep the DB write tiny — materialize only the rolling window (numWeeks × perWeek).
  sorted = keptConcepts.slice(0, numWeeks * perWeek);

  const now = new Date();
  let wellbeingBias = wellbeingPlanBiasFromProfile(
    {
      subjects: profile.subjects,
      mental_state: profile.mental_state,
      next_test_date: profile.next_test_date,
      personality_profile: profile.personality_profile,
      points_group: profile.points_group,
      wellbeing_plan_bias: profile.wellbeing_plan_bias,
    },
    now,
  );
  let planAdjustmentKind: string | null = null;
  let planLastAdjustedAt: string | null = null;

  if (!useFastPath) {
    const previousBias = wellbeingBias;
    const { bias: evaluatedBias, triggers } = evaluateWellbeingSignals(
      profile,
      mastery,
      previousBias,
      now,
    );
    wellbeingBias = evaluatedBias;

    const primaryTrigger = pickPrimaryWellbeingTrigger(triggers);
    const persistWellbeing =
      wellbeingBias.active &&
      primaryTrigger != null &&
      canPersistWellbeingRewrite(wellbeingBias, primaryTrigger, profile, now);

    if (wellbeingBias.active) {
      const moraleConcepts = await selectMoraleConcepts({
        learnerId,
        profile,
        mastery,
        strengthAnchors: wellbeingBias.strength_anchors,
      });
      wellbeingBias = {
        ...wellbeingBias,
        morale_concepts: moraleConcepts,
      };
    }

    // Chunk into weeks (sequential — week 1 first concepts); use capacity-aware perWeek (R2).
    const weekGroups = chunkConceptsIntoWeeks(sorted, numWeeks, perWeek);

    if (wellbeingBias.active && persistWellbeing && wellbeingBias.morale_concepts.length > 0) {
      const ratio = wellbeingBias.goal_critical_ratio;
      if (weekGroups[0]?.length) {
        weekGroups[0] = applyWellbeingOverlay(
          weekGroups[0]!,
          wellbeingBias.morale_concepts,
          ratio,
        );
      }
      if (weekGroups[1]?.length) {
        weekGroups[1] = applyWellbeingOverlay(
          weekGroups[1]!,
          wellbeingBias.morale_concepts,
          ratio,
        );
      }
      wellbeingBias = recordWellbeingPersistedRewrite(wellbeingBias, primaryTrigger!, now);
      planAdjustmentKind = 'wellbeing';
      planLastAdjustedAt = now.toISOString();
    }

    return await persistLearningPlanTransaction({
      learnerId,
      goalText,
      numWeeks,
      weekGroups,
      wellbeingBias,
      planAdjustmentKind,
      planLastAdjustedAt,
      profile,
      mastery,
      horizonWeeks,
      overflowConcepts,
    });
  }

  // Fast onboarding path — skip wellbeing overlay; persist immediately.
  // Use capacity-aware perWeek (R2).
  const weekGroups = chunkConceptsIntoWeeks(sorted, numWeeks, perWeek);

  const plan = await persistLearningPlanTransaction({
    learnerId,
    goalText,
    numWeeks,
    weekGroups,
    wellbeingBias,
    planAdjustmentKind,
    planLastAdjustedAt,
    profile,
    mastery,
    skipWellbeingSave: true,
    horizonWeeks,
    overflowConcepts,
  });

  void saveWellbeingPlanBias(learnerId, wellbeingBias).catch((err) => {
    console.warn('[generateLearningPlan] deferred wellbeing save failed', loggableError(err));
  });

  return plan;
}

/**
 * Plan-train alignment: decide the study mode/phase for "today" (plan start → goal
 * deadline, current mastery + behavior signals) and re-encode raw concept-id week
 * groups into work-item tokens (`lesson` / `train:<id>:<n>` / `rest`).
 */
async function materializeWeekGroupsAsTokens(args: {
  learnerId: string;
  profile: LearnerProfileRow;
  weekGroups: string[][];
  planStartIso: string;
}): Promise<{
  tokenWeekGroups: string[][];
  mode: PlanStudyMode;
  phase: PlanTimePhase;
  goalDeadlineIso: string | null;
}> {
  const { learnerId, profile, weekGroups, planStartIso } = args;
  const goalDeadlineIso = resolveGoalDeadlineIso(profile.next_test_date, profile.final_goal_date);
  const daysToGoal = daysUntilIso(goalDeadlineIso);
  const fraction = goalDeadlineIso
    ? fractionTimeUsed({ planStartIso, goalDeadlineIso })
    : 0;
  const phase = phaseFromFraction(fraction, daysToGoal);

  const goalKey = goalKeyFromProfileRow(profile);
  const [practiceByConcept, readiness] = await Promise.all([
    getPracticeStatsByConcept(learnerId),
    readinessForMode(learnerId, goalKey, daysToGoal).catch(() => null),
  ]);
  const strongPracticeSignals = countStrongPracticeSignals(weekGroups.flat(), practiceByConcept);
  const mode = computePlanMode({
    daysToGoal,
    readiness,
    strongPracticeSignals,
    phase,
  });

  const tokenWeekGroups = weekGroups.map((ids) => {
    const items: PlanWorkItem[] =
      mode === 'train_dominant'
        ? applyTrainDominantOverlay(ids, trainTargetCount(mode, phase))
        : buildWeekWorkItems(ids, mode, phase);
    return encodeWeekWorkItems(items);
  });

  return { tokenWeekGroups, mode, phase, goalDeadlineIso };
}

async function persistLearningPlanTransaction(args: {
  learnerId: string;
  goalText: string;
  numWeeks: number;
  weekGroups: string[][];
  wellbeingBias: WellbeingPlanBias;
  planAdjustmentKind: string | null;
  planLastAdjustedAt: string | null;
  profile: NonNullable<Awaited<ReturnType<typeof getLearnerProfile>>>;
  mastery: Record<string, number>;
  skipWellbeingSave?: boolean;
  /** Aspirational calendar length (exam horizon); defaults to materialized weeks. */
  horizonWeeks?: number;
  /**
   * R3: Concepts that fit in the BFS path but not within horizon × capacity.
   * Stored as jsonb in learning_plans so the UI can show overflow honesty (R4).
   */
  overflowConcepts?: string[];
}): Promise<LearningPlan> {
  const s = requireSql();
  await ensurePlanV2Columns(s);
  const {
    learnerId,
    goalText,
    numWeeks,
    weekGroups,
    wellbeingBias,
    planAdjustmentKind,
    planLastAdjustedAt,
    profile,
    mastery,
    skipWellbeingSave = false,
    horizonWeeks,
    overflowConcepts = [],
  } = args;

  const planId = randomUUID();
  const startDate = new Date();
  const endDate = new Date(startDate);
  // R1: end_date reflects the TRUE goal horizon (horizonWeeks) so isPlanExpired() (R5) works.
  endDate.setDate(endDate.getDate() + 7 * (horizonWeeks ?? numWeeks));
  const startStr = startDate.toISOString().slice(0, 10);
  let endStr = endDate.toISOString().slice(0, 10);

  const { tokenWeekGroups, mode, goalDeadlineIso } = await materializeWeekGroupsAsTokens({
    learnerId,
    profile,
    weekGroups,
    planStartIso: startStr,
  });
  const filteredTokenWeekGroups = filterWeekGroupsBeforeGoal(
    tokenWeekGroups,
    startStr,
    goalDeadlineIso,
  );
  if (goalDeadlineIso && endStr > goalDeadlineIso) endStr = goalDeadlineIso;

  const effectivePlanAdjustmentKind =
    planAdjustmentKind ?? (mode === 'train_dominant' ? 'train_adapt' : null);

  const weeks: PlanWeek[] = [];
  const persistWeeks: Array<{
    weekId: string;
    weekNumber: number;
    concepts: string[];
    quizDue: string;
    status: string;
  }> = [];

  for (let i = 0; i < filteredTokenWeekGroups.length; i++) {
    const concepts = filteredTokenWeekGroups[i]!;
    // A short topic list fills only week 1. An empty week has no test, so it can't be finished.
    if (concepts.length === 0) continue;
    const weekId = randomUUID();
    const quizDue = new Date(startDate);
    quizDue.setDate(quizDue.getDate() + 7 * (i + 1));
    const status = i === 0 ? 'active' : 'upcoming';
    const quizDueIso = quizDue.toISOString();

    persistWeeks.push({
      weekId,
      weekNumber: i + 1,
      concepts,
      quizDue: quizDueIso,
      status,
    });
  }

  if (persistWeeks.length === 0) {
    throw new Error('The new plan has no topics, so the old plan was kept');
  }

  const lockKey = learnerAdvisoryLockKey('plan-gen', learnerId);
  const persistQueries = [
    xactLockGuardQuery(s, lockKey),
    s`DELETE FROM plan_weeks WHERE plan_id IN (SELECT id FROM learning_plans WHERE learner_id = ${learnerId})`,
    s`DELETE FROM learning_plans WHERE learner_id = ${learnerId}`,
    s`
      INSERT INTO learning_plans (
        id, learner_id, goal, start_date, end_date, status,
        plan_schema_version, plan_adjustment_kind, plan_last_adjusted_at,
        overflow_concepts,
        created_at, updated_at
      )
      VALUES (
        ${planId}, ${learnerId}, ${goalText}, ${startStr}, ${endStr}, 'active',
        ${PLAN_SCHEMA_VERSION}, ${effectivePlanAdjustmentKind}, ${planLastAdjustedAt},
        ${overflowConcepts.length > 0 ? JSON.stringify(overflowConcepts) : null}::jsonb,
        NOW(), NOW()
      )
    `,
    ...persistWeeks.map(
      (w) =>
        s`
          INSERT INTO plan_weeks (id, plan_id, week_number, concepts, quiz_due_at, status)
          VALUES (${w.weekId}, ${planId}, ${w.weekNumber}, ${w.concepts}, ${w.quizDue}, ${w.status})
        `,
    ),
  ];

  try {
    await s.transaction(persistQueries);
  } catch (err) {
    if (isNeonLockContention(err, PLAN_LOCK_BUSY)) {
      throw new Error('A plan update is already in progress for this learner');
    }
    throw err;
  }

  if (!skipWellbeingSave) {
    await saveWellbeingPlanBias(learnerId, wellbeingBias);
  }

  for (const w of persistWeeks) {
    weeks.push({
      id: w.weekId,
      plan_id: planId,
      week_number: w.weekNumber,
      concepts: w.concepts.map((token) =>
        litePlanConceptFromToken(token, profile.subjects, mastery, profile.points_group),
      ),
      quiz_due_at: w.quizDue,
      status: w.status,
    });
  }

  return {
    id: planId,
    learner_id: learnerId,
    goal: goalText,
    start_date: startStr,
    end_date: endStr,
    status: 'active',
    weeks,
  };
}

function planGenSleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function isPlanGenerationLockError(err: unknown): boolean {
  return (
    err instanceof Error &&
    /plan update is already in progress/i.test(err.message)
  );
}

/** Poll until another in-flight plan generation finishes persisting. */
export async function waitForCurrentPlan(
  learnerId: string,
  opts: { attempts?: number; delayMs?: number } = {},
): Promise<LearningPlan | null> {
  const attempts = opts.attempts ?? 45;
  const delayMs = opts.delayMs ?? 1000;
  for (let i = 0; i < attempts; i += 1) {
    if (await hasActiveLearningPlan(learnerId)) {
      return loadActivePlanStub(learnerId);
    }
    if (i < attempts - 1) await planGenSleep(delayMs);
  }
  return null;
}

const planGenerationInflight = new Map<string, Promise<LearningPlan>>();

function planHasConceptContent(plan: LearningPlan | null): plan is LearningPlan {
  return Boolean(plan?.weeks?.some((w) => w.concepts.length > 0));
}

/** Return an active plan or generate one — waits on lock contention instead of failing. */
export async function ensureLearningPlan(
  learnerId: string,
  options: GeneratePlanOptions & { forceRegenerate?: boolean } = {},
): Promise<LearningPlan> {
  if (!options.forceRegenerate && (await hasActiveLearningPlan(learnerId))) {
    const stub = await loadActivePlanStub(learnerId);
    if (planHasConceptContent(stub)) return stub;
  }

  const inflight = planGenerationInflight.get(learnerId);
  if (inflight) return inflight;

  const work = (async () => {
    try {
      return await generateLearningPlan(learnerId, options);
    } catch (err) {
      if (!isPlanGenerationLockError(err)) throw err;
      const plan = await waitForCurrentPlan(learnerId);
      if (plan) return plan;
      throw err;
    } finally {
      planGenerationInflight.delete(learnerId);
    }
  })();

  planGenerationInflight.set(learnerId, work);
  return work;
}

/** Fire-and-forget first plan after diagnostic — server starts before client POST. */
export function kickoffOnboardingPlan(learnerId: string): void {
  void ensureLearningPlan(learnerId, { fastPath: true }).catch((err) => {
    console.error('[kickoffOnboardingPlan]', loggableError(err));
  });
}

/**
 * Synchronous onboarding plan — only 2 visible weeks, verified in DB.
 * Kept short (no long retry sleeps) so Vercel FUNCTION_INVOCATION_TIMEOUT cannot trip.
 */
export async function createOnboardingPlan(learnerId: string): Promise<LearningPlan> {
  if (await hasActiveLearningPlan(learnerId)) {
    const existing = await loadActivePlanStub(learnerId);
    if (planHasConceptContent(existing)) return existing!;
  }

  let lastErr: unknown;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const plan = await ensureLearningPlan(learnerId, {
        fastPath: true,
        rollingWindow: true,
        numWeeksOverride: ROLLING_VISIBLE_WEEKS,
        forceRegenerate: true,
      });
      if (!(await hasActiveLearningPlan(learnerId))) {
        throw new Error('Plan row missing after generation');
      }
      const stub = await loadActivePlanStub(learnerId);
      if (!planHasConceptContent(stub)) {
        throw new Error('Plan persisted without concepts');
      }
      return plan;
    } catch (err) {
      lastErr = err;
      if (isPlanGenerationLockError(err)) {
        const waited = await waitForCurrentPlan(learnerId, { attempts: 8, delayMs: 400 });
        if (planHasConceptContent(waited)) return waited!;
      }
      if (attempt === 0) await planGenSleep(300);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Plan creation failed');
}

/**
 * When the active week is past due / completed, promote week+1 and append a fresh week+2
 * from current mastery (minor re-eval). No-op if the rolling window is already full.
 */
export async function advanceRollingPlanWindow(
  learnerId: string,
): Promise<{ advanced: boolean; plan: LearningPlan | null }> {
  const stub = await loadActivePlanStub(learnerId);
  if (!stub?.weeks?.length) return { advanced: false, plan: stub };

  // R5 — Post-goal re-plan state: do NOT silently advance past the plan's end_date.
  // When expired, surface needs_replan = true so the dashboard can show a CTA.
  if (stub.needs_replan) {
    return { advanced: false, plan: stub };
  }

  const now = Date.now();
  const active = stub.weeks.find((w) => w.status === 'active') ?? stub.weeks[0];
  if (!active) return { advanced: false, plan: stub };

  const dueMs = active.quiz_due_at ? new Date(active.quiz_due_at).getTime() : NaN;
  const weekPastDue = Number.isFinite(dueMs) && dueMs < now;

  // Hard gate (ADR-0010): only a gate-COMPLETED week advances to new material — time
  // no longer auto-advances. Soft-override backstops prevent stranding a learner:
  //  - long overdue (past the gate due date by more than the grace window), OR
  //  - gate retakes exhausted (>= 3 weekly-gate attempts for this week).
  const completed = active.status === 'completed';
  const OVERRIDE_GRACE_MS = 14 * 24 * 60 * 60 * 1000;
  const longOverdue = weekPastDue && now - dueMs >= OVERRIDE_GRACE_MS;
  const gateAttempts = await countGateAttempts(learnerId, stub.id, active.week_number).catch(
    () => 0,
  );
  const retakesExhausted = gateAttempts >= 3;
  const softOverride = longOverdue || retakesExhausted;
  if (!completed && !softOverride) {
    return { advanced: false, plan: stub };
  }

  const storedProfile = await getLearnerProfile(learnerId);
  if (!storedProfile) return { advanced: false, plan: stub };
  const profile = withoutPassedGoalDate(storedProfile);
  const mastery = await getConceptMastery(learnerId);

  // Carry-forward remediation (ADR-0010): when advancing via soft override (not a
  // genuine pass), pull the failed week's weak concepts forward so they are re-taught
  // rather than skipped.
  let carryForwardWeak = sanitizeConceptIds(profile.weak_concepts ?? []);
  if (softOverride && !completed) {
    const gw = await getLatestGateWeakConcepts(learnerId, stub.id, active.week_number).catch(
      () => [] as string[],
    );
    carryForwardWeak = sanitizeConceptIds([...carryForwardWeak, ...gw]);
  }

  const usedConcepts = new Set<string>();
  for (const w of stub.weeks) {
    for (const c of w.concepts) {
      if (c.kind === 'rest') continue;
      usedConcepts.add(c.concept_id);
    }
  }

  // Measured throughput from completed weeks → feeds the pacing 'ahead' signal so
  // a fast learner's plan raises ambition (overflow) and a slow one re-paces down.
  const completedWeeks = stub.weeks.filter((w) => w.status === 'completed');
  let masteredInCompleted = 0;
  for (const w of completedWeeks) {
    for (const c of w.concepts) {
      if ((mastery[c.concept_id] ?? 0) >= MASTERY_THRESHOLD) masteredInCompleted += 1;
    }
  }
  const trailingVelocity =
    completedWeeks.length > 0 ? masteredInCompleted / completedWeeks.length : null;

  // Living re-pace (ADR-0009): when the goal has a derived frontier, the next week
  // is the next unmastered slice of the topo-ordered frontier toward the goal
  // terminal, sized by capacity + required velocity. This walks the plan end-to-end
  // to the end goal, re-paced from real mastery every advance. Once the core is
  // cleared we progress into the stretch frontier (raise ambition). Goals without a
  // frontier (free-text / adult) fall back to the goal-keyed heuristic ordering.
  const pacing = computeFullPacing(profile, mastery, { trailingVelocity });
  let nextConcepts: string[];
  if (pacing) {
    const weeklyLoad = Math.max(1, pacing.weekly_load);
    // Anchored to the learner's current level (deepest used/mastered concept) so we
    // progress forward toward the terminal instead of regressing to foundations.
    nextConcepts = selectNextConcepts({
      goalKey: pacing.goal_key,
      masteryScores: mastery,
      engagedConceptIds: usedConcepts,
      excludeConceptIds: usedConcepts,
      weakConceptIds: carryForwardWeak,
      limit: weeklyLoad,
    });
    if (nextConcepts.length === 0) {
      // Core frontier cleared → pull the stretch frontier (deepen / go one level up).
      const frontier = getFrontier(pacing.goal_key);
      nextConcepts = (frontier?.stretch ?? [])
        .filter((id) => !usedConcepts.has(id) && (mastery[id] ?? 0) < MASTERY_THRESHOLD)
        .slice(0, weeklyLoad);
    }
  } else {
    const ordered = buildFastPlanConceptOrder({
      profile,
      mastery,
      options: {
        excludeConcepts: [...usedConcepts],
        prependConcepts: [],
        priorityConcepts: carryForwardWeak,
      },
    });
    const { heldOutForLearner } = await import('./quiz-concept-filter');
    const open = (id: string) => !usedConcepts.has(id) && !heldOutForLearner(id, profile);
    nextConcepts = ordered
      .filter(open)
      .slice(0, CONCEPTS_PER_ROLLING_WEEK);
    if (nextConcepts.length === 0) {
      nextConcepts = bootstrapConceptsForProfile(profile, mastery)
        .filter(open)
        .slice(0, CONCEPTS_PER_ROLLING_WEEK);
    }
  }

  const s = requireSql();
  const upcoming = stub.weeks.find((w) => w.status === 'upcoming');
  const nextWeekNumber = Math.max(...stub.weeks.map((w) => w.week_number)) + 1;

  // Plan-train alignment: never append a week that starts after the learner's
  // own goal deadline — wind the plan down instead (goal-reached branch below).
  const goalDeadlineIso = resolveGoalDeadlineIso(profile.next_test_date, profile.final_goal_date);
  const nextWeekPastGoal =
    goalDeadlineIso != null &&
    weekStartsAfterGoal(nextWeekNumber - 1, stub.start_date, goalDeadlineIso);
  const appendWeek = nextConcepts.length > 0 && !nextWeekPastGoal;

  // Goal reached (frontier + stretch exhausted, or the next slot is past the goal
  // date) with no upcoming week to promote: wind the plan down at 100% readiness —
  // complete the active week, add no new one. We only reach here while advancing
  // (gate-completed or soft override).
  if (!appendWeek && !upcoming) {
    try {
      await s.transaction([
        s`UPDATE plan_weeks SET status = 'completed' WHERE id = ${active.id}::uuid`,
        s`UPDATE learning_plans SET updated_at = NOW(), plan_last_adjusted_at = NOW(), plan_adjustment_kind = 'mastery' WHERE id = ${stub.id}::uuid`,
      ]);
    } catch (err) {
      console.warn('[advanceRollingPlanWindow] goal-reached', loggableError(err));
      return { advanced: false, plan: stub };
    }
    return { advanced: true, plan: await loadActivePlanStub(learnerId) };
  }

  const weekId = randomUUID();
  const quizDue = new Date();
  quizDue.setDate(quizDue.getDate() + 7);
  const quizDueIso = quizDue.toISOString();

  let nextTokens: string[] = [];
  if (appendWeek) {
    const materialized = await materializeWeekGroupsAsTokens({
      learnerId,
      profile,
      weekGroups: [nextConcepts],
      planStartIso: stub.start_date,
    });
    nextTokens = materialized.tokenWeekGroups[0] ?? [];
  }

  const queries = [
    // We only reach here while advancing (gate-completed or soft override), so the
    // active week is always closed out — never leave two 'active' weeks behind.
    s`
      UPDATE plan_weeks
      SET status = 'completed'
      WHERE id = ${active.id}::uuid
    `,
    ...(upcoming
      ? [
          s`
            UPDATE plan_weeks
            SET status = 'active'
            WHERE id = ${upcoming.id}::uuid
          `,
        ]
      : []),
    ...(appendWeek
      ? [
          s`
            INSERT INTO plan_weeks (id, plan_id, week_number, concepts, quiz_due_at, status)
            VALUES (
              ${weekId}, ${stub.id}::uuid, ${nextWeekNumber}, ${nextTokens},
              ${quizDueIso}, 'upcoming'
            )
          `,
        ]
      : []),
    s`
      UPDATE learning_plans
      SET updated_at = NOW(),
          plan_last_adjusted_at = NOW(),
          plan_adjustment_kind = 'mastery'
      WHERE id = ${stub.id}::uuid
    `,
  ];

  try {
    await s.transaction(queries);
  } catch (err) {
    console.warn('[advanceRollingPlanWindow]', loggableError(err));
    return { advanced: false, plan: stub };
  }

  return { advanced: true, plan: await loadActivePlanStub(learnerId) };
}

export async function applyPlanProfileUpdates(
  learnerId: string,
  updates: {
    goal?: string;
    next_test_date?: string | null;
    next_test_name?: string | null;
    final_goal_date?: string | null;
    hours_per_week?: number;
    goal_key?: string;
    clear_next_test?: boolean;
  },
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const personality = { ...(profile.personality_profile ?? {}) };
  const resolvedGoalKey =
    updates.goal_key ||
    inferGoalKeyFromGoalText(updates.goal) ||
    inferGoalKeyFromGoalText(updates.next_test_name) ||
    undefined;
  const pointsGroup = goalKeyToPointsGroup(resolvedGoalKey);
  if (resolvedGoalKey) personality.goal_key = resolvedGoalKey;
  const subjectsOverride =
    resolvedGoalKey === 'bagrut_physics'
      ? ['physics']
      : resolvedGoalKey === 'calculus1' || resolvedGoalKey === 'linear_algebra'
        ? ['math']
        : null;

  // Chat stores an exam's date as the goal date too, so cancelling the exam clears both.
  const goalIsTheExam =
    toIsoDateOnly(profile.final_goal_date) === toIsoDateOnly(profile.next_test_date);
  // Callers pass every key, so undefined means "not mentioned" and only null clears.
  const nextTestDate = updates.clear_next_test
    ? null
    : updates.next_test_date !== undefined
      ? updates.next_test_date
      : profile.next_test_date;
  const nextTestName = updates.clear_next_test
    ? null
    : updates.next_test_name !== undefined
      ? updates.next_test_name
      : profile.next_test_name;
  const finalGoalDate =
    updates.final_goal_date !== undefined
      ? updates.final_goal_date
      : updates.clear_next_test && goalIsTheExam
        ? null
        : profile.final_goal_date;

  const examDatesTouched =
    updates.next_test_date !== undefined ||
    updates.final_goal_date !== undefined ||
    updates.clear_next_test === true;

  const scheduleExamRefresh = () => {
    if (!examDatesTouched) return;
    void import('./adaptive-plan-refresh').then(({ scheduleAdaptivePlanRefresh }) => {
      scheduleAdaptivePlanRefresh(learnerId, 'profile_exam_date');
    });
  };

  if (subjectsOverride) {
    await s`
      UPDATE learner_profiles SET
        goal = COALESCE(${updates.goal ?? null}, goal),
        next_test_date = ${nextTestDate},
        next_test_name = ${nextTestName},
        final_goal_date = ${finalGoalDate},
        hours_per_week = COALESCE(${updates.hours_per_week ?? null}, hours_per_week),
        points_group = COALESCE(${pointsGroup}, points_group),
        subjects = ${subjectsOverride},
        personality_profile = ${JSON.stringify(personality)}::jsonb,
        updated_at = NOW()
      WHERE learner_id = ${learnerId}
    `;
    scheduleExamRefresh();
    return;
  }

  await s`
    UPDATE learner_profiles SET
      goal = COALESCE(${updates.goal ?? null}, goal),
      next_test_date = ${nextTestDate},
      next_test_name = ${nextTestName},
      final_goal_date = ${finalGoalDate},
      hours_per_week = COALESCE(${updates.hours_per_week ?? null}, hours_per_week),
      points_group = COALESCE(${pointsGroup}, points_group),
      personality_profile = ${JSON.stringify(personality)}::jsonb,
      updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;

  scheduleExamRefresh();
}

export interface PendingPlanProposal {
  reason: string;
  agent: string;
  proposed_at: string;
  goal?: string;
  goal_key?: string;
  next_test_date?: string | null;
  next_test_name?: string | null;
  final_goal_date?: string | null;
  clear_next_test?: boolean;
  hours_per_week?: number;
  priority_concepts?: string[];
  prepend_concepts?: string[];
  exclude_concepts?: string[];
}

export interface PlanChangeHistoryEntry {
  id: string;
  at: string;
  reason: string;
  agent?: string;
  source?: 'chat' | 'api';
  goal?: string;
  final_goal_date?: string;
  concepts_added?: string[];
  week_preview?: Array<{ week: number; conceptIds: string[] }>;
  plan_id?: string;
}

export async function setPendingPlanProposal(
  learnerId: string,
  proposal: PendingPlanProposal,
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = (profile.personality_profile ?? {}) as Record<string, unknown>;
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify({ ...existing, pending_plan_proposal: proposal })}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

export async function getPendingPlanProposal(
  learnerId: string,
): Promise<PendingPlanProposal | null> {
  const profile = await getLearnerProfile(learnerId);
  if (!profile?.personality_profile) return null;
  const pending = (profile.personality_profile as Record<string, unknown>)
    .pending_plan_proposal;
  if (!pending || typeof pending !== 'object') return null;
  return pending as PendingPlanProposal;
}

export async function clearPendingPlanProposal(learnerId: string): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = { ...(profile.personality_profile ?? {}) } as Record<string, unknown>;
  delete existing.pending_plan_proposal;
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify(existing)}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

/**
 * Conversational plan-change slot-filling session (ADR-0015, Phase B). Stored in
 * the same `personality_profile` JSONB as the pending proposal (no migration),
 * keyed by learner. Survives serverless cold starts so a multi-turn guided flow
 * is resumable. Expires via TTL so an abandoned flow never lingers.
 */
export interface PlanChangeSessionSlots {
  goal?: string;
  goal_key?: string;
  target_date?: string | null;
  hours_per_week?: number;
  notes?: string;
  priority_concepts?: string[];
}

export interface PlanChangeSession {
  status: 'collecting' | 'awaiting_confirm';
  agent: string;
  updated_at: string;
  slots: PlanChangeSessionSlots;
  /** Resolved proposal to apply once the learner confirms (awaiting_confirm). */
  proposal?: PendingPlanProposal;
  /** Per-slot re-ask counters for bounded escalation. */
  reask?: Record<string, number>;
}

/** 30 minutes: long enough to finish a guided flow, short enough to auto-expire. */
export const PLAN_CHANGE_SESSION_TTL_MS = 30 * 60 * 1000;

export async function setPlanChangeSession(
  learnerId: string,
  session: PlanChangeSession,
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = (profile.personality_profile ?? {}) as Record<string, unknown>;
  const next = { ...session, updated_at: new Date().toISOString() };
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify({ ...existing, plan_change_session: next })}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

/** Return the active (non-expired) session, or null. Expired sessions are cleared. */
export async function getPlanChangeSession(
  learnerId: string,
): Promise<PlanChangeSession | null> {
  const profile = await getLearnerProfile(learnerId);
  if (!profile?.personality_profile) return null;
  const raw = (profile.personality_profile as Record<string, unknown>).plan_change_session;
  if (!raw || typeof raw !== 'object') return null;
  const session = raw as PlanChangeSession;
  const ts = Date.parse(session.updated_at ?? '');
  if (!Number.isFinite(ts) || Date.now() - ts > PLAN_CHANGE_SESSION_TTL_MS) {
    await clearPlanChangeSession(learnerId).catch(() => undefined);
    return null;
  }
  return session;
}

export async function clearPlanChangeSession(learnerId: string): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = { ...(profile.personality_profile ?? {}) } as Record<string, unknown>;
  if (!('plan_change_session' in existing)) return;
  delete existing.plan_change_session;
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify(existing)}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

export async function recordPlanChangeHistory(
  learnerId: string,
  entry: Omit<PlanChangeHistoryEntry, 'id' | 'at'> & { at?: string },
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = (profile.personality_profile ?? {}) as Record<string, unknown>;
  const history = Array.isArray(existing.plan_change_history)
    ? (existing.plan_change_history as PlanChangeHistoryEntry[])
    : [];
  const full: PlanChangeHistoryEntry = {
    id: randomUUID(),
    at: entry.at ?? new Date().toISOString(),
    reason: entry.reason,
    agent: entry.agent,
    source: entry.source,
    goal: entry.goal,
    final_goal_date: entry.final_goal_date,
    concepts_added: entry.concepts_added,
    week_preview: entry.week_preview,
    plan_id: entry.plan_id,
  };
  history.push(full);
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify({
      ...existing,
      plan_change_history: history.slice(-10),
      last_plan_change_at: full.at,
      last_plan_change_id: full.id,
    })}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

export async function setWellbeingChatTrigger(
  learnerId: string,
  trigger: string | null,
): Promise<void> {
  const s = requireSql();
  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const existing = { ...(profile.personality_profile ?? {}) } as Record<string, unknown>;
  if (trigger) existing.wellbeing_chat_trigger = trigger;
  else delete existing.wellbeing_chat_trigger;
  await s`
    UPDATE learner_profiles
    SET personality_profile = ${JSON.stringify(existing)}::jsonb,
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

export async function getLatestPlanChange(
  learnerId: string,
): Promise<PlanChangeHistoryEntry | null> {
  const profile = await getLearnerProfile(learnerId);
  if (!profile?.personality_profile) return null;
  const history = (profile.personality_profile as Record<string, unknown>)
    .plan_change_history;
  if (!Array.isArray(history) || history.length === 0) return null;
  return history[history.length - 1] as PlanChangeHistoryEntry;
}

/**
 * Plan-train alignment horizon repair: idempotent maintenance run at the top of
 * every `getCurrentPlan` read. Drops any materialized week that starts after the
 * learner's own goal deadline, re-encodes the active week's work-item tokens
 * against current mode/phase/mastery, and clips `end_date` to the deadline.
 * No-ops (no writes) when there is nothing to drop and the active week's tokens
 * already match what would be re-derived — cheap on the hot read path.
 */
export async function repairPlanHorizon(learnerId: string): Promise<void> {
  if (!sql) return;
  const s = requireSql();

  const planRows = (await s`
    SELECT id::text, start_date::text, end_date::text, plan_adjustment_kind
    FROM learning_plans WHERE learner_id = ${learnerId} AND status = 'active' LIMIT 1
  `) as Array<{
    id: string;
    start_date: string;
    end_date: string | null;
    plan_adjustment_kind: string | null;
  }>;
  const plan = planRows[0];
  if (!plan) return;

  const profile = await getLearnerProfile(learnerId);
  if (!profile) return;
  const goalDeadlineIso = resolveGoalDeadlineIso(profile.next_test_date, profile.final_goal_date);
  if (!goalDeadlineIso) return;

  const weekRows = (await s`
    SELECT id::text, week_number, concepts, status
    FROM plan_weeks WHERE plan_id = ${plan.id}::uuid ORDER BY week_number
  `) as Array<{ id: string; week_number: number; concepts: string[]; status: string }>;
  if (weekRows.length === 0) return;

  const toDrop = weekRows.filter((w) =>
    weekStartsAfterGoal(w.week_number - 1, plan.start_date, goalDeadlineIso),
  );
  const kept = weekRows.filter((w) => !toDrop.includes(w));
  const activeWeek = kept.find((w) => w.status === 'active') ?? kept[0];
  if (!activeWeek) return;

  const daysToGoal = daysUntilIso(goalDeadlineIso);
  const fraction = fractionTimeUsed({ planStartIso: plan.start_date, goalDeadlineIso });
  const phase = phaseFromFraction(fraction, daysToGoal);
  const goalKey = goalKeyFromProfileRow(profile);
  const [practiceByConcept, readiness] = await Promise.all([
    getPracticeStatsByConcept(learnerId),
    readinessForMode(learnerId, goalKey, daysToGoal),
  ]);
  const activeConceptIds = activeWeek.concepts
    .map((t) => parseWorkItemToken(t).concept_id)
    .filter((id): id is string => Boolean(id));
  const strongPracticeSignals = countStrongPracticeSignals(activeConceptIds, practiceByConcept);
  const mode = computePlanMode({
    daysToGoal,
    readiness,
    strongPracticeSignals,
    phase,
  });
  const items: PlanWorkItem[] =
    mode === 'train_dominant'
      ? applyTrainDominantOverlay(activeConceptIds, trainTargetCount(mode, phase))
      : buildWeekWorkItems(activeConceptIds, mode, phase);
  const newTokens = encodeWeekWorkItems(items);

  const tokensMatch =
    newTokens.length === activeWeek.concepts.length &&
    newTokens.every((t, i) => t === activeWeek.concepts[i]);
  const adjustmentKind = mode === 'train_dominant' ? 'train_adapt' : 'horizon_repair';
  const alreadyRepaired = plan.plan_adjustment_kind === adjustmentKind;

  if (toDrop.length === 0 && tokensMatch && alreadyRepaired) return;

  const newEndStr =
    plan.end_date && goalDeadlineIso < plan.end_date ? goalDeadlineIso : plan.end_date;

  try {
    await s.transaction([
      ...toDrop.map((w) => s`DELETE FROM plan_weeks WHERE id = ${w.id}::uuid`),
      s`UPDATE plan_weeks SET concepts = ${newTokens} WHERE id = ${activeWeek.id}::uuid`,
      s`
        UPDATE learning_plans
        SET end_date = ${newEndStr},
            plan_adjustment_kind = ${adjustmentKind},
            plan_last_adjusted_at = NOW(),
            updated_at = NOW()
        WHERE id = ${plan.id}::uuid
      `,
    ]);
  } catch (err) {
    console.warn('[repairPlanHorizon]', loggableError(err));
  }
}

export async function getCurrentPlan(learnerId: string): Promise<LearningPlan | null> {
  const s = requireSql();
  await repairPlanHorizon(learnerId).catch((err) => {
    console.warn('[getCurrentPlan] repairPlanHorizon failed', loggableError(err));
  });
  const planRows = (await s`
    SELECT id::text, learner_id, goal, start_date::text, end_date::text, status,
           plan_adjustment_kind, plan_last_adjusted_at::text
    FROM learning_plans WHERE learner_id = ${learnerId} AND status = 'active' LIMIT 1
  `) as Array<{
    id: string;
    learner_id: string;
    goal: string;
    start_date: string;
    end_date: string | null;
    status: string;
    plan_adjustment_kind: string | null;
    plan_last_adjusted_at: string | null;
  }>;
  const plan = planRows[0];
  if (!plan) return null;

  const weekRows = (await s`
    SELECT id::text, week_number, concepts, quiz_due_at, status
    FROM plan_weeks WHERE plan_id = ${plan.id}::uuid ORDER BY week_number
  `) as Array<{
    id: string;
    week_number: number;
    concepts: string[];
    quiz_due_at: string | null;
    status: string;
  }>;

  const mastery = await getConceptMastery(learnerId);
  const profile = await getLearnerProfile(learnerId);
  const subjects = profile?.subjects ?? [];
  const contentCache = emptySubjectContentCache();

  const weeks: PlanWeek[] = [];
  for (const w of weekRows) {
    const hydrated: PlanConcept[] = [];
    for (const token of w.concepts) {
      hydrated.push(
        await hydratePlanConceptFromToken(token, subjects, mastery, contentCache, profile?.points_group),
      );
    }
    weeks.push({
      id: w.id,
      plan_id: plan.id,
      week_number: w.week_number,
      concepts: hydrated,
      quiz_due_at: w.quiz_due_at,
      status: w.status,
    });
  }

  const pacing = await getPlanPacing(learnerId, profile);

  return {
    ...plan,
    plan_adjustment_kind: plan.plan_adjustment_kind as LearningPlan['plan_adjustment_kind'],
    plan_last_adjusted_at: plan.plan_last_adjusted_at,
    weeks,
    pacing,
  };
}

/**
 * Full goal-pacing computation for a learner (ADR-0009). Returns the complete
 * PacingResult (including `remaining_ordered`, `weekly_load`, `next_concepts`) so
 * both the dashboard overlay AND the living rolling-window advancer can share one
 * computation. Null when the goal has no derived frontier.
 *
 * `trailingVelocity` (measured concepts/week from history) enables the 'ahead'
 * status so a fast learner's plan raises ambition / overflows.
 */
/** Wellbeing load-ease factor: an active bias lightens new-material load to 60%. */
export const WELLBEING_LOAD_EASE = 0.6;

export function computeFullPacing(
  profile: LearnerProfileRow | null,
  mastery: Record<string, number>,
  opts?: { trailingVelocity?: number | null },
): PacingResult | null {
  const goalKey =
    typeof (profile?.personality_profile as { goal_key?: unknown } | null)?.goal_key === 'string'
      ? ((profile!.personality_profile as { goal_key: string }).goal_key)
      : null;
  if (!hasFrontier(goalKey)) return null;

  const attentionSpanMin =
    typeof (profile?.personality_profile as { attention_span_min?: unknown } | null)
      ?.attention_span_min === 'number'
      ? ((profile!.personality_profile as { attention_span_min: number }).attention_span_min)
      : (profile?.attention_span ?? null);

  // Wellbeing "how, not whether" (ADR-0010 #15): when a persisted wellbeing bias is
  // active (anxiety / mastery-shock / exam window), lighten the weekly NEW-material
  // load. The gate/pass bar is never touched — only the pace of new concepts.
  let loadMultiplier: number | null = null;
  try {
    const bias = wellbeingPlanBiasFromProfile({
      subjects: profile?.subjects ?? [],
      mental_state: profile?.mental_state ?? null,
      next_test_date: profile?.next_test_date ?? null,
      personality_profile: profile?.personality_profile ?? null,
      points_group: profile?.points_group ?? null,
      wellbeing_plan_bias: profile?.wellbeing_plan_bias ?? null,
    });
    if (bias.active) loadMultiplier = WELLBEING_LOAD_EASE;
  } catch {
    // No bias / parse failure → full load (never blocks pacing).
  }

  return computePacing({
    goalKey: goalKey!,
    masteryScores: mastery,
    hoursPerWeek: profile?.hours_per_week ?? null,
    attentionSpanMin,
    deadlineISO: profile?.next_test_date ?? profile?.final_goal_date ?? null,
    trailingVelocity: opts?.trailingVelocity ?? null,
    loadMultiplier,
  });
}

/** Topics of the goal the learner has shown they can do alone. Throws when a read fails. */
async function getProvenTopics(learnerId: string, goalKey: string | null): Promise<ProvenTopics> {
  if (!hasFrontier(goalKey)) return { scores: {}, days: {} };
  // Imported here because that file imports this one.
  const { loadProofAnswers } = await import('./student-picture-load');
  return provenTopics(goalKey, await loadProofAnswers(learnerId));
}

/** Readiness as `computePlanMode` uses it: only near the exam, so not read before that. */
async function readinessForMode(
  learnerId: string,
  goalKey: string | null,
  daysToGoal: number | null,
): Promise<number | null> {
  if (daysToGoal == null || daysToGoal > TRAIN_DOMINANT_DAYS) return null;
  const [proven, skillsPracticedCount] = await Promise.all([
    getProvenTopics(learnerId, goalKey),
    getSkillsPracticedCount(learnerId),
  ]);
  const result = computeReadiness({
    goalKey,
    masteryScores: proven.scores,
    activityDays: proven.days,
    skillsPracticedCount,
  });
  return result?.readiness ?? null;
}

/**
 * The one readiness number: the plan page, the home page and the chats all read it
 * from here, so they cannot disagree. Null when the goal has no topic list, or when
 * the answers could not be read: better no number than a wrong 0%.
 */
export async function getPlanPacing(
  learnerId: string,
  profile: LearnerProfileRow | null,
): Promise<PlanPacing | null> {
  const goalKey = goalKeyFromProfileRow(profile);
  if (!hasFrontier(goalKey)) return null;
  try {
    const [proven, mockPassed, skillsPracticedCount] = await Promise.all([
      getProvenTopics(learnerId, goalKey),
      getMockPassed(learnerId, goalKey),
      getSkillsPracticedCount(learnerId),
    ]);
    return computePlanPacing(profile, proven.scores, {
      activityDays: proven.days,
      mockPassed,
      skillsPracticedCount,
    });
  } catch (err) {
    logger.warn('[plan-pacing] answers not read', { err: loggableError(err) });
    return null;
  }
}

/**
 * Whether the learner has passed ≥ 1 full-length mock at target (ADR-0010 Stream E).
 * Checks the Tests archive (`test_attempts`) first: a generated mock, or one of the
 * full exams at the level of the goal. Then the
 * legacy `mock_exam_results` (MCQ auto-grade ≥ 60%). Graceful → false.
 */
async function getMockPassed(
  learnerId: string,
  goalKey: string | null,
): Promise<boolean> {
  if (!sql) return false;
  const group = getFrontier(goalKey)?.points_group ?? null;
  const exams = mockExams.filter((e) => isExamForGroup(e, group)).map((e) => e.id);
  try {
    const rows = (await sql`
      SELECT 1 FROM test_attempts
      WHERE learner_id = ${learnerId} AND passed = TRUE
        AND (kind = 'mock_exam' OR (kind = 'mock_exam_seed' AND quiz_id = ANY(${exams}::text[])))
      LIMIT 1
    `) as Array<unknown>;
    if (rows.length > 0) return true;
  } catch {
    // fall through to legacy table
  }
  try {
    const rows = (await sql`
      SELECT 1 FROM mock_exam_results
      WHERE user_id = ${learnerId} AND max_mcq > 0 AND (score_mcq::float / max_mcq::float) >= 0.6
      LIMIT 1
    `) as Array<unknown>;
    return rows.length > 0;
  } catch {
    return false;
  }
}

/**
 * Count of distinct skill atoms this learner has ever attempted (`attempts > 0`).
 * Plan-train alignment + readiness use this as a floor signal: coverage claims
 * without ANY practice attempts are capped (see `readiness.ts` NO_PRACTICE_CEILING).
 */
export async function getSkillsPracticedCount(learnerId: string): Promise<number> {
  if (!sql) return 0;
  try {
    const rows = (await sql`
      SELECT COUNT(*)::int AS n FROM skill_practice
      WHERE learner_id = ${learnerId} AND attempts > 0
    `) as Array<{ n: number }>;
    return rows[0]?.n ?? 0;
  } catch {
    return 0;
  }
}

/**
 * Aggregate `skill_practice` attempts/successes by KG concept id (via the
 * atom→concept map) — feeds `countStrongPracticeSignals` for train-dominant
 * mode decisions (plan-train alignment).
 */
export async function getPracticeStatsByConcept(
  learnerId: string,
): Promise<Record<string, { successes: number; attempts: number }>> {
  if (!sql) return {};
  try {
    const rows = (await sql`
      SELECT skill_atom, attempts, successes FROM skill_practice
      WHERE learner_id = ${learnerId}
    `) as Array<{ skill_atom: string; attempts: number; successes: number }>;
    const out: Record<string, { successes: number; attempts: number }> = {};
    for (const r of rows) {
      const conceptId = atomConceptMap.get(r.skill_atom)?.concept_id ?? r.skill_atom;
      const bucket = out[conceptId] ?? { successes: 0, attempts: 0 };
      bucket.successes += Number(r.successes ?? 0);
      bucket.attempts += Number(r.attempts ?? 0);
      out[conceptId] = bucket;
    }
    return out;
  } catch {
    return {};
  }
}

/** Whole days until the learner's dated deadline, or null when none is set. */
function daysToDeadline(profile: LearnerProfileRow | null, now: Date = new Date()): number | null {
  const iso = profile?.next_test_date ?? profile?.final_goal_date ?? null;
  if (!iso) return null;
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return null;
  return Math.max(0, Math.round((d.getTime() - now.getTime()) / 86_400_000));
}

/**
 * Compute the read-only goal-pacing overlay for the dashboard (ADR-0009 + ADR-0010
 * readiness). Pure over its inputs (delegates to plan-pacing + readiness). Pass
 * `opts` to enable the humble readiness overlay (decay + mock gate). Returns null
 * when the goal has no derived frontier so the UI can hide the overlay gracefully.
 */
export function computePlanPacing(
  profile: LearnerProfileRow | null,
  mastery: Record<string, number>,
  opts?: {
    activityDays?: Record<string, number> | null;
    mockPassed?: boolean;
    now?: Date;
    /** Count of practiced skill atoms — caps readiness when low/absent (plan-train alignment). */
    skillsPracticedCount?: number | null;
  },
): PlanPacing | null {
  const p = computeFullPacing(profile, mastery);
  if (!p) return null;

  const readiness = computeReadiness({
    goalKey: p.goal_key,
    masteryScores: mastery,
    activityDays: opts?.activityDays ?? null,
    mockPassed: opts?.mockPassed ?? false,
    daysToExam: daysToDeadline(profile, opts?.now),
    skillsPracticedCount: opts?.skillsPracticedCount ?? null,
  });

  return {
    goal_key: p.goal_key,
    status: p.status,
    goal_readiness: p.goal_readiness,
    weeks_left: p.weeks_left,
    remaining_scope: p.remaining_scope,
    frontier_size: p.frontier_size,
    required_velocity: p.required_velocity,
    capacity: p.capacity,
    ...(readiness
      ? {
          readiness: readiness.readiness,
          critical_coverage: readiness.critical_coverage,
          exam_ready: readiness.exam_ready,
          mock_passed: readiness.mock_passed,
          readiness_band: readiness.band,
          readiness_phase: readiness.phase,
          days_to_exam: readiness.days_to_exam,
          readiness_message_key: readiness.message_key,
        }
      : {}),
  };
}

// ── Chat memory ──────────────────────────────────────────────────────────────

export interface ChatTurn {
  role: 'user' | 'assistant';
  content: string;
  agent: string;
  created_at: string;
}

export async function recordChatTurn(
  learnerId: string,
  agent: string,
  role: 'user' | 'assistant',
  content: string,
  sessionId?: string,
): Promise<void> {
  if (!sql) return;
  try {
    await sql`
      INSERT INTO chat_turns (id, learner_id, agent, role, content, session_id, created_at)
      VALUES (gen_random_uuid(), ${learnerId}, ${agent}, ${role}, ${content}, ${sessionId ?? null}, NOW())
    `;
  } catch (err) {
    console.warn('[neon-db] recordChatTurn failed', loggableError(err));
  }
}

export async function fetchRecentChatTurns(
  learnerId: string,
  agent: string,
  limit = 10,
  sessionId?: string | null,
): Promise<ChatTurn[]> {
  if (!sql) return [];
  if (!sessionId?.trim()) return [];
  try {
    const rows = (await sql`
      SELECT role, content, agent, created_at
      FROM chat_turns
      WHERE learner_id = ${learnerId} AND agent = ${agent}
        AND session_id = ${sessionId}
      ORDER BY created_at DESC
      LIMIT ${limit}
    `) as ChatTurn[];
    return rows.reverse();
  } catch (err) {
    console.warn('[neon-db] fetchRecentChatTurns failed', loggableError(err));
    return [];
  }
}

export interface ChatHistoryMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  created_at: string;
}

export async function fetchChatHistory(
  learnerId: string,
  agent: string,
  limit = 50,
  sessionId?: string | null,
): Promise<ChatHistoryMessage[]> {
  if (!sql) return [];
  try {
    const rows = sessionId
      ? ((await sql`
          SELECT id::text, role, content, created_at
          FROM chat_turns
          WHERE learner_id = ${learnerId} AND agent = ${agent}
            AND session_id = ${sessionId}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as ChatHistoryMessage[])
      : ((await sql`
          SELECT id::text, role, content, created_at
          FROM chat_turns
          WHERE learner_id = ${learnerId} AND agent = ${agent}
          ORDER BY created_at DESC
          LIMIT ${limit}
        `) as ChatHistoryMessage[]);
    // Newest rows are picked first, so a long chat keeps its latest messages; shown oldest first.
    return rows.reverse();
  } catch (err) {
    console.warn('[neon-db] fetchChatHistory failed', loggableError(err));
    return [];
  }
}

export interface ChatSessionSummary {
  session_id: string | null;
  agent: string;
  started_at: string;
  last_at: string;
  turn_count: number;
  preview: string;
}

export async function fetchChatSessionSummaries(
  learnerId: string,
  agent?: string,
  limit = 25,
): Promise<ChatSessionSummary[]> {
  if (!sql) return [];
  try {
    const rows = agent
      ? ((await sql`
          SELECT
            session_id,
            agent,
            MIN(created_at)::text AS started_at,
            MAX(created_at)::text AS last_at,
            COUNT(*)::int AS turn_count,
            (
              SELECT left(t2.content, 120)
              FROM chat_turns t2
              WHERE t2.learner_id = ${learnerId}
                AND t2.agent = ${agent}
                AND COALESCE(t2.session_id, '') = COALESCE(chat_turns.session_id, '')
                AND t2.role = 'user'
              ORDER BY t2.created_at ASC
              LIMIT 1
            ) AS preview
          FROM chat_turns
          WHERE learner_id = ${learnerId} AND agent = ${agent}
          GROUP BY session_id, agent
          ORDER BY MAX(created_at) DESC
          LIMIT ${limit}
        `) as ChatSessionSummary[])
      : ((await sql`
          SELECT
            session_id,
            agent,
            MIN(created_at)::text AS started_at,
            MAX(created_at)::text AS last_at,
            COUNT(*)::int AS turn_count,
            (
              SELECT left(t2.content, 120)
              FROM chat_turns t2
              WHERE t2.learner_id = ${learnerId}
                AND t2.agent = chat_turns.agent
                AND COALESCE(t2.session_id, '') = COALESCE(chat_turns.session_id, '')
                AND t2.role = 'user'
              ORDER BY t2.created_at ASC
              LIMIT 1
            ) AS preview
          FROM chat_turns
          WHERE learner_id = ${learnerId}
          GROUP BY session_id, agent
          ORDER BY MAX(created_at) DESC
          LIMIT ${limit}
        `) as ChatSessionSummary[]);
    return rows;
  } catch (err) {
    console.warn('[neon-db] fetchChatSessionSummaries failed', loggableError(err));
    return [];
  }
}

// ── External resources ──────────────────────────────────────────────────────

export interface ExternalResource {
  title: string;
  url: string;
  source: string;
  language: string;
  description: string | null;
}

export async function fetchExternalResources(subject: string): Promise<ExternalResource[]> {
  if (!sql) return [];
  try {
    const rows = (await sql`
      SELECT title, url, source, language, description
      FROM external_resources
      WHERE subject = ${subject}
      ORDER BY sort_order, title
    `) as ExternalResource[];
    return rows;
  } catch {
    return [];
  }
}

// ── Concept explanations (in-house adapted from CC sources) ────────────────

export interface ConceptExplanation {
  concept_id: string;
  language: string;
  title: string;
  body_md: string;
  body_html: string | null;
  summary: string | null;
  image_url: string | null;
  source: string;
  source_url: string;
  source_lang: string;
  license: string;
  attribution: string;
  fetched_at: string;
}

export interface ConceptCoverage {
  concept_id: string;
  languages: string[];
}

export async function fetchConceptExplanation(
  conceptId: string,
  language: string,
): Promise<ConceptExplanation | null> {
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT concept_id, language, title, body_md, body_html, summary, image_url,
             source, source_url, source_lang, license, attribution, fetched_at
      FROM concept_explanations
      WHERE concept_id = ${conceptId} AND language = ${language}
      ORDER BY fetched_at DESC
      LIMIT 1
    `) as ConceptExplanation[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function fetchConceptExplanationFallback(
  conceptId: string,
  preferredLang: string,
): Promise<ConceptExplanation | null> {
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT concept_id, language, title, body_md, body_html, summary, image_url,
             source, source_url, source_lang, license, attribution, fetched_at
      FROM concept_explanations
      WHERE concept_id = ${conceptId}
      ORDER BY CASE WHEN language = ${preferredLang} THEN 0 ELSE 1 END, fetched_at DESC
      LIMIT 1
    `) as ConceptExplanation[];
    return rows[0] ?? null;
  } catch {
    return null;
  }
}

export async function fetchConceptsWithExplanations(
  conceptIds: string[],
): Promise<Map<string, string[]>> {
  if (!sql || conceptIds.length === 0) return new Map();
  try {
    // Neon HTTP driver has flaky semantics for `ANY(${array})` parameter binding,
    // so we pull all rows and filter in JS. The table is small (~200 rows) and
    // this read happens at most once per /learn/[subject] render.
    const rows = (await sql`
      SELECT concept_id, ARRAY_AGG(DISTINCT language) AS langs
      FROM concept_explanations
      GROUP BY concept_id
    `) as Array<{ concept_id: string; langs: string[] }>;
    const wanted = new Set(conceptIds);
    return new Map(
      rows.filter((r) => wanted.has(r.concept_id)).map((r) => [r.concept_id, r.langs]),
    );
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchConceptsWithExplanations failed:', err);
    }
    return new Map();
  }
}

// ── AI-authored lessons (table: `lessons` + `lesson_questions`) ───────────────

export type LessonPointsLevel = '3pt' | '4pt' | '5pt' | 'hs_physics' | 'calc1' | 'la' | 'uni';

export interface LessonSection {
  kind:
    | 'intro'
    | 'theory'
    | 'worked_example'
    | 'pitfall'
    | 'practice_tip'
    | 'summary'
    | 'checkpoint'
    | 'method_guide'
    | 'before_exam'
    | 'exercise_set'
    | 'definition'
    | 'exam_problems'
    | 'why_matters';
  title_en: string;
  title_he: string;
  body_en_md: string;
  body_he_md: string;
  /** Minimum Bagrut level required to show this section. Omit = show to all. */
  level_min?: LessonPointsLevel;
  /** Override body text for a specific level (takes precedence over body_*_md). */
  body_by_level?: Partial<Record<LessonPointsLevel, { body_en_md: string; body_he_md: string }>>;
  /** For worked_example: difficulty level */
  difficulty?: 'easy' | 'medium' | 'hard';
  /** For worked_example: the sequential number (e.g., 1, 2, 3) */
  example_number?: number;
  /** For checkpoint: inline solution that's collapsed by default */
  checkpoint_solution_en?: string;
  checkpoint_solution_he?: string;
  /** For exercise_set: exercises organized by tier */
  exercises?: Array<{
    id: string;
    difficulty: 'easy' | 'medium' | 'hard';
    body_en: string;
    body_he: string;
    solution_en?: string;
    solution_he?: string;
    points?: number;
  }>;
  /** Makes the section one screen of a lesson read step by step. */
  step?: import('@/lib/lesson-steps').LessonStep;
}

export interface LessonAgentHints {
  key_insights?: string[];
  common_misconceptions?: Array<{
    wrong: string;
    correction: string;
    detect_phrase_en?: string;
    detect_phrase_he?: string;
  }>;
  skill_atoms_unlocked?: string[];
  prerequisites_to_check_before_teaching?: string[];
  tutor_pacing_hint?: string;
  coach_drill_skills?: string[];
  diagnostic_signals?: Record<string, string>;
  next_recommended?: string[];
}

export interface LevelFocusBlock {
  en: string;
  he: string;
  /** Which Bagrut questionnaires this concept appears in */
  bagrut_questionnaires?: string[];
  /** Specific skills expected at this level */
  skills?: string[];
  /** Skills NOT required at this level (present at higher levels) */
  not_required?: string[];
}

export interface LessonRow {
  id: string;
  concept_id: string;
  subject: string;
  level: string;
  math_track: string[];
  title_en: string;
  title_he: string;
  summary_en: string;
  summary_he: string;
  sections: LessonSection[];
  agent_hints: LessonAgentHints;
  est_minutes: number;
  author: string;
  version: number;
  /** @deprecated Separate-file-per-track is the standard; `level_focus` on lessons is not populated in v1. */
  level_focus?: Partial<Record<LessonPointsLevel, LevelFocusBlock>>;
  /** Pre-generated question bank per (skill_atom, level) pair */
  skill_atom_bank?: Record<string, Partial<Record<LessonPointsLevel, LessonQuestionRow[]>>>;
}

export type LessonQuestionKind =
  | 'mcq'
  | 'mcq_multi'
  | 'true_false'
  | 'open'
  | 'short_answer'
  | 'fill_blank'
  | 'numeric'
  | 'match'
  | 'ordering'
  | 'derivation';

export interface LessonAnswerPayload {
  // Common to many kinds; only some fields populated per kind.
  correct_indices?: number[];
  correct_bool?: boolean;
  acceptable_answers?: string[];
  case_sensitive?: boolean;
  /** Any way of writing the same value is right. */
  any_form?: boolean;
  left_en?: string[];
  left_he?: string[];
  right_en?: string[];
  right_he?: string[];
  /** Several stored shapes; read it with resolveMatchKey(). */
  correct_pairs?: number[] | [number, number][];
  pairs?: unknown;
  steps_en?: string[];
  steps_he?: string[];
  correct_order?: number[];
  expected_steps?: string[];
}

export interface LessonQuestionRow {
  id: string;
  lesson_id: string;
  ord: number;
  kind: LessonQuestionKind;
  difficulty: 'easy' | 'medium' | 'hard';
  stem_en: string;
  stem_he: string;
  options_en: string[] | null;
  options_he: string[] | null;
  correct_index: number | null;
  correct_answer: string | null;
  answer_payload: LessonAnswerPayload | null;
  rubric_en: string | null;
  rubric_he: string | null;
  explanation_en: string;
  explanation_he: string;
  skill_atoms: string[];
  /** Minimum Bagrut level for which this question is appropriate. Null = all levels. */
  points_level_min?: LessonPointsLevel | null;
}

export interface LessonWithQuestions {
  lesson: LessonRow;
  questions: LessonQuestionRow[];
}


async function fetchQuestionsForLesson(lessonDbId: string): Promise<LessonQuestionRow[]> {
  if (!sql) return [];
  return (await sql`
    SELECT id, lesson_id, ord, kind, difficulty,
           stem_en, stem_he, options_en, options_he,
           correct_index, correct_answer, answer_payload,
           rubric_en, rubric_he,
           explanation_en, explanation_he, skill_atoms,
           points_level_min
    FROM lesson_questions
    WHERE lesson_id = ${lessonDbId}
    ORDER BY ord ASC
  `) as LessonQuestionRow[];
}

async function hydrateLessonRow(lesson: LessonRow): Promise<LessonWithQuestions> {
  const questions = await fetchQuestionsForLesson(lesson.id);
  return { lesson, questions };
}

/**
 * mergeLessonWithBundle, but the ~29 MB static bundle is only loaded when it
 * would change the result (Neon row missing or thinner than the bundle).
 */
async function withBundleFallback(
  fromDb: LessonWithQuestions | null,
  conceptId: string,
): Promise<LessonWithQuestions | null> {
  if (!lessonNeedsBundle(fromDb, conceptId)) return fromDb;
  // Shows in the runtime logs when production still pays for the bundle, and why.
  logger.info('[lesson-bundle] used', { conceptId, reason: fromDb ? 'thinner in Neon' : 'not in Neon' });
  const { mergeLessonWithBundle } = await import('./lesson-bundle');
  return mergeLessonWithBundle(fromDb, conceptId);
}

/**
 * Loads a full authored lesson (sections + questions) by URL slug.
 *
 * Routes under `/app/lessons/l/[lessonId]` pass the **concept_id** slug
 * (e.g. `derivatives_intro`), not the internal UUID — we match both so
 * deep-links stay stable across re-seeds.
 */
export async function fetchLessonById(lessonId: string): Promise<LessonWithQuestions | null> {
  if (!sql) return withBundleFallback(null, lessonId);
  try {
    const lessonRows = (await sql`
      SELECT id, concept_id, subject, level, math_track,
             title_en, title_he, summary_en, summary_he,
             sections, agent_hints, est_minutes, author, version,
             level_focus, skill_atom_bank
      FROM lessons
      WHERE concept_id = ${lessonId}
         OR id::text = ${lessonId}
      LIMIT 1
    `) as LessonRow[];
    const lesson = lessonRows[0];
    const conceptId = lesson?.concept_id ?? lessonId;
    const fromDb = lesson ? await hydrateLessonRow(lesson) : null;
    return await withBundleFallback(fromDb, conceptId);
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchLessonById failed:', err);
    }
    return withBundleFallback(null, lessonId);
  }
}

/**
 * `forPrompt`: the lesson is only read as text (tutor pack, get_lesson tool).
 * An alias such as derivatives_chain_rule normally has no Neon row; then the
 * lesson behind it comes from Neon instead of the ~29 MB bundle. It keeps the
 * id the bundle gives it, because chat citations are checked against that id.
 * Question ids are Neon's, so callers that store or filter by question id must
 * not set this.
 */
export async function fetchLessonByConceptId(
  conceptId: string,
  { forPrompt = false }: { forPrompt?: boolean } = {},
): Promise<LessonWithQuestions | null> {
  const lessonId = forPrompt ? bundledLessonId(conceptId) : undefined;
  if (lessonId && lessonId !== conceptId) {
    const found = await fetchLessonByConceptId(lessonId);
    return found && { ...found, lesson: { ...found.lesson, id: lessonId } };
  }
  if (!sql) return withBundleFallback(null, conceptId);
  try {
    const lessonRows = (await sql`
      SELECT id, concept_id, subject, level, math_track,
             title_en, title_he, summary_en, summary_he,
             sections, agent_hints, est_minutes, author, version,
             level_focus, skill_atom_bank
      FROM lessons
      WHERE concept_id = ${conceptId}
      LIMIT 1
    `) as LessonRow[];
    const lesson = lessonRows[0];
    const fromDb = lesson ? await hydrateLessonRow(lesson) : null;
    return await withBundleFallback(fromDb, conceptId);
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchLessonByConceptId failed:', err);
    }
    return withBundleFallback(null, conceptId);
  }
}

/**
 * Questions from the lessons of these topics, open ones unless `kinds` says
 * otherwise. Each comes back under the topic that was asked for, also when that
 * is an alias.
 */
export async function fetchLessonQuestions(
  conceptIds: string[],
  /** Their own level's lesson is asked first, as on the lesson page. */
  level: string | null,
  kinds: LessonQuestionKind[] = ['open', 'derivation'],
): Promise<Array<LessonQuestionRow & { concept_id: string }>> {
  if (!sql || conceptIds.length === 0) return [];
  const lessonsOf = new Map(
    conceptIds.map((id) => [id, [resolveVariantLessonId(id, level), bundledLessonId(id) ?? id]]),
  );
  const rows = (await sql`
    SELECT l.concept_id, q.id::text AS id, q.lesson_id, q.ord, q.kind, q.difficulty,
           q.stem_en, q.stem_he, q.rubric_en, q.rubric_he,
           q.explanation_en, q.explanation_he, q.skill_atoms, q.points_level_min,
           q.options_en, q.options_he, q.correct_index, q.correct_answer, q.answer_payload
    FROM lesson_questions q
    JOIN lessons l ON l.id = q.lesson_id
    WHERE l.concept_id = ANY(${[...new Set([...lessonsOf.values()].flat())]}::text[])
      AND q.kind = ANY(${kinds}::text[])
    ORDER BY l.concept_id, q.ord
  `) as Array<LessonQuestionRow & { concept_id: string }>;
  return questionsByTopic(rows, lessonsOf);
}

/**
 * Lightweight fetch of agent hints for one or more concept IDs. Used by the
 * Tutor route to inject `key_insights`, `common_misconceptions`,
 * `tutor_pacing_hint`, and `detect_phrase_*` triggers into the system prompt
 * without paying for the full lesson body.
 */
export async function fetchLessonAgentHintsByConceptIds(
  conceptIds: string[],
): Promise<
  Array<{ concept_id: string; title_en: string; title_he: string; agent_hints: LessonAgentHints }>
> {
  if (conceptIds.length === 0) return [];

  const byConceptId = new Map<
    string,
    { concept_id: string; title_en: string; title_he: string; agent_hints: LessonAgentHints }
  >();

  // Neon only has rows for real lesson ids, so also ask for the lesson behind
  // an alias such as derivatives_chain_rule. Otherwise every alias looks
  // missing and loads the bundle.
  const lookupIds = [
    ...new Set(conceptIds.flatMap((id) => [id, bundledLessonId(id) ?? id])),
  ];

  if (sql) {
    try {
      const rows = (await sql`
        SELECT concept_id, title_en, title_he, agent_hints
        FROM lessons
        WHERE concept_id = ANY(${lookupIds}::text[])
      `) as Array<{
        concept_id: string;
        title_en: string;
        title_he: string;
        agent_hints: LessonAgentHints;
      }>;
      for (const row of rows) byConceptId.set(row.concept_id, row);
    } catch (err) {
      if (process.env.NODE_ENV !== 'production') {
        console.warn('fetchLessonAgentHintsByConceptIds failed:', err);
      }
    }
  }

  const resolved: Array<{
    concept_id: string;
    title_en: string;
    title_he: string;
    agent_hints: LessonAgentHints;
  }> = [];
  for (const conceptId of conceptIds) {
    const fromDb = byConceptId.get(conceptId) ?? null;
    if (fromDb && hasMeaningfulAgentHints(fromDb.agent_hints)) {
      resolved.push(fromDb);
      continue;
    }
    const lessonId = bundledLessonId(conceptId);
    if (!lessonId) continue;
    const behindAlias = byConceptId.get(lessonId);
    if (!fromDb && behindAlias && hasMeaningfulAgentHints(behindAlias.agent_hints)) {
      resolved.push(behindAlias);
      continue;
    }
    // Only a missing or empty Neon row needs the ~29 MB bundle.
    logger.info('[lesson-bundle] used', { conceptId, reason: 'hints missing in Neon' });
    const { resolveAgentHintsRow } = await import('./lesson-bundle');
    const row = resolveAgentHintsRow(conceptId, fromDb);
    if (row) resolved.push(row);
  }
  return resolved;
}

/**
 * Loads the minimal fields needed to grade a single question server-side.
 * Used by /api/lesson/answer so the client's `correct` flag can never be
 * trusted for objective question kinds.
 */
export async function fetchLessonQuestionForGrading(
  questionId: string,
): Promise<Pick<
  LessonQuestionRow,
  'id' | 'kind' | 'correct_index' | 'correct_answer' | 'answer_payload'
> | null> {
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT id, kind, correct_index, correct_answer, answer_payload
      FROM lesson_questions
      WHERE id = ${questionId}::uuid
      LIMIT 1
    `) as Array<Pick<
      LessonQuestionRow,
      'id' | 'kind' | 'correct_index' | 'correct_answer' | 'answer_payload'
    >>;
    return rows[0] ?? null;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchLessonQuestionForGrading failed:', err);
    }
    return null;
  }
}

/**
 * Server-side grader. Returns { correct, graded_by } where `graded_by` is
 * 'server' for objective kinds we can verify and 'self' for open/derivation
 * kinds that rely on the learner's self-assessment.
 */
export function gradeLessonAnswer(
  q: Pick<LessonQuestionRow, 'kind' | 'correct_index' | 'correct_answer' | 'answer_payload'>,
  userAnswer: unknown,
  clientCorrect: boolean | undefined,
): { correct: boolean; graded_by: 'server' | 'self'; reason?: string } {
  const arraysEqual = (a: number[], b: number[]) =>
    a.length === b.length && a.every((v, i) => v === b[i]);
  const setEqual = (a: number[], b: number[]) =>
    arraysEqual([...a].sort((x, y) => x - y), [...b].sort((x, y) => x - y));

  switch (q.kind) {
    case 'mcq': {
      const expected = coerceOptionIndex(q.correct_index);
      const picked = coerceOptionIndex(userAnswer);
      if (picked == null || expected == null) {
        return { correct: false, graded_by: 'server', reason: 'invalid answer' };
      }
      return { correct: picked === expected, graded_by: 'server' };
    }
    case 'mcq_multi': {
      const expected = (q.answer_payload?.correct_indices ?? [])
        .map((v) => coerceOptionIndex(v))
        .filter((v): v is number => v != null);
      const picked = Array.isArray(userAnswer)
        ? userAnswer
            .map((v) => coerceOptionIndex(v))
            .filter((v): v is number => v != null)
        : [];
      return { correct: setEqual(picked, expected), graded_by: 'server' };
    }
    case 'true_false': {
      const expected = resolveCorrectBool(q.answer_payload, {
        correct_answer: q.correct_answer,
      });
      const picked = coerceBooleanAnswer(userAnswer);
      if (picked == null || expected == null) {
        return { correct: false, graded_by: 'server', reason: 'invalid answer' };
      }
      return { correct: picked === expected, graded_by: 'server' };
    }
    case 'numeric': {
      if (typeof userAnswer !== 'string' || !q.correct_answer) {
        return { correct: false, graded_by: 'server', reason: 'invalid answer' };
      }
      return { correct: numericClose(userAnswer, q.correct_answer), graded_by: 'server' };
    }
    case 'fill_blank': {
      if (typeof userAnswer !== 'string' || !q.correct_answer) {
        return { correct: false, graded_by: 'server', reason: 'invalid answer' };
      }
      const accepted = getAcceptedAnswers(q.answer_payload?.acceptable_answers, q.correct_answer);
      return {
        correct: answersMatch(userAnswer, accepted),
        graded_by: 'server',
      };
    }
    case 'short_answer': {
      if (typeof userAnswer !== 'string') {
        return { correct: false, graded_by: 'server', reason: 'invalid answer' };
      }
      const accepted = getAcceptedAnswers(q.answer_payload?.acceptable_answers, q.correct_answer);
      return {
        correct: shortAnswerMatches(userAnswer, accepted, q.answer_payload),
        graded_by: 'server',
      };
    }
    case 'match': {
      return {
        correct: isMatchAnswerCorrect(q.answer_payload, userAnswer),
        graded_by: 'server',
        ...(resolveMatchKey(q.answer_payload) ? {} : { reason: 'no answer key' }),
      };
    }
    case 'ordering': {
      const expected = q.answer_payload?.correct_order ?? [];
      const userOrder = Array.isArray(userAnswer)
        ? (userAnswer as unknown[]).filter((v): v is number => typeof v === 'number')
        : [];
      return {
        correct: userOrder.length === expected.length && arraysEqual(userOrder, expected),
        graded_by: 'server',
      };
    }
    case 'open':
    case 'derivation': {
      // No server-side grader for free-form answers yet; fall back to the
      // learner's self-assessment. A future Grader-agent pass could re-score
      // these against `rubric_en` / `explanation_en` and overwrite.
      return { correct: Boolean(clientCorrect), graded_by: 'self' };
    }
    default:
      return { correct: Boolean(clientCorrect), graded_by: 'self', reason: 'unknown kind' };
  }
}

export async function fetchLessonAvailability(
  conceptIds: string[],
): Promise<Set<string>> {
  if (!sql || conceptIds.length === 0) return new Set();
  try {
    const rows = (await sql`
      SELECT concept_id FROM lessons
    `) as Array<{ concept_id: string }>;
    const wanted = new Set(conceptIds);
    return new Set(rows.map((r) => r.concept_id).filter((id) => wanted.has(id)));
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchLessonAvailability failed:', err);
    }
    return new Set();
  }
}

export interface LessonMeta {
  /** Lesson UUID (table `lessons.id`). */
  id: string;
  concept_id: string;
  subject: string;
  math_track: string[];
  /** Display titles + estimated minutes — added so the /app dashboard can
   *  render real recent-lesson tiles without a second query. */
  title_en: string | null;
  title_he: string | null;
  est_minutes: number | null;
}

/**
 * Returns metadata for any lessons whose `concept_id` is in `conceptIds`.
 * Used by the subject page to decide which concept tiles to show and
 * which math-track (3pt/4pt/5pt) variants to surface.
 */
export async function fetchLessonMetaByConceptIds(
  conceptIds: string[],
): Promise<Map<string, LessonMeta>> {
  const out = new Map<string, LessonMeta>();
  if (!sql || conceptIds.length === 0) return out;
  try {
    const rows = (await sql`
      SELECT id::text, concept_id, subject,
             COALESCE(math_track, '{}'::text[]) AS math_track,
             title_en, title_he, est_minutes
      FROM lessons
      WHERE concept_id = ANY(${conceptIds}::text[])
    `) as Array<LessonMeta>;
    for (const r of rows) out.set(r.concept_id, r);
    return out;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('fetchLessonMetaByConceptIds failed:', err);
    }
    return out;
  }
}

export async function recordLessonAnswer(args: {
  learnerId: string;
  lessonId: string;
  questionId: string;
  conceptId: string;
  correct: boolean;
  skillAtoms: string[];
  timeSpentS?: number | null;
}): Promise<void> {
  const s = requireSql();
  const { learnerId, lessonId, questionId, conceptId, correct, skillAtoms } = args;

  await s`
    INSERT INTO quiz_responses (id, quiz_id, quiz_type, item_id, chosen, correct, created_at)
    VALUES (gen_random_uuid(), ${lessonId}::uuid, 'lesson', ${questionId}::uuid, '', ${correct}, NOW())
  `;

  await applyPracticeMasteryUpdate(learnerId, conceptId, correct, skillAtoms);
}

/**
 * Record mastery + skill_practice from an ephemeral custom quiz item.
 * Skips lesson_questions lookup and quiz_responses (no durable question row).
 */
export async function recordCustomQuizPractice(args: {
  learnerId: string;
  conceptId: string;
  correct: boolean;
  skillAtoms: string[];
}): Promise<void> {
  const { learnerId, conceptId, correct, skillAtoms } = args;
  await applyPracticeMasteryUpdate(learnerId, conceptId, correct, skillAtoms);
}

async function applyPracticeMasteryUpdate(
  learnerId: string,
  conceptId: string,
  correct: boolean,
  skillAtoms: string[],
): Promise<void> {
  const s = requireSql();
  const newScore = correct ? 0.75 : 0.35;
  await s`
    INSERT INTO concept_mastery (learner_id, concept_id, score, data_points, last_activity, created_at)
    VALUES (${learnerId}, ${conceptId}, ${newScore}, 1, NOW(), NOW())
    ON CONFLICT (learner_id, concept_id) DO UPDATE SET
      score = (concept_mastery.score * concept_mastery.data_points + ${newScore}) /
              (concept_mastery.data_points + 1),
      data_points = concept_mastery.data_points + 1,
      last_activity = NOW()
  `;

  for (const atom of skillAtoms) {
    if (!atom || typeof atom !== 'string') continue;
    await s`
      INSERT INTO skill_practice (learner_id, skill_atom, attempts, successes, last_practiced)
      VALUES (${learnerId}, ${atom}, 1, ${correct ? 1 : 0}, NOW())
      ON CONFLICT (learner_id, skill_atom) DO UPDATE SET
        attempts = skill_practice.attempts + 1,
        successes = skill_practice.successes + ${correct ? 1 : 0},
        last_practiced = NOW()
    `;
  }

  void import('./adaptive-plan-refresh').then(({ scheduleAdaptivePlanRefresh }) => {
    scheduleAdaptivePlanRefresh(learnerId, 'mastery_update');
  });

  void import('./learner-xp').then(({ maybeAwardMasteryXp, maybeAwardStreakXp }) => {
    void maybeAwardMasteryXp(learnerId, conceptId);
    void maybeAwardStreakXp(learnerId);
  });
}

// ── Learner persona (CLAUDE.md-style, shared across every agent) ─────────────

/**
 * Per-learner, free-form persona string. Agents read it on every turn as the
 * "what this learner is like" baseline; the Memory Steward (and any agent
 * promoted to do so) is allowed to rewrite or append. PII is stripped before
 * write — never store learner names, contact details, or other identifiers.
 *
 * Recommended structure (kept short, < 1200 chars, markdown):
 *
 *   ## How they talk
 *   - Casual Hebrew; uses English math terms; types fast and short.
 *
 *   ## How they like explanations
 *   - One worked example first, then the rule. Hates dense definitions.
 *
 *   ## Triggers / preferences
 *   - Anxiety spikes near exam dates → soften tone.
 *   - Prefers physics intuition over pure math abstraction.
 *
 *   ## Recent observations (last 7d)
 *   - Got SSS vs. SSA confused twice (2026-06-25).
 */
export interface LearnerPersona {
  learner_id: string;
  text: string | null;
  updated_at: string | null;
}

export async function getLearnerPersona(
  learnerId: string,
): Promise<LearnerPersona | null> {
  if (!sql) return null;
  try {
    const rows = (await sql`
      SELECT learner_id,
             learner_persona AS text,
             learner_persona_updated_at AS updated_at
      FROM learner_profiles
      WHERE learner_id = ${learnerId}
      LIMIT 1
    `) as Array<LearnerPersona>;
    return rows[0] ?? null;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getLearnerPersona failed', err);
    }
    return null;
  }
}

/**
 * Overwrite (full replace) the learner persona. We cap at 4000 chars so a
 * runaway agent can't blow out the prompt budget.
 */
export async function setLearnerPersona(
  learnerId: string,
  text: string,
): Promise<void> {
  if (!sql) return;
  const clamped = fitPersona(text);
  await sql`
    UPDATE learner_profiles
    SET learner_persona = ${clamped},
        learner_persona_updated_at = NOW(),
        updated_at = NOW()
    WHERE learner_id = ${learnerId}
  `;
}

/**
 * Append a single bullet line to the learner persona under the given section
 * heading (creating the section if it doesn't exist). See `addPersonaLine` for
 * what happens to repeated lines and when the text is full.
 */
export async function appendLearnerPersonaLine(
  learnerId: string,
  section: string,
  line: string,
): Promise<void> {
  if (!sql) return;
  for (let attempt = 0; attempt < 8; attempt += 1) {
    if (attempt > 0) await new Promise((r) => setTimeout(r, Math.random() * 30 * attempt));
    // Read here, not with getLearnerPersona: that answers null when the read fails,
    // and the save below would then replace the whole text with this one line.
    const rows = (await sql`
      SELECT learner_persona AS text FROM learner_profiles WHERE learner_id = ${learnerId}
    `) as Array<{ text: string | null }>;
    if (!rows[0]) return;
    const cur = rows[0].text ?? '';
    const next = addPersonaLine(cur, section, line);
    if (next === cur || (await replaceLearnerPersona(learnerId, cur, next))) return;
  }
  throw new Error('learner persona kept changing, line not saved');
}

/** Saves only over the text that was read. False when someone else saved first. */
async function replaceLearnerPersona(learnerId: string, read: string, next: string): Promise<boolean> {
  const rows = (await requireSql()`
    UPDATE learner_profiles
    SET learner_persona = ${fitPersona(next)}, learner_persona_updated_at = NOW(), updated_at = NOW()
    WHERE learner_id = ${learnerId} AND COALESCE(learner_persona, '') = ${read}::text
    RETURNING learner_id
  `) as unknown[];
  return rows.length > 0;
}

// ── Per-(learner, agent) cumulative additive notes ──────────────────────────

export interface LearnerAgentNote {
  id: string;
  learner_id: string;
  agent: string;
  kind: string;
  content: string;
  importance: number;
  related_concept_id: string | null;
  source_turn_id: string | null;
  created_at: string;
  last_referenced_at: string | null;
}

/**
 * Read the top-K most-useful notes for (learner, agent). Sorted by importance
 * desc, then created_at desc. Filters out archived + superseded rows. Each
 * agent only sees its OWN scratchpad — never another agent's.
 */
export async function fetchAgentNotes(
  learnerId: string,
  agent: string,
  limit = 8,
): Promise<LearnerAgentNote[]> {
  if (!sql) return [];
  try {
    const rows = (await sql`
      SELECT id::text, learner_id, agent, kind, content, importance,
             related_concept_id, source_turn_id::text AS source_turn_id,
             created_at, last_referenced_at
      FROM learner_agent_notes
      WHERE learner_id = ${learnerId}
        AND agent = ${agent}
        AND archived_at IS NULL
        AND superseded_by IS NULL
      ORDER BY importance DESC, created_at DESC
      LIMIT ${limit}
    `) as LearnerAgentNote[];
    return rows;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] fetchAgentNotes failed', err);
    }
    return [];
  }
}

export interface NewAgentNote {
  kind?: string;            // 'observation' | 'preference' | 'strategy' | 'open_question' | …
  content: string;
  importance?: number;      // 1..5; default 3
  related_concept_id?: string | null;
  source_turn_id?: string | null;
}

/**
 * Append a new note for (learner, agent). Returns the new note id. Caller
 * is expected to clamp `content` to a reasonable length (we hard-cap at 600).
 */
export async function appendAgentNote(
  learnerId: string,
  agent: string,
  note: NewAgentNote,
): Promise<string | null> {
  if (!sql) return null;
  const id = randomUUID();
  const content = note.content.slice(0, 600);
  const importance = Math.max(1, Math.min(5, note.importance ?? 3));
  try {
    await sql`
      INSERT INTO learner_agent_notes
        (id, learner_id, agent, kind, content, importance,
         related_concept_id, source_turn_id, created_at)
      VALUES
        (${id}, ${learnerId}, ${agent}, ${note.kind ?? 'observation'},
         ${content}, ${importance},
         ${note.related_concept_id ?? null},
         ${note.source_turn_id ?? null},
         NOW())
    `;
    return id;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] appendAgentNote failed', err);
    }
    return null;
  }
}

/**
 * Mark a note as superseded by another, or archive it. Used by the dreaming /
 * consolidation pass and by agents that explicitly want to retract a stale
 * note.
 */
export async function supersedeAgentNote(
  learnerId: string,
  noteId: string,
  by: string | null,
): Promise<void> {
  if (!sql) return;
  // The id can come from a request, so the owner is always part of the match.
  if (by) {
    await sql`UPDATE learner_agent_notes SET superseded_by = ${by}::uuid
              WHERE id = ${noteId}::uuid AND learner_id = ${learnerId}`;
  } else {
    await sql`UPDATE learner_agent_notes SET archived_at = NOW()
              WHERE id = ${noteId}::uuid AND learner_id = ${learnerId}`;
  }
}

/**
 * Returns counts of (learner, agent) live notes — used by the dreaming
 * endpoint to decide whether a consolidation pass is needed.
 */
export async function countAgentNotes(
  learnerId: string,
  agent: string,
): Promise<number> {
  if (!sql) return 0;
  const rows = (await sql`
    SELECT COUNT(*)::int AS n
    FROM learner_agent_notes
    WHERE learner_id = ${learnerId} AND agent = ${agent}
      AND archived_at IS NULL AND superseded_by IS NULL
  `) as Array<{ n: number }>;
  return rows[0]?.n ?? 0;
}

// ── Activity streak (used by /dashboard) ────────────────────────────────────

export interface LearnerStreak {
  current_days: number;
  longest_days: number;
  last_active: string | null;
  active_today: boolean;
  active_days_last_30: number;
}

/**
 * Compute the learner's activity streak by union-ing every "something
 * happened" signal that carries a `learner_id`:
 *
 *   - `chat_turns.created_at` (any message sent or received)
 *   - `concept_mastery.last_activity` (bumped by every diagnostic /
 *     lesson / quiz answer that touches a concept)
 *   - `skill_practice.last_practiced` (bumped by every atom-tagged answer)
 *
 * A day counts as active if any of these fired during the learner's local
 * day (we treat the DB's `CURRENT_DATE` as the local day — good enough
 * until per-learner timezones land).
 *
 * NOTE on `quiz_responses`: this table has no `learner_id` column, so we
 * can't filter it directly. Instead, every learner-affecting `quiz_responses`
 * insert is paired with a `concept_mastery` upsert (see `recordLessonAnswer`,
 * `recordDiagnosticAnswer`), which means `concept_mastery.last_activity`
 * already captures the quiz signal transitively.
 */
export async function getLearnerStreak(learnerId: string): Promise<LearnerStreak> {
  if (!sql) {
    return {
      current_days: 0,
      longest_days: 0,
      last_active: null,
      active_today: false,
      active_days_last_30: 0,
    };
  }
  try {
    await ensureTestAttemptsTable().catch(() => false);
    const rows = (await sql`
      WITH days AS (
        SELECT DISTINCT date_trunc('day', created_at)::date AS d
        FROM chat_turns WHERE learner_id = ${learnerId}
        UNION
        SELECT DISTINCT date_trunc('day', last_activity)::date
        FROM concept_mastery WHERE learner_id = ${learnerId} AND last_activity IS NOT NULL
        UNION
        SELECT DISTINCT date_trunc('day', last_practiced)::date
        FROM skill_practice WHERE learner_id = ${learnerId} AND last_practiced IS NOT NULL
        UNION
        SELECT DISTINCT date_trunc('day', created_at)::date
        FROM test_attempts WHERE learner_id = ${learnerId}
      ),
      ordered AS (
        SELECT d, ROW_NUMBER() OVER (ORDER BY d) AS rn FROM days
      ),
      runs AS (
        SELECT d, d - (rn || ' days')::interval AS grp FROM ordered
      ),
      run_lengths AS (
        SELECT grp, COUNT(*) AS c, MAX(d) AS last_d FROM runs GROUP BY grp
      )
      SELECT
        (SELECT MAX(d)::text FROM days) AS last_active,
        EXISTS (SELECT 1 FROM days WHERE d = CURRENT_DATE) AS active_today,
        (SELECT COUNT(*) FROM days WHERE d >= CURRENT_DATE - 29) AS active_days_last_30,
        COALESCE((
          SELECT c FROM run_lengths
          WHERE last_d >= CURRENT_DATE - 1
          ORDER BY last_d DESC LIMIT 1
        ), 0) AS current_days,
        COALESCE((SELECT MAX(c) FROM run_lengths), 0) AS longest_days
    `) as Array<{
      last_active: string | null;
      active_today: boolean;
      active_days_last_30: number;
      current_days: number;
      longest_days: number;
    }>;
    const r = rows[0];
    return {
      current_days: Number(r?.current_days ?? 0),
      longest_days: Number(r?.longest_days ?? 0),
      last_active: r?.last_active ?? null,
      active_today: Boolean(r?.active_today),
      active_days_last_30: Number(r?.active_days_last_30 ?? 0),
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getLearnerStreak failed', err);
    }
    return {
      current_days: 0,
      longest_days: 0,
      last_active: null,
      active_today: false,
      active_days_last_30: 0,
    };
  }
}

export interface RecentActivityItem {
  kind: 'chat' | 'lesson' | 'quiz';
  agent: string | null;
  concept_id: string | null;
  detail: string;
  created_at: string;
}

/**
 * Returns the learner's last N "real" actions across chat, concept-level
 * answers (from `concept_mastery.last_activity`), and atom practice
 * (from `skill_practice.last_practiced`).
 *
 * We don't query `quiz_responses` directly because it has no `learner_id`
 * column — but every quiz/lesson answer bumps `concept_mastery`, so the
 * activity is captured via the concept stream.
 */
export async function getRecentActivity(
  learnerId: string,
  limit = 8,
): Promise<RecentActivityItem[]> {
  if (!sql) return [];
  try {
    await ensureTestAttemptsTable().catch(() => false);
    const rows = (await sql`
      WITH unioned AS (
        SELECT 'chat'::text AS kind, agent::text AS agent, NULL::text AS concept_id,
               left(content, 80) AS detail, created_at
        FROM chat_turns
        WHERE learner_id = ${learnerId} AND role = 'user'
        UNION ALL
        SELECT 'lesson'::text AS kind, NULL::text AS agent, concept_id::text AS concept_id,
               'practiced ' || COALESCE(concept_id, '')
                 || ' (mastery ' || ROUND(score::numeric * 100)::text || '%)' AS detail,
               last_activity AS created_at
        FROM concept_mastery
        WHERE learner_id = ${learnerId} AND last_activity IS NOT NULL
        UNION ALL
        SELECT 'quiz'::text AS kind, NULL::text AS agent, NULL::text AS concept_id,
               'practiced atom ' || skill_atom
                 || ' (' || successes::text || '/' || attempts::text || ')' AS detail,
               last_practiced AS created_at
        FROM skill_practice
        WHERE learner_id = ${learnerId} AND last_practiced IS NOT NULL
        UNION ALL
        SELECT 'quiz'::text AS kind, NULL::text AS agent, NULL::text AS concept_id,
               'test ' || COALESCE(kind, 'quiz')
                 || ' (score ' || ROUND(COALESCE(score, 0)::numeric * 100)::text || '%)' AS detail,
               created_at
        FROM test_attempts
        WHERE learner_id = ${learnerId}
      )
      SELECT kind, agent, concept_id, detail, created_at::text AS created_at
      FROM unioned
      ORDER BY created_at DESC
      LIMIT ${limit}
    `) as RecentActivityItem[];
    return rows;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getRecentActivity failed', err);
    }
    return [];
  }
}

// ── 30-day activity heatmap + this-week recap ────────────────────────────────

export interface DailyActivity {
  /** ISO date (YYYY-MM-DD) in UTC. */
  date: string;
  /** Total signals for that day across chat + concept + atom streams. */
  count: number;
}

/**
 * Returns one row per day for the last `days` calendar days (default 30),
 * INCLUDING zero-count days so the heatmap can render a stable grid. Counts
 * are the sum of three signals on that day:
 *   - chat_turns from the learner (role='user')
 *   - distinct concepts whose mastery was touched
 *   - distinct skill atoms practiced
 *
 * The series is ordered oldest → newest, so the UI can lay it out left-to-right.
 */
export async function getDailyActivity(
  learnerId: string,
  days = 30,
): Promise<DailyActivity[]> {
  if (!sql) return [];
  try {
    await ensureTestAttemptsTable().catch(() => false);
    const rows = (await sql`
      WITH series AS (
        SELECT generate_series(
          (CURRENT_DATE - (${days - 1}::int))::date,
          CURRENT_DATE::date,
          interval '1 day'
        )::date AS d
      ),
      chat_d AS (
        SELECT date_trunc('day', created_at)::date AS d, COUNT(*)::int AS n
        FROM chat_turns
        WHERE learner_id = ${learnerId} AND role = 'user'
          AND created_at >= CURRENT_DATE - (${days - 1}::int)
        GROUP BY 1
      ),
      mastery_d AS (
        SELECT date_trunc('day', last_activity)::date AS d, COUNT(DISTINCT concept_id)::int AS n
        FROM concept_mastery
        WHERE learner_id = ${learnerId} AND last_activity IS NOT NULL
          AND last_activity >= CURRENT_DATE - (${days - 1}::int)
        GROUP BY 1
      ),
      atom_d AS (
        SELECT date_trunc('day', last_practiced)::date AS d, COUNT(DISTINCT skill_atom)::int AS n
        FROM skill_practice
        WHERE learner_id = ${learnerId} AND last_practiced IS NOT NULL
          AND last_practiced >= CURRENT_DATE - (${days - 1}::int)
        GROUP BY 1
      ),
      test_d AS (
        SELECT date_trunc('day', created_at)::date AS d, COUNT(*)::int AS n
        FROM test_attempts
        WHERE learner_id = ${learnerId}
          AND created_at >= CURRENT_DATE - (${days - 1}::int)
        GROUP BY 1
      )
      SELECT to_char(s.d, 'YYYY-MM-DD') AS date,
             (COALESCE(c.n, 0) + COALESCE(m.n, 0) + COALESCE(a.n, 0) + COALESCE(t.n, 0))::int AS count
      FROM series s
      LEFT JOIN chat_d c ON c.d = s.d
      LEFT JOIN mastery_d m ON m.d = s.d
      LEFT JOIN atom_d a ON a.d = s.d
      LEFT JOIN test_d t ON t.d = s.d
      ORDER BY s.d ASC
    `) as DailyActivity[];
    return rows;
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getDailyActivity failed', err);
    }
    return [];
  }
}

export interface WeeklyRecap {
  /** Monday of the current ISO week in UTC (YYYY-MM-DD). */
  week_start: string;
  /** Sunday of the current ISO week in UTC (YYYY-MM-DD). */
  week_end: string;
  chat_turns: number;
  concepts_touched: number;
  atoms_practiced: number;
  mastery_gain: number;
  best_day: { date: string; count: number } | null;
}

/**
 * Recap of the current ISO week (Mon→Sun, UTC) — used by the dashboard
 * "this week" panel. All counts are confined to the current week so a
 * fresh week starts clean.
 */
export async function getWeeklyRecap(learnerId: string): Promise<WeeklyRecap> {
  const empty: WeeklyRecap = {
    week_start: '',
    week_end: '',
    chat_turns: 0,
    concepts_touched: 0,
    atoms_practiced: 0,
    mastery_gain: 0,
    best_day: null,
  };
  if (!sql) return empty;
  try {
    const rows = (await sql`
      WITH bounds AS (
        SELECT
          (date_trunc('week', CURRENT_DATE))::date AS week_start,
          (date_trunc('week', CURRENT_DATE) + interval '6 days')::date AS week_end
      ),
      chat_count AS (
        SELECT COUNT(*)::int AS n
        FROM chat_turns, bounds
        WHERE learner_id = ${learnerId}
          AND role = 'user'
          AND created_at >= bounds.week_start
          AND created_at <  bounds.week_end + interval '1 day'
      ),
      concept_count AS (
        SELECT COUNT(DISTINCT concept_id)::int AS n,
               COALESCE(SUM(GREATEST(score::numeric, 0)), 0)::numeric AS mastery_sum
        FROM concept_mastery, bounds
        WHERE learner_id = ${learnerId}
          AND last_activity IS NOT NULL
          AND last_activity >= bounds.week_start
          AND last_activity <  bounds.week_end + interval '1 day'
      ),
      atom_count AS (
        SELECT COUNT(DISTINCT skill_atom)::int AS n
        FROM skill_practice, bounds
        WHERE learner_id = ${learnerId}
          AND last_practiced IS NOT NULL
          AND last_practiced >= bounds.week_start
          AND last_practiced <  bounds.week_end + interval '1 day'
      ),
      per_day AS (
        SELECT date_trunc('day', created_at)::date AS d, COUNT(*)::int AS n
        FROM chat_turns, bounds
        WHERE learner_id = ${learnerId}
          AND created_at >= bounds.week_start
          AND created_at <  bounds.week_end + interval '1 day'
        GROUP BY 1
      ),
      best AS (
        SELECT to_char(d, 'YYYY-MM-DD') AS date, n AS count
        FROM per_day ORDER BY n DESC LIMIT 1
      )
      SELECT
        to_char((SELECT week_start FROM bounds), 'YYYY-MM-DD') AS week_start,
        to_char((SELECT week_end   FROM bounds), 'YYYY-MM-DD') AS week_end,
        (SELECT n FROM chat_count) AS chat_turns,
        (SELECT n FROM concept_count) AS concepts_touched,
        (SELECT n FROM atom_count) AS atoms_practiced,
        ROUND((SELECT mastery_sum FROM concept_count) * 100)::int AS mastery_gain,
        (SELECT date FROM best) AS best_date,
        (SELECT count FROM best) AS best_count
    `) as Array<{
      week_start: string;
      week_end: string;
      chat_turns: number;
      concepts_touched: number;
      atoms_practiced: number;
      mastery_gain: number;
      best_date: string | null;
      best_count: number | null;
    }>;
    const r = rows[0];
    if (!r) return empty;
    return {
      week_start: r.week_start,
      week_end: r.week_end,
      chat_turns: Number(r.chat_turns ?? 0),
      concepts_touched: Number(r.concepts_touched ?? 0),
      atoms_practiced: Number(r.atoms_practiced ?? 0),
      mastery_gain: Number(r.mastery_gain ?? 0),
      best_day: r.best_date
        ? { date: r.best_date, count: Number(r.best_count ?? 0) }
        : null,
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getWeeklyRecap failed', err);
    }
    return empty;
  }
}

// ── /app dashboard real stats ────────────────────────────────────────────────

export interface LearnerStatsTile {
  /** Consecutive-day streak (delegates to getLearnerStreak.current_days). */
  streak_days: number;
  /** Number of distinct concepts with mastery score >= 0.7. */
  lessons_completed: number;
  /** Derived "level" — gameification number. Stays at 1 until the learner
   *  has logged real activity, then grows with completed concepts +
   *  practiced atoms so the number actually moves. */
  level: number;
}

export interface DashboardRecentLesson {
  /** lesson_id from `lessons` if we have an authored lesson for this concept,
   *  otherwise null — in that case the UI should link to /learn/<subject>. */
  id: string | null;
  concept_id: string;
  title: string;
  title_he: string | null;
  subject: string;
  progress: number; // 0..1
  est_minutes: number | null;
  last_activity: string; // ISO
}

export interface DashboardMasteryItem {
  concept_id: string;
  name: string;
  name_he: string | null;
  score: number;
}

export interface DashboardSnapshot {
  stats: LearnerStatsTile;
  recent_lessons: DashboardRecentLesson[];
  mastery_summary: DashboardMasteryItem[];
}

const EMPTY_DASHBOARD: DashboardSnapshot = {
  stats: { streak_days: 0, lessons_completed: 0, level: 1 },
  recent_lessons: [],
  mastery_summary: [],
};

/**
 * Returns the real numbers behind the /app dashboard tiles + lists for one
 * learner. Pulls EVERYTHING from Neon — no mock fallback. Brand-new learners
 * get an all-zero snapshot, so the UI is forced to render the "no activity
 * yet" empty state instead of the legacy "Introduction to Fractions" mock.
 *
 * "Lessons completed" = count of concepts where the learner's `concept_mastery.score`
 * is >= 0.7. "Level" = 1 + floor(total_xp / 100) from the XP ledger.
 *
 * `recent_lessons` is built from `concept_mastery.last_activity` joined with
 * the in-process KG (for bilingual names) and `lessons` (for the
 * authored-lesson id + est_minutes). Items without an authored lesson still
 * appear, with `id = null`; the UI then links to /learn/<subject>.
 */
export async function getDashboardSnapshot(
  learnerId: string,
): Promise<DashboardSnapshot> {
  if (!sql) return EMPTY_DASHBOARD;
  try {
    const { ensureXpSnapshot } = await import('./learner-xp');
    const [streak, masteryRowsRaw, atomCountRowsRaw, xpSnap] = await Promise.all([
      getLearnerStreak(learnerId).catch(() => ({
        current_days: 0,
        longest_days: 0,
        last_active: null,
        active_today: false,
        active_days_last_30: 0,
      })),
      sql`
        SELECT concept_id, score::float AS score, last_activity
        FROM concept_mastery
        WHERE learner_id = ${learnerId}
        ORDER BY last_activity DESC NULLS LAST
        LIMIT 30
      `,
      sql`
        SELECT COUNT(*)::int AS n
        FROM skill_practice
        WHERE learner_id = ${learnerId} AND attempts > 0
      `,
      ensureXpSnapshot(learnerId).catch(() => ({
        total_xp: 0,
        level: 1,
        into_level: 0,
        to_next: 100,
        week_xp: 0,
        recent: [],
      })),
    ]);
    const allMastery = masteryRowsRaw as Array<{
      concept_id: string;
      score: number;
      last_activity: string | null;
    }>;
    const atomCountRows = atomCountRowsRaw as Array<{ n: number }>;
    const completed = allMastery.filter((r) => Number(r.score) >= 0.7).length;
    const atomsPracticed = atomCountRows[0]?.n ?? 0;
    void atomsPracticed;
    const level = xpSnap.level;

    // Lesson availability for the top recent concepts so we can deep-link.
    const conceptsForLessons = allMastery.slice(0, 6).map((r) => r.concept_id);
    const lessonMeta = conceptsForLessons.length
      ? await fetchLessonMetaByConceptIds(conceptsForLessons)
      : new Map<string, LessonMeta>();

    const recent_lessons: DashboardRecentLesson[] = allMastery
      .slice(0, 6)
      .filter((r) => r.last_activity != null)
      .map((r) => {
        const kgInfo = kgById[r.concept_id];
        const meta = lessonMeta.get(r.concept_id) ?? null;
        const titles = resolveConceptTitles(r.concept_id, meta);
        return {
          id: meta?.id ?? null,
          concept_id: r.concept_id,
          title: titles.title_en,
          title_he: titles.title_he,
          subject: kgInfo?.subject ?? inferSubject(r.concept_id, []),
          progress: Number(r.score),
          est_minutes: meta?.est_minutes ?? null,
          last_activity: r.last_activity as string,
        };
      });

    // Top-5 mastery items by score (desc, then by recency).
    const mastery_summary: DashboardMasteryItem[] = [...allMastery]
      .sort((a, b) => {
        const d = Number(b.score) - Number(a.score);
        if (d !== 0) return d;
        return (
          new Date(b.last_activity ?? 0).getTime() -
          new Date(a.last_activity ?? 0).getTime()
        );
      })
      .slice(0, 5)
      .map((r) => {
        const titles = resolveConceptTitles(r.concept_id);
        return {
          concept_id: r.concept_id,
          name: titles.title_en,
          name_he: titles.title_he,
          score: Number(r.score),
        };
      });

    return {
      stats: {
        streak_days: streak.current_days,
        lessons_completed: completed,
        level,
      },
      recent_lessons,
      mastery_summary,
    };
  } catch (err) {
    console.warn('[neon-db] getDashboardSnapshot failed', loggableError(err));
    throw new NeonQueryFailedError('getDashboardSnapshot', err);
  }
}

/** Maps internal dashboard snapshot → legacy `/api/dashboard` JSON shape. */
export function mapDashboardSnapshotToLearnerDashboard(
  snap: DashboardSnapshot,
): LearnerDashboard {
  return {
    recent_lessons: snap.recent_lessons.map((l) => ({
      id: l.id ?? l.concept_id,
      title: l.title,
      progress: l.progress,
      last_accessed_at: l.last_activity,
      est_minutes: l.est_minutes ?? 20,
    })),
    mastery_summary: snap.mastery_summary.map((m) => ({
      concept_id: m.concept_id,
      concept_name: m.name,
      score: m.score,
    })),
  };
}

// ── /app/progress real stats ──────────────────────────────────────────────────

export interface ProgressConceptRow {
  concept_id: string;
  concept_name: string;
  concept_name_he: string | null;
  current_score: number;
  history: Array<{ date: string; score: number }>;
}

export interface ProgressSnapshot {
  streak: LearnerStreak;
  /**
   * @deprecated Estimated study minutes (chat×4 + mastery×20). Prefer total_xp.
   * Kept for educator legacy fields until callers migrate.
   */
  total_minutes: number;
  /** Durable gamification XP (ledger). */
  total_xp: number;
  /** Level = 1 + floor(total_xp / 100). */
  level: number;
  /** XP earned within the current level (0..99). */
  xp_into_level: number;
  /** XP remaining until next level. */
  xp_to_next: number;
  /** Concepts where mastery score >= 0.7 (plan/subject scoped when possible). */
  lessons_completed: number;
  /** Average mastery across scoped concepts (0–1). */
  avg_mastery: number;
  atoms_practiced: number;
  concepts: ProgressConceptRow[];
  daily_activity: DailyActivity[];
  weekly_recap: WeeklyRecap;
  recent_activity: RecentActivityItem[];
}

const EMPTY_STREAK: LearnerStreak = {
  current_days: 0,
  longest_days: 0,
  last_active: null,
  active_today: false,
  active_days_last_30: 0,
};

function emptyProgressSnapshot(): ProgressSnapshot {
  return {
    streak: { ...EMPTY_STREAK },
    total_minutes: 0,
    total_xp: 0,
    level: 1,
    xp_into_level: 0,
    xp_to_next: 100,
    lessons_completed: 0,
    avg_mastery: 0,
    atoms_practiced: 0,
    concepts: [],
    daily_activity: [],
    weekly_recap: {
      week_start: '',
      week_end: '',
      chat_turns: 0,
      concepts_touched: 0,
      atoms_practiced: 0,
      mastery_gain: 0,
      best_day: null,
    },
    recent_activity: [],
  };
}

/**
 * Returns progress data for `/app/progress` sourced entirely from Neon.
 * Eliminates the dependency on the optional Render `/v1/progress` endpoint
 * so the Progress page always shows the same numbers as the main dashboard.
 *
 * Mastery rows are filtered to the learner's active plan when one exists,
 * otherwise to enrolled subjects — same scope as the Memory tab.
 *
 * Primary engagement metric is `total_xp` (ledger). `total_minutes` remains a
 * legacy estimate for educator compatibility only.
 */
/** Coerce Neon timestamp (string | Date) to YYYY-MM-DD; never throws. */
function toIsoDateKey(value: unknown): string | null {
  if (value == null || value === '') return null;
  try {
    if (typeof value === 'string') {
      const s = value.trim();
      if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s.slice(0, 10);
      const d = new Date(s);
      return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
    }
    if (value instanceof Date) {
      return Number.isFinite(value.getTime()) ? value.toISOString().slice(0, 10) : null;
    }
    const d = new Date(value as string | number);
    return Number.isFinite(d.getTime()) ? d.toISOString().slice(0, 10) : null;
  } catch {
    return null;
  }
}

export async function getProgressFromNeon(learnerId: string): Promise<ProgressSnapshot> {
  if (!sql) return emptyProgressSnapshot();
  try {
    await ensureTestAttemptsTable().catch(() => false);
    const { ensureXpSnapshot } = await import('./learner-xp');
    const [
      streak,
      masteryRowsRaw,
      chatCountRowsRaw,
      atomCountRowsRaw,
      profile,
      daily_activity,
      weekly_recap,
      recent_activity,
      xpSnap,
    ] = await Promise.all([
      getLearnerStreak(learnerId).catch(() => ({ ...EMPTY_STREAK })),
      sql`
        SELECT concept_id, score::float AS score, last_activity::text AS last_activity
        FROM concept_mastery
        WHERE learner_id = ${learnerId}
        ORDER BY last_activity DESC NULLS LAST
      `,
      sql`
        SELECT COUNT(*)::int AS n
        FROM chat_turns
        WHERE learner_id = ${learnerId} AND role = 'user'
      `,
      sql`
        SELECT COUNT(*)::int AS n
        FROM skill_practice
        WHERE learner_id = ${learnerId} AND attempts > 0
      `,
      getLearnerProfile(learnerId).catch(() => null),
      getDailyActivity(learnerId, 30),
      getWeeklyRecap(learnerId),
      getRecentActivity(learnerId, 8),
      ensureXpSnapshot(learnerId).catch(() => ({
        total_xp: 0,
        level: 1,
        into_level: 0,
        to_next: 100,
        week_xp: 0,
        recent: [],
      })),
    ]);

    const subjects = profile?.subjects ?? [];
    const inScope = (conceptId: string) =>
      subjects.length === 0 || conceptMatchesSubjects(conceptId, subjects);

    const allMastery = masteryRowsRaw as Array<{
      concept_id: string;
      score: number;
      last_activity: string | null;
    }>;
    const mastery = allMastery.filter((r) => inScope(r.concept_id));
    const chatTurns = Number((chatCountRowsRaw as Array<{ n: number }>)[0]?.n ?? 0);
    const atomsPracticed = Number((atomCountRowsRaw as Array<{ n: number }>)[0]?.n ?? 0);
    const completed = mastery.filter((r) => Number(r.score) >= 0.7).length;
    const totalMinutes = Math.round(chatTurns * 4 + completed * 20);
    const avgMastery =
      mastery.length > 0
        ? mastery.reduce((sum, r) => sum + Number(r.score), 0) / mastery.length
        : 0;

    const concepts: ProgressConceptRow[] = [...mastery]
      .sort((a, b) => {
        const d = Number(b.score) - Number(a.score);
        if (d !== 0) return d;
        return (
          new Date(b.last_activity ?? 0).getTime() -
          new Date(a.last_activity ?? 0).getTime()
        );
      })
      .slice(0, 25)
      .map((r) => {
        let titleEn = r.concept_id;
        let titleHe: string | null = null;
        try {
          const titles = resolveConceptTitles(r.concept_id);
          titleEn = titles.title_en;
          titleHe = titles.title_he;
        } catch {
          // Defensive: a single unresolved concept must never blank the page.
        }
        const dateKey = toIsoDateKey(r.last_activity);
        return {
          concept_id: r.concept_id,
          concept_name: titleEn,
          concept_name_he: titleHe,
          current_score: Number(r.score),
          history: dateKey ? [{ date: dateKey, score: Number(r.score) }] : [],
        };
      });

    return {
      streak,
      total_minutes: totalMinutes,
      total_xp: xpSnap.total_xp,
      level: xpSnap.level,
      xp_into_level: xpSnap.into_level,
      xp_to_next: xpSnap.to_next,
      lessons_completed: completed,
      avg_mastery: avgMastery,
      atoms_practiced: atomsPracticed,
      concepts,
      daily_activity,
      weekly_recap,
      recent_activity,
    };
  } catch (err) {
    // Log in production too — a silent empty snapshot here is exactly the
    // "Progress shows all zeros despite real mastery data" failure mode.
    logger.error('[neon-db] getProgressFromNeon failed — returning empty snapshot', {
      err: String(err),
    });
    return emptyProgressSnapshot();
  }
}

// ── Per-concept mastery for the subject page completion badges ────────────────

export interface ConceptMasteryEntry {
  concept_id: string;
  /** 0.0–1.0, where ≥0.7 = done, 0.4–0.69 = in progress, <0.4 = needs review */
  score: number;
  data_points: number;
  last_activity: string | null;
}

/**
 * Fetches mastery scores for a set of concept IDs for a given learner.
 * Returns a Map<concept_id, ConceptMasteryEntry> — missing entries mean no data.
 */
export async function fetchConceptMasteryBulk(
  learnerId: string,
  conceptIds: string[],
): Promise<Map<string, ConceptMasteryEntry>> {
  const result = new Map<string, ConceptMasteryEntry>();
  if (!sql || conceptIds.length === 0) return result;

  const queryToCatalog = new Map<string, string>();
  const queryIds = new Set<string>();
  for (const id of conceptIds) {
    queryIds.add(id);
    queryToCatalog.set(id, id);
    const alias = resolveConceptAlias(id);
    queryIds.add(alias);
    queryToCatalog.set(alias, id);
    const lessonId = resolveLessonConceptId(id);
    queryIds.add(lessonId);
    queryToCatalog.set(lessonId, id);
  }

  try {
    const rows = (await sql`
      SELECT concept_id,
             score::float AS score,
             data_points::int AS data_points,
             last_activity::text AS last_activity
      FROM concept_mastery
      WHERE learner_id = ${learnerId}
        AND concept_id = ANY(${[...queryIds]}::text[])
    `) as Array<{
      concept_id: string;
      score: number;
      data_points: number;
      last_activity: string | null;
    }>;
    for (const r of rows) {
      const catalogId = queryToCatalog.get(r.concept_id) ?? r.concept_id;
      const existing = result.get(catalogId);
      if (!existing || r.score > existing.score) {
        result.set(catalogId, {
          concept_id: catalogId,
          score: r.score,
          data_points: r.data_points,
          last_activity: r.last_activity,
        });
      }
    }
  } catch (err) {
    console.warn('[neon-db] fetchConceptMasteryBulk failed', loggableError(err));
  }
  return result;
}

// ── Memory tab (Neon-direct) ──────────────────────────────────────────────────

export interface LearnerMemoryNote {
  id: string;
  agent: string;
  kind: string;
  content: string;
  importance: number;
  related_concept_id: string | null;
  created_at: string;
}

export interface LearnerMemoryConceptSignal {
  concept_id: string;
  /** Share of right answers among `recent`, or the stored average when none is recorded. */
  score: number;
  /** Latest recorded answers, up to five. */
  recent: number;
  right: number;
}

export interface LearnerMemoryChatTurn {
  agent: string;
  role: string;
  content: string;
  created_at: string;
}

export interface LearnerMemorySnapshot {
  profile: {
    goal: string;
    subjects: string[];
    hours_per_week: number;
    preferred_style: string | null;
    background_notes: string | null;
    next_test_name: string | null;
    next_test_date: string | null;
    final_goal_date: string | null;
    grade_level: string | null;
    points_group: string | null;
  } | null;
  persona: {
    text: string | null;
    updated_at: string | null;
  };
  notesByAgent: Record<string, LearnerMemoryNote[]>;
  totalNoteCount: number;
  weakConcepts: LearnerMemoryConceptSignal[];
  strongConcepts: LearnerMemoryConceptSignal[];
  activePlanGoal: string | null;
  activeWeekConceptIds: string[];
  recentChatTurns: LearnerMemoryChatTurn[];
  /** Most recent memory write (note, persona rebuild, or chat turn). Null when empty. */
  lastUpdated: string | null;
  /** Latest diagnostic briefs (from mental_state) for locale-aware About-me display. */
  diagnosticBriefHe: string | null;
  diagnosticBriefEn: string | null;
  /** Plan-train alignment live snapshot (mode/phase/labels) for agent prompt context. */
  livePlan: PlanLiveSnapshot | null;
}

const MEMORY_TAB_AGENTS = ['tutor', 'mentor', 'coach', 'reviewer'] as const;

/** Latest of a set of ISO timestamps, ignoring null/invalid. */
function latestTimestamp(values: Array<string | null | undefined>): string | null {
  let bestMs = -Infinity;
  let best: string | null = null;
  for (const v of values) {
    if (!v) continue;
    const ms = new Date(v).getTime();
    if (Number.isFinite(ms) && ms > bestMs) {
      bestMs = ms;
      best = v;
    }
  }
  return best;
}

function emptyMemorySnapshot(): LearnerMemorySnapshot {
  const notesByAgent: Record<string, LearnerMemoryNote[]> = {};
  for (const agent of MEMORY_TAB_AGENTS) notesByAgent[agent] = [];
  return {
    profile: null,
    persona: { text: null, updated_at: null },
    notesByAgent,
    totalNoteCount: 0,
    weakConcepts: [],
    strongConcepts: [],
    activePlanGoal: null,
    activeWeekConceptIds: [],
    recentChatTurns: [],
    lastUpdated: null,
    diagnosticBriefHe: null,
    diagnosticBriefEn: null,
    livePlan: null,
  };
}

/**
 * Read-only aggregate for `/app/memory`: onboarding profile, shared persona,
 * per-agent notes, mastery signals, and active plan context.
 */
export async function getLearnerMemorySnapshot(
  learnerId: string,
): Promise<LearnerMemorySnapshot> {
  if (!sql) return emptyMemorySnapshot();

  try {
    const [profile, persona, noteRows, mastery, plan, chatTurnRows] = await Promise.all([
      getLearnerProfile(learnerId).catch(() => null),
      getLearnerPersona(learnerId).catch(() => null),
      sql`
        SELECT id::text, agent, kind, content, importance,
               related_concept_id, created_at::text AS created_at
        FROM learner_agent_notes
        WHERE learner_id = ${learnerId}
          AND archived_at IS NULL
          AND superseded_by IS NULL
        ORDER BY importance DESC, created_at DESC
        LIMIT 200
      `,
      getConceptMastery(learnerId).catch(() => ({} as Record<string, number>)),
      getCurrentPlan(learnerId).catch(() => null),
      sql`
        SELECT agent, role, content, created_at::text AS created_at
        FROM chat_turns
        WHERE learner_id = ${learnerId}
        ORDER BY created_at DESC
        LIMIT 24
      `,
    ]);

    const notes = noteRows as LearnerMemoryNote[];
    const notesByAgent: Record<string, LearnerMemoryNote[]> = {};
    for (const agent of MEMORY_TAB_AGENTS) notesByAgent[agent] = [];
    for (const n of notes) {
      const bucket = notesByAgent[n.agent] ?? [];
      bucket.push(n);
      notesByAgent[n.agent] = bucket;
    }

    // The same picture practice, tests and the chats use: only topics the student
    // answered on, never a sign-up guess.
    const { loadStudentPicture } = await import('./student-picture-load');
    const picture = await loadStudentPicture(learnerId, { profile, plan });
    const signals = (standing: 'weak' | 'strong') =>
      picture.concepts
        .filter((c) => c.standing === standing)
        .sort((a, b) => Number(b.evidence === 'solid') - Number(a.evidence === 'solid') || b.answers - a.answers)
        .slice(0, 8)
        .map((c): LearnerMemoryConceptSignal => {
          const right = c.recent.filter(Boolean).length;
          return {
            concept_id: c.conceptId,
            score: c.recent.length > 0 ? right / c.recent.length : (mastery[c.conceptId] ?? 0),
            recent: c.recent.length,
            right,
          };
        });
    const weakConcepts = signals('weak');
    const strongConcepts = signals('strong');

    const activeWeek =
      plan?.weeks.find((w) => w.status === 'active') ?? plan?.weeks[0];
    const activeWeekConceptIds =
      activeWeek?.concepts.map((c) => c.concept_id) ?? [];

    const activeLessonLabels = (activeWeek?.concepts ?? [])
      .filter((c) => c.kind !== 'rest' && c.kind !== 'train')
      .map((c) => c.name);
    const activeTrainLabels = (activeWeek?.concepts ?? [])
      .filter((c) => c.kind === 'train')
      .map((c) => c.name);
    const weakConceptLabels = weakConcepts.map(
      (c) => resolveConceptTitles(c.concept_id, null, profile?.points_group).title_en,
    );
    const livePlan = profile
      ? buildPlanLiveSnapshot({
          goal: profile.goal,
          goalKey: goalKeyFromProfileRow(profile),
          nextTestDate: profile.next_test_date,
          finalGoalDate: profile.final_goal_date,
          planStartIso: plan?.start_date ?? null,
          readiness: plan?.pacing?.readiness ?? null,
          weakConceptLabels,
          activeLessonLabels,
          activeTrainLabels,
        })
      : null;

    const chatTurns = chatTurnRows as LearnerMemoryChatTurn[];
    const lastUpdated = latestTimestamp([
      persona?.updated_at ?? null,
      chatTurns[0]?.created_at ?? null,
      ...notes.map((n) => n.created_at),
    ]);

    const diag = (profile?.mental_state as { diagnostic_summary?: {
      agent_brief_he?: string;
      agent_brief_en?: string;
    } } | null)?.diagnostic_summary;
    const diagnosticBriefHe = diag?.agent_brief_he?.trim() || null;
    const diagnosticBriefEn = diag?.agent_brief_en?.trim() || null;

    // One-time migration: rewrite English diagnostic dumps in the stored persona
    // so About-me stays Hebrew even without client-side localization.
    let personaText = persona?.text ?? null;
    let personaUpdatedAt = persona?.updated_at ?? null;
    if (
      personaText &&
      personaNeedsDiagnosticMigration(personaText) &&
      (diagnosticBriefHe || /Diagnostic calibration/i.test(personaText))
    ) {
      const migrated = localizePersonaMarkdown(
        personaText,
        'he',
        diagnosticBriefHe,
        diagnosticBriefEn,
      );
      if (migrated && migrated !== personaText && !/Diagnostic calibration/i.test(migrated)) {
        try {
          await replaceLearnerPersona(learnerId, personaText, migrated);
          personaText = migrated;
          personaUpdatedAt = new Date().toISOString();
        } catch {
          // Display-side localizePersonaMarkdown still fixes the UI.
          personaText = migrated;
        }
      }
    }

    const planUpdatedAt = plan?.plan_last_adjusted_at ?? null;
    const lastUpdatedWithPlan = latestTimestamp([lastUpdated, planUpdatedAt, personaUpdatedAt]);

    return {
      profile: profile
        ? {
            goal: profile.goal,
            subjects: profile.subjects ?? [],
            hours_per_week: profile.hours_per_week,
            preferred_style: profile.preferred_style,
            background_notes: profile.background_notes,
            next_test_name: profile.next_test_name,
            next_test_date: profile.next_test_date,
            final_goal_date: profile.final_goal_date,
            grade_level: profile.grade_level,
            points_group: profile.points_group,
          }
        : null,
      persona: {
        text: personaText,
        updated_at: personaUpdatedAt,
      },
      notesByAgent,
      totalNoteCount: notes.length,
      weakConcepts,
      strongConcepts,
      activePlanGoal: plan?.goal ?? null,
      activeWeekConceptIds,
      recentChatTurns: chatTurns.reverse(),
      lastUpdated: lastUpdatedWithPlan,
      diagnosticBriefHe,
      diagnosticBriefEn,
      livePlan,
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getLearnerMemorySnapshot failed', err);
    }
    return emptyMemorySnapshot();
  }
}

/**
 * Returns learner-visible memories for `/app/memory` from Neon agent notes +
 * shared persona. Avoids the optional Render `/v1/memory/timeline` endpoint
 * which is often cold or unavailable on the free tier.
 */
export async function getMemoryTimelineFromNeon(
  learnerId: string,
  limit = 100,
): Promise<MemoryRecord[]> {
  if (!sql) return [];
  try {
    const [noteRows, persona] = await Promise.all([
      sql`
        SELECT id::text, agent, kind, content, importance,
               related_concept_id, created_at::text AS created_at
        FROM learner_agent_notes
        WHERE learner_id = ${learnerId}
          AND archived_at IS NULL
          AND superseded_by IS NULL
        ORDER BY importance DESC, created_at DESC
        LIMIT ${limit}
      `,
      getLearnerPersona(learnerId).catch(() => null),
    ]);

    const notes = noteRows as Array<{
      id: string;
      agent: string;
      kind: string;
      content: string;
      importance: number;
      related_concept_id: string | null;
      created_at: string;
    }>;

    const records: MemoryRecord[] = notes.map((n) => ({
      id: n.id,
      learner_id: learnerId,
      type: 'reflective',
      content: n.content,
      summary: `${n.agent} · ${n.kind}`,
      tags: [n.agent, n.kind],
      salience: Math.min(1, Math.max(0, n.importance / 5)),
      confidence: 0.75,
      valence: 0,
      decay_tau_days: 14,
      access_count: 0,
      provenance: { kind: 'agent_reflection', agent: n.agent },
      kg_node_ids: n.related_concept_id ? [n.related_concept_id] : [],
      created_at: n.created_at,
      updated_at: n.created_at,
      last_accessed_at: n.created_at,
    }));

    if (persona?.text && persona.text.trim().length > 0) {
      records.unshift({
        id: `persona-${learnerId}`,
        learner_id: learnerId,
        type: 'semantic',
        content: persona.text,
        summary: 'Shared learner profile',
        tags: ['persona', 'shared'],
        salience: 1,
        confidence: 0.9,
        valence: 0,
        decay_tau_days: 365,
        access_count: 0,
        provenance: { kind: 'system', agent: 'memory_steward' },
        kg_node_ids: [],
        created_at: new Date().toISOString(),
        updated_at: new Date().toISOString(),
        last_accessed_at: new Date().toISOString(),
      });
    }

    return records;
  } catch (err) {
    console.warn('[neon-db] getMemoryTimelineFromNeon failed', loggableError(err));
    throw new NeonQueryFailedError('getMemoryTimelineFromNeon', err);
  }
}

// ── Goal completion detection ─────────────────────────────────────────────────

const GOAL_MASTERY_THRESHOLD = 0.7;

export interface GoalCompletionStatus {
  /** Active plan week concepts all mastered. */
  minorComplete: boolean;
  /** Every concept in the plan mastered. */
  majorComplete: boolean;
  activeWeekNumber: number | null;
  planGoal: string | null;
}

export async function getGoalCompletionStatus(
  learnerId: string,
): Promise<GoalCompletionStatus | null> {
  const plan = await getCurrentPlan(learnerId);
  if (!plan || plan.weeks.length === 0) return null;

  const mastery = await getConceptMastery(learnerId);
  const activeWeek = plan.weeks.find((w) => w.status === 'active') ?? plan.weeks[0]!;
  const activeConceptIds = activeWeek.concepts.map((c) => c.concept_id);
  const allConceptIds = plan.weeks.flatMap((w) => w.concepts.map((c) => c.concept_id));

  const isMastered = (id: string) => (mastery[id] ?? 0) >= GOAL_MASTERY_THRESHOLD;

  const minorComplete =
    activeConceptIds.length > 0 && activeConceptIds.every(isMastered);
  const majorComplete =
    allConceptIds.length > 0 && allConceptIds.every(isMastered);

  return {
    minorComplete,
    majorComplete,
    activeWeekNumber: activeWeek.week_number,
    planGoal: plan.goal,
  };
}


// ── Weekly quiz cache (Neon-direct, ISO week) ───────────────────────────────

export interface StoredWeeklyQuizQuestion {
  id: string;
  topic: string;
  subject: string;
  difficulty: number;
  stem: string;
  stem_he?: string;
  options: { key: string; text: string }[];
  correct: string;
}

/** User-specified cache table — independent of Render plan-week quizzes. */
export async function ensureWeeklyQuizCacheTable(): Promise<void> {
  const s = requireSql();
  await s`
    CREATE TABLE IF NOT EXISTS weekly_quizzes (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      week_start DATE NOT NULL,
      questions JSONB NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (user_id, week_start)
    )
  `;
}

export async function getCachedWeeklyQuiz(
  userId: string,
  weekStart: string,
): Promise<StoredWeeklyQuizQuestion[] | null> {
  const s = requireSql();
  await ensureWeeklyQuizCacheTable();
  try {
    const rows = (await s`
      SELECT questions
      FROM weekly_quizzes
      WHERE user_id = ${userId} AND week_start = ${weekStart}::date
      LIMIT 1
    `) as Array<{ questions: StoredWeeklyQuizQuestion[] }>;
    const q = rows[0]?.questions;
    return Array.isArray(q) && q.length > 0 ? q : null;
  } catch {
    return null;
  }
}

export async function saveWeeklyQuiz(
  userId: string,
  weekStart: string,
  questions: StoredWeeklyQuizQuestion[],
): Promise<void> {
  const s = requireSql();
  await ensureWeeklyQuizCacheTable();
  await s`
    INSERT INTO weekly_quizzes (user_id, week_start, questions)
    VALUES (${userId}, ${weekStart}::date, ${JSON.stringify(questions)}::jsonb)
    ON CONFLICT (user_id, week_start) DO UPDATE SET
      questions = EXCLUDED.questions,
      created_at = NOW()
  `;
}

// ── FSRS spaced-repetition queue (Coach) ────────────────────────────────────

export interface DueReviewItem {
  atom_id: string;
  concept_id: string;
  concept_name: string;
  concept_name_he: string | null;
  last_score: number;
  times_practiced: number;
}

async function ensureSkillPracticeFsrsColumns(): Promise<void> {
  const s = requireSql();
  await s`
    CREATE TABLE IF NOT EXISTS skill_practice (
      id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
      learner_id TEXT NOT NULL,
      skill_atom TEXT NOT NULL,
      attempts INT NOT NULL DEFAULT 0,
      successes INT NOT NULL DEFAULT 0,
      last_practiced TIMESTAMPTZ,
      next_review_date TIMESTAMPTZ,
      last_score NUMERIC(4,3),
      created_at TIMESTAMPTZ DEFAULT NOW(),
      UNIQUE (learner_id, skill_atom)
    )
  `;
  await s`ALTER TABLE skill_practice ADD COLUMN IF NOT EXISTS next_review_date TIMESTAMPTZ`;
  await s`ALTER TABLE skill_practice ADD COLUMN IF NOT EXISTS last_score NUMERIC(4,3)`;
}

function buildAtomConceptMap(): Map<string, { concept_id: string; concept_name: string; concept_name_he: string | null }> {
  const map = new Map<string, { concept_id: string; concept_name: string; concept_name_he: string | null }>();
  const concepts = (kg as { concepts: Array<{ id: string; name: string; name_he?: string | null; skill_atoms?: string[] }> }).concepts;
  for (const c of concepts) {
    for (const atom of c.skill_atoms ?? []) {
      map.set(atom, { concept_id: c.id, concept_name: c.name, concept_name_he: c.name_he ?? null });
    }
  }
  return map;
}

const atomConceptMap = buildAtomConceptMap();

export async function getDueReviews(userId: string): Promise<DueReviewItem[]> {
  if (!sql) return [];
  await ensureSkillPracticeFsrsColumns();
  try {
    const rows = (await sql`
      SELECT skill_atom,
             attempts,
             COALESCE(
               last_score::float,
               CASE WHEN attempts > 0 THEN successes::float / attempts ELSE 0 END
             ) AS last_score
      FROM skill_practice
      WHERE learner_id = ${userId}
        AND (
          (next_review_date IS NOT NULL AND next_review_date <= NOW())
          OR (
            next_review_date IS NULL
            AND last_practiced IS NOT NULL
            AND last_practiced < NOW() - INTERVAL '1 day'
          )
        )
      ORDER BY last_score ASC NULLS FIRST, last_practiced ASC NULLS FIRST
      LIMIT 10
    `) as Array<{
      skill_atom: string;
      attempts: number;
      last_score: number;
    }>;

    return rows.map((r) => {
      const meta = atomConceptMap.get(r.skill_atom);
      return {
        atom_id: r.skill_atom,
        concept_id: meta?.concept_id ?? r.skill_atom,
        concept_name: meta?.concept_name ?? r.skill_atom.replace(/_/g, ' '),
        concept_name_he: meta?.concept_name_he ?? null,
        last_score: Number(r.last_score ?? 0),
        times_practiced: Number(r.attempts ?? 0),
      };
    });
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getDueReviews failed', err);
    }
    return [];
  }
}

export async function markAtomPracticed(
  userId: string,
  atomId: string,
  score: number,
): Promise<void> {
  const s = requireSql();
  await ensureSkillPracticeFsrsColumns();
  const clamped = Math.max(0, Math.min(1, score));
  const days = clamped >= 0.8 ? 7 : clamped >= 0.6 ? 3 : 1;
  const successInc = clamped >= 0.6 ? 1 : 0;

  await s`
    INSERT INTO skill_practice (
      learner_id, skill_atom, attempts, successes, last_practiced, last_score, next_review_date
    )
    VALUES (
      ${userId}, ${atomId}, 1, ${successInc}, NOW(), ${clamped}, NOW() + (${days} || ' days')::interval
    )
    ON CONFLICT (learner_id, skill_atom) DO UPDATE SET
      attempts = skill_practice.attempts + 1,
      successes = skill_practice.successes + ${successInc},
      last_practiced = NOW(),
      last_score = ${clamped},
      next_review_date = NOW() + (${days} || ' days')::interval
  `;
}

// ── Estimated Bagrut grade ───────────────────────────────────────────────────

export interface EstimatedBagrutResult {
  estimatedGrade: number;
  masteryAvg: number;
}

function conceptIdsForSubjectParam(subject: string): string[] {
  const concepts = (kg as { concepts: Array<{ id: string; subject: string; points_levels?: string[] }> }).concepts;
  if (subject === 'hs_physics') {
    return concepts
      .filter(
        (c) =>
          c.subject === 'physics' && (c.points_levels ?? []).includes('hs_physics'),
      )
      .map((c) => c.id);
  }
  const match = subject.match(/^(.+?)_(\d+)$/);
  const base = match?.[1] ?? subject;
  const level = match?.[2] ? `${match[2]}pt` : null;
  return concepts
    .filter((c) => {
      if (c.subject !== base) return false;
      if (!level) return true;
      return (c.points_levels ?? []).includes(level) && !isHeldOut(c.id, level);
    })
    .map((c) => c.id);
}

function masteryToBagrutGrade(avg: number): number {
  if (avg >= 0.9) return 95;
  if (avg >= 0.8) return 85;
  if (avg >= 0.7) return 75;
  if (avg >= 0.6) return 65;
  if (avg >= 0.5) return 55;
  return 45;
}

export interface PublicShareStats {
  lessons_completed_count: number;
  streak_days: number;
  mastery_avg: number;
  last_active_date: string | null;
  estimated_grade: number | null;
  subject: string | null;
  subjects_studied: string[];
  /** Legacy 7-day boolean bars (true if any activity). */
  week_activity: boolean[];
  /** Coarse 28-day heatmap with intensity counts. */
  activity_heatmap: Array<{ date: string; count: number }>;
}

export interface MockExamHistoryItem {
  score_pct: number;
  date: string;
  subject: string;
}

/** Aggregate stats safe for public share links — no PII. */
export async function getPublicShareStats(userId: string): Promise<PublicShareStats | null> {
  if (!sql || !userId.trim()) return null;
  try {
    const { deriveSubjectFromProfile, deriveSubjectsStudied } = await import('@/lib/learner-enrollment');

    const profile = await getLearnerProfile(userId);
    if (!profile) return null;

    const [streak, masteryRows, daily, daily28, gradeResult] = await Promise.all([
      getLearnerStreak(userId),
      sql`
        SELECT score::float AS score
        FROM concept_mastery
        WHERE learner_id = ${userId}
      `,
      getDailyActivity(userId, 7),
      getDailyActivity(userId, 28),
      getEstimatedBagrutScore(userId, deriveSubjectFromProfile(profile)),
    ]);

    const scores = (masteryRows as Array<{ score: number }>).map((r) => Number(r.score));
    const lessons_completed_count = scores.filter((s) => s >= 0.7).length;
    const mastery_avg =
      scores.length > 0 ? scores.reduce((sum, s) => sum + s, 0) / scores.length : 0;

    const subject = deriveSubjectFromProfile(profile);
    const estimated_grade =
      gradeResult.masteryAvg >= 0.3 ? gradeResult.estimatedGrade : null;

    return {
      lessons_completed_count,
      streak_days: streak.current_days,
      mastery_avg,
      last_active_date: streak.last_active,
      estimated_grade,
      subject,
      subjects_studied: deriveSubjectsStudied(profile),
      week_activity: daily.map((d) => d.count > 0),
      activity_heatmap: daily28.map((d) => ({ date: d.date, count: d.count })),
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getPublicShareStats failed', err);
    }
    return null;
  }
}

export async function getMockExamHistory(
  userId: string,
  limit = 5,
): Promise<MockExamHistoryItem[]> {
  if (!sql) return [];
  try {
    const rows = (await sql`
      SELECT r.score_mcq, r.max_mcq, r.created_at, e.subject
      FROM mock_exam_results r
      JOIN mock_exams e ON e.id = r.exam_id
      WHERE r.user_id = ${userId}
      ORDER BY r.created_at DESC
      LIMIT ${limit}
    `) as Array<{
      score_mcq: number;
      max_mcq: number;
      created_at: string;
      subject: string;
    }>;

    return rows.map((r) => ({
      score_pct: r.max_mcq > 0 ? Math.round((Number(r.score_mcq) / Number(r.max_mcq)) * 100) : 0,
      date: r.created_at,
      subject: r.subject,
    }));
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getMockExamHistory failed', err);
    }
    return [];
  }
}

function mockExamFilterForSubject(subject?: string): { subject: string; level: string } | null {
  if (!subject) return null;
  if (subject === 'hs_physics') return { subject: 'physics', level: 'hs_physics' };
  const m = subject.match(/^(.+?)_(\d+)$/);
  if (m) return { subject: m[1]!, level: `${m[2]}pt` };
  if (subject.startsWith('makhina_')) {
    const track = subject.slice('makhina_'.length);
    if (track === 'calculus' || track === 'stats' || track === 'linear_algebra') {
      return { subject: 'makhina', level: track };
    }
  }
  return { subject, level: '' };
}

export async function getEstimatedBagrutScore(
  userId: string,
  subject?: string,
): Promise<EstimatedBagrutResult> {
  const empty = { estimatedGrade: 45, masteryAvg: 0 };
  if (!sql) return empty;

  const allConcepts = (kg as { concepts: Array<{ id: string }> }).concepts.map((c) => c.id);
  const conceptIds = subject ? conceptIdsForSubjectParam(subject) : allConcepts;
  if (conceptIds.length === 0) return empty;

  try {
    const rows = (await sql`
      SELECT score::float AS score
      FROM concept_mastery
      WHERE learner_id = ${userId}
        AND concept_id = ANY(${conceptIds}::text[])
    `) as Array<{ score: number }>;

    if (rows.length === 0) return empty;

    const masteryAvg = rows.reduce((sum, r) => sum + Number(r.score), 0) / rows.length;
    const masteryEstimate = masteryToBagrutGrade(masteryAvg);

    const mockFilter = mockExamFilterForSubject(subject);
    if (!mockFilter) {
      return { estimatedGrade: masteryEstimate, masteryAvg };
    }

    await ensureMockExamTablesForGrade();
    const mockRows = (await sql`
      SELECT r.score_mcq::int AS score_mcq, r.max_mcq::int AS max_mcq
      FROM mock_exam_results r
      JOIN mock_exams e ON e.id = r.exam_id
      WHERE r.user_id = ${userId}
        AND e.subject = ${mockFilter.subject}
        AND (${mockFilter.level} = '' OR e.level = ${mockFilter.level})
      ORDER BY r.created_at DESC
      LIMIT 3
    `) as Array<{ score_mcq: number; max_mcq: number }>;

    if (mockRows.length === 0) {
      return { estimatedGrade: masteryEstimate, masteryAvg };
    }

    const avgMockPct =
      mockRows.reduce((sum, r) => {
        const max = Math.max(1, Number(r.max_mcq));
        return sum + Number(r.score_mcq) / max;
      }, 0) / mockRows.length;
    const mockGrade = avgMockPct * 100;
    const blended = Math.max(0, Math.min(100, 0.6 * masteryEstimate + 0.4 * mockGrade));

    return {
      estimatedGrade: Math.round(blended),
      masteryAvg,
    };
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getEstimatedBagrutScore failed', err);
    }
    return empty;
  }
}

async function ensureMockExamTablesForGrade(): Promise<void> {
  const s = requireSql();
  await s`
    CREATE TABLE IF NOT EXISTS mock_exams (
      id SERIAL PRIMARY KEY,
      user_id TEXT NOT NULL,
      subject TEXT NOT NULL,
      level TEXT NOT NULL,
      created_at TIMESTAMPTZ DEFAULT NOW(),
      questions JSONB NOT NULL,
      duration_minutes INT NOT NULL DEFAULT 90
    )
  `;
  await s`
    CREATE TABLE IF NOT EXISTS mock_exam_results (
      id SERIAL PRIMARY KEY,
      exam_id INT NOT NULL,
      user_id TEXT NOT NULL,
      answers JSONB NOT NULL,
      score_mcq INT NOT NULL DEFAULT 0,
      max_mcq INT NOT NULL DEFAULT 0,
      time_taken_seconds INT NOT NULL DEFAULT 0,
      feedback JSONB,
      created_at TIMESTAMPTZ DEFAULT NOW()
    )
  `;
}

export type ResetLearnerOptions = {
  /** Remove onboarding profile so learner re-enters /onboarding. */
  deleteProfile?: boolean;
};

/** Wipe learner-bound progress, memory, chat, and plans. */
export async function resetLearnerData(
  learnerId: string,
  options: ResetLearnerOptions = {},
): Promise<void> {
  const s = requireSql();

  const deletes = [
    s`DELETE FROM chat_turns WHERE learner_id = ${learnerId}`,
    s`DELETE FROM learner_agent_notes WHERE learner_id = ${learnerId}`,
    s`DELETE FROM learner_way_events WHERE learner_id = ${learnerId}`,
    s`DELETE FROM learner_xp_events WHERE learner_id = ${learnerId}`,
    s`DELETE FROM concept_mastery WHERE learner_id = ${learnerId}`,
    s`DELETE FROM skill_practice WHERE learner_id = ${learnerId}`,
    s`DELETE FROM diagnostic_sessions WHERE learner_id = ${learnerId}`,
    s`DELETE FROM mastery_snapshots WHERE learner_id = ${learnerId}`,
    s`DELETE FROM plan_weeks WHERE plan_id IN (SELECT id FROM learning_plans WHERE learner_id = ${learnerId})`,
    s`DELETE FROM learning_plans WHERE learner_id = ${learnerId}`,
  ];

  if (options.deleteProfile) {
    deletes.push(s`DELETE FROM learner_profiles WHERE learner_id = ${learnerId}`);
  } else {
    deletes.push(s`
      UPDATE learner_profiles
      SET learner_persona = NULL,
          learner_persona_updated_at = NULL,
          wellbeing_plan_bias = NULL,
          weak_concepts = NULL,
          strong_concepts = NULL,
          lessons_completed_count = 0,
          total_xp = 0
      WHERE learner_id = ${learnerId}
    `);
  }

  try {
    await s.transaction(deletes);
  } catch (err) {
    if (isUndefinedTable(err)) {
      await resetLearnerDataLegacy(learnerId, options);
      return;
    }
    throw err;
  }
}

function isUndefinedTable(err: unknown): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'code' in err &&
    (err as { code?: string }).code === '42P01'
  );
}

/** Fallback when optional tables (e.g. mastery_snapshots) are missing on older Neon schemas. */
async function resetLearnerDataLegacy(
  learnerId: string,
  options: ResetLearnerOptions,
): Promise<void> {
  const s = requireSql();
  const optional = async (fn: () => Promise<unknown>) => {
    try {
      await fn();
    } catch (err) {
      if (!isUndefinedTable(err)) throw err;
    }
  };

  await optional(() => s`DELETE FROM chat_turns WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM learner_agent_notes WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM learner_way_events WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM learner_xp_events WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM concept_mastery WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM skill_practice WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM diagnostic_sessions WHERE learner_id = ${learnerId}`);
  await optional(() => s`DELETE FROM mastery_snapshots WHERE learner_id = ${learnerId}`);
  await optional(() =>
    s`DELETE FROM plan_weeks WHERE plan_id IN (SELECT id FROM learning_plans WHERE learner_id = ${learnerId})`,
  );
  await optional(() => s`DELETE FROM learning_plans WHERE learner_id = ${learnerId}`);

  if (options.deleteProfile) {
    await optional(() => s`DELETE FROM learner_profiles WHERE learner_id = ${learnerId}`);
  } else {
    await optional(() => s`
      UPDATE learner_profiles
      SET learner_persona = NULL,
          learner_persona_updated_at = NULL,
          wellbeing_plan_bias = NULL,
          weak_concepts = NULL,
          strong_concepts = NULL,
          lessons_completed_count = 0,
          total_xp = 0
      WHERE learner_id = ${learnerId}
    `);
  }
}

// ── Week-scoped training spec queries (append-only) ─────────────────────────

/** One row of skill-atom mastery + FSRS-due status for the active week. */
export interface WeekAtomRow {
  atom: string;
  mastery: number;
  is_due: boolean;
  concept_id: string;
  concept_name: string;
  concept_name_he: string | null;
}

/**
 * Query 1/2 for buildWeekTrainingSpec.
 * Fetches mastery + FSRS-due flag for the subset of skill atoms that belong to
 * the active week's concepts. Bounded to ≤~50 atoms; indexed on
 * (learner_id, skill_atom) so this is cheap (≈5–15 ms on warm Neon).
 * Gracefully returns [] when the DB is unconfigured or the table is missing.
 */
export async function getWeekAtomMastery(
  learnerId: string,
  atomIds: string[],
): Promise<WeekAtomRow[]> {
  if (!sql || atomIds.length === 0) return [];
  try {
    const rows = (await sql`
      SELECT skill_atom,
             COALESCE(
               last_score::float,
               CASE WHEN attempts > 0 THEN successes::float / attempts ELSE 0 END
             ) AS mastery,
             (
               (next_review_date IS NOT NULL AND next_review_date <= NOW())
               OR (
                 next_review_date IS NULL
                 AND last_practiced IS NOT NULL
                 AND last_practiced < NOW() - INTERVAL '1 day'
               )
             ) AS is_due
      FROM skill_practice
      WHERE learner_id = ${learnerId}
        AND skill_atom = ANY(${atomIds}::text[])
    `) as Array<{ skill_atom: string; mastery: number; is_due: boolean }>;

    return rows.map((r) => {
      const meta = atomConceptMap.get(r.skill_atom);
      return {
        atom: r.skill_atom,
        mastery: Number(r.mastery ?? 0),
        is_due: Boolean(r.is_due),
        concept_id: meta?.concept_id ?? r.skill_atom,
        concept_name: meta?.concept_name ?? r.skill_atom.replace(/_/g, ' '),
        concept_name_he: meta?.concept_name_he ?? null,
      };
    });
  } catch (err) {
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[neon-db] getWeekAtomMastery failed', err);
    }
    return [];
  }
}

/**
 * Query 2/2 for buildWeekTrainingSpec.
 * Returns true when the learner has at least one passing weekly-gate attempt
 * for the given (planId, weekNum). Gracefully returns false on any error
 * (missing test_attempts table, DB down, etc.).
 */
export async function getGatePassed(
  learnerId: string,
  planId: string,
  weekNum: number,
): Promise<boolean> {
  if (!sql) return false;
  try {
    const rows = (await sql`
      SELECT 1 AS ok
      FROM test_attempts
      WHERE learner_id = ${learnerId}
        AND plan_id = ${planId}
        AND week_num = ${weekNum}
        AND kind = 'weekly_gate'
        AND passed = true
      LIMIT 1
    `) as Array<{ ok: number }>;
    return rows.length > 0;
  } catch {
    return false;
  }
}
