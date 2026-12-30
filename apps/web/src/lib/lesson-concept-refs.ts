import { pickConceptTitle, resolveConceptTitles } from '@/lib/concept-display-names';
import { isConceptInBundle } from '@/lib/lesson-bundle-membership';
import type { LessonWithQuestions } from '@/lib/neon-db';

/**
 * Lesson text points to other topics by internal id, sometimes with the title
 * and the kind of link after it: `concept:newton_laws` **Newton's Laws** (prereq)
 */
const CONCEPT_REF =
  /`?concept:([a-z0-9_]+)`?(?:[ \t]+\*\*([^*\n]+)\*\*)?(?:[ \t]+\((?:prereq|prerequisite|applies_to|builds_on|tooling_for)\))?/g;

/** Replaces internal concept ids with the topic's title, linked when it has a lesson. */
export function linkConceptRefs(text: string, locale: 'he' | 'en', subject: string): string {
  if (!text.includes('concept:')) return text;
  return text.replace(CONCEPT_REF, (_ref, id: string, authoredTitle?: string) => {
    const title = authoredTitle?.trim() || pickConceptTitle(resolveConceptTitles(id), locale);
    return isConceptInBundle(id)
      ? `[${title}](/learn/${encodeURIComponent(subject)}/concept/${id})`
      : title;
  });
}

/** The same lesson with readable topic links in every section, in both languages. */
export function withConceptLinks(data: LessonWithQuestions, subject: string): LessonWithQuestions {
  return {
    ...data,
    lesson: {
      ...data.lesson,
      sections: data.lesson.sections.map((section) => ({
        ...section,
        body_he_md: section.body_he_md && linkConceptRefs(section.body_he_md, 'he', subject),
        body_en_md: section.body_en_md && linkConceptRefs(section.body_en_md, 'en', subject),
      })),
    },
  };
}
