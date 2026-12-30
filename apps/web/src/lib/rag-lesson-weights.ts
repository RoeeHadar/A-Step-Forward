/**
 * How much each lesson counts in a search, before any passage is read: does its
 * name match the question, is it the topic at hand, is it the student's own.
 */
import aliases from './kg-concept-aliases.json';
import { lessonIdForStudent, ownLessons, type StudentTrack } from './lesson-scope';
import { resolveVariantLessonId, stripVariantSuffix } from './lesson-concept-resolve';
import { lessonIndexEntries } from './lesson-index';
import { groupMatches, type LexLang } from './rag-lexical';

/** Tuned on the "dev" questions of evals/retrieval/lesson-search only. */
export const WEIGHTS = {
  /** A question word in the lesson's name, against the same word in a passage. */
  name: 1,
  /** The question is known to be about this lesson's topic. */
  questionTopic: 8,
  /** The student has this lesson open. */
  openTopic: 7,
  /** A lesson that is not the student's own. */
  notOwn: 0.6,
};

export interface LessonWeight {
  id: string;
  /** Added to the score of each of its passages. */
  bonus: number;
  /** Then multiplies it. 0 leaves the lesson out. */
  factor: number;
  /** The question or the open page is about it: it takes part without a word match. */
  topic: boolean;
}

export interface SearchTopics {
  /** Topics the question itself was recognised as being about. */
  question?: string[];
  /** The lesson the student is on. */
  open?: string | null;
}

/** 'אינטגרלים מסוימים — העמקה 4 יח׳' is about integrals, not about units. */
const nameOf = (title: string) => title.replace(/\s*—\s*[^—]*(?:יח׳|יחידות|אוניברסיט|pt|University)[^—]*$/i, '');

const aliasTable = aliases as Record<string, string[]>;
const entries = lessonIndexEntries().map((l) => {
  const words = [l.id, stripVariantSuffix(l.id)].flatMap((id) => aliasTable[id] ?? []);
  return {
    id: l.id,
    en: nameOf(l.title_en),
    he: nameOf(l.title_he ?? ''),
    aliases: words.join(' , '),
  };
});

export function weighLessons(
  groups: string[],
  lang: LexLang,
  student: StudentTrack | null | undefined,
  topics: SearchTopics = {},
): LessonWeight[] {
  const own = ownLessons(student);
  const inName = groups.map((g) => entries.map((l) => groupMatches(g, `${l[lang]} , ${l.aliases}`)));
  const worth = inName.map((hits) => {
    const n = hits.filter(Boolean).length;
    return n ? Math.log(1 + entries.length / n) : 0;
  });
  const asked = new Set((topics.question ?? []).map((id) => lessonIdForStudent(id, student)));
  const open = topics.open ? lessonIdForStudent(topics.open, student) : null;

  return entries.map((l, i) => {
    let bonus = 0;
    groups.forEach((_, g) => {
      if (inName[g]![i]) bonus += WEIGHTS.name * worth[g]!;
    });
    if (asked.has(l.id)) bonus += WEIGHTS.questionTopic;
    if (l.id === open) bonus += WEIGHTS.openTopic;
    let factor = 1;
    if (own && !own.has(l.id)) {
      // The same topic written for another level: the student has their own.
      factor = own.has(lessonIdForStudent(l.id, student)) ? 0 : WEIGHTS.notOwn;
    }
    return { id: l.id, bonus, factor, topic: asked.has(l.id) || l.id === open };
  });
}

/** Without a known student: one version per topic, so three levels don't fill the list. */
export const topicKey = (lessonId: string) =>
  stripVariantSuffix(resolveVariantLessonId(lessonId));
