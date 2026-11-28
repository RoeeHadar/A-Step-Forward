/**
 * AS-132 — one lock order for plan_weeks rows inside a transaction: ascending
 * week_number. advanceRollingPlanWindow (completes the active week, then
 * promotes the next) and the teacher reopen (AS-131: `FOR UPDATE OF pw ORDER BY
 * pw.week_number`) already lock low weeks first. A transaction that locked a
 * later week before an earlier one (repairPlanHorizon dropped the past-goal
 * weeks before re-tokening the active week) could deadlock with a concurrent
 * reopen (Postgres 40P01), and Postgres then aborted the reopen.
 */
import type { NeonQueryFunction } from '@neondatabase/serverless';

export type HorizonRepairWeekWrite =
  | { kind: 'retoken'; id: string; week_number: number }
  | { kind: 'drop'; id: string; week_number: number };

/** The repair's per-week writes, in ascending week order (lock order). */
export function horizonRepairWeekWrites(
  toDrop: ReadonlyArray<{ id: string; week_number: number }>,
  activeWeek: { id: string; week_number: number },
): HorizonRepairWeekWrite[] {
  const writes: HorizonRepairWeekWrite[] = [
    { kind: 'retoken', id: activeWeek.id, week_number: activeWeek.week_number },
    ...toDrop.map((w) => ({
      kind: 'drop' as const,
      id: w.id,
      week_number: w.week_number,
    })),
  ];
  return writes.sort((a, b) => a.week_number - b.week_number);
}

/**
 * AS-134 — delete all of a learner's plan_weeks (plan regenerate, reset,
 * onboarding) taking the row locks in ascending (plan_id, week_number) order.
 * A plain `DELETE ... WHERE plan_id IN (...)` locks rows in heap/scan order
 * (after a status update the earlier week's new tuple sits after later weeks),
 * which deadlocked (40P01) with the ascending reopen / repair / advance
 * transactions. The ordered `FOR UPDATE` subquery locks first, then the DELETE
 * removes exactly those already-locked rows — one statement, so callers'
 * transaction arrays keep their shape.
 */
export function deleteLearnerPlanWeeksInWeekOrder(
  s: NeonQueryFunction<false, false>,
  learnerId: string,
) {
  return s`
    DELETE FROM plan_weeks
    WHERE id IN (
      SELECT pw.id
      FROM plan_weeks pw
      WHERE pw.plan_id IN (SELECT id FROM learning_plans WHERE learner_id = ${learnerId})
      ORDER BY pw.plan_id, pw.week_number
      FOR UPDATE
    )
  `;
}

/** One rolling plan week: exactly 7 x 24h in UTC milliseconds (DST cannot make it 167h/169h). */
export const ROLLING_WEEK_MS = 7 * 24 * 60 * 60 * 1000;

/**
 * Due date of a rolling plan week that starts at `from` (default now): `from` + 168h.
 * advanceRollingPlanWindow gives it to every appended week and to a promoted week whose
 * due date is NULL or not in the future (AS-138/139); the teacher reopen gives it to the
 * week it reactivates.
 */
export function rollingWeekQuizDueIso(from: Date = new Date()): string {
  return new Date(from.getTime() + ROLLING_WEEK_MS).toISOString();
}

export type AdvanceWindowWrite = {
  planId: string;
  /** The week the advance closes out, as read by its snapshot. */
  closeWeekId: string;
  /** That week's status in the snapshot: 'completed' (gate pass) or 'active' (soft override). */
  closeWeekStatus: string;
  /** The next 'upcoming' week to promote, if any. */
  promoteWeekId: string | null;
  /**
   * AS-139: the promoted week gets promoteDueIso if its due date is NULL (queued reopen)
   * or <= promoteNowIso (already due); a future due date is kept. Both come from one clock
   * value in the caller (promoteDueIso = rollingWeekQuizDueIso(now)).
   */
  promoteDueIso: string | null;
  promoteNowIso: string | null;
  /**
   * The new week to append, if any. AS-148: it is 'upcoming' behind a promoted week, and
   * 'active' when there is no upcoming week to promote, so the plan is never left with no
   * active week between this write and the next page-load advance.
   */
  append: { id: string; weekNumber: number; concepts: string[]; quizDueIso: string } | null;
};

/**
 * AS-135 — advanceRollingPlanWindow's write transaction. It used to complete the
 * snapshot week `WHERE id = $1` and promote the next week unconditionally, so a
 * teacher reopen/fail that committed after the advance read the plan was
 * overwritten (revoke lost), or the reopened week and the promoted week were
 * both left 'active'. Now:
 *  1. lock the plan's week rows in ascending week order (same order as the
 *     reopen, repair and bulk delete), so a reopen in flight commits first and
 *     the next statement reads current rows;
 *  2. one statement: close the week only if its status is still the one the
 *     advance read and no other week is 'active' (compare-and-set); promote,
 *     append and touch the plan only if that close row came back. The result
 *     rows are the closed week, returned only if the plan row was touched
 *     (empty = the advance lost the race, no-op; AS-168).
 */
export function advanceWindowWriteQueries(
  s: NeonQueryFunction<false, false>,
  w: AdvanceWindowWrite,
) {
  const keepId = w.promoteWeekId ?? w.closeWeekId;
  const a = w.append;
  return [
    s`
      SELECT id
      FROM plan_weeks
      WHERE plan_id = ${w.planId}::uuid
      ORDER BY week_number
      FOR UPDATE
    `,
    // AS-154: two advances that both read the plan with no active week (latest week completed,
    // next one upcoming) both pass the close guard, so the second one's stale week number hit
    // 23505 on (plan_id, week_number) and its whole write rolled back (the page load swallowed
    // it as advanced: false). The first advance already appended that week: the append skips
    // the duplicate and the caller re-reads the plan (reload()). The ON CONFLICT targets ONLY
    // UNIQUE (plan_id, week_number) (alembic 0010 / bootstrap-web-neon.mjs); a violation of any
    // other unique constraint (the id PK, or a future index) still raises 23505 and rolls back.
    s`
      WITH closed AS (
        UPDATE plan_weeks
        SET status = 'completed'
        WHERE id = ${w.closeWeekId}::uuid
          AND status = ${w.closeWeekStatus}
          AND NOT EXISTS (
            SELECT 1
            FROM plan_weeks o
            WHERE o.plan_id = ${w.planId}::uuid
              AND o.status = 'active'
              AND o.id <> ${w.closeWeekId}::uuid
              AND o.id <> ${keepId}::uuid
          )
          -- AS-161: the upcoming week this advance read must still be 'upcoming'. If another
          -- advance already promoted it (its snapshot is stale), the close guard above passes
          -- (the promoted week is excluded as keepId) and this write would run only its plan-row
          -- touch, overwriting plan_adjustment_kind written since the winner's commit. Now it is a
          -- no-op: no row comes back, advanceRollingPlanWindow reports advanced: false.
          AND (
            ${w.promoteWeekId}::uuid IS NULL
            OR EXISTS (
              SELECT 1
              FROM plan_weeks u
              WHERE u.id = ${w.promoteWeekId}::uuid
                AND u.status = 'upcoming'
            )
          )
        RETURNING id
      ), promoted AS (
        UPDATE plan_weeks
        SET status = 'active',
            quiz_due_at = CASE
              WHEN quiz_due_at IS NULL OR quiz_due_at <= ${w.promoteNowIso}::timestamptz
                THEN ${w.promoteDueIso}::timestamptz
              ELSE quiz_due_at
            END
        WHERE id = ${w.promoteWeekId}::uuid
          AND status = 'upcoming'
          AND EXISTS (SELECT 1 FROM closed)
        RETURNING id
      ), appended AS (
        INSERT INTO plan_weeks (id, plan_id, week_number, concepts, quiz_due_at, status)
        SELECT ${a?.id ?? null}::uuid, ${w.planId}::uuid, ${a?.weekNumber ?? null}::int,
          ${a?.concepts ?? null}::text[], ${a?.quizDueIso ?? null}::timestamptz,
          CASE WHEN ${w.promoteWeekId}::uuid IS NULL THEN 'active' ELSE 'upcoming' END
        WHERE ${a !== null}::boolean
          AND EXISTS (SELECT 1 FROM closed)
        ON CONFLICT (plan_id, week_number) DO NOTHING
        RETURNING id
      ), touched AS (
        UPDATE learning_plans
        SET updated_at = NOW(),
            plan_last_adjusted_at = NOW(),
            plan_adjustment_kind = 'mastery'
        WHERE id = ${w.planId}::uuid
          -- AS-168: touch the plan only if this write changed a week: it closed a week that was
          -- still active, or it promoted or appended one. A stale advance with no upcoming week
          -- whose close is a no-op (its week was already completed) and whose append hit ON
          -- CONFLICT (the winner appended that week and it was completed since) used to touch the
          -- plan here and overwrite plan_adjustment_kind written after the winner's commit; now it
          -- touches nothing and returns no row (advanceRollingPlanWindow reports advanced: false).
          -- AS-171: a goal-reached wind-down (nothing to promote or append) counts only through
          -- its close: closing the still-active week is the change. One whose week is already
          -- completed (a stale read, or a plan already wound down) changes nothing, so it no longer
          -- touches the plan or overwrites plan_adjustment_kind (advanced: false).
          AND (
            ${w.closeWeekStatus} <> 'completed'
            OR EXISTS (SELECT 1 FROM promoted)
            OR EXISTS (SELECT 1 FROM appended)
          )
          AND EXISTS (SELECT 1 FROM closed)
        RETURNING id
      )
      SELECT id::text FROM closed WHERE EXISTS (SELECT 1 FROM touched)
    `,
  ];
}
