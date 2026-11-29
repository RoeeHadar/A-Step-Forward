/**
 * AS-144: the teacher reopen must work on the REAL test_attempts DDL. The real teacherUpdateTestAttempt
 * runs against a fake neon that enforces the NOT NULL columns parsed from the repo's DDL (alembic 0019
 * CREATE + the runtime ALTERs in test-attempts.ts): an UPDATE that sets one of them to NULL throws
 * Postgres 23502, as the server does. Base wrote passed = NULL on reopen, so the route returned 500.
 * No DB, no network.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const root = fileURLToPath(new URL('../../../../../../../', import.meta.url));
const migration = readFileSync(`${root}infra/alembic/versions/0019_test_attempts.py`, 'utf8');
const runtime = readFileSync(`${root}apps/web/src/lib/test-attempts.ts`, 'utf8');

/** Column -> NOT NULL? from the CREATE TABLE test_attempts body and the ADD COLUMN ALTERs. */
function notNullColumns(): Set<string> {
  const out = new Set<string>();
  const create =
    /CREATE TABLE IF NOT EXISTS test_attempts \(([\s\S]*?)\n\s*\)/.exec(migration)?.[1] ?? '';
  for (const line of create.split('\n')) {
    const mm = /^\s*(\w+)\s+[^,]*\bNOT NULL\b/.exec(line);
    if (mm) out.add(mm[1]!);
  }
  const alters = runtime.matchAll(/ADD COLUMN IF NOT EXISTS (\w+) [^`]*NOT NULL/g);
  for (const mm of alters) out.add(mm[1]!);
  return out;
}
const NOT_NULL = notNullColumns();

const m = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  return {
    sync: vi.fn(),
    createNotification: vi.fn(async () => undefined),
    writeTeacherAudit: vi.fn(async () => undefined),
    row: null as Record<string, unknown> | null,
  };
});
vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'teacher-1' }) }));
vi.mock('@/lib/neon-db', () => ({
  appendLearnerPersonaLine: async () => undefined,
  dbConfigured: true,
}));
vi.mock('@/lib/social-db', () => ({
  assertTeacherOfStudent: async () => true,
  createNotification: m.createNotification,
  writeTeacherAudit: m.writeTeacherAudit,
}));
vi.mock('@/lib/teacher-gate-sync', () => ({ syncGateAfterTeacherOverride: m.sync }));

/** Split a SET list on top-level commas. */
function assignments(set: string): Array<[string, string]> {
  const parts: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of set) {
    if (ch === '(') depth += 1;
    if (ch === ')') depth -= 1;
    if (ch === ',' && depth === 0) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => {
    const i = p.indexOf('=');
    return [p.slice(0, i).trim(), p.slice(i + 1).trim()];
  });
}

async function fakeSql(strings: TemplateStringsArray, ...v: unknown[]): Promise<unknown[]> {
  const q = strings
    .reduce((acc, s, i) => acc + s + (i < v.length ? `$${i + 1}` : ''), '')
    .replace(/\s+/g, ' ')
    .trim();
  const val = (expr: string): unknown => {
    const p = /^\$(\d+)$/.exec(expr);
    if (p) return v[Number(p[1]) - 1];
    if (/^NULL$/i.test(expr)) return null;
    if (/^(TRUE|FALSE)$/i.test(expr)) return /^TRUE$/i.test(expr);
    const lit = /^'([^']*)'$/.exec(expr);
    return lit ? lit[1] : expr; // jsonb merges are not needed by these assertions
  };
  if (/^(CREATE|ALTER)/.test(q)) return [];
  const r = m.row;
  if (!r) return [];
  if (q.startsWith('SELECT') && q.includes('FROM test_attempts')) return [{ ...r }];
  const up = /^UPDATE test_attempts SET (.*) WHERE /.exec(q);
  if (!up) throw new Error(`fake db: unmodelled statement: ${q}`);
  const next = { ...r };
  for (const [col, expr] of assignments(up[1]!)) {
    const x = val(expr);
    if (x === null && NOT_NULL.has(col)) {
      throw Object.assign(
        new Error(
          `null value in column "${col}" of relation "test_attempts" violates not-null constraint`,
        ),
        { code: '23502' },
      );
    }
    if (typeof x !== 'string' || !x.includes('COALESCE')) next[col] = x;
  }
  m.row = next;
  return [];
}
vi.mock('@neondatabase/serverless', () => ({ neonConfig: {}, neon: () => fakeSql }));

import { getTestAttempt, teacherUpdateTestAttempt } from '@/lib/test-attempts';
import { POST } from './route';

const post = (body: Record<string, unknown>) =>
  POST(
    new Request('http://local/api/educator/test-grade', {
      method: 'POST',
      body: JSON.stringify({
        student_id: 'learner-1',
        attempt_id: ATT,
        reason: 'redo q2',
        ...body,
      }),
    }),
  );
const ATT = '00000000-0000-4000-8000-000000000144';
function seed(over: Record<string, unknown> = {}): void {
  m.row = {
    id: ATT,
    learner_id: 'learner-1',
    kind: 'weekly_gate',
    plan_id: 'plan-1',
    week_num: 3,
    quiz_id: null,
    locale: 'he',
    score: 0.4,
    passed: false,
    pass_threshold: 0.75,
    per_topic: {},
    weak_concepts: [],
    questions: [],
    answers: [],
    feedback: null,
    grading_status: 'complete',
    item_feedback: {},
    item_scores: {},
    open_item_ids: [],
    created_at: '2026-11-10T10:00:00Z',
    ...over,
  };
}
const notifiedKinds = () =>
  (m.createNotification.mock.calls as unknown as Array<[{ kind: string }]>).map((c) => c[0].kind);

beforeEach(() => {
  m.sync.mockReset();
  m.sync.mockResolvedValue({ advanced: false, revoked: true, queued: false });
  m.createNotification.mockClear();
  seed();
});

describe('AS-144 teacher reopen on the real test_attempts DDL', () => {
  it('the real DDL declares passed NOT NULL (alembic 0019 and the runtime CREATE)', () => {
    expect(NOT_NULL.has('passed')).toBe(true);
    expect(runtime).toMatch(/passed\s+BOOLEAN NOT NULL DEFAULT FALSE/);
  });

  it('reopen: the route succeeds, the attempt is reopened and the learner is notified', async () => {
    const res = await post({ reopen: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      ok: true,
      gate: { advanced: false, revoked: true, queued: false },
    });
    expect(m.row).toMatchObject({ grading_status: 'reopened', passed: false });
    expect(m.sync).toHaveBeenCalledTimes(1);
    expect(notifiedKinds()).toEqual(['test_reopened']);
  });

  it('reopen with an item patch also succeeds', async () => {
    const res = await post({
      reopen: true,
      item_feedback: { o1: { status: 'graded' } },
      item_scores: { o1: 0.5 },
    });
    expect(res.status).toBe(200);
    expect(m.row).toMatchObject({ grading_status: 'reopened', passed: false });
    expect(notifiedKinds()).toEqual(['test_reopened']);
  });

  it('teacherUpdateTestAttempt reopen returns true from a needs_human attempt', async () => {
    seed({ grading_status: 'needs_human' });
    expect(
      await teacherUpdateTestAttempt({
        learnerId: 'learner-1',
        attemptId: ATT,
        feedbackText: 'x',
        reopen: true,
      }),
    ).toBe(true);
    expect(m.row).toMatchObject({ grading_status: 'reopened', passed: false });
  });

  it('the educator view of a reopened attempt shows no pass/fail (not "failed")', async () => {
    seed({ grading_status: 'reopened', passed: false });
    const a = await getTestAttempt('learner-1', ATT, { forEducator: true });
    expect(a?.grading_status).toBe('reopened');
    expect(a?.passed).toBeNull();
    seed({ grading_status: 'complete', passed: false });
    expect((await getTestAttempt('learner-1', ATT, { forEducator: true }))?.passed).toBe(false);
  });
});
