'use client';

import { useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@asf/ui';
import { DueField } from '@/components/due-field';
import { Pick } from '@/components/teacher-task-form';
import { AskFields } from '@/components/teacher-test-ask';
import { readFileText } from '@/lib/read-file-text';
import {
  KIND_DEFAULTS,
  MAX_QUESTIONS,
  slotsOf,
  type QuestionKind,
  type TestLine,
} from '@/lib/teacher-test';
import type { Course } from '@/lib/teacher-test-students';
import type { TeacherClass } from '@/lib/teacher-tools';
import { useI18n } from '@/providers/i18n-provider';

const field = 'mt-2 block min-h-12 w-full rounded-md border border-border-bright bg-card px-4 py-2';
const MATERIAL_MAX = 20_000;
const MATERIAL_MIN = 40;

const COURSES: Record<string, { he: string; en: string }> = {
  '3pt': { he: 'מתמטיקה, 3 יחידות', en: 'Maths, 3 units' },
  '4pt': { he: 'מתמטיקה, 4 יחידות', en: 'Maths, 4 units' },
  '5pt': { he: 'מתמטיקה, 5 יחידות', en: 'Maths, 5 units' },
  hs_physics: { he: 'פיזיקה, בגרות', en: 'Physics, Bagrut' },
  calc1: { he: 'חדו״א 1', en: 'Calculus 1' },
  la: { he: 'אלגברה לינארית', en: 'Linear algebra' },
};

const newLine = (kind: QuestionKind, count: number): TestLine => ({
  kind,
  count,
  topic: null,
  level: 'exam',
  points: KIND_DEFAULTS[kind].points,
  focus: '',
});

export function TeacherTestForm({
  students,
  classes,
  courses,
  start,
}: {
  students: Array<{ id: string; name: string; group: string | null }>;
  classes: TeacherClass[];
  courses: Course[];
  start: { students: string[]; concept: string };
}) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const [who, setWho] = useState(new Set(start.students));
  // A class that is not on the site gets the test on paper.
  const [paper, setPaper] = useState(students.length === 0);
  const [perStudent, setPerStudent] = useState(false);
  const [source, setSource] = useState<'site' | 'own'>('site');
  const [picked, setPicked] = useState(new Set(start.concept ? [start.concept] : []));
  const [material, setMaterial] = useState('');
  const [file, setFile] = useState<'idle' | 'reading' | 'unreadable' | 'cut' | 'read'>('idle');
  const [find, setFind] = useState('');
  // Keys, so that removing a line keeps the others' fields in place.
  const [lines, setLines] = useState([{ key: 0, ...newLine('full', 2) }]);
  const nextKey = useRef(1);
  const [ownMinutes, setOwnMinutes] = useState<number | null>(null);
  const [groupPick, setGroup] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');

  const same = (ids: string[]) => ids.length === who.size && ids.every((s) => who.has(s));
  // The course most of the chosen students take, unless the teacher picks another.
  const counts = new Map<string, number>();
  for (const s of students) {
    if (who.has(s.id) && s.group) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
  }
  const usual = [...counts].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const course =
    courses.find((c) => c.group === groupPick) ??
    courses.find((c) => c.topics.some((t) => t.id === start.concept) && c.group === usual[0]) ??
    courses.find((c) => c.topics.some((t) => t.id === start.concept)) ??
    courses.find((c) => c.group === usual[0]) ??
    courses[0]!;
  const chosen = course.topics.filter((t) => picked.has(t.id));
  const shown = course.topics.filter(
    (t) =>
      picked.has(t.id) ||
      t.name[he ? 'he' : 'en'].toLowerCase().includes(find.trim().toLowerCase()),
  );
  const outside = [...(paper ? [] : who)].filter((s) =>
    chosen.some((t) => !t.students.includes(s)),
  ).length;
  const versions = !paper && perStudent && source === 'site' && who.size > 1;
  const asked = lines.map((l) => ({
    ...l,
    topic: source === 'site' && picked.has(l.topic ?? '') ? l.topic : null,
    also:
      source === 'site' && picked.has(l.topic ?? '') && picked.has(l.also ?? '') ? l.also : null,
  }));
  const plan = slotsOf({ lines: asked, topics: chosen.map((t) => t.id) });
  const covered = new Set(plan.flatMap((a) => [a.topic, a.also]));
  const left = chosen.filter((t) => !covered.has(t.id));
  /** Pairs the site made, not the teacher. */
  const named = asked.flatMap((l) => Array.from({ length: l.count }, () => l.topic !== null));
  const paired = plan.filter((a) => a.also && !named[a.slot!]);
  const count = lines.reduce((n, l) => n + l.count, 0);
  const points = lines.reduce((n, l) => n + l.count * l.points, 0);
  const about = lines.reduce((n, l) => n + l.count * KIND_DEFAULTS[l.kind].minutes, 0);
  const minutes = ownMinutes ?? Math.max(5, Math.min(240, Math.ceil(about / 5) * 5));
  const ready =
    (paper || who.size > 0) &&
    count > 0 &&
    count <= MAX_QUESTIONS &&
    lines.every((l) => l.count > 0 && l.points > 0) &&
    minutes >= 5 &&
    minutes <= 240 &&
    (source === 'site' ? chosen.length > 0 : material.trim().length >= MATERIAL_MIN);

  const attach = async (f: File | undefined) => {
    if (!f) return;
    setFile('reading');
    const text = await readFileText(f).catch(() => null);
    if (!text) return setFile('unreadable');
    const all = material.trim() ? `${material.trim()}\n\n${text}` : text;
    setMaterial(all.slice(0, MATERIAL_MAX));
    setFile(all.length > MATERIAL_MAX ? 'cut' : 'read');
  };

  const create = async () => {
    setState('busy');
    const res = await fetch('/api/educator/tests', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        id,
        student_ids: paper ? [] : [...who],
        per_student: versions,
        topics: source === 'site' ? chosen.map((t) => t.id) : [],
        material: source === 'own' ? material : '',
        group: course.group,
        lines: asked.map((l) => ({ ...l, key: undefined })),
        lang: he ? 'he' : 'en',
        minutes,
        due_at: paper ? null : due,
      }),
    }).catch(() => null);
    if (!res?.ok) return setState('failed');
    router.push(`/educator/tests/${id}?new=1`);
  };

  return (
    <form
      className="mx-auto max-w-3xl"
      onSubmit={(e) => {
        e.preventDefault();
        void create();
      }}
    >
      <fieldset disabled={state === 'busy'} className="space-y-8">
        <h1 className="text-4xl font-bold">{he ? 'מבחן חדש' : 'New test'}</h1>

        <fieldset>
          <legend className="text-lg font-bold">{he ? 'למי' : 'Who'}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {[
              ...(students.length > 0
                ? [
                    {
                      id: 'all',
                      name: he ? 'כל התלמידים' : 'All students',
                      studentIds: students.map((s) => s.id),
                    },
                  ]
                : []),
              ...classes.filter((c) => c.studentIds.length > 0),
            ].map((c) => (
              <Pick
                key={c.id}
                on={!paper && who.size > 0 && same(c.studentIds)}
                onClick={() => {
                  setPaper(false);
                  setWho(new Set(c.studentIds));
                }}
              >
                <bdi>{c.name}</bdi>
              </Pick>
            ))}
            <Pick on={paper} onClick={() => setPaper(true)}>
              {he ? 'מבחן להדפסה' : 'A test to print'}
            </Pick>
          </div>
          {paper ? (
            <p className="mt-2 text-muted-foreground">
              {he
                ? 'לכיתה שלא מחוברת לאתר: מדפיסים את המבחן, ואת הפתרונות בנפרד. '
                : 'For a class that is not on the site: you print the test, and its solutions separately. '}
              {students.length === 0 ? (
                <Link href="/educator#invite" className="text-link">
                  {he
                    ? 'כדי שיפתרו באתר, אפשר להזמין תלמידים'
                    : 'To solve it here, invite students'}
                </Link>
              ) : null}
            </p>
          ) : (
            <Checks items={students} picked={who} onChange={setWho} />
          )}
        </fieldset>

        <fieldset>
          <legend className="text-lg font-bold">{he ? 'קורס' : 'Course'}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {courses.map((c) => (
              <Pick key={c.group} on={c === course} onClick={() => setGroup(c.group)}>
                {COURSES[c.group]?.[he ? 'he' : 'en'] ?? c.group}
              </Pick>
            ))}
          </div>
        </fieldset>

        <fieldset>
          <legend className="text-lg font-bold">{he ? 'על איזה חומר' : 'What it covers'}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            <Pick on={source === 'site'} onClick={() => setSource('site')}>
              {he ? 'נושאים מהאתר' : 'Topics from the site'}
            </Pick>
            <Pick on={source === 'own'} onClick={() => setSource('own')}>
              {he ? 'חומר שלי' : 'My own material'}
            </Pick>
          </div>
          {source === 'site' ? (
            <>
              <label htmlFor="find" className="mt-3 block">
                {he ? 'לחפש נושא' : 'Find a topic'}
              </label>
              <input
                id="find"
                type="search"
                dir="auto"
                value={find}
                onChange={(e) => setFind(e.target.value)}
                // Enter here looks for a topic, it does not make the test.
                onKeyDown={(e) => e.key === 'Enter' && e.preventDefault()}
                className={cn(field, 'max-w-sm')}
              />
              <Checks
                items={shown.map((t) => ({ id: t.id, name: t.name[he ? 'he' : 'en'] }))}
                picked={picked}
                onChange={setPicked}
              />
              {shown.length === 0 ? (
                <p className="mt-2">
                  {he ? 'אין נושא כזה בקורס.' : 'This course has no such topic.'}
                </p>
              ) : null}
              {outside > 0 ? (
                <p className="mt-2" role="note">
                  {he
                    ? `חלק מהנושאים לא נמצאים בחומר של ${outside} מהתלמידים שנבחרו.`
                    : `Some of these topics are not in the material of ${outside} of those chosen.`}
                </p>
              ) : null}
            </>
          ) : (
            <div className="mt-3">
              <label htmlFor="material">
                {he
                  ? 'להדביק כאן סיכום, דף עבודה או שאלות לדוגמה'
                  : 'Paste a summary, a worksheet or sample questions'}
              </label>
              <textarea
                id="material"
                dir="auto"
                rows={8}
                maxLength={MATERIAL_MAX}
                value={material}
                onChange={(e) => setMaterial(e.target.value)}
                className={field}
              />
              <label htmlFor="file" className="mt-3 block">
                {he ? 'או לצרף קובץ PDF או Word' : 'Or attach a PDF or Word file'}
              </label>
              <input
                id="file"
                type="file"
                accept=".pdf,.docx,.txt,.md"
                className="mt-1 block min-h-11 max-w-full"
                onChange={(e) => {
                  void attach(e.target.files?.[0]);
                  e.target.value = '';
                }}
              />
              <p role="status" className="mt-1">
                {file === 'reading'
                  ? he
                    ? 'קורא את הקובץ…'
                    : 'Reading the file…'
                  : file === 'unreadable'
                    ? he
                      ? 'לא נמצא בקובץ טקסט שאפשר לקרוא. כנראה זו סריקה או סוג קובץ אחר. אפשר להדביק את הטקסט.'
                      : 'No readable text was found. It may be a scan or another kind of file. You can paste the text.'
                    : file === 'cut'
                      ? he
                        ? 'הטקסט ארוך, ולכן נכנס רק החלק הראשון שלו. אפשר למחוק מה שלא צריך.'
                        : 'The text is long, so only the first part went in. You can delete what you don’t need.'
                      : file === 'read'
                        ? he
                          ? 'הטקסט נכנס לתיבה. כדאי לבדוק את הנוסחאות, הן לא תמיד עוברות טוב מקובץ.'
                          : 'The text is in the box. Please check the formulas, they do not always survive a file.'
                        : ''}
              </p>
            </div>
          )}
        </fieldset>

        {source === 'site' && who.size > 1 ? (
          <fieldset>
            <legend className="text-lg font-bold">{he ? 'איזה מבחן' : 'Which test'}</legend>
            <div className="mt-2 flex flex-wrap gap-2">
              <Pick on={!perStudent} onClick={() => setPerStudent(false)}>
                {he ? 'אותו מבחן לכולם' : 'The same for everyone'}
              </Pick>
              <Pick on={perStudent} onClick={() => setPerStudent(true)}>
                {he ? 'גרסה לכל תלמיד' : 'A version for each student'}
              </Pick>
            </div>
            {perStudent ? (
              <p className="mt-2 text-muted-foreground">
                {he
                  ? 'אותם סוגים ונושאים לכולם. השאלות עצמן והרמה שלהן נבחרות לפי התשובות של כל תלמיד באתר.'
                  : 'The same types and topics for all. The questions and their difficulty follow each student’s answers on the site.'}
              </p>
            ) : null}
          </fieldset>
        ) : null}

        <fieldset>
          <legend className="text-lg font-bold">{he ? 'אילו שאלות' : 'Which questions'}</legend>
          <ul className="mt-2 space-y-4">
            {lines.map((line, i) => {
              const set = (patch: Partial<TestLine>) =>
                setLines((ls) => ls.map((l) => (l.key === line.key ? { ...l, ...patch } : l)));
              return (
                <li key={line.key} className="rounded-lg bg-card p-4">
                  <AskFields
                    he={he}
                    value={asked[i]!}
                    onChange={set}
                    topics={source === 'site' ? chosen : []}
                    mixed
                    withLevel={!versions}
                  >
                    <label className="font-bold">
                      {he ? 'כמה שאלות' : 'How many'}
                      <input
                        type="number"
                        min={1}
                        max={MAX_QUESTIONS}
                        value={line.count || ''}
                        onChange={(e) =>
                          set({ count: Math.max(0, Math.round(Number(e.target.value))) })
                        }
                        className="mt-1 block min-h-11 w-full rounded-md border border-border-bright bg-card px-3 py-2 font-normal"
                      />
                    </label>
                  </AskFields>
                  {lines.length > 1 ? (
                    <button
                      type="button"
                      className="mt-2 min-h-11 text-destructive underline underline-offset-4"
                      onClick={() => setLines((ls) => ls.filter((l) => l.key !== line.key))}
                    >
                      {he ? 'להסיר' : 'Remove'}
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="text-link mt-2 min-h-11"
            onClick={() =>
              setLines((ls) => {
                const used = new Set(ls.map((l) => l.kind));
                const kind = (['choice', 'short', 'truefalse', 'explain'] as const).find(
                  (k) => !used.has(k),
                );
                return [
                  ...ls,
                  { key: nextKey.current++, ...newLine(kind ?? 'full', kind ? 4 : 1) },
                ];
              })
            }
          >
            {he ? 'להוסיף עוד סוג של שאלות' : 'Add another type of question'}
          </button>
          <p className="mt-2 text-lg font-bold" role="status">
            {he
              ? `${count === 1 ? 'שאלה אחת' : `${count} שאלות`}, ${points} נקודות`
              : `${count} ${count === 1 ? 'question' : 'questions'}, ${points} points`}
          </p>
          {count > MAX_QUESTIONS ? (
            <p role="alert" className="font-semibold text-destructive">
              {he
                ? `במבחן אחד יש מקום ל-${MAX_QUESTIONS} שאלות.`
                : `One test holds up to ${MAX_QUESTIONS} questions.`}
            </p>
          ) : null}
          {left.length > 0 ? (
            <p role="status" className="font-semibold">
              {he
                ? `בלי שאלה נשארו: ${left.map((t) => t.name.he).join(', ')}. אפשר להוסיף שאלה, או נושא נוסף לשאלה עם סעיפים.`
                : `No question covers: ${left.map((t) => t.name.en).join(', ')}. Add a question, or a second topic to one with parts.`}
            </p>
          ) : null}
          {paired.map((a) => (
            <p key={a.slot} role="status">
              {he ? 'שאלה אחת תשלב: ' : 'One question will combine: '}
              {[a.topic, a.also]
                .map((id) => chosen.find((t) => t.id === id)?.name[he ? 'he' : 'en'])
                .join(he ? ' ו' : ' and ')}
            </p>
          ))}
          <p className="mt-1 text-muted-foreground">
            {he
              ? 'שאלות אמריקאיות ונכון או לא נכון נבדקות לבד. לשאר יש הצעה לניקוד, וההחלטה שלך.'
              : 'Multiple choice and true or false are marked automatically. For the rest you get suggested points, and you decide.'}
          </p>
          <label className="mt-4 block font-bold">
            {he ? 'כמה דקות' : 'Minutes'}
            <input
              type="number"
              min={5}
              max={240}
              value={minutes || ''}
              onChange={(e) => setOwnMinutes(Math.round(Number(e.target.value)))}
              className={cn(field, 'max-w-32 font-normal')}
            />
          </label>
          {ownMinutes === null ? (
            <p className="mt-1 text-muted-foreground">
              {he
                ? 'הערכה לפי השאלות. אפשר לשנות.'
                : 'An estimate from the questions. You can change it.'}
            </p>
          ) : null}
        </fieldset>

        <div className={paper ? 'hidden' : undefined}>
          <label htmlFor="due" className="text-lg font-bold">
            {he ? 'אפשר להתחיל עד (לא חובה)' : 'Can be started until (optional)'}
          </label>
          <DueField id="due" value={due} onChange={setDue} className={cn(field, 'max-w-xs')} />
        </div>

        {state === 'failed' ? (
          <p role="alert" className="font-semibold text-destructive">
            {he
              ? 'הטיוטה לא נוצרה, ומה שבחרת עדיין כאן. אפשר לנסות שוב.'
              : 'The draft was not made. Your choices are still here, please try again.'}
          </p>
        ) : null}
        <div>
          <button
            type="submit"
            disabled={!ready}
            className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
          >
            {state === 'busy'
              ? he
                ? 'מכין טיוטה…'
                : 'Preparing a draft…'
              : he
                ? 'להכין טיוטה'
                : 'Prepare a draft'}
          </button>
          <p className="mt-2 text-muted-foreground">
            {paper
              ? he
                ? 'אפשר לעבור על הטיוטה ולשנות בה הכול לפני שמדפיסים.'
                : 'You can read the draft and change anything before printing.'
              : he
                ? 'התלמידים לא רואים כלום לפני שעוברים על הטיוטה ומאשרים.'
                : 'Students see nothing until you have read the draft and sent it.'}
          </p>
        </div>
      </fieldset>
    </form>
  );
}

function Checks({
  items,
  picked,
  onChange,
}: {
  items: Array<{ id: string; name: string }>;
  picked: Set<string>;
  onChange: (next: Set<string>) => void;
}) {
  return (
    <div className="mt-2 grid max-h-72 gap-x-6 overflow-y-auto sm:grid-cols-2">
      {items.map((s) => (
        <label key={s.id} className="flex min-h-11 items-center gap-3">
          <input
            type="checkbox"
            className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
            checked={picked.has(s.id)}
            onChange={(e) => {
              const next = new Set(picked);
              if (e.target.checked) next.add(s.id);
              else next.delete(s.id);
              onChange(next);
            }}
          />
          <bdi>{s.name}</bdi>
        </label>
      ))}
    </div>
  );
}
