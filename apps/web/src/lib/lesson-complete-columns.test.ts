/**
 * AS-151 — markLessonCompleteThin's concept_mastery upserts set updated_at, which alembic 0010's
 * concept_mastery does not have, so on an alembic-created database every lesson-complete failed
 * with 42703. Every column the writes name must exist in alembic 0010 (the bootstrap DDL has
 * all of them too, AS-150 parity test).
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { beforeAll, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({ texts: [] as string[] }));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/lesson-concept-resolve', () => ({
  resolveLessonConceptId: (id: string) => `canon-${id}`, // differs from the raw id: both upserts run
}));
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon:
    () =>
    async (strings: TemplateStringsArray): Promise<unknown[]> => {
      h.texts.push(strings.join('$').replace(/\s+/g, ' ').trim());
      return [];
    },
}));

/** alembic 0010 concept_mastery columns */
function alembicColumns(): Set<string> {
  const src = readFileSync(
    join(__dirname, '../../../../infra/alembic/versions/0010_learner_model.py'),
    'utf8',
  );
  const body = /CREATE TABLE IF NOT EXISTS concept_mastery \(([\s\S]*?)\n\s*\)/.exec(src)![1]!;
  return new Set(
    body
      .split('\n')
      .map((l) => /^\s*(\w+)\s+[A-Z]/.exec(l)?.[1])
      .filter((c): c is string => !!c && c !== 'UNIQUE'),
  );
}

/** the ON CONFLICT DO UPDATE SET targets of a statement */
function setColumns(q: string): string[] {
  const set = /DO UPDATE SET (.*)$/.exec(q)?.[1] ?? '';
  return [...set.matchAll(/(?:^|,)\s*(\w+)\s*=/g)].map((m) => m[1]!);
}
/** columns an INSERT ... ON CONFLICT DO UPDATE SET statement names */
function writtenColumns(q: string): string[] {
  const ins = /INSERT INTO concept_mastery \(([^)]*)\)/.exec(q)![1]!.split(',');
  return [...ins.map((c) => c.trim()), ...setColumns(q)];
}

let mod: typeof import('./lesson-complete');
beforeAll(async () => {
  process.env.DATABASE_URL = 'postgres://placeholder.invalid/db'; // placeholder; neon is mocked
  mod = await import('./lesson-complete');
});

describe('AS-151 lesson-complete writes only alembic concept_mastery columns', () => {
  it('both upserts name only columns alembic 0010 has (no updated_at)', async () => {
    h.texts.length = 0;
    const res = await mod.markLessonCompleteThin('L1', 'raw-x');
    expect(res).toEqual({ new_mastery: mod.LESSON_EXPOSURE_LEVEL, week_completed: false });
    const writes = h.texts.filter((t) => t.startsWith('INSERT INTO concept_mastery'));
    expect(writes).toHaveLength(2);
    const cols = alembicColumns();
    expect(cols.has('updated_at')).toBe(false);
    for (const q of writes) {
      for (const c of writtenColumns(q)) expect(cols.has(c), `${c} in: ${q}`).toBe(true);
      // rows written as before: same insert columns, and a re-read still bumps last_activity
      expect(writtenColumns(q)).toEqual(
        expect.arrayContaining(['score', 'data_points', 'last_activity']),
      );
      expect(setColumns(q)).toEqual(['score', 'last_activity']);
    }
  });
});
