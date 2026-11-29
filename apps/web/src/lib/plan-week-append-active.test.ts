/**
 * AS-148 — a gate pass on a plan with no 'upcoming' week closed the active week and appended
 * the next one as 'upcoming', leaving 0 active weeks until a later page load ran a second
 * advance. In between, readers that fall back to weeks[0] (chat, coach, practice) used week 1.
 * The appended week must be 'active' in the same locked write when nothing is promoted, and
 * stay 'upcoming' behind a promoted week (never 2 active).
 */
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { describe, expect, it } from 'vitest';
import { advanceWindowWriteQueries, type AdvanceWindowWrite } from './plan-week-lock-order';

type Q = { text: string; values: unknown[] };
const tag = (strings: TemplateStringsArray, ...values: unknown[]): Q => ({
  text: strings
    .reduce((acc, s, i) => acc + (i ? `$${i}` : '') + s, '')
    .replace(/\s+/g, ' ')
    .trim(),
  values,
});

/** Status the rendered INSERT ... appended gives the new week, from the SQL actually sent. */
function appendedStatus(q: Q): string {
  const m = /appended AS \( INSERT INTO plan_weeks .*?::timestamptz, (.*?) WHERE /.exec(q.text);
  if (!m) throw new Error('no appended INSERT');
  const expr = m[1]!;
  const lit = /^'(\w+)'$/.exec(expr);
  if (lit) return lit[1]!;
  const c = /^CASE WHEN \$(\d+)::uuid IS (NOT )?NULL THEN '(\w+)' ELSE '(\w+)' END$/.exec(expr);
  if (!c) throw new Error(`unmodelled append status: ${expr}`);
  const isNull = q.values[Number(c[1]) - 1] == null;
  return isNull !== Boolean(c[2]) ? c[3]! : c[4]!;
}

type Week = { id: string; n: number; status: string };
/** Apply the close/promote/append write to the weeks (the CTE's guards are covered on PG). */
function applyPass(weeks: Week[], w: AdvanceWindowWrite): Week[] {
  const [, cte] = advanceWindowWriteQueries(
    tag as unknown as NeonQueryFunction<false, false>,
    w,
  ) as unknown as Q[];
  const out = weeks.map((x) => ({ ...x }));
  out.find((x) => x.id === w.closeWeekId)!.status = 'completed';
  if (w.promoteWeekId) out.find((x) => x.id === w.promoteWeekId)!.status = 'active';
  if (w.append) out.push({ id: w.append.id, n: w.append.weekNumber, status: appendedStatus(cte!) });
  return out;
}

const write = (closeId: string, promoteId: string | null): AdvanceWindowWrite => ({
  planId: 'p1',
  closeWeekId: closeId,
  closeWeekStatus: 'completed',
  promoteWeekId: promoteId,
  promoteDueIso: promoteId ? '2099-01-01T00:00:00.000Z' : null,
  promoteNowIso: promoteId ? '2026-11-11T00:00:00.000Z' : null,
  append: { id: 'new', weekNumber: 0, concepts: ['c'], quizDueIso: '2099-01-01T00:00:00.000Z' },
});

describe('AS-148 appended week status', () => {
  it('no upcoming week: the pass leaves exactly one active week, the appended one', () => {
    const weeks = [
      { id: 'w1', n: 1, status: 'completed' },
      { id: 'w2', n: 2, status: 'completed' },
    ];
    const w = write('w2', null);
    w.append!.weekNumber = 3;
    const after = applyPass(weeks, w);
    expect(after.filter((x) => x.status === 'active').map((x) => x.n)).toEqual([3]);
    // what weeks.find(active) ?? weeks[0] readers now pick: week 3, not week 1
    expect((after.find((x) => x.status === 'active') ?? after[0])?.n).toBe(3);
  });

  it('with an upcoming week: it is promoted and the appended week stays upcoming', () => {
    const weeks = [
      { id: 'w1', n: 1, status: 'completed' },
      { id: 'w2', n: 2, status: 'completed' },
      { id: 'w3', n: 3, status: 'upcoming' },
    ];
    const w = write('w2', 'w3');
    w.append!.weekNumber = 4;
    const after = applyPass(weeks, w);
    expect(after.map((x) => [x.n, x.status])).toEqual([
      [1, 'completed'],
      [2, 'completed'],
      [3, 'active'],
      [4, 'upcoming'],
    ]);
  });
});

describe('AS-154 concurrent appends of the same week', () => {
  it('the appended INSERT skips a week number another advance already appended (no 23505)', () => {
    const [, cte] = advanceWindowWriteQueries(tag as unknown as NeonQueryFunction<false, false>, {
      planId: 'p',
      closeWeekId: 'w2',
      closeWeekStatus: 'completed',
      promoteWeekId: 'w3',
      promoteDueIso: '2026-11-18T00:00:00.000Z',
      promoteNowIso: '2026-11-11T00:00:00.000Z',
      append: { id: 'w4', weekNumber: 4, concepts: ['c'], quizDueIso: '2026-11-25T00:00:00.000Z' },
    }) as unknown as Q[];
    const appended = /appended AS \( (INSERT INTO plan_weeks .*?) \), touched AS/.exec(cte!.text);
    expect(appended).not.toBeNull();
    expect(appended![1]).toMatch(/ ON CONFLICT \(plan_id, week_number\) DO NOTHING RETURNING id$/);
  });

  it('only UNIQUE (plan_id, week_number) is absorbed; any other unique violation still raises', () => {
    const [, cte] = advanceWindowWriteQueries(tag as unknown as NeonQueryFunction<false, false>, {
      planId: 'p',
      closeWeekId: 'w2',
      closeWeekStatus: 'completed',
      promoteWeekId: null,
      promoteDueIso: '2026-11-18T00:00:00.000Z',
      promoteNowIso: '2026-11-11T00:00:00.000Z',
      append: { id: 'w3', weekNumber: 3, concepts: ['c'], quizDueIso: '2026-11-18T00:00:00.000Z' },
    }) as unknown as Q[];
    const clauses = [...cte!.text.matchAll(/ON CONFLICT( \(([^)]*)\))? DO (\w+)/g)];
    expect(clauses).toHaveLength(1);
    // a bare clause (no target) or another target would turn a PK or future-index violation into
    // a silent "advanced" write with no appended week
    expect(clauses[0]![2]).toBe('plan_id, week_number');
    expect(clauses[0]![3]).toBe('NOTHING');
  });
});

describe('AS-161 a stale advance whose upcoming week was already promoted is a no-op', () => {
  const cteFor = (promoteWeekId: string | null) =>
    (
      advanceWindowWriteQueries(tag as unknown as NeonQueryFunction<false, false>, {
        planId: 'p',
        closeWeekId: 'w2',
        closeWeekStatus: 'completed',
        promoteWeekId,
        promoteDueIso: promoteWeekId ? '2026-11-18T00:00:00.000Z' : null,
        promoteNowIso: promoteWeekId ? '2026-11-11T00:00:00.000Z' : null,
        append: {
          id: 'w4',
          weekNumber: 4,
          concepts: ['c'],
          quizDueIso: '2026-11-25T00:00:00.000Z',
        },
      }) as unknown as Q[]
    )[1]!;
  /** The close guard: the text of `closed AS (...)` up to its RETURNING. */
  const closeGuard = (q: Q) => /closed AS \( (.*?) RETURNING id \), promoted AS/.exec(q.text)![1]!;

  it('the close guard requires the promoted week to still be upcoming', () => {
    const q = cteFor('w3');
    const g = closeGuard(q);
    const m =
      /\$(\d+)::uuid IS NULL OR EXISTS \( SELECT 1 FROM plan_weeks u WHERE u\.id = \$(\d+)::uuid AND u\.status = 'upcoming' \)/.exec(
        g,
      );
    expect(m).not.toBeNull();
    // both placeholders carry the promote week id of this write
    expect(q.values[Number(m![1]) - 1]).toBe('w3');
    expect(q.values[Number(m![2]) - 1]).toBe('w3');
    // the plan-row touch only runs for a row that came back from that guarded close
    expect(q.text).toMatch(
      /touched AS \( UPDATE learning_plans .*? AND EXISTS \(SELECT 1 FROM closed\) RETURNING id \)/,
    );
  });

  it('without an upcoming week the check is a no-op guard (promote id NULL)', () => {
    const q = cteFor(null);
    const m =
      /\$(\d+)::uuid IS NULL OR EXISTS \( SELECT 1 FROM plan_weeks u WHERE u\.id = \$(\d+)::uuid AND u\.status = 'upcoming'/.exec(
        closeGuard(q),
      );
    expect(m).not.toBeNull();
    expect(q.values[Number(m![1]) - 1]).toBeNull();
  });
});
