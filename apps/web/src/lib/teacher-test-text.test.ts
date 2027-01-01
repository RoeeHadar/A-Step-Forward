import { describe, expect, it } from 'vitest';
import { UNFINISHED } from '@/lib/teacher-test-steps';
import { foreignLetters } from '@/lib/teacher-test-text';

describe('what the model wrote', () => {
  it('may hold Hebrew, Latin and Greek letters and signs of units, and no others', () => {
    for (const fine of ['מטען של $2\\,µC$ בזווית α', 'A rod of length ℓ, 30° and 5 Ω']) {
      expect(foreignLetters(fine), fine).toBe(false);
    }
    for (const bad of ['תאוצ\u0629', 'כדור 球', 'מ\u0430סה']) {
      expect(foreignLetters(bad), bad).toBe(true);
    }
  });

  it('is unfinished when it holds a note to self, and not when something waits in it', () => {
    expect(UNFINISHED.test('$x=3$, wait, $x=2$')).toBe(true);
    expect(UNFINISHED.test('So $x=3$. Wait: check the sign.')).toBe(true);
    expect(UNFINISHED.test('The second cart starts after a wait of 2 s.')).toBe(false);
  });
});
