import { describe, expect, it } from 'vitest';
import { FIRST_TRY, nextTry, type Answer, type Tries } from '@/lib/teacher-test-tries';
import type { TestQuestion } from '@/lib/teacher-test';

const A = { id: 'a' } as TestQuestion;
const B = { id: 'b' } as TestQuestion;
const after = (...got: Array<Partial<Answer> | null>) =>
  got.reduce<Tries | null>((t, g) => t && nextTry(t, g), FIRST_TRY);

describe('asking for a question that takes several requests', () => {
  it('goes from written to edited to Hebrew, a minute apart', () => {
    expect(after({ draft: A })).toMatchObject({ draft: A, waitMs: 61_000 });
    const edited = after({ draft: A, edited: false }, { draft: B, edited: true });
    expect(edited).toMatchObject({ draft: B, edited: true, waitMs: 61_000 });
  });

  it('tries a failed step once more, and then starts afresh', () => {
    for (const fail of [null, { draft: A, edited: false }]) {
      const once = after({ draft: A }, fail);
      expect(once).toMatchObject({ draft: A, edited: undefined, failed: true });
      // The next step begins without that.
      expect(nextTry(once!, { draft: B, edited: true })?.failed).toBeUndefined();
      // A good question is not lost because it could not be gone over.
      const twice = nextTry(once!, fail);
      expect(twice).toMatchObject({ draft: A, edited: true, waitMs: 61_000 });
      expect(twice?.failed).toBeUndefined();
    }
    const done = { draft: B, edited: true };
    const hebrew = after({ draft: A }, done, done);
    expect(hebrew).toMatchObject({ ...done, failed: true });
    const fresh = nextTry(hebrew!, done);
    expect(fresh).toMatchObject({ waitMs: 61_000 });
    expect(fresh?.draft).toBeUndefined();
    expect(nextTry(fresh!, { draft: A })).toMatchObject({ draft: A });
  });

  it('gives up when nothing comes, and never goes on for ever', () => {
    expect(after(null, null)).toMatchObject({ waitMs: 25_000 });
    expect(after(null, null, null)).toBeNull();
    expect(after(...Array.from({ length: 7 }, () => ({ draft: A })))).not.toBeNull();
    expect(after(...Array.from({ length: 8 }, () => ({ draft: A })))).toBeNull();
  });
});
