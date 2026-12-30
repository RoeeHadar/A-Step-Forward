import { describe, expect, it } from 'vitest';
import bundle from './lessons-bundle.generated.json';
import { linkConceptRefs, withConceptLinks } from './lesson-concept-refs';
import type { LessonWithQuestions } from './neon-db';

describe('links to other topics inside a lesson', () => {
  it('shows the topic title as a link, in the language of the text', () => {
    expect(linkConceptRefs('ראו (concept:limits_intro).', 'he', 'calculus_1')).toBe(
      'ראו ([מבוא לגבולות](/learn/calculus_1/concept/limits_intro)).',
    );
  });

  it('keeps the title the author wrote and drops the internal kind of link', () => {
    expect(
      linkConceptRefs('`concept:limits_intro` **Limits first** (prereq) helps', 'en', 'calculus_1'),
    ).toBe('[Limits first](/learn/calculus_1/concept/limits_intro) helps');
  });

  it('does not link a topic that has no lesson', () => {
    const text = linkConceptRefs('See concept:no_such_topic_zz.', 'en', 'calculus_1');
    expect(text).not.toContain('](');
    expect(text).not.toContain('concept:');
  });

  it('leaves no internal id in any section of any lesson', () => {
    const lessons = Object.values(bundle as unknown as Record<string, LessonWithQuestions>);
    const bodies = (data: LessonWithQuestions) =>
      data.lesson.sections.flatMap((s) => [s.body_he_md ?? '', s.body_en_md ?? '']);
    const raw = /`?concept:[a-z0-9_]+/;
    // The lessons really hold such ids, so an empty result below means they were replaced.
    expect(lessons.filter((l) => bodies(l).some((b) => raw.test(b))).length).toBeGreaterThan(50);
    expect(
      lessons.filter((l) => bodies(withConceptLinks(l, 'x')).some((b) => raw.test(b))).length,
    ).toBe(0);
  });
});
