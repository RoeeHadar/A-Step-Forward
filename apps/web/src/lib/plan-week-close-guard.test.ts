/**
 * AS-162 — behavioural pin for the AS-161 close guard. The AS-161 tests match the guard's SQL text
 * with a regex; a guard that is still present in the text but never enforced (e.g. AND -> OR) passes
 * them. Here the statement advanceWindowWriteQueries really renders is parsed (comments stripped,
 * boolean WHERE clauses with AND / OR / NOT / [NOT] EXISTS / = / <> / IS NULL, placeholders bound to
 * the write's values) and evaluated against a fake plan: which rows `closed` returns, whether
 * `promoted`, `appended` and `touched` then run, and what a stale (losing) advance leaves behind.
 * No SQL engine is involved (the Postgres runs are in items/AS-161 and items/AS-162 logs).
 */
import type { NeonQueryFunction } from '@neondatabase/serverless';
import { describe, expect, it } from 'vitest';
import { advanceWindowWriteQueries, type AdvanceWindowWrite } from './plan-week-lock-order';

type Q = { text: string; values: unknown[] };
const tag = (strings: TemplateStringsArray, ...values: unknown[]): Q => ({
  text: strings
    .map((s) => s.replace(/--[^\n]*/g, ''))
    .reduce((acc, s, i) => acc + (i ? `$${i}` : '') + s, '')
    .replace(/\s+/g, ' ')
    .trim(),
  values,
});

type Week = { id: string; plan_id: string; week_number: number; status: string };
type Db = { weeks: Week[]; kind: string };

/** The text of `name AS ( ... )`, by paren matching. */
function cte(text: string, name: string): string {
  const start = text.indexOf(`${name} AS (`);
  if (start < 0) throw new Error(`no ${name} CTE`);
  let i = text.indexOf('(', start);
  const from = i + 1;
  for (let depth = 0; i < text.length; i++) {
    if (text[i] === '(') depth++;
    if (text[i] === ')' && --depth === 0) return text.slice(from, i).trim();
  }
  throw new Error(`unbalanced ${name} CTE`);
}

// --- boolean WHERE evaluator -------------------------------------------------------------------
type Ctx = {
  values: unknown[];
  weeks: Week[];
  closed: number;
  scope: Record<string, Week | undefined>;
  /** AS-168: row counts of the other CTEs (`promoted`, `appended`, `touched`) once they have run. */
  ctes?: Record<string, number>;
};
const TOKEN = /\s*(\(|\)|<>|=|\$\d+(?:::\w+)?|'[^']*'|[A-Za-z_][A-Za-z_0-9.]*|\d+)/y;

function evalWhere(src: string, ctx: Ctx, self: Week): boolean {
  const toks: string[] = [];
  for (let pos = 0; pos < src.length; ) {
    TOKEN.lastIndex = pos;
    const m = TOKEN.exec(src);
    if (!m) {
      if (src.slice(pos).trim()) throw new Error(`cannot tokenize: ${src.slice(pos)}`);
      break;
    }
    toks.push(m[1]!);
    pos = TOKEN.lastIndex;
  }
  let p = 0;
  const peek = () => toks[p]?.toUpperCase();
  const next = () => toks[p++]!;
  const value = (t: string, scope: Record<string, Week | undefined>): unknown => {
    if (t.startsWith('$')) return ctx.values[Number(/\d+/.exec(t)![0]) - 1] ?? null;
    if (t.startsWith("'")) return t.slice(1, -1);
    const [a, b] = t.includes('.') ? t.split('.') : ['', t];
    const row = a ? scope[a] : scope['']!;
    return (row as unknown as Record<string, unknown>)[b!] ?? null;
  };
  const parse = (scope: Record<string, Week | undefined>): boolean => {
    const or = (): boolean => {
      let v = and();
      while (peek() === 'OR') {
        next();
        const rhs = and(); // always parsed
        v = v || rhs;
      }
      return v;
    };
    const and = (): boolean => {
      let v = not();
      while (peek() === 'AND') {
        next();
        const rhs = not(); // always parsed
        v = v && rhs;
      }
      return v;
    };
    const not = (): boolean => {
      if (peek() === 'NOT') return (next(), !prim());
      return prim();
    };
    const prim = (): boolean => {
      if (peek() === '(') {
        next();
        const v = or();
        if (next() !== ')') throw new Error('expected )');
        return v;
      }
      if (peek() === 'EXISTS') {
        next();
        next(); // (
        next(); // SELECT
        next(); // 1
        next(); // FROM
        const table = next();
        if (table.toLowerCase() === 'closed') {
          if (next() !== ')') throw new Error('expected ) after FROM closed');
          return ctx.closed > 0;
        }
        if (ctx.ctes && table.toLowerCase() in ctx.ctes) {
          if (next() !== ')') throw new Error(`expected ) after FROM ${table}`);
          return ctx.ctes[table.toLowerCase()]! > 0;
        }
        const alias = next();
        let start = p;
        if (peek() === 'WHERE') {
          next();
          start = p;
        }
        // evaluate the subquery WHERE once per row of the table (parse position restored each time)
        let found = false;
        let end = start;
        for (const row of ctx.weeks) {
          p = start;
          found = parse({ ...scope, [alias]: row, '': scope[''] }) || found;
          end = p;
        }
        if (!ctx.weeks.length) {
          p = start;
          parse({ ...scope, [alias]: undefined });
          end = p;
        }
        p = end;
        if (next() !== ')') throw new Error('expected ) after subquery');
        return found;
      }
      const l = next();
      const op = peek();
      if (op === 'IS') {
        next();
        const neg = peek() === 'NOT' ? (next(), true) : false;
        if (next().toUpperCase() !== 'NULL') throw new Error('expected NULL');
        return (value(l, scope) === null) !== neg;
      }
      if (op === '=' || op === '<>') {
        next();
        const r = next();
        const eq = value(l, scope) === value(r, scope);
        return op === '=' ? eq : !eq;
      }
      // a bare boolean operand: `$n::boolean`
      return value(l, scope) === true;
    };
    return or();
  };
  const v = parse({ '': self });
  if (p !== toks.length) throw new Error(`trailing tokens: ${toks.slice(p).join(' ')}`);
  return v;
}

const whereOf = (body: string): string => {
  const m = /\bWHERE (.*?)(?: ON CONFLICT .*)?(?: RETURNING id)?$/.exec(body);
  if (!m) throw new Error(`no WHERE in ${body}`);
  return m[1]!.replace(/ RETURNING id$/, '');
};

/**
 * One advance write run on the fake plan: returns the rows the statement gives back (the `closed` rows,
 * filtered by the final SELECT's WHERE if it has one, AS-168) and applies the effects.
 */
function run(db: Db, w: AdvanceWindowWrite): { closed: string[]; touched: boolean; db: Db } {
  const [, stmt] = advanceWindowWriteQueries(
    tag as unknown as NeonQueryFunction<false, false>,
    w,
  ) as unknown as Q[];
  const text = stmt!.text;
  const ctx = (closed: number): Ctx => ({
    values: stmt!.values,
    weeks: db.weeks,
    closed,
    scope: {},
  });
  const closedRows = db.weeks.filter((r) => evalWhere(whereOf(cte(text, 'closed')), ctx(0), r));
  const n = closedRows.length;
  const next: Db = { weeks: db.weeks.map((r) => ({ ...r })), kind: db.kind };
  for (const r of closedRows) next.weeks.find((x) => x.id === r.id)!.status = 'completed';
  let promoted = 0;
  for (const r of db.weeks)
    if (evalWhere(whereOf(cte(text, 'promoted')), ctx(n), r)) {
      next.weeks.find((x) => x.id === r.id)!.status = 'active';
      promoted++;
    }
  let appended = 0;
  const app = cte(text, 'appended');
  const sel = /SELECT .*? WHERE (.*?) ON CONFLICT/.exec(app)![1]!;
  const status = /CASE WHEN \$(\d+)::uuid IS NULL THEN '(\w+)' ELSE '(\w+)' END/.exec(app)!;
  if (evalWhere(sel, ctx(n), db.weeks[0]!) && w.append) {
    const dup = next.weeks.some(
      (x) => x.plan_id === w.planId && x.week_number === w.append!.weekNumber,
    );
    if (!dup && ++appended)
      next.weeks.push({
        id: w.append.id,
        plan_id: w.planId,
        week_number: w.append.weekNumber,
        status: stmt!.values[Number(status[1]) - 1] == null ? status[2]! : status[3]!,
      });
  }
  // `touched` matches on the plan id: the plan row is modelled as a row whose id is the plan id
  const planRow = db.weeks.find((r) => r.plan_id === w.planId) ?? db.weeks[0]!;
  const ctes = { promoted, appended };
  const t = evalWhere(
    whereOf(cte(text, 'touched')),
    { ...ctx(n), ctes },
    { ...planRow, id: w.planId },
  );
  if (t) next.kind = 'mastery';
  const fin = /\) SELECT id::text FROM closed(?: WHERE (.*))?$/.exec(text);
  if (!fin) throw new Error('no final SELECT ... FROM closed');
  const returned =
    fin[1] === undefined ||
    evalWhere(fin[1], { ...ctx(n), ctes: { ...ctes, touched: t ? 1 : 0 } }, planRow);
  return { closed: returned ? closedRows.map((r) => r.id) : [], touched: t, db: next };
}

/** The rendered `advanceWindowWriteQueries` statement (the second query). */
function statement(w: AdvanceWindowWrite): Q {
  const [, stmt] = advanceWindowWriteQueries(
    tag as unknown as NeonQueryFunction<false, false>,
    w,
  ) as unknown as Q[];
  return stmt!;
}

/** The `NOT EXISTS ( ... )` other-active guard inside the `closed` CTE, by paren matching. */
function otherActiveGuard(text: string): string {
  const closed = cte(text, 'closed');
  const start = closed.indexOf('NOT EXISTS (');
  if (start < 0) throw new Error('no other-active guard in the closed CTE');
  let i = closed.indexOf('(', start);
  for (let depth = 0; i < closed.length; i++) {
    if (closed[i] === '(') depth++;
    if (closed[i] === ')' && --depth === 0) return closed.slice(start, i + 1);
  }
  throw new Error('unbalanced other-active guard');
}

const P = 'p1';
const wk = (n: number, status: string): Week => ({
  id: `w${n}`,
  plan_id: P,
  week_number: n,
  status,
});
const write = (over: Partial<AdvanceWindowWrite>): AdvanceWindowWrite => ({
  planId: P,
  closeWeekId: 'w2',
  closeWeekStatus: 'completed',
  promoteWeekId: null,
  promoteDueIso: null,
  promoteNowIso: null,
  append: { id: 'new', weekNumber: 4, concepts: ['c'], quizDueIso: '2099-01-01T00:00:00.000Z' },
  ...over,
});
const UP = {
  promoteWeekId: 'w3',
  promoteDueIso: '2099-01-01T00:00:00.000Z',
  promoteNowIso: '2026-11-01T00:00:00.000Z',
};
const statuses = (d: Db) => d.weeks.map((x) => `${x.week_number}:${x.status}`).join(' ');

describe('AS-162 the close guard, evaluated on the rendered statement', () => {
  it('fresh advance with an upcoming week: closes, promotes, appends behind it, touches the plan', () => {
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'upcoming')],
      kind: 'init',
    };
    const r = run(
      db,
      write({ ...UP, append: { id: 'new', weekNumber: 4, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual(['w2']);
    expect(statuses(r.db)).toBe('1:completed 2:completed 3:active 4:upcoming');
    expect(r.db.kind).toBe('mastery');
  });

  it('fresh advance with no upcoming week: the appended week is active and the plan is touched', () => {
    const db: Db = { weeks: [wk(1, 'completed'), wk(2, 'completed')], kind: 'init' };
    const r = run(
      db,
      write({ append: { id: 'new', weekNumber: 3, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual(['w2']);
    expect(statuses(r.db)).toBe('1:completed 2:completed 3:active');
    expect(r.db.kind).toBe('mastery');
  });

  it('soft-override advance (the active week closes) still works with an upcoming week', () => {
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'active'), wk(3, 'upcoming')],
      kind: 'init',
    };
    const r = run(db, write({ ...UP, closeWeekStatus: 'active' }));
    expect(r.closed).toEqual(['w2']);
    expect(statuses(r.db)).toBe('1:completed 2:completed 3:active 4:upcoming');
  });

  it('LOSER with a stale snapshot (the upcoming week was already promoted): no row closed, plan untouched', () => {
    // state after the winner: w3 active, w4 upcoming; the plan kind was then written by someone else
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'active'), wk(4, 'upcoming')],
      kind: 'teacher_edit',
    };
    const r = run(
      db,
      write({ ...UP, append: { id: 'new2', weekNumber: 4, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual([]); // -> advanceRollingPlanWindow reports advanced: false
    expect(r.touched).toBe(false);
    expect(r.db.kind).toBe('teacher_edit'); // not overwritten with 'mastery'
    expect(statuses(r.db)).toBe(statuses(db));
  });

  it('LOSER with a stale snapshot and no upcoming week (the winner appended an active week): no-op', () => {
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'active')],
      kind: 'teacher_edit',
    };
    const r = run(
      db,
      write({ append: { id: 'new2', weekNumber: 3, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual([]);
    expect(r.db.kind).toBe('teacher_edit');
    expect(statuses(r.db)).toBe(statuses(db));
  });

  it('a week whose status changed since the snapshot (teacher reopen) closes nothing and leaves the plan alone', () => {
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'active'), wk(3, 'upcoming')],
      kind: 'teacher_edit',
    };
    const r = run(db, write({ ...UP })); // snapshot said 'completed', the row is 'active'
    expect(r.closed).toEqual([]);
    expect(r.touched).toBe(false);
    expect(r.db.kind).toBe('teacher_edit');
    expect(statuses(r.db)).toBe(statuses(db)); // AS-164: nothing promoted, nothing appended
  });

  it('another active week (a reopened one) blocks the close and the plan touch', () => {
    const db: Db = {
      weeks: [wk(1, 'active'), wk(2, 'completed'), wk(3, 'upcoming')],
      kind: 'teacher_edit',
    };
    const r = run(db, write({ ...UP }));
    expect(r.closed).toEqual([]);
    expect(r.db.kind).toBe('teacher_edit');
    expect(statuses(r.db)).toBe(statuses(db)); // AS-164: nothing promoted, nothing appended
  });

  it('winner then loser, back to back: the second write changes nothing', () => {
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'upcoming')],
      kind: 'init',
    };
    const w1 = run(db, write({ ...UP }));
    const edited: Db = { ...w1.db, kind: 'teacher_edit' };
    const w2 = run(
      edited,
      write({ ...UP, append: { id: 'other', weekNumber: 4, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(w2.closed).toEqual([]);
    expect(w2.db).toEqual(edited);
  });
});

describe('AS-164 promoted / appended stay gated by EXISTS closed; the guard keeps its keepId exclusion', () => {
  const APPEND = { id: 'new', weekNumber: 9, concepts: ['c'], quizDueIso: 'x' };
  // every case closes nothing: a stale snapshot, a reopened (changed) week, another active week
  const NO_CLOSE: Array<[string, Db, Partial<AdvanceWindowWrite>]> = [
    [
      'the week changed status since the snapshot (reopen)',
      { weeks: [wk(1, 'completed'), wk(2, 'active'), wk(3, 'upcoming')], kind: 'k' },
      { ...UP },
    ],
    [
      'another week is active',
      { weeks: [wk(1, 'active'), wk(2, 'completed'), wk(3, 'upcoming')], kind: 'k' },
      { ...UP },
    ],
    [
      'stale snapshot: the upcoming week was already promoted',
      {
        weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'active'), wk(4, 'upcoming')],
        kind: 'k',
      },
      { ...UP },
    ],
    [
      'no upcoming week and the week changed status',
      { weeks: [wk(1, 'completed'), wk(2, 'active')], kind: 'k' },
      {},
    ],
  ];

  it('promoted does nothing when closed returned no row', () => {
    for (const [name, db, over] of NO_CLOSE.filter(([, , o]) => o.promoteWeekId)) {
      const r = run(db, write({ ...over, append: null }));
      expect([name, r.closed]).toEqual([name, []]);
      expect([name, statuses(r.db)]).toEqual([name, statuses(db)]); // no week promoted
    }
  });

  it('appended does nothing when closed returned no row (a new, non-duplicate week number)', () => {
    for (const [name, db, over] of NO_CLOSE) {
      const r = run(db, write({ ...over, append: APPEND }));
      expect([name, r.closed]).toEqual([name, []]);
      expect([name, statuses(r.db)]).toEqual([name, statuses(db)]); // no week 9 inserted
    }
  });

  it('the other-active guard excludes the promoted week (keepId) and the closing week, and nothing else', () => {
    // At statement level the keepId exclusion cannot change the result: the same statement only
    // closes when the promote week is 'upcoming' (AS-161), and a week is never 'upcoming' and
    // 'active' at once. So the guard predicate itself is evaluated here, on the rendered text.
    const guard = (w: AdvanceWindowWrite, weeks: Week[]): boolean => {
      const q = statement(w);
      const closing = weeks.find((x) => x.id === w.closeWeekId)!;
      return evalWhere(
        otherActiveGuard(q.text),
        { values: q.values, weeks, closed: 0, scope: {} },
        closing,
      );
    };
    // the promote week (keepId) is active itself: it is not "another" active week
    expect(guard(write({ ...UP }), [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'active')])).toBe(
      true,
    );
    // an unrelated active week blocks
    expect(guard(write({ ...UP }), [wk(1, 'active'), wk(2, 'completed'), wk(3, 'active')])).toBe(
      false,
    );
    // soft override: the closing week is active and excluded
    expect(
      guard(write({ ...UP, closeWeekStatus: 'active' }), [
        wk(1, 'completed'),
        wk(2, 'active'),
        wk(3, 'upcoming'),
      ]),
    ).toBe(true);
    // no promote week: keepId is the closing week, so any other active week blocks
    expect(guard(write({}), [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'active')])).toBe(false);
    expect(guard(write({}), [wk(1, 'completed'), wk(2, 'completed')])).toBe(true);
  });

  it('AS-166: several upcoming weeks never count as another active week (guard is status = active, not <> completed)', () => {
    // a real plan: [completed, completed(closing), upcoming, upcoming]
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'upcoming'), wk(4, 'upcoming')],
      kind: 'init',
    };
    const r = run(
      db,
      write({ ...UP, append: { id: 'new', weekNumber: 5, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual(['w2']); // the extra upcoming week w4 must not block the close
    expect(statuses(r.db)).toBe('1:completed 2:completed 3:active 4:upcoming 5:upcoming');
    expect(r.db.kind).toBe('mastery');
    // the guard predicate on its own, with and without a promote week (keepId = promote / closing week)
    const guard = (w: AdvanceWindowWrite, weeks: Week[]): boolean => {
      const q = statement(w);
      return evalWhere(
        otherActiveGuard(q.text),
        { values: q.values, weeks, closed: 0, scope: {} },
        weeks.find((x) => x.id === w.closeWeekId)!,
      );
    };
    expect(guard(write({ ...UP }), db.weeks)).toBe(true);
    expect(guard(write({}), db.weeks)).toBe(true); // no promote week: 2 upcoming weeks, still not blocked
    // an active week next to the upcoming ones does block
    expect(
      guard(write({ ...UP }), [
        wk(1, 'active'),
        wk(2, 'completed'),
        wk(3, 'upcoming'),
        wk(4, 'upcoming'),
      ]),
    ).toBe(false);
  });
});

describe('AS-168 S3: a stale advance with no upcoming week whose appended week was already completed', () => {
  it('the loser (its close is a no-op, its append hits the winner week) touches nothing and returns no row', () => {
    // [c, c] read by both; the winner appended w3 active, w3 was completed since (gate pass /
    // needs_replan fallback), then plan_adjustment_kind was written by someone else
    const db: Db = {
      weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'completed')],
      kind: 'teacher_edit',
    };
    const r = run(
      db,
      write({ append: { id: 'stale3', weekNumber: 3, concepts: ['c'], quizDueIso: 'x' } }),
    );
    expect(r.closed).toEqual([]); // -> advanceRollingPlanWindow reports advanced: false
    expect(r.touched).toBe(false);
    expect(r.db.kind).toBe('teacher_edit'); // not overwritten with 'mastery'
    expect(statuses(r.db)).toBe(statuses(db));
  });

  it('winner, completion, kind write, loser in sequence: the loser changes nothing', () => {
    const db: Db = { weeks: [wk(1, 'completed'), wk(2, 'completed')], kind: 'init' };
    const append = { id: 'n3', weekNumber: 3, concepts: ['c'], quizDueIso: 'x' };
    const w1 = run(db, write({ append }));
    expect(w1.closed).toEqual(['w2']);
    expect(statuses(w1.db)).toBe('1:completed 2:completed 3:active');
    const edited: Db = {
      weeks: w1.db.weeks.map((x) => (x.week_number === 3 ? { ...x, status: 'completed' } : x)),
      kind: 'teacher_edit',
    };
    const w2 = run(edited, write({ append: { ...append, id: 'l3' } }));
    expect(w2.closed).toEqual([]);
    expect(w2.db).toEqual(edited);
  });

  it('writes that do change a week still touch the plan and return the closed row', () => {
    // goal-reached closing the still-active week
    const ga = run(
      { weeks: [wk(1, 'completed'), wk(2, 'active')], kind: 'init' },
      write({ closeWeekStatus: 'active', append: null }),
    );
    expect([ga.closed, ga.touched, statuses(ga.db)]).toEqual([
      ['w2'],
      true,
      '1:completed 2:completed',
    ]);
    // soft override with no upcoming week whose append conflicts: the close itself changed w2
    const so = run(
      { weeks: [wk(1, 'completed'), wk(2, 'active'), wk(3, 'completed')], kind: 'init' },
      write({
        closeWeekStatus: 'active',
        append: { id: 'x', weekNumber: 3, concepts: ['c'], quizDueIso: 'x' },
      }),
    );
    expect([so.closed, so.touched, so.db.kind]).toEqual([['w2'], true, 'mastery']);
    // promote only (nothing left to append): the promoted week is the change
    const po = run(
      { weeks: [wk(1, 'completed'), wk(2, 'completed'), wk(3, 'upcoming')], kind: 'init' },
      write({ ...UP, append: null }),
    );
    expect([po.closed, po.touched, statuses(po.db)]).toEqual([
      ['w2'],
      true,
      '1:completed 2:completed 3:active',
    ]);
  });
});

describe('AS-171 goal-reached wind-down: only closing the still-active week touches the plan', () => {
  it('a stale wind-down (its week already completed) after a kind write touches nothing and returns no row', () => {
    // both callers read [c, c] with the goal reached (nothing to promote or append); the plan kind
    // was written by someone else before this write
    const db: Db = { weeks: [wk(1, 'completed'), wk(2, 'completed')], kind: 'teacher_edit' };
    const r = run(db, write({ append: null }));
    expect(r.closed).toEqual([]); // -> advanceRollingPlanWindow reports advanced: false
    expect(r.touched).toBe(false);
    expect(r.db.kind).toBe('teacher_edit'); // not overwritten with 'mastery'
    expect(statuses(r.db)).toBe(statuses(db));
  });

  it('the legitimate wind-down (closing the still-active week) still applies', () => {
    const db: Db = { weeks: [wk(1, 'completed'), wk(2, 'active')], kind: 'teacher_edit' };
    const r = run(db, write({ closeWeekStatus: 'active', append: null }));
    expect(r.closed).toEqual(['w2']);
    expect(r.touched).toBe(true);
    expect(r.db.kind).toBe('mastery');
    expect(statuses(r.db)).toBe('1:completed 2:completed');
    // a second, stale wind-down right after it changes nothing
    const again = run({ ...r.db, kind: 'teacher_edit' }, write({ append: null }));
    expect([again.closed, again.touched, again.db.kind]).toEqual([[], false, 'teacher_edit']);
  });
});
