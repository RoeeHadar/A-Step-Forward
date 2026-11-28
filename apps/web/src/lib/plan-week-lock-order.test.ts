/**
 * AS-132 — repairPlanHorizon must take plan_weeks row locks in ascending week
 * order (as advanceRollingPlanWindow and the AS-131 teacher reopen do); the old
 * order (drop past-goal weeks, then re-token the earlier active week) deadlocked
 * with a concurrent reopen on Postgres (40P01).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { describe, expect, it } from 'vitest';
import { deleteLearnerPlanWeeksInWeekOrder, horizonRepairWeekWrites } from './plan-week-lock-order';

const wk = (n: number) => ({ id: `w${n}`, week_number: n });

describe('horizonRepairWeekWrites (AS-132 lock order)', () => {
  it('re-tokens the active week before dropping later past-goal weeks', () => {
    const out = horizonRepairWeekWrites([wk(5), wk(3), wk(4)], wk(2));
    expect(out.map((w) => [w.kind, w.week_number])).toEqual([
      ['retoken', 2],
      ['drop', 3],
      ['drop', 4],
      ['drop', 5],
    ]);
  });

  it('is ascending by week_number whatever the input order', () => {
    const out = horizonRepairWeekWrites([wk(9), wk(1), wk(7)], wk(4));
    const nums = out.map((w) => w.week_number);
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
    expect(out.filter((w) => w.kind === 'drop').map((w) => w.id)).toEqual(['w1', 'w7', 'w9']);
  });

  it('with nothing to drop only re-tokens the active week', () => {
    expect(horizonRepairWeekWrites([], wk(3))).toEqual([
      { kind: 'retoken', id: 'w3', week_number: 3 },
    ]);
  });
});

describe('deleteLearnerPlanWeeksInWeekOrder (AS-134 bulk delete lock order)', () => {
  const tag = (strings: TemplateStringsArray, ...values: unknown[]) => ({
    text: strings.join('$').replace(/\s+/g, ' ').trim(),
    values,
  });

  it("locks the learner's weeks in ascending week order before the DELETE removes them", () => {
    const q = deleteLearnerPlanWeeksInWeekOrder(
      tag as unknown as NeonQueryFunction<false, false>,
      'learner-9',
    ) as unknown as ReturnType<typeof tag>;
    expect(q.values).toEqual(['learner-9']);
    expect(q.text).toBe(
      'DELETE FROM plan_weeks WHERE id IN ( SELECT pw.id FROM plan_weeks pw ' +
        'WHERE pw.plan_id IN (SELECT id FROM learning_plans WHERE learner_id = $) ' +
        'ORDER BY pw.plan_id, pw.week_number FOR UPDATE )',
    );
    const lock = q.text.indexOf('ORDER BY pw.plan_id, pw.week_number FOR UPDATE');
    // the ordered FOR UPDATE sits inside the IN (...) subquery the DELETE consumes
    expect(lock).toBeGreaterThan(q.text.indexOf('WHERE id IN ('));
    expect(lock).toBeLessThan(q.text.lastIndexOf(')'));
  });

  it('no bulk plan_weeks DELETE in scan order remains; all bulk sites use the helper', () => {
    const src = (f: string) => readFileSync(join(__dirname, f), 'utf8');
    const files = {
      'neon-db.ts': 3,
      'onboarding-plan-bootstrap.ts': 1,
    } as const;
    for (const [f, uses] of Object.entries(files)) {
      const code = src(f);
      expect(code, f).not.toMatch(/DELETE FROM plan_weeks\s+WHERE plan_id/);
      for (const m of code.matchAll(/DELETE FROM plan_weeks\s+WHERE\s+(\w+)\s*(=|IN)/g)) {
        expect([m[1], m[2]], `${f}: ${m[0]}`).toEqual(['id', '=']); // single-row deletes only
      }
      expect(
        code.match(/deleteLearnerPlanWeeksInWeekOrder\(s, learnerId\)/g) ?? [],
        f,
      ).toHaveLength(uses);
    }
  });
});
