/** What waits for the teacher, in one short list. Pure. */
import type { EducatorAttentionItem } from '@/lib/social-db';
import { taskName } from '@/lib/teacher-task-row';
import type { TestSummary } from '@/lib/teacher-tests';
import type { StudentTask } from '@/lib/teacher-tools';

export interface Waiting {
  key: string;
  title: { en: string; he: string };
  detail: { en: string; he: string };
  href: string;
}

const AWAY_DAYS = 7;
const both = (text: string) => ({ en: text, he: text });
const DETAIL: Record<EducatorAttentionItem['type'], { en: string; he: string }> = {
  needs_human: { en: 'A test needs your check', he: 'מבחן מחכה לבדיקה שלך' },
  concern: { en: 'Something you marked as a concern', he: 'חשש שסימנת' },
  overdue_gate: { en: 'The weekly test is overdue', he: 'המבחן השבועי באיחור' },
};

export function waitingFor(input: {
  tasks: StudentTask[];
  tests: Array<Pick<TestSummary, 'id' | 'title' | 'toCheck'>>;
  attention: EducatorAttentionItem[];
  students: Array<{ id: string; name: string; lastActive: string | null }>;
  now?: Date;
}): Waiting[] {
  const now = (input.now ?? new Date()).getTime();
  // These names already tell two students with the same name apart.
  const names = new Map(input.students.map((s) => [s.id, s.name]));
  const mine = input.tasks.filter((t) => names.has(t.studentId));
  const task = (t: StudentTask, en: string, he: string): Waiting => {
    const name = taskName(t);
    return {
      key: `task:${t.id}:${t.studentId}`,
      title: both(names.get(t.studentId)!),
      detail: { en: `${en}: ${name.en}`, he: `${he}: ${name.he}` },
      href: `/educator/tasks/${t.id}`,
    };
  };
  return [
    ...input.tests.flatMap((t) => {
      const n = t.toCheck.filter((s) => names.has(s)).length;
      return n === 0
        ? []
        : [
            {
              key: `test:${t.id}`,
              title: both(t.title),
              detail: {
                en: n === 1 ? 'One test to check' : `${n} tests to check`,
                he: n === 1 ? 'מבחן אחד לבדיקה' : `${n} מבחנים לבדיקה`,
              },
              href: `/educator/tests/${t.id}`,
            },
          ];
    }),
    ...mine
      .filter((t) => t.progress.state === 'sent')
      .map((t) => task(t, 'Sent an answer', 'נשלחה תשובה')),
    ...input.attention
      .filter((a) => names.has(a.student_id))
      .map((a) => ({
        key: a.id,
        title: both(names.get(a.student_id)!),
        detail: a.preview
          ? {
              en: `${DETAIL[a.type].en}: ${a.preview}`,
              he: `${DETAIL[a.type].he}: ${a.preview}`,
            }
          : DETAIL[a.type],
        href: a.href,
      })),
    ...mine.filter((t) => t.progress.late).map((t) => task(t, 'Late', 'באיחור')),
    ...input.students.flatMap((s) => {
      // Never active says nothing about being away.
      const days = s.lastActive ? Math.floor((now - Date.parse(s.lastActive)) / 86_400_000) : 0;
      return days < AWAY_DAYS
        ? []
        : [
            {
              key: `away:${s.id}`,
              title: both(s.name),
              detail: {
                en: `No new answers for ${days} days`,
                he: `אין תשובות חדשות כבר ${days} ימים`,
              },
              href: `/educator/students/${s.id}`,
            },
          ];
    }),
  ];
}
