/** What a test needs to know about the students it is for. */
import 'server-only';
import { neon } from '@neondatabase/serverless';
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { topicNames, type Standing, type StudentPicture } from '@/lib/student-picture';
import type { Known } from '@/lib/teacher-test-writer';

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

/** Where a student stands on a topic, only as far as their answers show it. */
export const standingOn =
  (picture: StudentPicture | undefined) =>
  (topic: string): Standing => {
    const c = picture?.concepts.find(
      (x) => catalogDedupeKey(x.conceptId) === catalogDedupeKey(topic),
    );
    return c?.evidence === 'solid' ? c.standing : 'unknown';
  };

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
