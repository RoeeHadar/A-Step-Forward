'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@asf/ui';
import type { Cell, ClassTopic } from '@/lib/class-overview';
import type { TeacherClass } from '@/lib/teacher-tools';
import type { Waiting } from '@/lib/teacher-waiting';
import { useI18n } from '@/providers/i18n-provider';

interface Person {
  id: string;
  name: string;
}

const CELLS: Record<Cell, { he: string; en: string }> = {
  strong: { he: 'חזק', en: 'Strong' },
  growing: { he: 'בדרך', en: 'On the way' },
  weak: { he: 'מתקשה', en: 'Struggling' },
  few: { he: 'עוד אין מספיק תשובות', en: 'Not enough answers yet' },
  none: { he: 'אין תשובות', en: 'No answers' },
};

function Mark({ cell, label }: { cell: Cell; label?: string }) {
  return (
    <span
      role={label ? 'img' : undefined}
      aria-label={label}
      title={label}
      aria-hidden={label ? undefined : true}
      className={cn(
        'inline-block h-[1.125rem] w-[1.125rem] shrink-0 rounded-full border-2 align-middle',
        cell === 'strong' && 'border-primary bg-primary',
        cell === 'growing' &&
          'border-primary bg-[linear-gradient(to_left,hsl(var(--primary))_50%,transparent_50%)]',
        cell === 'weak' && 'border-destructive',
        cell === 'few' && 'border-dashed border-border-bright',
        cell === 'none' && 'h-0 rounded-none border-0 border-t-2 border-border-bright',
      )}
    />
  );
}

export function TeacherClassView({
  everyone,
  students,
  classes,
  current,
  topics,
  waiting,
  waitingFailed,
}: {
  everyone: Person[];
  students: Person[];
  classes: TeacherClass[];
  current: TeacherClass | null;
  topics: ClassTopic[];
  waiting: Waiting[];
  /** Part of the list could not be read. */
  waitingFailed: boolean;
}) {
  const he = useI18n().locale === 'he';
  const [form, setForm] = useState<'new' | 'edit' | null>(null);
  const [allWaiting, setAllWaiting] = useState(false);
  const say = (b: { he: string; en: string }) => (he ? b.he : b.en);
  const hardest = topics[0] && topics[0].weak.length > 0 ? topics[0] : null;
  const newTask = (extra: Record<string, string> = {}, what = 'tasks') =>
    `/educator/${what}/new?${new URLSearchParams({
      ...(current ? { class: current.id } : {}),
      ...extra,
    })}`;
  const shown = allWaiting ? waiting : waiting.slice(0, 5);
  const bandLink = 'font-bold underline underline-offset-4 min-h-11 inline-flex items-center';

  return (
    <div>
      <header className="band full-bleed -mt-8 lg:-mt-12">
        <div className="py-9 md:py-12">
          {classes.length > 0 ? (
            <nav
              aria-label={he ? 'הכיתות שלי' : 'My classes'}
              className="mb-5 flex flex-wrap gap-2"
            >
              {[{ id: '', name: he ? 'כל התלמידים' : 'All students' }, ...classes].map((c) => {
                const on = c.id === (current?.id ?? '');
                return (
                  <Link
                    key={c.id}
                    href={c.id ? `/educator?class=${c.id}` : '/educator'}
                    aria-current={on ? 'page' : undefined}
                    className={cn(
                      'inline-flex min-h-11 max-w-full items-center rounded-md border px-4 font-semibold',
                      on ? 'border-mark bg-mark text-mark-foreground' : 'border-current',
                    )}
                  >
                    <bdi className="truncate">{c.name}</bdi>
                  </Link>
                );
              })}
            </nav>
          ) : null}
          <h1 className="break-words text-4xl font-bold leading-tight md:text-5xl" dir="auto">
            {current?.name ?? (he ? 'התלמידים שלי' : 'My students')}
          </h1>
          <p className="mt-3 max-w-[60ch] text-lg">
            {everyone.length === 0
              ? he
                ? 'עוד אין תלמידים מחוברים. מזמינים תלמיד לפי שם המשתמש, והחיבור מתחיל כשהוא מאשר.'
                : 'No connected students yet. Invite one by username. The connection starts when they accept.'
              : hardest
                ? he
                  ? `הנושא שהכי הרבה תלמידים מתקשים בו: ${hardest.name.he}, ${hardest.weak.length} מתוך ${students.length}.`
                  : `The topic most students struggle with: ${hardest.name.en}, ${hardest.weak.length} of ${students.length}.`
                : he
                  ? 'עוד אין נושא שהתשובות מראות בו קושי.'
                  : 'No topic shows a difficulty in the answers so far.'}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
            {students.length > 0 ? (
              <Link
                href={newTask()}
                className="inline-flex min-h-12 items-center rounded-md bg-mark px-6 font-bold text-mark-foreground hover:brightness-105"
              >
                {he ? 'לתת משימה' : 'Give a task'}
              </Link>
            ) : null}
            {students.length > 0 ? (
              <Link href={newTask({}, 'tests')} className={bandLink}>
                {he ? 'לכתוב מבחן' : 'Write a test'}
              </Link>
            ) : null}
            {hardest ? (
              <Link
                href={newTask({
                  students: hardest.weak.join(','),
                  concept: hardest.conceptId,
                })}
                className={bandLink}
              >
                {he
                  ? `תרגול למתקשים בנושא (${hardest.weak.length})`
                  : `Practice for those struggling (${hardest.weak.length})`}
              </Link>
            ) : null}
            {everyone.length > 0 ? (
              <button
                type="button"
                className={bandLink}
                aria-expanded={form === 'new'}
                onClick={() => setForm('new')}
              >
                {he ? 'כיתה חדשה' : 'New class'}
              </button>
            ) : null}
            {current ? (
              <button
                type="button"
                className={bandLink}
                aria-expanded={form === 'edit'}
                onClick={() => setForm('edit')}
              >
                {he ? 'לערוך את הכיתה' : 'Edit this class'}
              </button>
            ) : null}
            <a href="#invite" className={bandLink}>
              {he ? 'להזמין תלמיד' : 'Invite a student'}
            </a>
          </div>
        </div>
      </header>

      {form ? (
        <ClassForm
          key={form}
          he={he}
          everyone={everyone}
          current={form === 'edit' ? current : null}
          onClose={() => setForm(null)}
        />
      ) : null}

      <div className="mt-10 grid grid-cols-1 items-start gap-12 lg:grid-cols-[minmax(0,1fr)_20rem]">
        <section>
          <h2 className="mb-3 text-2xl font-bold">
            {he ? 'מה כל תלמיד יודע' : 'What each student knows'}
          </h2>
          {students.length === 0 ? (
            <p className="text-muted-foreground">
              {current
                ? he
                  ? 'אין עוד תלמידים בכיתה הזו.'
                  : 'This class has no students yet.'
                : he
                  ? 'התלמידים יופיעו כאן אחרי שיאשרו את ההזמנה.'
                  : 'Students show up here after they accept your invite.'}
            </p>
          ) : (
            <>
              <div className="overflow-x-auto rounded-lg bg-card px-4">
                <table className="w-full border-collapse text-center">
                  {topics.length > 0 ? (
                    <thead>
                      <tr>
                        <th scope="col" className="p-2 text-start text-sm font-semibold">
                          <span className="sr-only">{he ? 'תלמיד' : 'Student'}</span>
                        </th>
                        {topics.map((t) => (
                          <th
                            key={t.conceptId}
                            scope="col"
                            dir="auto"
                            className="min-w-24 px-2 py-3 align-bottom text-sm font-semibold leading-tight text-muted-foreground"
                          >
                            {say(t.name)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                  ) : null}
                  <tbody>
                    {students.map((s) => (
                      <tr key={s.id} className="border-t border-border first:border-t-0">
                        <th
                          scope="row"
                          className="sticky start-0 min-w-32 bg-card py-1 pe-3 text-start font-semibold"
                        >
                          <Link
                            href={`/educator/students/${s.id}`}
                            className="text-link inline-flex min-h-11 items-center"
                          >
                            <bdi>{s.name}</bdi>
                          </Link>
                        </th>
                        {topics.map((t) => (
                          <td key={t.conceptId} className="p-2">
                            <Mark
                              cell={t.cells[s.id] ?? 'none'}
                              label={say(CELLS[t.cells[s.id] ?? 'none'])}
                            />
                          </td>
                        ))}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              {topics.length > 0 ? (
                <ul className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-sm text-muted-foreground">
                  {(Object.keys(CELLS) as Cell[]).map((c) => (
                    <li key={c} className="flex items-center gap-2">
                      <Mark cell={c} /> {say(CELLS[c])}
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-muted-foreground">
                  {he
                    ? 'עוד אין תשובות. הנושאים יופיעו כאן אחרי תרגול או מבחן ראשון.'
                    : 'No answers yet. Topics show up here after a first practice or test.'}
                </p>
              )}
            </>
          )}
        </section>

        <section>
          <h2 className="mb-3 text-2xl font-bold">{he ? 'מחכה לך' : 'Waiting for you'}</h2>
          {waitingFailed ? (
            <p role="alert" className="mb-3">
              {he
                ? 'חלק מהרשימה לא נטען. כדאי לרענן את הדף.'
                : 'Part of this list did not load. Please refresh the page.'}
            </p>
          ) : null}
          {waiting.length === 0 && waitingFailed ? null : waiting.length === 0 ? (
            <p className="text-muted-foreground">
              {he ? 'אין כרגע שום דבר שמחכה.' : 'Nothing is waiting right now.'}
            </p>
          ) : (
            <ul className="rows">
              {shown.map((w) => (
                <li key={w.key}>
                  <Link
                    href={w.href}
                    className="group block break-words border-t border-border py-3"
                  >
                    <bdi className="font-bold group-hover:underline">{say(w.title)}</bdi>
                    <span className="line-clamp-2 text-muted-foreground" dir="auto">
                      {say(w.detail)}
                    </span>
                  </Link>
                </li>
              ))}
            </ul>
          )}
          {waiting.length > shown.length ? (
            <button
              type="button"
              className="text-link mt-3 min-h-11"
              onClick={() => setAllWaiting(true)}
            >
              {he ? `להראות את כל ה-${waiting.length}` : `Show all ${waiting.length}`}
            </button>
          ) : null}
        </section>
      </div>
    </div>
  );
}

function ClassForm({
  he,
  everyone,
  current,
  onClose,
}: {
  he: boolean;
  everyone: Person[];
  current: TeacherClass | null;
  onClose: () => void;
}) {
  const router = useRouter();
  const nameField = useRef<HTMLInputElement>(null);
  useEffect(() => nameField.current?.focus(), []);
  const [name, setName] = useState(current?.name ?? '');
  const [picked, setPicked] = useState(new Set(current?.studentIds ?? []));
  const [state, setState] = useState<'idle' | 'busy' | 'failed' | 'confirm'>('idle');

  const call = async (method: 'POST' | 'PUT' | 'DELETE') => {
    setState('busy');
    const res = await fetch(`/api/educator/classes${current ? `/${current.id}` : ''}`, {
      method,
      headers: { 'Content-Type': 'application/json' },
      ...(method === 'DELETE' ? {} : { body: JSON.stringify({ name, student_ids: [...picked] }) }),
    }).catch(() => null);
    if (!res?.ok) return setState('failed');
    const { id } = (await res.json()) as { id?: string };
    onClose();
    router.push(id ? `/educator?class=${id}` : '/educator');
    router.refresh();
  };

  return (
    <form
      className="mt-8 max-w-2xl rounded-lg bg-card p-5"
      onSubmit={(e) => {
        e.preventDefault();
        void call(current ? 'PUT' : 'POST');
      }}
    >
      <label htmlFor="class-name" className="font-bold">
        {he ? 'שם הכיתה' : 'Class name'}
      </label>
      <input
        id="class-name"
        ref={nameField}
        dir="auto"
        maxLength={80}
        value={name}
        onChange={(e) => setName(e.target.value)}
        className="mt-1 block min-h-11 w-full rounded-md border border-border-bright bg-card px-3"
      />
      <fieldset className="mt-4">
        <legend className="font-bold">{he ? 'מי בכיתה' : 'Who is in it'}</legend>
        <div className="mt-1 grid gap-x-6 sm:grid-cols-2">
          {everyone.map((s) => (
            <label key={s.id} className="flex min-h-11 items-center gap-3">
              <input
                type="checkbox"
                className="h-5 w-5 accent-[hsl(var(--primary))]"
                checked={picked.has(s.id)}
                onChange={(e) => {
                  const next = new Set(picked);
                  if (e.target.checked) next.add(s.id);
                  else next.delete(s.id);
                  setPicked(next);
                }}
              />
              <bdi>{s.name}</bdi>
            </label>
          ))}
        </div>
      </fieldset>
      {state === 'failed' ? (
        <p role="alert" className="mt-3 font-semibold text-destructive">
          {he ? 'השמירה לא הצליחה. אפשר לנסות שוב.' : 'That was not saved. Please try again.'}
        </p>
      ) : null}
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2">
        <button
          type="submit"
          disabled={state === 'busy' || !name.trim()}
          className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground disabled:opacity-60"
        >
          {he ? 'לשמור' : 'Save'}
        </button>
        <button type="button" className="text-link min-h-11" onClick={onClose}>
          {he ? 'לבטל' : 'Cancel'}
        </button>
        {current ? (
          <button
            type="button"
            disabled={state === 'busy'}
            className="min-h-11 font-bold text-destructive underline underline-offset-4 sm:ms-auto"
            onClick={() => (state === 'confirm' ? void call('DELETE') : setState('confirm'))}
          >
            {state === 'confirm'
              ? he
                ? 'כן, למחוק. התלמידים יישארו מחוברים'
                : 'Yes, delete it. The students stay connected'
              : he
                ? 'למחוק את הכיתה'
                : 'Delete the class'}
          </button>
        ) : null}
      </div>
    </form>
  );
}
