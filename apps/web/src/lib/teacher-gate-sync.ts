/**
 * Teacher override → learning-plan gate sync (ADR-0010 + sealed release).
 */
import 'server-only';
import { neon, neonConfig } from '@neondatabase/serverless';
import { completeGateWeekAndAdvance } from '@/lib/gate-week-advance';
import { logger } from '@/lib/logger';
import { rollingWeekQuizDueIso } from '@/lib/plan-week-lock-order';

neonConfig.fetchConnectionCache = true;
const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

/** Postgres deadlock_detected; @neondatabase/serverless puts the SQLSTATE on err.code. */
function isDeadlockError(err: unknown): boolean {
  return typeof err === 'object' && err !== null && (err as { code?: unknown }).code === '40P01';
}

/**
 * Gate sync outcome. At most one of advanced / revoked / queued is true (AS-140):
 * - revoked: the week was reactivated (it is the learner's active week again);
 * - queued: the week was reopened behind an earlier active week (AS-137) and is still
 *   'upcoming', so it must not be reported or announced as reopened yet.
 */
export type GateSyncResult = { advanced: boolean; revoked: boolean; queued: boolean };

/**
 * After a teacher changes pass/fail/reopen on a weekly_gate attempt, sync plan week.
 * - pass: complete active week + advance window (one locked write, AS-152)
 * - fail / reopen: reopen completed week matching this plan/week if present
 */
export async function syncGateAfterTeacherOverride(input: {
  learnerId: string;
  attemptId: string;
  kind: string;
  planId: string | null;
  weekNum: number | null;
  passed: boolean | null;
  reopen: boolean;
}): Promise<GateSyncResult> {
  if (!sql) return { advanced: false, revoked: false, queued: false };
  if (input.kind !== 'weekly_gate' || !input.planId || input.weekNum == null) {
    return { advanced: false, revoked: false, queued: false };
  }

  try {
    if (input.reopen || input.passed === false) {
      // AS-131: a reopen must leave exactly one active week. The pass path below
      // completes week N and advanceRollingPlanWindow then promotes week N+1 to
      // 'active', so reactivating week N alone left two active weeks (and a
      // check-only demote could miss an advance still in flight). One transaction:
      //  1. lock the plan's week rows (week order, same as the advance's lock
      //     order), so an in-flight advance commits before we read the weeks;
      //  2. in one statement, reactivate week N only if it is still 'completed' and
      //     demote any other active week of the plan back to 'upcoming'.
      //  AS-137: only LATER active weeks are demoted. An earlier active week (only
      //  reachable through an earlier teacher reopen) keeps priority: week N is then
      //  queued as 'upcoming' instead of activated, so there is still at most one
      //  active week, neither reopen is lost, and the advance promotes week N next
      //  (first 'upcoming' by week number).
      //  AS-138: the reactivated week gets a fresh due date (rollingWeekQuizDueIso, the
      //  rule an appended week gets), so it is not overdue / soft-overridden at once. A
      //  queued week's due date is cleared; the advance sets it when it promotes the week.
      //  AS-133: Postgres may pick this transaction as a deadlock victim (40P01)
      //  against a competing week-locking transaction; it is rolled back as a
      //  whole, so retry it exactly once. Any other error, or a second 40P01,
      //  falls through to the catch below as before (revoked: false, logged).
      const reopenTx = (dueIso: string) =>
        sql.transaction([
          sql`
            SELECT pw.id
            FROM plan_weeks pw
            JOIN learning_plans lp ON lp.id = pw.plan_id
            WHERE lp.id = ${input.planId}::uuid
              AND lp.learner_id = ${input.learnerId}
            ORDER BY pw.week_number
            FOR UPDATE OF pw
          `,
          sql`
            WITH target AS (
              SELECT pw.id
              FROM plan_weeks pw
              JOIN learning_plans lp ON lp.id = pw.plan_id
              WHERE lp.id = ${input.planId}::uuid
                AND lp.learner_id = ${input.learnerId}
                AND pw.week_number = ${input.weekNum}
                AND pw.status = 'completed'
            ), earlier_active AS (
              SELECT 1
              FROM plan_weeks
              WHERE plan_id = ${input.planId}::uuid
                AND status = 'active'
                AND week_number < ${input.weekNum}
            ), demoted AS (
              UPDATE plan_weeks
              SET status = 'upcoming'
              WHERE plan_id = ${input.planId}::uuid
                AND status = 'active'
                AND week_number > ${input.weekNum}
                AND EXISTS (SELECT 1 FROM target)
              RETURNING id
            )
            UPDATE plan_weeks
            SET status = CASE
              WHEN EXISTS (SELECT 1 FROM earlier_active) THEN 'upcoming'
              ELSE 'active'
            END,
            quiz_due_at = CASE
              WHEN EXISTS (SELECT 1 FROM earlier_active) THEN NULL
              ELSE ${dueIso}::timestamptz
            END
            WHERE id IN (SELECT id FROM target)
            RETURNING id, status
          `,
        ]) as Promise<[unknown, Array<{ id: string; status: string }>]>;
      let result: [unknown, Array<{ id: string; status: string }>];
      try {
        result = await reopenTx(rollingWeekQuizDueIso());
      } catch (err) {
        if (!isDeadlockError(err)) throw err;
        logger.warn('[teacher-gate-sync] reopen deadlock (40P01), retrying once', {
          attempt_id: input.attemptId,
        });
        result = await reopenTx(rollingWeekQuizDueIso());
      }
      const [, updated] = result;
      const queued = updated.some((r) => r.status === 'upcoming');
      if (queued) {
        logger.info('[teacher-gate-sync] reopen queued behind an earlier active week', {
          attempt_id: input.attemptId,
          week_num: input.weekNum,
        });
      }
      return { advanced: false, revoked: updated.length > 0 && !queued, queued };
    }

    if (input.passed === true) {
      // AS-152: the week is completed inside the advance's locked write; this UPDATE is the
      // fallback when that write is a no-op (it only closes an 'active' week of the learner).
      const { planId, weekNum } = input;
      const markWeekCompleted = async () => {
        const updated = (await sql`
          UPDATE plan_weeks pw
          SET status = 'completed'
          FROM learning_plans lp
          WHERE pw.plan_id = lp.id
            AND lp.id = ${planId}::uuid
            AND lp.learner_id = ${input.learnerId}
            AND pw.week_number = ${weekNum}
            AND pw.status = 'active'
          RETURNING pw.id
        `) as Array<{ id: string }>;
        return updated.length > 0;
      };
      const rolled = await completeGateWeekAndAdvance({
        learnerId: input.learnerId,
        planId,
        weekNumber: weekNum,
        markWeekCompleted,
      });
      if (rolled.marked) {
        return { advanced: Boolean(rolled.advanced), revoked: false, queued: false };
      }
    }
  } catch (err) {
    logger.error('[teacher-gate-sync] failed', {
      attempt_id: input.attemptId,
      err: String(err),
    });
  }
  return { advanced: false, revoked: false, queued: false };
}
