/**
 * AS-152 — complete a passed weekly-gate week and advance the plan window without a committed
 * state with 0 active weeks in between. markWeekCompleted used to commit week N as 'completed'
 * and the advance wrote week N+1 'active' many reads later, so a page load in that window ran a
 * second advance (a duplicate append, rolled back by UNIQUE(plan_id, week_number)), and the
 * weeks[0]-fallback readers (chat, coach, repairPlanHorizon, the educator views, quiz-builder)
 * picked week 1. Now advanceRollingPlanWindow completes week N in its own locked write; only
 * when it does not (no plan / not the active week / needs_replan / no profile / close guard
 * lost / error) is the week completed the old way and the window advanced as before.
 */
import { advanceRollingPlanWindow } from '@/lib/neon-db';

export async function completeGateWeekAndAdvance(input: {
  learnerId: string;
  planId: string;
  weekNumber: number;
  /** The caller's own week completion (only closes an 'active' week of this learner's plan). */
  markWeekCompleted: () => Promise<boolean>;
}): Promise<{ marked: boolean; advanced: boolean }> {
  const inTx = await advanceRollingPlanWindow(input.learnerId, {
    completeWeek: { planId: input.planId, weekNumber: input.weekNumber },
  }).catch(() => null);
  if (inTx?.completedWeek) return { marked: true, advanced: inTx.advanced };
  if (!(await input.markWeekCompleted())) return { marked: false, advanced: false };
  const rolled = await advanceRollingPlanWindow(input.learnerId).catch(() => ({
    advanced: false,
  }));
  return { marked: true, advanced: rolled.advanced };
}
