import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import { getCategoryById } from './curriculum-categories';
import { resolveVariantLessonId } from './lesson-concept-resolve';
import { questionsForLevel } from './lesson-level';
import { isHeldOut } from './school-scope';
import type { LessonWithQuestions } from './neon-db';

const lessons = bundle as unknown as Record<string, LessonWithQuestions>;
const LEVELS = ['3pt', '4pt', '5pt'] as const;

describe('what students read in lessons', () => {
  it('has no question whose stored answer points at a section of the lesson', () => {
    const found = Object.entries(lessons).flatMap(([id, { questions }]) =>
      questions.filter((q) => /(track-depth|facet) section/.test(JSON.stringify(q))).map((q) => `${id} #${q.ord}`),
    );
    expect(found).toEqual([]);
  });

  it('has no notes to the author', () => {
    const notes = /MoE-faithful|נאמן לתוכנית \(|depth habits|גשר לאוניברסיטה ופערי קדם|"title_he":"(מלאכת|עדשת מסלול|פנים:|העמקת פנים)/;
    expect(Object.keys(lessons).filter((id) => notes.test(JSON.stringify(lessons[id]!.lesson)))).toEqual([]);
  });

  it('has no Hebrew word with Latin or Cyrillic letters inside, at 3, 4 and 5 units', () => {
    const ids = new Set(LEVELS.flatMap((level) => served(level).map(({ lesson }) => lesson)));
    const mixed = [...ids].filter((id) => /[א-ת][a-z\u0400-\u04ff]{2}|[\u0400-\u04ff][א-ת]/.test(JSON.stringify(lessons[id]!.lesson)));
    expect(mixed).toEqual([]);
  });

  it.each(LEVELS)('gives a %s student at least 8 questions in every lesson of the level', (level) => {
    const short = served(level).flatMap(({ lesson }) => {
      const open = questionsForLevel(lessons[lesson]!.questions, level);
      return open.length < 8 ? [`${lesson}: ${open.length}`] : [];
    });
    expect(short).toEqual([]);
  });
});

describe('questionsForLevel', () => {
  const q = (points_level_min: string | null) => ({ points_level_min });
  const all = [q(null), q('3pt'), q('4pt'), q('5pt'), q('university')];
  it('hides higher levels and university questions from school students', () => {
    expect(questionsForLevel(all, '4pt')).toEqual([q(null), q('3pt'), q('4pt')]);
    expect(questionsForLevel(all, '5pt')).toEqual(all.slice(0, 4));
  });
  it('shows everything to university students, and to a visitor without a level', () => {
    expect(questionsForLevel(all, 'uni')).toEqual(all);
    expect(questionsForLevel(all, null)).toEqual(all);
  });
  it('still shows a school student the questions of a lesson that is only for university', () => {
    expect(questionsForLevel([q('university')], '5pt')).toEqual([q('university')]);
  });
});

function served(level: (typeof LEVELS)[number]) {
  return getCategoryById(`high_school_math_${level}`)!
    .concept_ids.filter((id) => !isHeldOut(id, level))
    .map((id) => ({ id, lesson: resolveVariantLessonId(id, level) }))
    .filter(({ lesson }) => lessons[lesson]);
}

it('keeps the continuity theorems out of 5-unit practice, which also reads the general lesson', () => {
  const open = questionsForLevel(lessons.continuity!.questions, '5pt');
  expect(open.length).toBeGreaterThan(5);
  expect(open.filter((q) => /IVT|EVT|begin\{cases\}|ערך הביניים|ויירשטראס/.test(JSON.stringify(q))).map((q) => q.ord)).toEqual([]);
});
