import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { getMessages } from './messages';

const SRC = join(dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel: string) => readFileSync(join(SRC, rel), 'utf8');

const SIGNED_IN_EN = 'Practice this topic';
const SIGNED_IN_HE = 'תרגל את הנושא';
const SIGNED_OUT_HE_STEM = 'תרגלו את הנושא';
const EN_WARNING = /sign in/i;
const HE_WARNING = /התחברות/;

describe('AS-242 signed-out practice CTA warns that sign-in is required', () => {
  it('keeps signed-in labels unchanged and puts a sign-in warning in signed-out he and en strings', () => {
    const enLearn = getMessages('en').learn as Record<string, string>;
    const heLearn = getMessages('he').learn as Record<string, string>;

    expect(enLearn.practiceThisTopic).toBe(SIGNED_IN_EN);
    expect(heLearn.practiceThisTopic).toBe(SIGNED_IN_HE);

    const enOut = enLearn.practiceThisTopicSignedOut ?? '';
    const heOut = heLearn.practiceThisTopicSignedOut ?? '';
    expect(enOut, 'signed-out en must contain a sign-in warning').toMatch(EN_WARNING);
    expect(heOut, 'signed-out he must contain a sign-in warning').toMatch(HE_WARNING);
    expect(enOut).toContain(SIGNED_IN_EN);
    expect(heOut).toContain(SIGNED_OUT_HE_STEM);

    const lesson = read('components/lesson-page-client.tsx');
    const concept = read('app/learn/[subject]/concept/[conceptId]/page.tsx');
    for (const [name, src] of [
      ['lesson-page-client.tsx', lesson],
      ['concept page.tsx', concept],
    ] as const) {
      expect(src, `${name} must still link to /app/practice`).toContain('/app/practice');
      expect(src, `${name} must use the signed-out warning key`).toContain('practiceThisTopicSignedOut');
      expect(src, `${name} must keep the signed-in key`).toContain('practiceThisTopic');
    }
  });
});
