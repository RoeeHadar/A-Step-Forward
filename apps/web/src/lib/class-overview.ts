/** What a whole class knows, from its students' pictures. Pure. */
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { topicNames, type Standing, type StudentPicture } from '@/lib/student-picture';

/** `few`: some answers, too few to say. `none`: no answers. */
export type Cell = Exclude<Standing, 'unknown'> | 'few' | 'none';

export interface ClassTopic {
  conceptId: string;
  name: { en: string; he: string };
  /** By student id. */
  cells: Record<string, Cell>;
  weak: string[];
}

const COLUMNS = 6;

/** The topics the class answered on: most students struggling first, then most answered. */
export function classTopics(pictures: Map<string, StudentPicture>, limit = COLUMNS): ClassTopic[] {
  const topics = new Map<string, ClassTopic>();
  for (const [student, picture] of pictures) {
    for (const c of picture.concepts) {
      if (c.answers === 0) continue;
      const key = catalogDedupeKey(c.conceptId);
      let topic = topics.get(key);
      if (!topic) {
        topic = {
          conceptId: c.conceptId,
          name: topicNames(c.conceptId),
          cells: {},
          weak: [],
        };
        topics.set(key, topic);
      }
      const cell: Cell = c.evidence === 'solid' && c.standing !== 'unknown' ? c.standing : 'few';
      topic.cells[student] = cell;
      if (cell === 'weak') topic.weak.push(student);
    }
  }
  const students = [...pictures.keys()];
  for (const t of topics.values()) for (const s of students) t.cells[s] ??= 'none';
  const known = (t: ClassTopic) => students.filter((s) => t.cells[s] !== 'none').length;
  return [...topics.values()]
    .sort((a, b) => b.weak.length - a.weak.length || known(b) - known(a))
    .slice(0, limit);
}

/** Names to show. Two students with the same name get their usernames too. */
export function tellApart(
  students: Array<{ id: string; name: string; username: string }>,
): Map<string, string> {
  const byName = new Map<string, Set<string>>();
  for (const s of students) byName.set(s.name, (byName.get(s.name) ?? new Set()).add(s.id));
  return new Map(
    students.map((s) => [
      s.id,
      byName.get(s.name)!.size > 1 ? `${s.name} (@${s.username})` : s.name,
    ]),
  );
}
