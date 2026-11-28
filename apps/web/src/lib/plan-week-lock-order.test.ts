/**
 * AS-132 — repairPlanHorizon must take plan_weeks row locks in ascending week
 * order (as advanceRollingPlanWindow and the AS-131 teacher reopen do); the old
 * order (drop past-goal weeks, then re-token the earlier active week) deadlocked
 * with a concurrent reopen on Postgres (40P01).
 */
import { describe, expect, it } from "vitest";
import { horizonRepairWeekWrites } from "./plan-week-lock-order";

const wk = (n: number) => ({ id: `w${n}`, week_number: n });

describe("horizonRepairWeekWrites (AS-132 lock order)", () => {
  it("re-tokens the active week before dropping later past-goal weeks", () => {
    const out = horizonRepairWeekWrites([wk(5), wk(3), wk(4)], wk(2));
    expect(out.map((w) => [w.kind, w.week_number])).toEqual([
      ["retoken", 2],
      ["drop", 3],
      ["drop", 4],
      ["drop", 5],
    ]);
  });

  it("is ascending by week_number whatever the input order", () => {
    const out = horizonRepairWeekWrites([wk(9), wk(1), wk(7)], wk(4));
    const nums = out.map((w) => w.week_number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(out.filter((w) => w.kind === "drop").map((w) => w.id)).toEqual([
      "w1",
      "w7",
      "w9",
    ]);
  });

  it("with nothing to drop only re-tokens the active week", () => {
    expect(horizonRepairWeekWrites([], wk(3))).toEqual([
      { kind: "retoken", id: "w3", week_number: 3 },
    ]);
  });
});
