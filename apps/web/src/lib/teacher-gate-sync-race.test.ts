/**
 * AS-131 — a teacher reopen/fail racing (or following) a pass+advance must never
 * leave two 'active' plan_weeks for one plan.
 *
 * The fake neon below models Postgres READ COMMITTED faithfully enough for this
 * race: each statement reads a snapshot taken when it starts (committed rows +
 * the tx's own writes); UPDATE / SELECT FOR UPDATE lock each candidate row (row
 * locks are held until commit, a blocked writer waits), then re-check the
 * predicate on the latest committed row version (EvalPlanQual). Rows that only
 * start matching after the statement's snapshot are NOT seen, which is exactly
 * why a demote without a prior lock can miss an in-flight advance.
 * advanceRollingPlanWindow is replaced by a replica of its write transaction
 * (neon-db.ts: complete active week by id, activate upcoming by id, insert next
 * upcoming week), run through the same fake.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://placeholder:placeholder@localhost:5432/placeholder';
});

type Week = {
  id: string;
  plan_id: string;
  week_number: number;
  status: string;
  quiz_due_at?: string | null;
};
type Row = Week;

const tick = () => new Promise<void>((r) => setTimeout(r, 0));

class FakePg {
  committed = new Map<string, Row>();
  plans = new Map<string, { id: string; learner_id: string }>();
  locks = new Map<string, { tx: FakeTx; released: Promise<void> }>();
  seq = 0;
  begin() {
    return new FakeTx(this);
  }
  activeCount(planId: string) {
    return [...this.committed.values()].filter((w) => w.plan_id === planId && w.status === 'active')
      .length;
  }
  statusOf(id: string) {
    return this.committed.get(id)?.status;
  }
}

class FakeTx {
  overlay = new Map<string, Row>();
  held: Array<() => void> = [];
  heldIds = new Set<string>();
  constructor(private db: FakePg) {}

  private visible(): Map<string, Row> {
    const m = new Map<string, Row>();
    for (const [k, v] of this.db.committed) m.set(k, { ...v });
    for (const [k, v] of this.overlay) m.set(k, { ...v });
    return m;
  }
  private latest(id: string): Row | undefined {
    const r = this.overlay.get(id) ?? this.db.committed.get(id);
    return r ? { ...r } : undefined;
  }
  private async lock(id: string) {
    if (this.heldIds.has(id)) return;
    for (;;) {
      const l = this.db.locks.get(id);
      if (!l || l.tx === this) break;
      await l.released;
    }
    let release!: () => void;
    const released = new Promise<void>((r) => (release = r));
    this.db.locks.set(id, { tx: this, released });
    this.heldIds.add(id);
    this.held.push(() => {
      this.db.locks.delete(id);
      release();
    });
  }
  private write(r: Row) {
    this.overlay.set(r.id, { ...r });
  }
  private planWeeks(snap: Map<string, Row>, planId: string, learnerId?: string) {
    const plan = this.db.plans.get(planId);
    if (!plan || (learnerId !== undefined && plan.learner_id !== learnerId)) return [];
    return [...snap.values()]
      .filter((w) => w.plan_id === planId)
      .sort((a, b) => a.week_number - b.week_number);
  }

  async exec(text: string, values: unknown[]): Promise<unknown[]> {
    await tick();
    const q = text.replace(/\s+/g, ' ').trim();
    const snap = this.visible();

    // advance replica + base pass/reopen family
    let m = /^UPDATE plan_weeks SET status = '(\w+)' WHERE id = \$1::uuid$/.exec(q);
    if (m) {
      const id = String(values[0]);
      if (!snap.has(id)) return [];
      await this.lock(id);
      const cur = this.latest(id);
      if (cur) this.write({ ...cur, status: String(m[1]) });
      return [];
    }
    if (q.startsWith('INSERT INTO plan_weeks')) {
      const [id, plan_id, week_number] = values as [string, string, number];
      this.write({ id, plan_id, week_number, status: 'upcoming' });
      return [];
    }
    if (q.startsWith('UPDATE learning_plans')) return [];
    if (q.startsWith('SELECT id, week_number, status FROM plan_weeks WHERE plan_id')) {
      return this.planWeeks(snap, String(values[0])).map((w) => ({ ...w }));
    }
    m =
      /^UPDATE plan_weeks pw SET status = '(\w+)' FROM learning_plans lp WHERE pw\.plan_id = lp\.id AND lp\.id = \$1::uuid AND lp\.learner_id = \$2 AND pw\.week_number = \$3 AND pw\.status = '(\w+)' RETURNING pw\.id$/.exec(
        q,
      );
    if (m) {
      const [planId, learnerId, weekNum] = values as [string, string, number];
      const out: Array<{ id: string }> = [];
      for (const w of this.planWeeks(snap, planId, learnerId)) {
        if (w.week_number !== weekNum || w.status !== m[2]) continue;
        await this.lock(w.id);
        const cur = this.latest(w.id);
        if (!cur || cur.status !== m[2]) continue; // EPQ re-check
        this.write({ ...cur, status: String(m[1]) });
        out.push({ id: w.id });
      }
      return out;
    }
    // fix: lock statement
    m = /^SELECT pw\.id FROM plan_weeks pw JOIN learning_plans lp .*?( FOR UPDATE OF pw)?$/.exec(q);
    if (m) {
      const [planId, learnerId] = values as [string, string];
      const rows = this.planWeeks(snap, planId, learnerId);
      if (m[1]) for (const w of rows) await this.lock(w.id);
      return rows.map((w) => ({ id: w.id }));
    }
    // fix: reactivate + demote in one statement
    if (q.startsWith('WITH target AS (')) {
      const [planId, learnerId, weekNum] = values as [string, string, number];
      const requireCompleted = /AND pw\.status = 'completed' \)/.test(q);
      const hasDemote = /demoted AS \( UPDATE plan_weeks SET status = 'upcoming'/.test(q);
      const demoteNeedsTarget = /AND EXISTS \(SELECT 1 FROM target\)/.test(q);
      const target = this.planWeeks(snap, planId, learnerId).filter(
        (w) => w.week_number === weekNum && (!requireCompleted || w.status === 'completed'),
      );
      // AS-137: `week_number > N` demotes only later active weeks (base: `<> N`, any other).
      const demoteLaterOnly = /demoted AS \( .*AND week_number > \$\d+ /.test(q);
      // AS-137: an earlier active week queues week N ('upcoming') instead of activating it.
      const queueBehindEarlier =
        /SET status = CASE WHEN EXISTS \(SELECT 1 FROM earlier_active\) THEN 'upcoming' ELSE 'active' END/.test(
          q,
        );
      if (hasDemote && (!demoteNeedsTarget || target.length > 0)) {
        for (const w of this.planWeeks(snap, planId)) {
          if (w.status !== 'active' || w.week_number === weekNum) continue;
          if (demoteLaterOnly && w.week_number < weekNum) continue;
          await this.lock(w.id);
          const cur = this.latest(w.id);
          if (!cur || cur.status !== 'active') continue;
          this.write({ ...cur, status: 'upcoming' });
        }
      }
      // the earlier_active predicate's operator is read from the SQL (not assumed)
      const earlierOp =
        /earlier_active AS \( SELECT 1 FROM plan_weeks WHERE plan_id = \$\d+::uuid AND status = 'active' AND week_number (<>|<=|<) \$\d+ \)/.exec(
          q,
        )?.[1];
      const earlierMatch = (n: number) =>
        earlierOp === '<' ? n < weekNum : earlierOp === '<=' ? n <= weekNum : n !== weekNum;
      const earlierActive =
        queueBehindEarlier &&
        this.planWeeks(snap, planId).some(
          (w) => w.status === 'active' && earlierMatch(w.week_number),
        );
      const status = earlierActive ? 'upcoming' : 'active';
      // AS-138: due-date reset, read from the SQL (queued -> NULL, activated -> the param)
      const dueParam =
        /quiz_due_at = CASE WHEN EXISTS \(SELECT 1 FROM earlier_active\) THEN NULL ELSE \$(\d+)::timestamptz END/.exec(
          q,
        )?.[1];
      const out: Array<{ id: string; status: string }> = [];
      for (const w of target) {
        await this.lock(w.id);
        const cur = this.latest(w.id);
        if (!cur) continue;
        const due =
          dueParam === undefined
            ? cur.quiz_due_at
            : earlierActive
              ? null
              : String(values[Number(dueParam) - 1]);
        this.write({ ...cur, status, quiz_due_at: due });
        out.push({ id: w.id, status });
      }
      return out;
    }
    // AS-135: advance write — ascending lock of the plan's weeks
    if (
      /^SELECT id FROM plan_weeks WHERE plan_id = \$1::uuid ORDER BY week_number FOR UPDATE$/.test(
        q,
      )
    ) {
      const rows = this.planWeeks(snap, String(values[0]));
      for (const w of rows) await this.lock(w.id);
      return rows.map((w) => ({ id: w.id }));
    }
    // AS-135: advance write — CAS close + gated promote / append / touch (one statement)
    if (q.startsWith('WITH closed AS ( UPDATE plan_weeks SET status = ')) {
      const v = (re: RegExp) => {
        const mm = re.exec(q);
        return mm ? values[Number(mm[1]) - 1] : undefined;
      };
      const closeId = String(
        v(/WITH closed AS \( UPDATE plan_weeks SET status = 'completed' WHERE id = \$(\d+)::uuid/),
      );
      const closeStatus = v(/WHERE id = \$\d+::uuid AND status = \$(\d+) /);
      const planId = String(
        v(/WHERE o\.plan_id = \$(\d+)::uuid/) ??
          v(/UPDATE learning_plans .* WHERE id = \$(\d+)::uuid/),
      );
      const keepId = v(/AND o\.id <> \$\d+::uuid AND o\.id <> \$(\d+)::uuid/);
      const promoteId = v(
        /promoted AS \( UPDATE plan_weeks SET status = 'active'(?:, quiz_due_at = (?:COALESCE\(quiz_due_at, \$\d+::timestamptz\)|CASE WHEN quiz_due_at IS NULL OR quiz_due_at <=? \$\d+::timestamptz THEN \$\d+::timestamptz ELSE quiz_due_at END))? WHERE id = \$(\d+)::uuid/,
      );
      const hasOtherGuard = /AND NOT EXISTS \( SELECT 1 FROM plan_weeks o WHERE/.test(q);
      const promoteGated = /AND status = 'upcoming' AND EXISTS \(SELECT 1 FROM closed\)/.test(q);
      const appendGated = /::boolean AND EXISTS \(SELECT 1 FROM closed\)/.test(q);
      const ins =
        /appended AS \( INSERT INTO plan_weeks .* SELECT \$(\d+)::uuid, \$\d+::uuid, \$(\d+)::int, .* WHERE \$(\d+)::boolean/.exec(
          q,
        );
      const weeks = this.planWeeks(snap, planId);
      const cand = snap.get(closeId);
      const others = weeks.filter(
        (w) => w.status === 'active' && w.id !== closeId && w.id !== String(keepId ?? closeId),
      );
      const closed: Array<{ id: string }> = [];
      if (
        cand &&
        (closeStatus === undefined || cand.status === closeStatus) &&
        (!hasOtherGuard || others.length === 0)
      ) {
        await this.lock(closeId);
        const cur = this.latest(closeId);
        if (cur && (closeStatus === undefined || cur.status === closeStatus)) {
          this.write({ ...cur, status: 'completed' });
          closed.push({ id: closeId });
        }
      }
      if (promoteId != null && (!promoteGated || closed.length > 0)) {
        const up = snap.get(String(promoteId));
        if (up && up.status === 'upcoming') {
          await this.lock(up.id);
          const cur = this.latest(up.id);
          if (cur && cur.status === 'upcoming') this.write({ ...cur, status: 'active' });
        }
      }
      if (ins && values[Number(ins[3]) - 1] === true && (!appendGated || closed.length > 0)) {
        const id = String(values[Number(ins[1]) - 1]);
        this.write({
          id,
          plan_id: planId,
          week_number: Number(values[Number(ins[2]) - 1]),
          status: 'upcoming',
        });
      }
      return closed;
    }
    throw new Error(`fake neon: unhandled statement: ${q.slice(0, 120)}`);
  }

  async commit() {
    await tick();
    for (const [k, v] of this.overlay) this.db.committed.set(k, v);
    this.overlay.clear();
    const rel = this.held.splice(0);
    this.heldIds.clear();
    rel.forEach((f) => f());
  }
  async rollback() {
    this.overlay.clear();
    const rel = this.held.splice(0);
    this.heldIds.clear();
    rel.forEach((f) => f());
  }
}

type Q = { text: string; values: unknown[]; then: Promise<unknown[]>['then'] };

const state = vi.hoisted(() => ({ db: null as unknown }));
const txCalls = vi.hoisted(() => ({ n: 0, failures: [] as unknown[] }));

function makeSql() {
  const db = () => state.db as FakePg;
  const autocommit = async (text: string, values: unknown[]) => {
    const tx = db().begin();
    try {
      const r = await tx.exec(text, values);
      await tx.commit();
      return r;
    } catch (e) {
      await tx.rollback();
      throw e;
    }
  };
  const sql = ((strings: TemplateStringsArray, ...values: unknown[]): Q => {
    const text = strings.reduce((acc, s, i) => acc + (i ? `$${i}` : '') + s, '');
    let p: Promise<unknown[]> | null = null;
    return {
      text,
      values,
      then: (a, b) => (p ??= autocommit(text, values)).then(a, b),
    } as Q;
  }) as unknown as ((s: TemplateStringsArray, ...v: unknown[]) => Q) & {
    transaction: (qs: Q[]) => Promise<unknown[][]>;
  };
  sql.transaction = async (qs: Q[]) => {
    txCalls.n += 1;
    const fail = txCalls.failures.shift();
    if (fail) throw fail; // AS-133: injected error (e.g. Postgres aborts the tx with 40P01)
    const tx = db().begin();
    try {
      const out: unknown[][] = [];
      for (const q of qs) out.push(await tx.exec(q.text, q.values));
      await tx.commit();
      return out;
    } catch (e) {
      await tx.rollback();
      throw e;
    }
  };
  return sql;
}

const fakeSql = vi.hoisted(() => ({ sql: null as unknown }));

vi.mock('server-only', () => ({}));
const log = vi.hoisted(() => ({ error: vi.fn(), warn: vi.fn(), info: vi.fn() }));
vi.mock('@/lib/logger', () => ({ logger: log }));
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => {
    // delegate lazily: the module under test captures `sql` at import time
    type S = ReturnType<typeof makeSql>;
    const f = ((...a: Parameters<S>) => (fakeSql.sql as S)(...a)) as S;
    f.transaction = (qs) => (fakeSql.sql as S).transaction(qs);
    return f;
  },
}));

/** Replica of advanceRollingPlanWindow's snapshot + write transaction (neon-db.ts). */
async function advanceReplica(planId: string, hold?: (tx: FakeTx) => Promise<void>) {
  const sql = fakeSql.sql as ReturnType<typeof makeSql>;
  const weeks = (await sql`SELECT id, week_number, status FROM plan_weeks WHERE plan_id = ${planId}`) as Week[];
  const active =
    weeks.find((w) => w.status === 'active') ??
    [...weeks].reverse().find((w) => w.status === 'completed') ??
    weeks[0];
  if (!active || active.status !== 'completed') return { advanced: false };
  const upcoming = weeks.find((w) => w.status === 'upcoming');
  const next = Math.max(...weeks.map((w) => w.week_number)) + 1;
  const stmts = [
    sql`UPDATE plan_weeks SET status = 'completed' WHERE id = ${active.id}::uuid`,
    ...(upcoming ? [sql`UPDATE plan_weeks SET status = 'active' WHERE id = ${upcoming.id}::uuid`] : []),
    sql`INSERT INTO plan_weeks (id, plan_id, week_number, status) VALUES (${`w${next}`}, ${planId}, ${next}, 'upcoming')`,
    sql`UPDATE learning_plans SET updated_at = NOW() WHERE id = ${planId}::uuid`,
  ];
  const db = state.db as FakePg;
  const tx = db.begin();
  for (const q of stmts) await tx.exec(q.text, q.values);
  if (hold) await hold(tx);
  await tx.commit();
  return { advanced: true };
}

const advanceMock = vi.hoisted(() => ({ fn: null as null | ((l: string) => Promise<unknown>) }));
vi.mock('@/lib/neon-db', () => ({
  advanceRollingPlanWindow: (learnerId: string) => advanceMock.fn!(learnerId),
}));

import type { NeonQueryFunction } from '@neondatabase/serverless';
import { advanceWindowWriteQueries } from './plan-week-lock-order';
import { syncGateAfterTeacherOverride } from './teacher-gate-sync';

const PLAN = '00000000-0000-4000-8000-000000000001';
const LEARNER = 'learner-1';

function seed() {
  const db = new FakePg();
  db.plans.set(PLAN, { id: PLAN, learner_id: LEARNER });
  for (const [n, status] of [
    [1, 'active'],
    [2, 'upcoming'],
  ] as const) {
    db.committed.set(`w${n}`, { id: `w${n}`, plan_id: PLAN, week_number: n, status });
  }
  state.db = db;
  return db;
}

const base = { learnerId: LEARNER, attemptId: 'a1', kind: 'weekly_gate', planId: PLAN, weekNum: 1 };
const pass = () => syncGateAfterTeacherOverride({ ...base, passed: true, reopen: false });
const reopen = (weekNum = 1) =>
  syncGateAfterTeacherOverride({ ...base, weekNum, passed: null, reopen: true });

beforeEach(() => {
  txCalls.n = 0;
  txCalls.failures = [];
  log.error.mockClear();
  log.warn.mockClear();
  fakeSql.sql = makeSql();
  advanceMock.fn = () => advanceReplica(PLAN);
});

describe('AS-131 teacher gate sync never leaves two active weeks', () => {
  it('pass (advance promotes week 2) then reopen week 1 leaves exactly one active week', async () => {
    const db = seed();
    expect(await pass()).toEqual({ advanced: true, revoked: false, queued: false });
    expect(db.statusOf('w2')).toBe('active');
    expect(await reopen()).toEqual({ advanced: false, revoked: true, queued: false });
    expect(db.activeCount(PLAN)).toBe(1);
    expect(db.statusOf('w1')).toBe('active');
    expect(db.statusOf('w2')).toBe('upcoming');
  });

  it('AS-132: teacher fail (passed:false) after pass+advance reopens week 1 with one active week', async () => {
    const db = seed();
    await pass();
    const out = await syncGateAfterTeacherOverride({ ...base, passed: false, reopen: false });
    expect(out).toEqual({ advanced: false, revoked: true, queued: false });
    expect(db.activeCount(PLAN)).toBe(1);
    expect(db.statusOf('w1')).toBe('active');
    expect(db.statusOf('w2')).toBe('upcoming');
  });

  it('reopen while an advance transaction is in flight still leaves one active week', async () => {
    const db = seed();
    db.committed.set('w1', { ...db.committed.get('w1')!, status: 'completed' }); // teacher pass CAS done
    let r: Promise<{ advanced: boolean; revoked: boolean }> | null = null;
    await advanceReplica(PLAN, async () => {
      // advance has completed w1 + activated w2 but not committed yet
      r = reopen();
      for (let i = 0; i < 20; i++) await tick();
    });
    const out = await r!;
    expect(db.activeCount(PLAN)).toBe(1);
    expect(out.revoked).toBe(true);
    expect(db.statusOf('w1')).toBe('active');
  });

  it('concurrent pass + reopen at every interleaving offset: at most one active week', async () => {
    const counts: number[] = [];
    for (let offset = 0; offset < 16; offset++) {
      const db = seed();
      const delayed = (async () => {
        for (let i = 0; i < offset; i++) await tick();
        return reopen();
      })();
      await Promise.all([pass(), delayed]);
      counts.push(db.activeCount(PLAN));
    }
    expect(Math.max(...counts)).toBeLessThanOrEqual(1);
    expect(Math.min(...counts)).toBe(1);
  });

  it('two concurrent reopens after a pass: one revokes, one active week', async () => {
    const db = seed();
    await pass();
    const outs = await Promise.all([reopen(), reopen()]);
    expect(outs.filter((o) => o.revoked)).toHaveLength(1);
    expect(db.activeCount(PLAN)).toBe(1);
    expect(db.statusOf('w1')).toBe('active');
  });

  it('reopening a week that is not completed changes nothing', async () => {
    const db = seed();
    await pass(); // w1 completed, w2 active, w3 upcoming
    expect(await reopen(3)).toEqual({ advanced: false, revoked: false, queued: false });
    expect(db.statusOf('w2')).toBe('active');
    expect(db.statusOf('w3')).toBe('upcoming');
    expect(db.activeCount(PLAN)).toBe(1);
  });
});

/** A Postgres error as @neondatabase/serverless surfaces it (NeonDbError.code = SQLSTATE). */
function pgError(code: string, message = 'deadlock detected') {
  return Object.assign(new Error(message), { name: 'NeonDbError', code });
}

describe('AS-133 teacher reopen retries once on a Postgres deadlock (40P01)', () => {
  it('a single 40P01 is retried once and the reopen is applied', async () => {
    const db = seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40P01')];
    expect(await reopen()).toEqual({ advanced: false, revoked: true, queued: false });
    expect(txCalls.n).toBe(2);
    expect(db.statusOf('w1')).toBe('active');
    expect(db.activeCount(PLAN)).toBe(1);
    expect(log.error).not.toHaveBeenCalled();
  });

  it('a 40P01 on the retry too gives up after 2 attempts, as before (revoked:false, logged)', async () => {
    const db = seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40P01'), pgError('40P01'), pgError('40P01')];
    expect(await reopen()).toEqual({ advanced: false, revoked: false, queued: false });
    expect(txCalls.n).toBe(2);
    expect(db.statusOf('w1')).toBe('completed');
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a non-deadlock Postgres error is not retried', async () => {
    seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40001', 'could not serialize access')];
    expect(await reopen()).toEqual({ advanced: false, revoked: false, queued: false });
    expect(txCalls.n).toBe(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('the retry keys on err.code, not message text', async () => {
    seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [new Error('deadlock detected (40P01)')];
    expect(await reopen()).toEqual({ advanced: false, revoked: false, queued: false });
    expect(txCalls.n).toBe(1);
  });

  it('teacher fail (passed:false) is retried on 40P01 too', async () => {
    const db = seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40P01')];
    const out = await syncGateAfterTeacherOverride({ ...base, passed: false, reopen: false });
    expect(out).toEqual({ advanced: false, revoked: true, queued: false });
    expect(txCalls.n).toBe(2);
    expect(db.statusOf('w1')).toBe('active');
  });
});

/**
 * AS-135 — advanceRollingPlanWindow reads the plan (active = first 'active' week ??
 * weeks[0], upcoming = first 'upcoming') and later runs its write transaction
 * (advanceWindowWriteQueries, the real builder). A teacher reopen/fail landing in
 * between must survive, and there must never be two active weeks.
 */
async function readWeeks() {
  const sql = fakeSql.sql as ReturnType<typeof makeSql>;
  return (await sql`SELECT id, week_number, status FROM plan_weeks WHERE plan_id = ${PLAN}`) as Week[];
}

async function advanceWrite(weeks: Week[], opts: { append: boolean; delayTicks?: number }) {
  const sql = fakeSql.sql as ReturnType<typeof makeSql>;
  const active =
    weeks.find((w) => w.status === 'active') ??
    [...weeks].reverse().find((w) => w.status === 'completed') ??
    weeks[0]!;
  const upcoming = weeks.find((w) => w.status === 'upcoming');
  const next = Math.max(...weeks.map((w) => w.week_number)) + 1;
  for (let i = 0; i < (opts.delayTicks ?? 0); i++) await tick();
  const res = await sql.transaction(
    advanceWindowWriteQueries(sql as unknown as NeonQueryFunction<false, false>, {
      planId: PLAN,
      closeWeekId: active.id,
      closeWeekStatus: active.status,
      promoteWeekId: upcoming?.id ?? null,
      promoteDueIso: '2026-11-18T00:00:00Z',
      promoteNowIso: '2026-11-11T00:00:00Z',
      append: opts.append
        ? { id: `w${next}`, weekNumber: next, concepts: ['cx'], quizDueIso: '2026-11-18T00:00:00Z' }
        : null,
    }) as unknown as Q[],
  );
  return ((res[1] ?? []) as unknown[]).length > 0;
}

function seedStatuses(statuses: string[]) {
  const db = new FakePg();
  db.plans.set(PLAN, { id: PLAN, learner_id: LEARNER });
  statuses.forEach((status, i) =>
    db.committed.set(`w${i + 1}`, { id: `w${i + 1}`, plan_id: PLAN, week_number: i + 1, status }),
  );
  state.db = db;
  return db;
}

describe('AS-135 advance never overwrites a teacher revoke', () => {
  it('gate pass on week 1, reopen commits after the advance read: revoke kept, no advance', async () => {
    const db = seedStatuses(['completed', 'upcoming']);
    const snap = await readWeeks();
    expect(await reopen(1)).toEqual({ advanced: false, revoked: true, queued: false });
    expect(await advanceWrite(snap, { append: true })).toBe(false);
    expect(db.statusOf('w1')).toBe('active');
    expect(db.statusOf('w2')).toBe('upcoming');
    expect(db.statusOf('w3')).toBeUndefined();
    expect(db.activeCount(PLAN)).toBe(1);
  });

  it('gate pass on week 2 (snapshot closes weeks[0]), reopen of week 2: never two active weeks', async () => {
    const db = seedStatuses(['completed', 'completed', 'upcoming']);
    const snap = await readWeeks();
    await reopen(2);
    expect(await advanceWrite(snap, { append: true })).toBe(false);
    expect(db.statusOf('w2')).toBe('active');
    expect(db.statusOf('w3')).toBe('upcoming');
    expect(db.activeCount(PLAN)).toBe(1);
  });

  it('goal-reached branch (no upcoming, no append): revoke kept', async () => {
    const db = seedStatuses(['completed']);
    const snap = await readWeeks();
    await reopen(1);
    expect(await advanceWrite(snap, { append: false })).toBe(false);
    expect(db.statusOf('w1')).toBe('active');
  });

  it('reopen racing the advance write at every interleaving offset: revoke kept, <= 1 active', async () => {
    const lost: number[] = [];
    const counts: number[] = [];
    const cases = [
      { statuses: ['completed', 'upcoming'], week: 1 },
      { statuses: ['completed', 'completed', 'upcoming'], week: 2 },
    ];
    for (const c of cases) {
      for (let offset = 0; offset < 16; offset++) {
        const db = seedStatuses(c.statuses);
        const snap = await readWeeks();
        const [r] = await Promise.all([
          reopen(c.week),
          advanceWrite(snap, { append: true, delayTicks: offset }),
        ]);
        if (r.revoked && db.statusOf(`w${c.week}`) !== 'active') lost.push(c.week * 100 + offset);
        counts.push(db.activeCount(PLAN));
      }
    }
    expect(lost).toEqual([]);
    expect(Math.max(...counts)).toBeLessThanOrEqual(1);
  });

  it('no race: gate pass and soft override still advance (close, promote, append)', async () => {
    for (const first of ['completed', 'active']) {
      const db = seedStatuses([first, 'upcoming']);
      expect(await advanceWrite(await readWeeks(), { append: true })).toBe(true);
      expect(db.statusOf('w1')).toBe('completed');
      expect(db.statusOf('w2')).toBe('active');
      expect(db.statusOf('w3')).toBe('upcoming');
      expect(db.activeCount(PLAN)).toBe(1);
    }
  });
});

/**
 * AS-137 — the reopen of week N demotes only LATER active weeks. If an earlier week
 * is already active (only reachable through an earlier teacher reopen), week N is
 * queued ('upcoming') instead of activated: never two active weeks, neither reopen
 * lost, and the advance's first-upcoming promote brings week N back next.
 */
const statuses = (db: FakePg) =>
  [1, 2, 3, 4, 5].map((n) => db.statusOf(`w${n}`) ?? '-').filter((x) => x !== '-');
const passWeek = (weekNum: number) =>
  syncGateAfterTeacherOverride({ ...base, weekNum, passed: true, reopen: false });
const activeWeek = (db: FakePg) =>
  [...db.committed.values()].find((w) => w.plan_id === PLAN && w.status === 'active')?.week_number;

describe('AS-137 reopen demotes only later active weeks', () => {
  it('reopen(1) then reopen(3): week 1 stays active, week 3 queued, one active week', async () => {
    const db = seedStatuses(['completed', 'completed', 'completed', 'active']);
    log.info.mockClear();
    expect((await reopen(1)).revoked).toBe(true);
    expect(statuses(db)).toEqual(['active', 'completed', 'completed', 'upcoming']);
    expect(log.info).not.toHaveBeenCalled();
    // AS-140: queued is a distinct result: not revoked (week 3 is not active yet)
    expect(await reopen(3)).toEqual({ advanced: false, revoked: false, queued: true });
    expect(statuses(db)).toEqual(['active', 'completed', 'upcoming', 'upcoming']);
    expect(db.activeCount(PLAN)).toBe(1);
    expect(log.info).toHaveBeenCalledWith(
      expect.stringContaining('reopen queued behind an earlier active week'),
      { attempt_id: 'a1', week_num: 3 },
    );
  });

  it('double reopen, then passes: week 1 -> week 3 promoted -> week 4 promoted; passed weeks untouched', async () => {
    const db = seedStatuses(['completed', 'completed', 'completed', 'active']);
    await reopen(1);
    await reopen(3);
    expect(activeWeek(db)).toBe(1);
    expect((await passWeek(1)).advanced).toBe(true);
    expect(statuses(db).slice(0, 4)).toEqual(['completed', 'completed', 'active', 'upcoming']);
    expect((await passWeek(3)).advanced).toBe(true);
    // after passing week 3 the advance promotes week 4; week 1 stays completed
    expect(statuses(db).slice(0, 4)).toEqual(['completed', 'completed', 'completed', 'active']);
    expect(db.activeCount(PLAN)).toBe(1);
  });

  it('reopen(3) then reopen(1): later week 3 is demoted (queued), week 1 active, same end state', async () => {
    const db = seedStatuses(['completed', 'completed', 'completed', 'active']);
    await reopen(3);
    expect(statuses(db)).toEqual(['completed', 'completed', 'active', 'upcoming']);
    await reopen(1);
    expect(statuses(db)).toEqual(['active', 'completed', 'upcoming', 'upcoming']);
    expect(db.activeCount(PLAN)).toBe(1);
  });

  it('teacher fail (passed:false) of a later week while an earlier one is active is queued too', async () => {
    const db = seedStatuses(['active', 'completed', 'completed', 'upcoming']);
    const r = await syncGateAfterTeacherOverride({
      ...base,
      weekNum: 3,
      passed: false,
      reopen: false,
    });
    expect(r).toEqual({ advanced: false, revoked: false, queued: true });
    expect(statuses(db)).toEqual(['active', 'completed', 'upcoming', 'upcoming']);
  });

  it('concurrent reopen(1) + reopen(3) at every interleaving: one active week, both kept', async () => {
    for (let d = 0; d < 12; d++) {
      const db = seedStatuses(['completed', 'completed', 'completed', 'active']);
      const first = reopen(1);
      for (let i = 0; i < d; i++) await tick();
      await Promise.all([first, reopen(3)]);
      expect(db.activeCount(PLAN), `offset ${d}`).toBe(1);
      expect(statuses(db), `offset ${d}`).toEqual(['active', 'completed', 'upcoming', 'upcoming']);
    }
  });
});

/**
 * AS-138 — a reopen (or teacher fail) that reactivates week N gives it a fresh due date
 * (the rolling-week rule: now + 7 days), so it is not overdue / soft-overridable at once.
 * A reopen queued behind an earlier active week (AS-137) clears the due date; the advance
 * sets it when it promotes the week.
 */
const DAY_MS = 24 * 60 * 60 * 1000;
const OLD_DUE = new Date(Date.now() - 30 * DAY_MS).toISOString();
function seedWithDue(statuses: string[]) {
  const db = seedStatuses(statuses);
  for (const w of db.committed.values()) w.quiz_due_at = OLD_DUE;
  return db;
}
const dueOf = (db: FakePg, n: number) => db.committed.get(`w${n}`)?.quiz_due_at;
const expectFresh = (iso: string | null | undefined) => {
  const ms = iso ? new Date(iso).getTime() : NaN;
  expect(ms, String(iso)).toBeGreaterThan(Date.now() + 7 * DAY_MS - 60_000);
  expect(ms, String(iso)).toBeLessThan(Date.now() + 7 * DAY_MS + 60_000);
};

describe('AS-138 reopen resets the due date', () => {
  it('reopen of an old week: active with a fresh due date (not 30 days overdue)', async () => {
    const db = seedWithDue(['completed', 'completed', 'active']);
    expect((await reopen(1)).revoked).toBe(true);
    expect(statuses(db)).toEqual(['active', 'completed', 'upcoming']);
    expectFresh(dueOf(db, 1));
    expect(dueOf(db, 3)).toBe(OLD_DUE); // the demoted week keeps its own date
  });

  it('teacher fail (passed:false) of an old week: fresh due date too', async () => {
    const db = seedWithDue(['completed', 'active']);
    const r = await syncGateAfterTeacherOverride({
      ...base,
      weekNum: 1,
      passed: false,
      reopen: false,
    });
    expect(r.revoked).toBe(true);
    expectFresh(dueOf(db, 1));
  });

  it('reopen queued behind an earlier active week: due date cleared, set at promotion', async () => {
    const db = seedWithDue(['active', 'completed', 'completed', 'upcoming']);
    const r = await reopen(3);
    expect(r).toEqual({ advanced: false, revoked: false, queued: true });
    expect(statuses(db)).toEqual(['active', 'completed', 'upcoming', 'upcoming']);
    expect(dueOf(db, 3)).toBeNull();
    expect(dueOf(db, 1)).toBe(OLD_DUE);
  });

  it('a reopen that activates reports queued:false', async () => {
    seedWithDue(['completed', 'active']);
    expect(await reopen(1)).toEqual({ advanced: false, revoked: true, queued: false });
  });
});
