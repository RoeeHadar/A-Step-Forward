/**
 * AS-150 — concept_mastery is created by whichever runs first on a database (both are
 * CREATE TABLE IF NOT EXISTS): alembic 0010 or the JS bootstrap scripts (bootstrap-web-neon.yml,
 * seed-db.yml, run-migration-0013.mjs). The bootstrap had score NUMERIC(4,3), so on a database it
 * created every 4-decimal mastery write was rounded to 3 decimals (and 0.6995..0.6999 crossed the
 * 0.7 cutoff). The score type must match alembic, and the bootstrap must keep every alembic column.
 * r2: CREATE IF NOT EXISTS leaves an existing (4,3) table as it is, so each script must also widen
 * it with an ALTER after the CREATE, and no ALTER may come before the CREATE or set any other score type.
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = join(__dirname, '../../../..');
const read = (p: string) => readFileSync(join(ROOT, p), 'utf8');

/** The concept_mastery CREATE TABLE body in a file, as column name -> type text. */
function columns(src: string): Map<string, string> {
  const m = /CREATE TABLE IF NOT EXISTS concept_mastery \(([\s\S]*?)\n\s*\)/.exec(src);
  if (!m) throw new Error('no concept_mastery CREATE TABLE');
  const out = new Map<string, string>();
  for (const line of m[1]!.split('\n')) {
    const c = /^\s*(\w+)\s+([A-Z]+(?:\(\d+,\s*\d+\))?)/.exec(line);
    if (c && c[1] !== 'UNIQUE') out.set(c[1]!, c[2]!.replace(/\s+/g, ''));
  }
  return out;
}

const alembic = columns(read('infra/alembic/versions/0010_learner_model.py'));

describe('AS-150 concept_mastery DDL parity (bootstrap vs alembic 0010)', () => {
  it('alembic 0010 declares score NUMERIC(5,4)', () => {
    expect(alembic.get('score')).toBe('NUMERIC(5,4)');
  });
  for (const f of ['scripts/bootstrap-web-neon.mjs', 'scripts/run-migration-0013.mjs']) {
    it(`${f}: same score type as alembic and every alembic column`, () => {
      const boot = columns(read(f));
      expect(boot.get('score')).toBe(alembic.get('score'));
      for (const [col, type] of alembic) expect(boot.get(col), `${f}: ${col}`).toBe(type);
    });

    it(`${f}: widens an existing table to alembic's score type after the CREATE`, () => {
      const src = read(f);
      const create = src.indexOf('CREATE TABLE IF NOT EXISTS concept_mastery');
      const alters = [
        ...src.matchAll(
          /ALTER TABLE concept_mastery ALTER COLUMN score TYPE ([A-Z]+(?:\(\d+,\s*\d+\))?)/g,
        ),
      ];
      expect(alters.length, f).toBeGreaterThan(0);
      for (const m of alters) {
        // before the CREATE it would fail on a fresh database (no table yet)
        expect(m.index, `${f}: ALTER before the CREATE`).toBeGreaterThan(create);
        expect(m[1]!.replace(/\s+/g, ''), `${f}: ${m[0]}`).toBe(alembic.get('score'));
      }
    });
  }
});
