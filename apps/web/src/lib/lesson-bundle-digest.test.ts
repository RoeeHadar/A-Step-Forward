import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import digest from './lessons-digest.generated.json';
import { CONCEPT_ID_ALIASES } from './concept-aliases';
import { getBundledLesson, mergeLessonWithBundle } from './lesson-bundle';
import { bundledLessonId, lessonNeedsBundle } from './lesson-bundle-digest';
import { sectionContentScore } from './lesson-content-score';
import type { LessonWithQuestions } from './neon-db';

// The generated JSON is typed by inference; the generator emits LessonWithQuestions.
const lessons = Object.entries(bundle as unknown as Record<string, LessonWithQuestions>);

/** Neon rows that are the same as, thinner than, or richer than the bundle. */
function variants(full: LessonWithQuestions): LessonWithQuestions[] {
  const { lesson, questions } = full;
  return [
    full,
    { lesson, questions: questions.slice(1) },
    { lesson, questions: [...questions, ...questions.slice(0, 1)] },
    { lesson: { ...lesson, title_he: '' }, questions },
    { lesson: { ...lesson, summary_he: `${lesson.summary_he} +` }, questions },
    { lesson: { ...lesson, sections: lesson.sections.slice(0, 1) }, questions },
    { lesson: { ...lesson, sections: lesson.sections.slice(0, -1) }, questions },
  ];
}

describe('lessons digest', () => {
  it('matches the bundle (rerun scripts/generate-lessons-artifacts.mjs if this fails)', () => {
    const expected = Object.fromEntries(
      lessons.map(([id, { lesson, questions }]) => [
        id,
        {
          score: sectionContentScore(lesson.sections),
          title_he: lesson.title_he?.length ?? 0,
          summary_he: lesson.summary_he?.length ?? 0,
          questions: questions.length,
        },
      ]),
    );
    expect(digest).toEqual(expected);
  });

  it('only skips the bundle when merging would return the Neon lesson unchanged', () => {
    const wrong: string[] = [];
    for (const [id, full] of lessons) {
      variants(full).forEach((fromDb, i) => {
        if (lessonNeedsBundle(fromDb, id)) return;
        const merged = mergeLessonWithBundle(fromDb, id);
        if (JSON.stringify(merged) !== JSON.stringify(fromDb)) wrong.push(`${id}#${i}`);
      });
    }
    expect(wrong).toEqual([]);
  });

  it('skips the bundle for an identical Neon row and loads it for a thinner one', () => {
    for (const [id, full] of lessons) {
      expect(lessonNeedsBundle(full, id)).toBe(false);
      expect(lessonNeedsBundle({ ...full, questions: full.questions.slice(1) }, id)).toBe(true);
    }
  });

  it('agrees with getBundledLesson on which lesson each id and alias stands for', () => {
    const ids = [...lessons.map(([id]) => id), ...Object.keys(CONCEPT_ID_ALIASES), 'nope', ''];
    const diffs = ids.filter((id) => lessonNeedsBundle(null, id) !== Boolean(getBundledLesson(id)));
    expect(diffs).toEqual([]);
    for (const id of ids) expect(bundledLessonId(id)).toBe(getBundledLesson(id)?.lesson.concept_id);
  });
});
