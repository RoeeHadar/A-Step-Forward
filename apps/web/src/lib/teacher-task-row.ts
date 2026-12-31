import { topicNames } from '@/lib/student-picture';
import type { TaskKind, TaskProgress } from '@/lib/teacher-task-state';
import type { StudentTask } from '@/lib/teacher-tools';

/** What the screens show of one student's task. */
export interface TaskRow {
  id: string;
  kind: TaskKind;
  name: { en: string; he: string };
  items: number | null;
  note: string | null;
  dueAt: string | null;
  progress: TaskProgress;
}

/** An own-words task carries its own title. The others are named after their topic. */
export const taskName = (t: Pick<StudentTask, 'title' | 'conceptId'>) =>
  t.title ? { en: t.title, he: t.title } : topicNames(t.conceptId ?? '');

export const taskRow = (t: StudentTask): TaskRow => ({
  id: t.id,
  kind: t.kind,
  name: taskName(t),
  items: t.items,
  note: t.note,
  dueAt: t.dueAt,
  progress: t.progress,
});
