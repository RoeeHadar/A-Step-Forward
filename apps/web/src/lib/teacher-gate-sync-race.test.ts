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

type Week = { id: string; plan_id: string; week_number: number; status: string };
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
      if (hasDemote && (!demoteNeedsTarget || target.length > 0)) {
        for (const w of this.planWeeks(snap, planId)) {
          if (w.status !== 'active' || w.week_number === weekNum) continue;
          await this.lock(w.id);
          const cur = this.latest(w.id);
          if (!cur || cur.status !== 'active') continue;
          this.write({ ...cur, status: 'upcoming' });
        }
      }
      const out: Array<{ id: string }> = [];
      for (const w of target) {
        await this.lock(w.id);
        const cur = this.latest(w.id);
        if (!cur) continue;
        this.write({ ...cur, status: 'active' });
        out.push({ id: w.id });
      }
      return out;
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
  const active = weeks.find((w) => w.status === 'active') ?? weeks[0];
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
    expect(await pass()).toEqual({ advanced: true, revoked: false });
    expect(db.statusOf('w2')).toBe('active');
    expect(await reopen()).toEqual({ advanced: false, revoked: true });
    expect(db.activeCount(PLAN)).toBe(1);
    expect(db.statusOf('w1')).toBe('active');
    expect(db.statusOf('w2')).toBe('upcoming');
  });

  it('AS-132: teacher fail (passed:false) after pass+advance reopens week 1 with one active week', async () => {
    const db = seed();
    await pass();
    const out = await syncGateAfterTeacherOverride({ ...base, passed: false, reopen: false });
    expect(out).toEqual({ advanced: false, revoked: true });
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
    expect(await reopen(3)).toEqual({ advanced: false, revoked: false });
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
    expect(await reopen()).toEqual({ advanced: false, revoked: true });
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
    expect(await reopen()).toEqual({ advanced: false, revoked: false });
    expect(txCalls.n).toBe(2);
    expect(db.statusOf('w1')).toBe('completed');
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('a non-deadlock Postgres error is not retried', async () => {
    seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40001', 'could not serialize access')];
    expect(await reopen()).toEqual({ advanced: false, revoked: false });
    expect(txCalls.n).toBe(1);
    expect(log.error).toHaveBeenCalledTimes(1);
  });

  it('the retry keys on err.code, not message text', async () => {
    seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [new Error('deadlock detected (40P01)')];
    expect(await reopen()).toEqual({ advanced: false, revoked: false });
    expect(txCalls.n).toBe(1);
  });

  it('teacher fail (passed:false) is retried on 40P01 too', async () => {
    const db = seed();
    await pass();
    txCalls.n = 0;
    txCalls.failures = [pgError('40P01')];
    const out = await syncGateAfterTeacherOverride({ ...base, passed: false, reopen: false });
    expect(out).toEqual({ advanced: false, revoked: true });
    expect(txCalls.n).toBe(2);
    expect(db.statusOf('w1')).toBe('active');
  });
});
