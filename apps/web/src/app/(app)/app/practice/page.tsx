/**
 * /app/practice — one session chosen for the student, and why (ADR-0013 v3).
 * `?task=` opens the practice a teacher asked for.
 * `?concept=` or `?topics=` opens it on the topic of the page they came from.
 */
import { redirect } from 'next/navigation';
import { PracticeClient } from '@/components/practice-client';
import { getAuthContext } from '@/lib/auth';
import { resolveLessonConceptId } from '@/lib/lesson-concept-resolve';
import { isConceptInLessonIndex } from '@/lib/lesson-index';
import { minutesFor, offerFor, topicStatus, type PracticeOffer } from '@/lib/practice-plan';
import { loadPracticeHome } from '@/lib/practice-queue';
import { topicNames } from '@/lib/student-picture';
import { tasksOfStudent, type StudentTask } from '@/lib/teacher-tools';

export const dynamic = 'force-dynamic';

/** What is left of a teacher's practice task. */
function teacherOffer(task: StudentTask): PracticeOffer {
  const { answered } = task.progress;
  const total = task.items!;
  const left = total - answered || total;
  const more = answered > 0 && answered < total;
  return {
    kind: 'main',
    conceptId: task.conceptId!,
    name: topicNames(task.conceptId!),
    items: left,
    minutes: Math.max(5, minutesFor(left)),
    reason: {
      he: [more ? `ענית כבר על ${answered} מתוך ${total}.` : '', task.note ?? ''].join(' ').trim(),
      en: [more ? `${answered} of ${total} are done.` : '', task.note ?? ''].join(' ').trim(),
    },
    taskId: task.id,
  };
}

export default async function PracticePage({
  searchParams,
}: {
  searchParams: Promise<{
    concept?: string | string[];
    mode?: string;
    topics?: string | string[];
    task?: string;
  }>;
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  const sp = await searchParams;
  // Reviews that are due are already first in line, so `mode=due` needs no topic.
  const from = sp.concept ?? (sp.mode === 'due' ? '' : sp.topics) ?? '';
  const wanted = String(from).split(',')[0]!.trim();
  const arrived = wanted && isConceptInLessonIndex(resolveLessonConceptId(wanted)) ? wanted : null;

  const [{ picture, needsCheck, offers }, [task]] = await Promise.all([
    loadPracticeHome(ctx.userId),
    typeof sp.task === 'string' ? tasksOfStudent(ctx.userId, sp.task) : [],
  ]);
  const asked = task?.kind === 'practice' ? teacherOffer(task) : null;
  const main =
    asked ?? (arrived ? offerFor(picture, arrived, topicNames(arrived)) : (offers?.main ?? null));
  // What would have been chosen is still one tap away.
  const others = asked
    ? offers
      ? [{ ...offers.main, kind: 'other' as const }]
      : []
    : !offers
      ? []
      : arrived && offers.main.conceptId !== arrived
        ? [
            { ...offers.main, kind: 'other' as const },
            ...offers.others.filter((o) => o.kind === 'review' && o.conceptId !== arrived),
          ]
        : offers.others;

  return (
    <PracticeClient
      home={{
        hasGoal: picture.scope.length > 0 || arrived != null || asked != null,
        isNew: needsCheck,
        main,
        others,
        topics: picture.concepts
          .filter((c) => c.answers > 0)
          .sort((a, b) => Date.parse(b.lastAnswerAt ?? '') - Date.parse(a.lastAnswerAt ?? '') || 0)
          .slice(0, 6)
          .map((c) => ({
            id: c.conceptId,
            name: topicNames(c.conceptId),
            recent: c.recent,
            status: topicStatus(c),
          })),
        learns: {
          style: picture.howTheyLearn.style,
          attentionMinutes: picture.howTheyLearn.attentionMinutes,
          afterHint: picture.howTheyLearn.afterHint,
        },
      }}
    />
  );
}
