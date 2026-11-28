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
