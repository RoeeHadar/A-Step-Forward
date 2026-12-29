import { NeonDbError } from '@neondatabase/serverless';
import { describe, expect, it } from 'vitest';
import { loggableError } from './loggable-error';

/** Build the driver's own error type with the fields Postgres sends. */
function dbError(message: string, fields: Partial<NeonDbError>): NeonDbError {
  return Object.assign(new NeonDbError(message), fields);
}

describe('loggableError', () => {
  it('keeps what identifies a database failure and drops the row it quotes', () => {
    const out = loggableError(
      dbError('null value in column "hours_per_week" violates not-null constraint', {
        code: '23502',
        detail: 'Failing row contains (user_test, zq7x goal).',
        where: 'JSON data, line 1: zq7x',
        table: 'learner_profiles',
        column: 'hours_per_week',
      }),
    );
    expect(out).toMatchObject({
      name: 'NeonDbError',
      code: '23502',
      table: 'learner_profiles',
      column: 'hours_per_week',
      message: 'null value in column "hours_per_week" violates not-null constraint',
    });
    expect(JSON.stringify(out)).not.toContain('zq7x');
  });

  it('drops the message when Postgres rejects a value, because it quotes the value', () => {
    const out = loggableError(
      dbError('invalid input syntax for type date: "zq7x"', { code: '22007' }),
    );
    expect(out).toMatchObject({ name: 'NeonDbError', code: '22007' });
    expect(JSON.stringify(out)).not.toContain('zq7x');
  });

  it('drops a JSON.parse message, which quotes the text', () => {
    let caught: unknown;
    try {
      JSON.parse('{"a": zq7x}');
    } catch (err) {
      caught = err;
    }
    expect(String(caught)).toContain('zq7x');
    const out = loggableError(caught);
    expect(out).toMatchObject({ name: 'SyntaxError' });
    expect(JSON.stringify(out)).not.toContain('zq7x');
  });

  it('keeps the message and location of an ordinary error', () => {
    const out = loggableError(new Error('Plan bootstrap failed: no weeks persisted'));
    expect(out.message).toBe('Plan bootstrap failed: no weeks persisted');
    expect(String(out.at)).toContain('loggable-error.test.ts');
  });

  it('does not log a thrown value that is not an error', () => {
    expect(loggableError('zq7x')).toEqual({ name: 'string' });
  });
});
