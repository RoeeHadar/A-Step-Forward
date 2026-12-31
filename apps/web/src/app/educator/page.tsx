/** A teacher's class: who knows what, and what waits for the teacher. */
import { redirect } from 'next/navigation';
import { TeacherClassView } from '@/components/teacher-class-view';
import { TeacherInvites } from '@/components/teacher-invites';
import { TeacherShell } from '@/components/teacher-shell';
import { classTopics, tellApart } from '@/lib/class-overview';
import { requireTeacher } from '@/lib/require-teacher';
import { getAppUser, listEducatorNeedsAttention, listTeacherStudents } from '@/lib/social-db';
import { loadClassPictures } from '@/lib/student-picture-load';
import { testsOfTeacher } from '@/lib/teacher-tests';
import { listClasses, tasksOfTeacher } from '@/lib/teacher-tools';
import { waitingFor } from '@/lib/teacher-waiting';

export const dynamic = 'force-dynamic';

export default async function EducatorHomePage({
  searchParams,
}: {
  searchParams: Promise<{ class?: string }>;
}) {
  const teacherId = await requireTeacher('/educator');
  const me = await getAppUser(teacherId);
  if (!me || me.role !== 'educator') redirect('/identity');

  const wanted = (await searchParams).class;
  const [all, classes, attention, tasks, tests] = await Promise.all([
    listTeacherStudents(teacherId),
    listClasses(teacherId),
    listEducatorNeedsAttention(teacherId).catch(() => null),
    tasksOfTeacher(teacherId).catch(() => null),
    testsOfTeacher(teacherId).catch(() => null),
  ]);
  const names = tellApart(
    all.map((s) => ({ id: s.clerk_user_id, name: s.real_name, username: s.username })),
  );
  const current = classes.find((c) => c.id === wanted) ?? null;
  const shown = current ? all.filter((s) => current.studentIds.includes(s.clerk_user_id)) : all;
  const pictures = await loadClassPictures(shown.map((s) => s.clerk_user_id));
  const students = shown.map((s) => ({
    id: s.clerk_user_id,
    name: names.get(s.clerk_user_id)!,
    lastActive: pictures.get(s.clerk_user_id)?.lastActive ?? null,
  }));

  return (
    <TeacherShell>
      <TeacherClassView
        key={current?.id ?? 'all'}
        everyone={all.map((s) => ({ id: s.clerk_user_id, name: names.get(s.clerk_user_id)! }))}
        students={students}
        classes={classes}
        current={current}
        topics={classTopics(new Map([...pictures].map(([id, p]) => [id, p.picture])))}
        waiting={waitingFor({
          tasks: tasks ?? [],
          tests: tests ?? [],
          attention: attention ?? [],
          students,
        })}
        waitingFailed={!tasks || !tests || !attention}
      />
      <div className="mt-14">
        <TeacherInvites aboutMe={me.about_me} />
      </div>
    </TeacherShell>
  );
}
