/** Where a teacher's task stands for one student. Pure, so pages and tests share it. */
import { plannedCount, type PracticeStep } from '@/lib/practice-plan';

/** The newest tasks that are read at once. */
export const TASK_LIMIT = 200;

export type TaskKind = 'lesson' | 'practice' | 'own';
/** `sent`: an own-words answer waits for the teacher. `answered`: they replied. */
export type TaskState = 'new' | 'started' | 'done' | 'sent' | 'answered';

export interface TaskAnswer {
  correct: boolean;
  ungraded?: boolean;
  step?: PracticeStep;
}

export interface TaskProgress {
  state: TaskState;
  /** Practice only: questions done, of those asked for. */
  answered: number;
  /** Practice only: checked answers, and how many of them were right. */
  checked: number;
  right: number;
  late: boolean;
}

export function taskProgress(
  task: { kind: TaskKind; items: number | null; dueAt: string | null },
  mine: {
    doneAt: string | null;
    repliedAt: string | null;
    answers: TaskAnswer[];
  },
  now: Date = new Date(),
): TaskProgress {
  // Short repair questions come on top of the planned ones, as in practice itself.
  const answered = Math.min(plannedCount(mine.answers), task.items ?? 0);
  const checked = mine.answers.filter((a) => !a.ungraded);
  let state: TaskState;
  if (task.kind === 'practice') {
    state = answered === 0 ? 'new' : answered >= (task.items ?? 1) ? 'done' : 'started';
  } else if (!mine.doneAt) state = 'new';
  else if (task.kind === 'lesson') state = 'done';
  else state = mine.repliedAt ? 'answered' : 'sent';
  const open = state === 'new' || state === 'started';
  return {
    state,
    answered,
    checked: checked.length,
    right: checked.filter((a) => a.correct).length,
    late: open && task.dueAt != null && Date.parse(task.dueAt) < now.getTime(),
  };
}

export const isOpen = (p: TaskProgress) => p.state === 'new' || p.state === 'started';
