import { expect, it, vi } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import { exampleFrom } from './practice-queue';
import type { LessonWithQuestions } from './neon-db';

vi.mock('server-only', () => ({}));

const lessons = bundle as unknown as Record<string, LessonWithQuestions>;
const examples = (ids: string[], level: string) =>
  [0, 1, 2, 3, 4, 5].flatMap((turn) =>
    (['easy', 'medium', 'hard'] as const).map(
      (d) => exampleFrom({ lessons: ids.map((id) => lessons[id]!) }, level, d, turn)!.en,
    ),
  );

it.each([
  ['continuity__5pt', 'continuity'],
  ['limits_at_infinity__5pt', 'limits_at_infinity'],
])('takes the practice example from %s, not from the general lesson %s', (own, general) => {
  const theirs = lessons[own]!.lesson.sections!.map((s) => s.body_en_md);
  for (const example of examples([own, general], '5pt')) expect(theirs).toContain(example);
});

it('falls back to the general lesson when there is no other', () => {
  expect(examples(['continuity'], 'uni')[0]).toBeTruthy();
});

it('never uses a theorem proof as an example at 5 units', () => {
  for (const e of examples(['continuity'], '5pt')) expect(e).not.toMatch(/IVT|EVT/);
});
