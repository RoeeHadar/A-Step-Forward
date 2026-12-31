/** Wording shared by the teacher's pages and the student's list of tasks. */
import type { TaskKind, TaskProgress } from '@/lib/teacher-task-state';

/** Israel time on the server and in the browser, so both draw the same text. */
export const when = (iso: string, he: boolean, withTime = true) =>
  new Intl.DateTimeFormat(he ? 'he-IL' : 'en-GB', {
    timeZone: 'Asia/Jerusalem',
    weekday: 'long',
    day: 'numeric',
    month: 'numeric',
    ...(withTime ? { hour: '2-digit', minute: '2-digit' } : {}),
  }).format(new Date(iso));

export function kindText(kind: TaskKind, items: number | null, he: boolean): string {
  if (kind === 'lesson') return he ? 'שיעור' : 'Lesson';
  if (kind === 'own') return he ? 'משימה' : 'Task';
  return he ? `תרגול, ${items} שאלות` : `Practice, ${items} questions`;
}

export function progressText(kind: TaskKind, items: number | null, p: TaskProgress, he: boolean) {
  const late = p.late ? (he ? ', באיחור' : ', late') : '';
  const score =
    p.checked > 0
      ? he
        ? `נכונות: ${p.right} מתוך ${p.checked}`
        : `${p.right} right out of ${p.checked}`
      : '';
  switch (p.state) {
    case 'new':
      return (he ? 'טרם הותחל' : 'Not started') + late;
    case 'started':
      return (
        (he ? `${p.answered} מתוך ${items} שאלות` : `${p.answered} of ${items} questions`) +
        (score ? `, ${score}` : '') +
        late
      );
    case 'done':
      return (he ? 'הושלם' : 'Done') + (kind === 'practice' && score ? `, ${score}` : '');
    case 'sent':
      return he ? 'נשלחה תשובה' : 'Answer sent';
    case 'answered':
      return he ? 'יש תגובה מהמורה' : 'Teacher replied';
  }
}
