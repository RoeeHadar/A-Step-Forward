'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@asf/ui';
import type { TaskKind } from '@/lib/teacher-task-state';
import type { TopicChoice } from '@/lib/teacher-test-students';
import type { TeacherClass } from '@/lib/teacher-tools';
import { useI18n } from '@/providers/i18n-provider';

const field = 'mt-2 block min-h-12 w-full rounded-md border border-border-bright bg-card px-4 py-2';
const AMOUNTS = [3, 6, 8] as const;

export function Pick({
  on,
  onClick,
  children,
}: {
  on: boolean;
  onClick: () => void;
  children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'min-h-11 max-w-full rounded-md border px-4 py-2 text-start',
        on
          ? 'border-primary bg-primary font-semibold text-primary-foreground'
          : 'border-border-bright bg-card',
      )}
    >
      {children}
    </button>
  );
}

export function TeacherTaskForm({
  students,
  classes,
  topics,
  start,
}: {
  students: Array<{ id: string; name: string }>;
  classes: TeacherClass[];
  topics: TopicChoice[];
  start: { students: string[]; concept: string };
}) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const [who, setWho] = useState(new Set(start.students));
  const [kind, setKind] = useState<TaskKind>('practice');
  const [concept, setConcept] = useState(start.concept);
  const [items, setItems] = useState<(typeof AMOUNTS)[number]>(6);
  const [title, setTitle] = useState('');
  const [note, setNote] = useState('');
  const [due, setDue] = useState('');
  const [id, setId] = useState(() => crypto.randomUUID());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // After a lost reply the same task is sent under the same id, so it is given once.
  // A changed form is a new task.
  const unsure = useRef(false);
  const content = JSON.stringify([[...who], kind, concept, items, title, note, due]);
  useEffect(() => {
    if (!unsure.current) return;
    unsure.current = false;
    setId(crypto.randomUUID());
  }, [content]);

  const same = (ids: string[]) => ids.length === who.size && ids.every((id) => who.has(id));
  const fitting = topics.filter((t) => who.size === 0 || t.students.some((s) => who.has(s)));
  const chosen = fitting.find((t) => t.id === concept);
  const outside = chosen ? [...who].filter((s) => !chosen.students.includes(s)) : [];
  const ready = who.size > 0 && (kind === 'own' ? title.trim() !== '' : chosen != null);

  const send = async () => {
    setBusy(true);
    setError(null);
    const res = await fetch('/api/educator/tasks', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        student_ids: [...who],
        kind,
        ...(kind === 'own' ? { title } : { concept_id: concept }),
        ...(kind === 'practice' ? { items } : {}),
        note: note || undefined,
        due_at: due ? new Date(due).toISOString() : undefined,
      }),
    }).catch(() => null);
    const data = (await res?.json().catch(() => null)) as {
      id?: string;
      error?: string;
    } | null;
    if (res?.ok && data?.id) return router.push(`/educator/tasks/${data.id}`);
    setBusy(false);
    // Without a clear refusal from the site, the task may have been given.
    const unclear = !data?.error;
    unsure.current ||= unclear;
    setError(
      data?.error === 'no_questions'
        ? he
          ? 'אין באתר מספיק שאלות בנושא הזה לרמה של כל מי שנבחר. אפשר לבחור פחות שאלות או נושא אחר.'
          : 'The site does not have enough questions on this topic for everyone’s level. Try fewer questions or another topic.'
        : unclear
          ? he
            ? 'לא הגיעה תשובה מהאתר, ולא ברור אם המשימה נשלחה. אפשר לשלוח שוב בלי לשנות כלום, והיא תינתן פעם אחת. אם משנים משהו, כדאי לבדוק קודם ברשימת המשימות.'
            : 'The site did not answer, so we cannot tell if this was sent. Send it again unchanged and it is given only once. Before changing anything, check your list of tasks.'
          : he
            ? 'השליחה לא הצליחה, ומה שכתבת עדיין כאן. אפשר לנסות שוב.'
            : 'That was not sent. What you wrote is still here, please try again.',
    );
  };

  if (students.length === 0) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-4xl font-bold">{he ? 'משימה חדשה' : 'New task'}</h1>
        <p className="mt-4 text-lg">
          {he ? 'קודם צריך תלמיד מחובר. ' : 'You need a connected student first. '}
          <Link href="/educator#invite" className="text-link">
            {he ? 'להזמין תלמיד' : 'Invite a student'}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <form
      className="mx-auto max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        void send();
      }}
    >
      <fieldset disabled={busy} className="space-y-8">
      <h1 className="text-4xl font-bold">{he ? 'משימה חדשה' : 'New task'}</h1>

      <fieldset>
        <legend className="text-lg font-bold">{he ? 'למי' : 'Who'}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {[
            {
              id: 'all',
              name: he ? 'כל התלמידים' : 'All students',
              studentIds: students.map((s) => s.id),
            },
            ...classes.filter((c) => c.studentIds.length > 0),
          ].map((c) => (
            <Pick
              key={c.id}
              on={who.size > 0 && same(c.studentIds)}
              onClick={() => setWho(new Set(c.studentIds))}
            >
              <bdi>{c.name}</bdi>
            </Pick>
          ))}
        </div>
        <div className="mt-2 grid max-h-72 gap-x-6 overflow-y-auto sm:grid-cols-2">
          {students.map((s) => (
            <label key={s.id} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[hsl(var(--primary))]"
                checked={who.has(s.id)}
                onChange={(e) => {
                  const next = new Set(who);
                  if (e.target.checked) next.add(s.id);
                  else next.delete(s.id);
                  setWho(next);
                }}
              />
              <bdi>{s.name}</bdi>
            </label>
          ))}
        </div>
      </fieldset>

      <fieldset>
        <legend className="text-lg font-bold">{he ? 'מה עושים' : 'What to do'}</legend>
        <div className="mt-2 flex flex-wrap gap-2">
          {(
            [
              ['practice', he ? 'תרגול באתר' : 'Practice on the site'],
              ['lesson', he ? 'שיעור באתר' : 'A lesson on the site'],
              ['own', he ? 'משימה במילים שלי' : 'A task in my own words'],
            ] as const
          ).map(([value, label]) => (
            <Pick key={value} on={kind === value} onClick={() => setKind(value)}>
              {label}
            </Pick>
          ))}
        </div>
      </fieldset>

      {kind === 'own' ? (
        <div>
          <label htmlFor="title" className="text-lg font-bold">
            {he ? 'המשימה' : 'The task'}
          </label>
          <input
            id="title"
            dir="auto"
            maxLength={200}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            className={field}
          />
          <p className="mt-1 text-sm text-muted-foreground">
            {he
              ? 'התלמידים כותבים תשובה באתר, ואפשר להגיב לכל אחד.'
              : 'Students write their answer on the site, and you can reply to each of them.'}
          </p>
        </div>
      ) : (
        <div>
          <label htmlFor="topic" className="text-lg font-bold">
            {he ? 'נושא' : 'Topic'}
          </label>
          <select
            id="topic"
            value={chosen ? concept : ''}
            onChange={(e) => setConcept(e.target.value)}
            className={field}
          >
            <option value="" disabled>
              {fitting.length > 0
                ? he
                  ? 'לבחור נושא'
                  : 'Choose a topic'
                : he
                  ? 'למי שנבחר עוד אין יעד באתר'
                  : 'Those chosen have no goal on the site yet'}
            </option>
            {fitting.map((t) => (
              <option key={t.id} value={t.id}>
                {t.name[he ? 'he' : 'en']}
              </option>
            ))}
          </select>
          {outside.length > 0 ? (
            <p className="mt-2" role="note">
              {he
                ? `הנושא לא נמצא בחומר של ${outside.length} מהתלמידים שנבחרו.`
                : `This topic is not in the material of ${outside.length} of those chosen.`}
            </p>
          ) : null}
        </div>
      )}

      {kind === 'practice' ? (
        <fieldset>
          <legend className="text-lg font-bold">{he ? 'כמה' : 'How many'}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {AMOUNTS.map((n) => (
              <Pick key={n} on={items === n} onClick={() => setItems(n)}>
                {he ? `${n} שאלות` : `${n} questions`}
              </Pick>
            ))}
          </div>
          <p className="mt-2 text-sm text-muted-foreground">
            {he
              ? 'השאלות מתאימות לרמה של כל תלמיד, ולכן הן לא זהות. האתר בודק את התשובות.'
              : 'Questions fit each student’s level, so they are not the same. The site checks the answers.'}
          </p>
        </fieldset>
      ) : null}

      <div>
        <label htmlFor="due" className="text-lg font-bold">
          {he ? 'עד מתי (לא חובה)' : 'Due (optional)'}
        </label>
        <input
          id="due"
          type="datetime-local"
          value={due}
          onChange={(e) => setDue(e.target.value)}
          className={cn(field, 'max-w-xs')}
        />
      </div>

      <div>
        <label htmlFor="note" className="text-lg font-bold">
          {he ? 'כמה מילים לתלמידים (לא חובה)' : 'A few words for the students (optional)'}
        </label>
        <textarea
          id="note"
          dir="auto"
          rows={3}
          maxLength={2000}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={field}
        />
      </div>

      {error ? (
        <p role="alert" className="font-semibold text-destructive">
          {error}
        </p>
      ) : null}
      <button
        type="submit"
        disabled={busy || !ready}
        className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
      >
        {he
          ? who.size === 1
            ? 'לשלוח לתלמיד אחד'
            : `לשלוח ל-${who.size} תלמידים`
          : `Send to ${who.size} ${who.size === 1 ? 'student' : 'students'}`}
      </button>
      </fieldset>
    </form>
  );
}
