'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { cn } from '@asf/ui';
import { DueField } from '@/components/due-field';
import { Pick } from '@/components/teacher-task-form';
import { readFileText } from '@/lib/read-file-text';
import type { TestLevel } from '@/lib/teacher-test';
import type { TopicChoice } from '@/lib/teacher-test-students';
import type { TeacherClass } from '@/lib/teacher-tools';
import { useI18n } from '@/providers/i18n-provider';

const field = 'mt-2 block min-h-12 w-full rounded-md border border-border-bright bg-card px-4 py-2';
const MATERIAL_MAX = 20_000;
const MATERIAL_MIN = 40;

const GROUPS: Record<string, { he: string; en: string }> = {
  '3pt': { he: '3 יחידות', en: '3 units' },
  '4pt': { he: '4 יחידות', en: '4 units' },
  '5pt': { he: '5 יחידות', en: '5 units' },
  hs_physics: { he: 'בגרות בפיזיקה', en: 'Physics Bagrut' },
};

export function TeacherTestForm({
  students,
  classes,
  topics,
  start,
}: {
  students: Array<{ id: string; name: string; group: string | null }>;
  classes: TeacherClass[];
  topics: TopicChoice[];
  start: { students: string[]; concept: string };
}) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const [who, setWho] = useState(new Set(start.students));
  const [perStudent, setPerStudent] = useState(false);
  const [source, setSource] = useState<'site' | 'own'>('site');
  const [picked, setPicked] = useState(new Set(start.concept ? [start.concept] : []));
  const [material, setMaterial] = useState('');
  const [file, setFile] = useState<'idle' | 'reading' | 'unreadable' | 'cut' | 'read'>('idle');
  const [minutes, setMinutes] = useState(45);
  const [level, setLevel] = useState<TestLevel>('exam');
  const [groupPick, setGroup] = useState<string | null>(null);
  const [due, setDue] = useState<string | null>(null);
  const [id] = useState(() => crypto.randomUUID());
  const [state, setState] = useState<'idle' | 'busy' | 'failed'>('idle');

  const same = (ids: string[]) => ids.length === who.size && ids.every((s) => who.has(s));
  const fitting = topics.filter((t) => who.size === 0 || t.students.some((s) => who.has(s)));
  const chosen = fitting.filter((t) => picked.has(t.id));
  const outside = [...who].filter((s) => chosen.some((t) => !t.students.includes(s))).length;
  // The level most of the chosen students study at, unless the teacher picks another.
  const counts = new Map<string, number>();
  for (const s of students) {
    if (who.has(s.id) && s.group) counts.set(s.group, (counts.get(s.group) ?? 0) + 1);
  }
  const groups = [...counts].sort((a, b) => b[1] - a[1]).map(([g]) => g);
  const group = groupPick && counts.has(groupPick) ? groupPick : (groups[0] ?? null);
  const versions = perStudent && source === 'site' && who.size > 1;
  const ready =
    who.size > 0 &&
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
        student_ids: [...who],
        per_student: versions,
        topics: source === 'site' ? chosen.map((t) => t.id) : [],
        material: source === 'own' ? material : '',
        level,
        group,
        lang: he ? 'he' : 'en',
        minutes,
        due_at: due,
      }),
    }).catch(() => null);
    if (!res?.ok) return setState('failed');
    router.push(`/educator/tests/${id}?new=1`);
  };

  if (students.length === 0) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="text-4xl font-bold">{he ? 'מבחן חדש' : 'New test'}</h1>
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
        void create();
      }}
    >
      <fieldset disabled={state === 'busy'} className="space-y-8">
        <h1 className="text-4xl font-bold">{he ? 'מבחן חדש' : 'New test'}</h1>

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
          <Checks items={students} picked={who} onChange={setWho} />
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
              {fitting.length === 0 ? (
                <p className="mt-3">
                  {he
                    ? 'למי שנבחר עוד אין יעד באתר, ולכן אין נושאים. אפשר לכתוב מבחן מחומר שלך.'
                    : 'Those chosen have no goal on the site yet, so there are no topics. You can use your own material.'}
                </p>
              ) : (
                <Checks
                  items={fitting.map((t) => ({ id: t.id, name: t.name[he ? 'he' : 'en'] }))}
                  picked={picked}
                  onChange={setPicked}
                />
              )}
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
                  ? 'השאלות והרמה נבחרות לפי התשובות של כל תלמיד באתר.'
                  : 'Questions and difficulty follow each student’s answers on the site.'}
              </p>
            ) : null}
          </fieldset>
        ) : null}

        <fieldset>
          <legend className="text-lg font-bold">{he ? 'אורך ורמה' : 'Length and level'}</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {(
              [
                [20, he ? '20 דקות' : '20 minutes'],
                [45, he ? '45 דקות' : '45 minutes'],
                [90, he ? '90 דקות' : '90 minutes'],
              ] as const
            ).map(([n, label]) => (
              <Pick key={n} on={minutes === n} onClick={() => setMinutes(n)}>
                {label}
              </Pick>
            ))}
          </div>
          {versions ? null : (
            <div className="mt-2 flex flex-wrap gap-2">
              {(
                [
                  ['easy', he ? 'קל' : 'Easy'],
                  ['exam', he ? 'כמו בבחינה' : 'Like the exam'],
                  ['hard', he ? 'מאתגר' : 'Challenging'],
                ] as const
              ).map(([value, label]) => (
                <Pick key={value} on={level === value} onClick={() => setLevel(value)}>
                  {label}
                </Pick>
              ))}
            </div>
          )}
          {groups.length > 1 && !versions ? (
            <div className="mt-2">
              <p>
                {he
                  ? 'התלמידים לומדים ברמות שונות. לפי איזו?'
                  : 'These students study at different levels. Which one?'}
              </p>
              <div className="mt-1 flex flex-wrap gap-2">
                {groups.map((g) => (
                  <Pick key={g} on={group === g} onClick={() => setGroup(g)}>
                    {GROUPS[g]?.[he ? 'he' : 'en'] ?? (he ? 'אוניברסיטה' : 'University')}
                  </Pick>
                ))}
              </div>
            </div>
          ) : null}
        </fieldset>

        <div>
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
            {he
              ? 'התלמידים לא רואים כלום לפני שעוברים על הטיוטה ושולחים.'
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
