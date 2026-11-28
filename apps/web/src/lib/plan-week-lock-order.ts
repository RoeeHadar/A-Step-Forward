/**
 * AS-132 — one lock order for plan_weeks rows inside a transaction: ascending
 * week_number. advanceRollingPlanWindow (completes the active week, then
 * promotes the next) and the teacher reopen (AS-131: `FOR UPDATE OF pw ORDER BY
 * pw.week_number`) already lock low weeks first. A transaction that locked a
 * later week before an earlier one (repairPlanHorizon dropped the past-goal
 * weeks before re-tokening the active week) could deadlock with a concurrent
 * reopen (Postgres 40P01), and Postgres then aborted the reopen.
 */
export type HorizonRepairWeekWrite =
  | { kind: "retoken"; id: string; week_number: number }
  | { kind: "drop"; id: string; week_number: number };

/** The repair's per-week writes, in ascending week order (lock order). */
export function horizonRepairWeekWrites(
  toDrop: ReadonlyArray<{ id: string; week_number: number }>,
  activeWeek: { id: string; week_number: number },
): HorizonRepairWeekWrite[] {
  const writes: HorizonRepairWeekWrite[] = [
    { kind: "retoken", id: activeWeek.id, week_number: activeWeek.week_number },
    ...toDrop.map((w) => ({
      kind: "drop" as const,
      id: w.id,
      week_number: w.week_number,
    })),
  ];
  return writes.sort((a, b) => a.week_number - b.week_number);
}
