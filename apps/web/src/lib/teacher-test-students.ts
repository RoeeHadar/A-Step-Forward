/** What a test needs to know about the students it is for. */
import 'server-only';
import { neon } from '@neondatabase/serverless';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { loggableError } from '@/lib/loggable-error';
import { logger } from '@/lib/logger';
import { fetchLessonQuestions } from '@/lib/neon-db';
import { getFrontier } from '@/lib/plan-pacing';
import { isHeldOut } from '@/lib/school-scope';
import { topicNames, type Standing, type StudentPicture } from '@/lib/student-picture';
import type { TestLevel } from '@/lib/teacher-test';
import { LESSON_KINDS, type Known, type LessonQuestion } from '@/lib/teacher-test-bank';

const url = process.env.DATABASE_URL ?? process.env.POSTGRES_URL ?? '';
const sql = url ? neon(url) : null;

export interface TopicChoice {
  id: string;
  name: { en: string; he: string };
  /** Students whose exam or course has this topic. */
  students: string[];
}

/** Only topics from the students' own exams or courses. */
export function topicChoices(pictures: Map<string, { picture: StudentPicture }>): TopicChoice[] {
  const topics = new Map<string, TopicChoice>();
  for (const [student, { picture }] of pictures) {
    const own = [
      ...picture.scope,
      ...picture.concepts.filter((c) => c.answers > 0).map((c) => c.conceptId),
    ];
    // School and university can name one topic differently.
    for (const [key, id] of new Map(own.map((c) => [catalogDedupeKey(c), c]))) {
      const topic = topics.get(key) ?? { id, name: topicNames(id), students: [] };
      topic.students.push(student);
      topics.set(key, topic);
    }
  }
  return [...topics.values()];
}

export interface Course {
  group: string;
  topics: TopicChoice[];
}

/** The courses a test can be written for, by points group. */
const COURSES: Record<string, string> = {
  '3pt': 'bagrut_math_3',
  '4pt': 'bagrut_math_4',
  '5pt': 'bagrut_math_5',
  hs_physics: 'bagrut_physics',
  calc1: 'calculus1',
  la: 'linear_algebra',
};

/** Every topic of every course, in the order it is taught, with the students who study it. */
export function courseChoices(pictures: Map<string, { picture: StudentPicture }>): Course[] {
  const studying = new Map<string, string[]>();
  for (const [student, { picture }] of pictures) {
    const own = [
      ...picture.scope,
      ...picture.concepts.filter((c) => c.answers > 0).map((c) => c.conceptId),
    ];
    for (const key of new Set(own.map(catalogDedupeKey))) {
      studying.set(key, [...(studying.get(key) ?? []), student]);
    }
  }
  return Object.entries(COURSES).map(([group, goal]) => {
    const topics = new Map<string, TopicChoice>();
    const core = [...(getFrontier(goal)?.core ?? [])].sort((a, b) => a.depth - b.depth);
    for (const { id } of core) {
      const name = topicNames(id);
      // The plans hold a few topics twice, under two ids with one name.
      if (isHeldOut(id, group) || topics.has(name.he)) continue;
      topics.set(name.he, { id, name, students: studying.get(catalogDedupeKey(id)) ?? [] });
    }
    return { group, topics: [...topics.values()] };
  });
}

/** Where a student stands on a topic, only as far as their answers show it. */
export const standingOn =
  (picture: StudentPicture | undefined) =>
  (topic: string): Standing => {
    const c = picture?.concepts.find(
      (x) => catalogDedupeKey(x.conceptId) === catalogDedupeKey(topic),
    );
    return c?.evidence === 'solid' ? c.standing : 'unknown';
  };

/** For a student's own version: easier where they struggle, harder where they are strong. */
export function levelFor(standing: (topic: string) => Standing, topic: string | null): TestLevel {
  const s = topic ? standing(topic) : 'unknown';
  return s === 'strong' ? 'hard' : s === 'growing' ? 'exam' : 'easy';
}

interface Taken {
  student: string;
  id: string | null;
  stem: string | null;
}

/** Questions these students already met in a test, or have in one they were sent. */
export async function questionsTaken(studentIds: string[]): Promise<Map<string, Known[]>> {
  const taken = new Map<string, Known[]>();
  if (!sql || studentIds.length === 0) return taken;
  const noTable = (err: { code?: string }) => {
    if (err.code === '42P01') return [];
    throw err;
  };
  const inTests = (await sql`
    SELECT ts.student_id AS student, q->>'id' AS id, q->>'stem' AS stem
    FROM teacher_test_students ts
    JOIN teacher_tests t ON t.id = ts.test_id
    CROSS JOIN LATERAL jsonb_array_elements(COALESCE(ts.questions, t.questions)) q
    WHERE ts.student_id = ANY(${studentIds}::text[]) AND t.sent_at IS NOT NULL
      AND (t.cancelled_at IS NULL OR ts.started_at IS NOT NULL)
  `.catch(noTable)) as Taken[];
  const answered = (await sql`
    SELECT DISTINCT a.learner_id AS student, q->>'id' AS id, left(q->>'stem', 6000) AS stem
    FROM test_attempts a, jsonb_array_elements(
      CASE WHEN jsonb_typeof(a.questions) = 'array' THEN a.questions ELSE '[]'::jsonb END) q
    WHERE a.learner_id = ANY(${studentIds}::text[])
  `.catch(noTable)) as Taken[];
  for (const r of [...inTests, ...answered]) {
    taken.set(r.student, [...(taken.get(r.student) ?? []), { id: r.id ?? '', stem: r.stem ?? '' }]);
  }
  return taken;
}

/** The lessons' questions on these topics. Without them a test still opens, with fewer ready ones. */
export async function lessonQuestionsFor(
  topics: string[],
  group: string | null,
): Promise<LessonQuestion[]> {
  return fetchLessonQuestions([...new Set(topics)], group, LESSON_KINDS).catch((err) => {
    logger.warn('teacher test: lesson questions could not be read', { err: loggableError(err) });
    return [];
  });
}
