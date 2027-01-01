'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { DueField } from '@/components/due-field';
import { MarkdownMath } from '@/components/markdown-math';
import { Pick } from '@/components/teacher-task-form';
import { AskFields } from '@/components/teacher-test-ask';
import { TestOptions, TestQuestionText } from '@/components/test-question';
import {
  askGroups,
  checkGroups,
  KIND_DEFAULTS,
  isUntouched,
  MAX_QUESTIONS,
  missingSlots,
  partLabel,
  placeQuestions,
  questionProblem,
  scalePoints,
  slotsOf,
  testPoints,
  type QuestionAsk,
  type TestQuestion,
} from '@/lib/teacher-test';
import { FIRST_TRY, nextTry, type Answer, type Tries } from '@/lib/teacher-test-tries';
import type { TopicChoice } from '@/lib/teacher-test-students';
import type { Sheets, TeacherTest } from '@/lib/teacher-tests';
import { useI18n } from '@/providers/i18n-provider';

const field = 'mt-1 block min-h-11 w-full rounded-md border border-border-bright bg-card px-3 py-2';
const SAVE_AFTER_MS = 1500;
/** The free AI plan counts by the minute, so a second try right away would fail too. */
const RETRY_MS = 25_000;

/**
 * Drafts as this tab left them, by test. The browser's Back button shows the page
 * with the data it was first opened with: without this, an old draft would be
 * written over the newer one. Data that is different comes from the server and wins.
 */
const leftDrafts = new Map<
  string,
  {
    /** Everything a visit started from: each stays in the browser's history. */
    seen: Set<string>;
    stored: string;
    head: { title: string; note: string; minutes: number; due_at: string | null };
    sheets: Sheets;
  }
>();

export function TeacherTestDraft({
  test,
  topics,
  fill,
}: {
  test: TeacherTest;
  /** Of the course, for questions added here. Empty for the teacher's own material. */
  topics: TopicChoice[];
  fill: boolean;
}) {
  const he = useI18n().locale === 'he';
  const router = useRouter();
  const { setup } = test;
  const api = `/api/educator/tests/${test.id}`;
  const [start] = useState(() => {
    const given = {
      head: {
        title: test.title,
        note: test.note ?? '',
        minutes: test.minutes,
        due_at: test.dueAt,
      },
      sheets: {
        shared: test.shared,
        own: setup.perStudent
          ? Object.fromEntries(test.students.map((s) => [s.studentId, s.questions]))
          : {},
      } as Sheets,
    };
    const from = JSON.stringify({ ...given.head, ...given.sheets });
    const left = leftDrafts.get(test.id);
    return left?.seen.has(from)
      ? { ...left, again: true }
      : { ...given, seen: new Set(left?.seen).add(from), stored: from, again: false };
  });
  const [head, setHead] = useState(start.head);
  const [sheets, setSheets] = useState(start.sheets);
  const [student, setStudent] = useState(setup.perStudent ? test.students[0]!.studentId : null);
  /** The question being swapped, or 'new'. */
  const [writing, setWriting] = useState<string | null>(null);
  const [checking, setChecking] = useState<string[]>([]);
  const [adding, setAdding] = useState<Omit<QuestionAsk, 'slot'> | null>(null);
  const [failed, setFailed] = useState(false);
  /** Not confirmed, so another one is being written. */
  const [rewriting, setRewriting] = useState<string | null>(null);
  const [editing, setEditing] = useState<string | null>(null);
  const open = useRef(editing);
  open.current = editing;
  const [saved, setSaved] = useState<'yes' | 'waiting' | 'failed'>('yes');
  const [sending, setSending] = useState<'no' | 'busy' | 'failed'>('no');
  const [removing, setRemoving] = useState<'no' | 'confirm' | 'failed'>('no');

  const questions = student ? (sheets.own[student] ?? []) : sheets.shared;
  const change = useCallback(
    (of: string | null, next: (qs: TestQuestion[]) => TestQuestion[]) =>
      setSheets((s) =>
        of
          ? { ...s, own: { ...s.own, [of]: next(s.own[of] ?? []) } }
          : { ...s, shared: next(s.shared) },
      ),
    [],
  );

  // Saves one after the other, so an older draft never lands on a newer one.
  const content = JSON.stringify({ ...head, ...sheets });
  const latest = useRef(content);
  const stored = useRef(start.stored);
  const queue = useRef<Promise<boolean>>(Promise.resolve(true));
  latest.current = content;
  const save = useCallback(() => {
    queue.current = queue.current.then(async () => {
      const body = latest.current;
      if (body === stored.current) return true;
      const res = await fetch(api, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body,
      }).catch(() => null);
      if (res?.ok) {
        stored.current = body;
        const left = leftDrafts.get(test.id);
        if (left) left.stored = body;
      }
      setSaved(!res?.ok ? 'failed' : latest.current === body ? 'yes' : 'waiting');
      return Boolean(res?.ok);
    });
    return queue.current;
  }, [api, test.id]);
  useEffect(() => {
    leftDrafts.set(test.id, { seen: start.seen, stored: stored.current, head, sheets });
  }, [test.id, start, head, sheets]);
  useEffect(() => {
    if (content === stored.current) return;
    setSaved('waiting');
    const timer = setTimeout(() => void save(), SAVE_AFTER_MS);
    return () => clearTimeout(timer);
  }, [content, save]);

  const post = async (body: object) => {
    const res = await fetch(api, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    }).catch(() => null);
    return res?.ok
      ? ((await res.json().catch(() => null)) as Record<string, unknown> | null)
      : null;
  };

  const now = useRef(sheets);
  now.current = sheets;
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  const listOf = (of: string | null) => (of ? (now.current.own[of] ?? []) : now.current.shared);

  /** The free AI has a limit a minute, so what it could not do now is asked for again. */
  const patiently = async <T,>(ask: () => Promise<T | null>, most = 3): Promise<T | null> => {
    for (let tries = 1; alive.current; tries += 1) {
      const got = await ask();
      if (got || tries === most) return got;
      await new Promise((done) => setTimeout(done, RETRY_MS));
    }
    return null;
  };
  /** One with parts takes a few requests: written, gone over, and put into Hebrew. */
  const write = async (body: object): Promise<TestQuestion[] | null> => {
    for (let next: Tries | null = FIRST_TRY; next; ) {
      await new Promise((done) => setTimeout(done, next!.waitMs));
      if (!alive.current) return null;
      const { draft, edited } = next;
      const got = (await post({ action: 'questions', ...body, draft, edited })) as Answer | null;
      if (got && got.questions.length > 0) return got.questions;
      next = nextTry(next, got);
    }
    return null;
  };
  /** Solves them again without the solution. Gives back those that came out differently. */
  const verify = async (of: string | null, made: TestQuestion[]) => {
    const written = made.filter((q) => q.source === 'ai');
    if (written.length === 0) return [];
    setChecking((ids) => [...ids, ...written.map((q) => q.id)]);
    const wrong: TestQuestion[] = [];
    for (const group of checkGroups(written)) {
      const checked = await patiently(async () => {
        const r = await post({ action: 'verify', questions: group });
        const got = (r?.checked ?? []) as Array<boolean | null>;
        const solved = (r?.solved ?? []) as Array<Pick<
          TestQuestion,
          'solution' | 'rubric' | 'other'
        > | null>;
        // A solution without a comparison is for the teacher to check, and not worth another solve.
        return got.some((x) => x !== null) || solved.some(Boolean) ? { got, solved } : null;
        // The writing may have used up this minute.
      }, 4);
      if (!checked) {
        // The rest would only wait too, and meanwhile the teacher cannot approve by hand.
        setChecking((ids) => ids.filter((id) => !written.some((q) => q.id === id)));
        break;
      }
      const result = new Map(
        group.map((q, i) => [q, { checked: checked.got[i] ?? null, ...checked.solved[i] }]),
      );
      change(of, (qs) =>
        // An edited question is not the one that was checked.
        qs.map((x) => (result.has(x) ? { ...x, ...result.get(x)! } : x)),
      );
      setChecking((ids) => ids.filter((id) => !group.some((q) => q.id === id)));
      wrong.push(...group.filter((q) => result.get(q)?.checked === false));
    }
    return wrong;
  };
  // A check that was cut short, by a reload for example, starts again once.
  const rechecked = useRef(false);
  useEffect(() => {
    if (rechecked.current) return;
    rechecked.current = true;
    void (async () => {
      const lists = setup.perStudent
        ? Object.entries(sheets.own)
        : [[null, sheets.shared] as const];
      for (const [of, qs] of lists) {
        const waiting = qs.filter((q) => q.source === 'ai' && q.checked === null && !q.approved);
        await verify(of, waiting);
      }
    })();
    // Runs once, on what the draft held when it was opened.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const away = useRef<Array<{ id: string; stem: string }>>([]);
  /**
   * Brings questions for `asks`, or one in the place of `instead`. A solution that
   * a second solve does not confirm is written once more; the next one is left for
   * the teacher to judge. False when nothing came.
   */
  const bring = async (
    of: string | null,
    asks: QuestionAsk[],
    instead?: TestQuestion,
    again = true,
  ): Promise<boolean> => {
    if (instead) away.current.push({ id: instead.id, stem: instead.stem.slice(0, 300) });
    const known = [
      ...away.current,
      ...listOf(of).map((q) => ({ id: q.id, stem: q.stem.slice(0, 300) })),
    ].slice(-80);
    const made = await write({ student_id: of, asks, known });
    if (!made) return false;
    const stays = (x: TestQuestion | undefined) =>
      !instead || !isUntouched(x, instead) || open.current === instead.id;
    if (instead && stays(listOf(of).find((x) => x.id === instead.id))) return true;
    change(of, (qs) =>
      instead
        ? qs.map((x) => (stays(x) ? x : made[0]!))
        : // The teacher may have added some meanwhile.
          placeQuestions(qs, made.slice(0, Math.max(0, MAX_QUESTIONS - qs.length))),
    );
    const wrong = await verify(of, made);
    for (const q of again && alive.current ? wrong : []) {
      const still = listOf(of).find((x) => x.id === q.id);
      // The teacher may have edited, approved or deleted it by now.
      if (still?.source !== 'ai' || still.approved || !q.ask || open.current === q.id) continue;
      setRewriting(q.id);
      await bring(of, [q.ask], still, false);
      setRewriting(null);
    }
    return true;
  };
  const bringOne = async (ask: QuestionAsk, instead?: TestQuestion) => {
    setFailed(false);
    setWriting(instead?.id ?? 'new');
    const ok = await bring(student, [ask], instead);
    setFailed(!ok);
    setWriting(null);
    return ok;
  };
  /** Everything that was asked for and is not there yet. */
  const complete = async (of: string | null) => {
    setFailed(false);
    setWriting('new');
    for (;;) {
      const [next] = askGroups(missingSlots(setup, listOf(of)));
      const full = listOf(of).length + (next?.length ?? 0) > MAX_QUESTIONS;
      if (!next || full || !alive.current) break;
      const before = listOf(of).length;
      if (!(await bring(of, next))) {
        setFailed(true);
        break;
      }
      // The new questions reach `listOf` with the next drawing of the page.
      for (let i = 0; i < 20 && listOf(of).length === before; i += 1) {
        await new Promise((done) => setTimeout(done, 50));
      }
    }
    setWriting(null);
  };

  const filled = useRef(false);
  useEffect(() => {
    if (!fill || start.again || filled.current) return;
    filled.current = true;
    window.history.replaceState(null, '', `/educator/tests/${test.id}`);
    // For many students at once this would use up the day's free AI requests.
    if (!setup.perStudent) void complete(null);
    // Runs once, for a draft that was just made.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  const missing = missingSlots(setup, questions).length;
  const askOf = (q: TestQuestion): QuestionAsk =>
    q.ask ?? {
      kind: 'full',
      topic: q.topic,
      level: 'exam',
      points: Math.max(1, Math.round(testPoints([q]))),
      focus: '',
    };
  const move = (i: number, by: 1 | -1) =>
    change(student, (qs) => {
      const next = [...qs];
      [next[i], next[i + by]] = [next[i + by]!, next[i]!];
      return next;
    });

  const everySheet = setup.perStudent
    ? test.students.map((s) => sheets.own[s.studentId] ?? [])
    : [sheets.shared];
  const unready = everySheet.filter((qs) => qs.length === 0 || qs.some(questionProblem)).length;
  const send = async () => {
    setSending('busy');
    const ok = (await save()) && (await post({ action: 'send' }));
    if (!ok) return setSending('failed');
    router.refresh();
  };
  const print = async () => {
    setSending('busy');
    if (!(await save())) return setSending('failed');
    router.push(`/educator/tests/${test.id}/print`);
  };
  const remove = async () => {
    if (removing !== 'confirm') return setRemoving('confirm');
    const res = await fetch(api, { method: 'DELETE' }).catch(() => null);
    if (!res?.ok) return setRemoving('failed');
    router.push('/educator/tests');
    router.refresh();
  };
  /** For a class that is not on the site. */
  const paper = test.students.length === 0;
  const names = test.students.map((s) => s.name).join(', ');

  return (
    <div className="mx-auto max-w-3xl">
      <Link href="/educator/tests" className="text-link">
        {he ? 'כל המבחנים' : 'All tests'}
      </Link>
      <h1 className="mt-4 text-4xl font-bold">{he ? 'טיוטה של מבחן' : 'Draft of a test'}</h1>
      <p className="mt-2 text-muted-foreground">
        {paper ? (
          he ? (
            'מבחן להדפסה'
          ) : (
            'A test to print'
          )
        ) : (
          <>
            {he ? 'למי: ' : 'For: '}
            <bdi>{names}</bdi>
          </>
        )}
      </p>

      <div className="mt-6 grid gap-4 sm:grid-cols-2">
        <label className="font-bold sm:col-span-2">
          {he ? 'שם המבחן' : 'Name of the test'}
          <input
            dir="auto"
            maxLength={200}
            value={head.title}
            onChange={(e) => setHead({ ...head, title: e.target.value })}
            className={`${field} font-normal`}
          />
        </label>
        <label className="font-bold">
          {he ? 'כמה דקות' : 'Minutes'}
          <input
            type="number"
            min={5}
            max={240}
            value={head.minutes || ''}
            onChange={(e) => setHead({ ...head, minutes: Math.round(Number(e.target.value)) })}
            className={`${field} font-normal`}
          />
        </label>
        <div className={paper ? 'hidden' : undefined}>
          <label htmlFor="due" className="font-bold">
            {he ? 'אפשר להתחיל עד (לא חובה)' : 'Can be started until (optional)'}
          </label>
          <DueField
            id="due"
            value={head.due_at}
            onChange={(due_at) => setHead((h) => ({ ...h, due_at }))}
            className={field}
          />
        </div>
        <label className="font-bold sm:col-span-2">
          {he ? 'כמה מילים לתלמידים (לא חובה)' : 'A few words for the students (optional)'}
          <textarea
            dir="auto"
            rows={2}
            maxLength={2000}
            value={head.note}
            onChange={(e) => setHead({ ...head, note: e.target.value })}
            className={`${field} font-normal`}
          />
        </label>
      </div>

      {setup.perStudent ? (
        <div
          className="mt-8 flex flex-wrap gap-2"
          role="group"
          aria-label={he ? 'תלמיד' : 'Student'}
        >
          {test.students.map((s) => (
            <Pick
              key={s.studentId}
              on={s.studentId === student}
              onClick={() => {
                setStudent(s.studentId);
                setEditing(null);
                setFailed(false);
              }}
            >
              <bdi>{s.name}</bdi>
              {(sheets.own[s.studentId] ?? []).length === 0
                ? he
                  ? ' (עוד אין שאלות)'
                  : ' (no questions yet)'
                : ''}
            </Pick>
          ))}
        </div>
      ) : null}

      <p className="mt-8 text-lg" aria-live="polite">
        {he
          ? `${questions.length === 1 ? 'שאלה אחת' : `${questions.length} שאלות`}, ${testPoints(questions)} נקודות.`
          : `${questions.length} ${questions.length === 1 ? 'question' : 'questions'}, ${testPoints(questions)} points.`}{' '}
        {writing === 'new'
          ? he
            ? 'כותב ובודק שאלות, שאלה עם סעיפים לוקחת כ-4 דקות. כדאי להשאיר את הדף פתוח…'
            : 'Writing and checking questions. One with parts takes about 4 minutes, so keep this page open…'
          : ''}
      </p>

      <ol className="mt-4 space-y-6">
        {questions.map((q, i) => (
          <li key={q.id} className="rounded-lg bg-card p-5">
            {editing === q.id ? (
              <EditQuestion
                q={q}
                he={he}
                lang={setup.lang}
                onChange={(next) =>
                  change(student, (qs) => qs.map((x) => (x.id === q.id ? next : x)))
                }
                onClose={() => setEditing(null)}
              />
            ) : (
              <>
                <TestQuestionText n={i + 1} q={q} he={he} />
                {q.options ? (
                  <TestOptions options={q.options} name={q.id} he={he} correct={q.correct} />
                ) : null}
                <Origin q={q} he={he} checking={checking.includes(q.id)} />
                {q.solution.trim() ? (
                  <details className="mt-3">
                    <summary className="min-h-11 cursor-pointer py-2 font-bold">
                      {he ? 'פתרון וחלוקת הנקודות' : 'Solution and points'}
                    </summary>
                    <div dir="auto">
                      <MarkdownMath>{q.solution}</MarkdownMath>
                      {q.rubric ? <MarkdownMath className="mt-3">{q.rubric}</MarkdownMath> : null}
                    </div>
                  </details>
                ) : null}
                {q.other && q.checked === false ? (
                  <details className="mt-1">
                    <summary className="min-h-11 cursor-pointer py-2 font-bold">
                      {he ? 'התוצאות שהכותב הגיע אליהן' : 'The results the writer reached'}
                    </summary>
                    <div dir="auto">
                      <MarkdownMath>{q.other}</MarkdownMath>
                    </div>
                  </details>
                ) : null}
                {checking.includes(q.id) ? null : <Problem q={q} he={he} />}
                {rewriting === q.id ? (
                  <p role="status" className="mt-2">
                    {he
                      ? 'נכתבת שאלה אחרת במקום זו. אם תערכו או תאשרו אותה עד אז, היא תישאר.'
                      : 'Another question is being written in its place. If you edit or approve this one first, it stays.'}
                  </p>
                ) : null}
                {q.source === 'ai' && q.checked === null && !checking.includes(q.id) ? (
                  <button
                    type="button"
                    className="me-3 mt-2 min-h-11 rounded-md border border-border-bright px-4 font-bold disabled:opacity-60"
                    disabled={writing !== null || checking.length > 0}
                    onClick={() => void verify(student, [q])}
                  >
                    {he ? 'לפתור ולבדוק שוב' : 'Solve and check again'}
                  </button>
                ) : null}
                {questionProblem(q) === 'unchecked' && !checking.includes(q.id) ? (
                  <button
                    type="button"
                    className="mt-2 min-h-11 rounded-md border border-border-bright px-4 font-bold"
                    onClick={() =>
                      change(student, (qs) =>
                        qs.map((x) => (x.id === q.id ? { ...x, approved: true } : x)),
                      )
                    }
                  >
                    {he ? 'בדקתי, הפתרון נכון' : 'I checked it, the solution is right'}
                  </button>
                ) : null}
              </>
            )}
            <div className="mt-3 flex flex-wrap gap-x-5">
              {editing === q.id ? null : (
                <>
                  <button
                    type="button"
                    className="text-link min-h-11"
                    onClick={() => setEditing(q.id)}
                  >
                    {he ? 'לערוך' : 'Edit'}
                  </button>
                  <button
                    type="button"
                    className="text-link min-h-11 disabled:opacity-60"
                    disabled={writing !== null}
                    onClick={() => void bringOne(askOf(q), q)}
                  >
                    {writing === q.id
                      ? he
                        ? 'מחליף ובודק, זה יכול לקחת כמה דקות…'
                        : 'Swapping and checking, this can take a few minutes…'
                      : he
                        ? 'להחליף שאלה'
                        : 'Swap'}
                  </button>
                </>
              )}
              {i > 0 ? (
                <button type="button" className="text-link min-h-11" onClick={() => move(i, -1)}>
                  {he ? 'להעלות' : 'Move up'}
                </button>
              ) : null}
              {i < questions.length - 1 ? (
                <button type="button" className="text-link min-h-11" onClick={() => move(i, 1)}>
                  {he ? 'להוריד' : 'Move down'}
                </button>
              ) : null}
              <button
                type="button"
                className="min-h-11 text-destructive underline underline-offset-4"
                onClick={() => {
                  away.current.push({ id: q.id, stem: q.stem.slice(0, 300) });
                  setEditing(null);
                  change(student, (qs) => qs.filter((x) => x.id !== q.id));
                }}
              >
                {he ? 'למחוק' : 'Delete'}
              </button>
            </div>
          </li>
        ))}
      </ol>

      {failed ? (
        <p role="alert" className="mt-4 font-semibold text-destructive">
          {he
            ? 'לא הצלחנו להביא שאלה חדשה כרגע. אפשר לנסות שוב בעוד דקה, או לכתוב שאלה לבד.'
            : 'We could not get a new question right now. Try again in a minute, or write one yourself.'}
        </p>
      ) : null}
      {missing > 0 && writing === null ? (
        <p className="mt-4">
          {he
            ? `${missing === 1 ? 'חסרה שאלה אחת' : `חסרות ${missing} שאלות`} ממה שביקשת. `
            : `${missing} of the questions you asked for ${missing === 1 ? 'is' : 'are'} missing. `}
          <button
            type="button"
            className="text-link min-h-11"
            onClick={() => void complete(student)}
          >
            {he ? 'להשלים אותן' : 'Bring them'}
          </button>
        </p>
      ) : null}
      {questions.length < MAX_QUESTIONS && !adding ? (
        <button
          type="button"
          className="text-link mt-4 min-h-11"
          onClick={() =>
            setAdding({
              kind: 'short',
              topic: slotsOf(setup)[0]?.topic ?? topics[0]?.id ?? null,
              level: 'exam',
              points: KIND_DEFAULTS.short.points,
              focus: '',
            })
          }
        >
          {he ? 'להוסיף שאלה' : 'Add a question'}
        </button>
      ) : null}
      {adding ? (
        <div className="mt-4 rounded-lg bg-card p-5">
          <AskFields
            he={he}
            value={adding}
            onChange={(patch) => setAdding((a) => (a ? { ...a, ...patch } : a))}
            topics={topics}
            mixed={false}
            withLevel
          />
          <div className="mt-3 flex flex-wrap items-center gap-x-6">
            <button
              type="button"
              disabled={writing !== null || adding.points < 1}
              className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground disabled:opacity-60"
              onClick={() =>
                void bringOne(adding).then((ok) => {
                  if (ok) setAdding(null);
                })
              }
            >
              {he ? 'להביא שאלה כזו' : 'Bring one like this'}
            </button>
            <button
              type="button"
              disabled={adding.points < 1}
              className="text-link min-h-11"
              onClick={() => {
                const q = blankQuestion(adding, setup.lang);
                change(student, (qs) => [...qs, q]);
                setAdding(null);
                setEditing(q.id);
              }}
            >
              {he ? 'לכתוב אותה לבד' : 'Write it yourself'}
            </button>
            <button type="button" className="text-link min-h-11" onClick={() => setAdding(null)}>
              {he ? 'לסגור' : 'Close'}
            </button>
          </div>
        </div>
      ) : null}

      <div className="mt-8 flex flex-wrap items-center gap-x-6 gap-y-3 border-t border-border pt-6">
        <button
          type="button"
          disabled={
            sending === 'busy' ||
            writing !== null ||
            checking.length > 0 ||
            unready > 0 ||
            !head.title.trim()
          }
          onClick={() => void (paper ? print() : send())}
          className="min-h-12 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground disabled:opacity-60"
        >
          {paper
            ? he
              ? 'לדף ההדפסה'
              : 'To the page for printing'
            : he
              ? test.students.length === 1
                ? 'לאשר ולשלוח לתלמיד אחד'
                : `לאשר ולשלוח ל-${test.students.length} תלמידים`
              : `Approve and send to ${test.students.length} ${test.students.length === 1 ? 'student' : 'students'}`}
        </button>
        <span
          role="status"
          className={
            saved === 'failed' ? 'font-semibold text-destructive' : 'text-muted-foreground'
          }
        >
          {saved === 'yes'
            ? he
              ? 'הטיוטה שמורה.'
              : 'The draft is saved.'
            : saved === 'waiting'
              ? he
                ? 'שומר…'
                : 'Saving…'
              : he
                ? 'הטיוטה לא נשמרה. כדאי לבדוק את החיבור ולשנות משהו כדי לנסות שוב.'
                : 'The draft was not saved. Check your connection.'}
        </span>
        {saved === 'failed' ? (
          <button type="button" className="text-link min-h-11" onClick={() => void save()}>
            {he ? 'לשמור שוב' : 'Save again'}
          </button>
        ) : null}
        <button
          type="button"
          className="min-h-11 font-bold text-destructive underline underline-offset-4 sm:ms-auto"
          onClick={() => void remove()}
        >
          {removing === 'confirm'
            ? he
              ? 'כן, למחוק את הטיוטה'
              : 'Yes, delete the draft'
            : he
              ? 'למחוק את הטיוטה'
              : 'Delete the draft'}
        </button>
      </div>
      {unready > 0 ? (
        <p className="mt-3">
          {setup.perStudent
            ? he
              ? `לשליחה חסר משהו אצל ${unready} מהתלמידים: שאלה, נקודות, פתרון או אישור שהפתרון נכון.`
              : `Something is missing for ${unready} of the students: a question, points, a solution or your check of one.`
            : he
              ? `כדי ${paper ? 'להדפיס' : 'לשלוח'} צריך לפחות שאלה אחת, ולכל שאלה נקודות ופתרון שנבדק.`
              : 'To go on, you need at least one question, with points and a checked solution for each.'}
        </p>
      ) : null}
      {sending === 'failed' || removing === 'failed' ? (
        <p role="alert" className="mt-3 font-semibold text-destructive">
          {he ? 'זה לא הצליח. אפשר לנסות שוב.' : 'That did not work. Please try again.'}
        </p>
      ) : null}
    </div>
  );
}

/** A question the teacher writes from nothing. */
function blankQuestion(ask: Omit<QuestionAsk, 'slot'>, lang: 'he' | 'en'): TestQuestion {
  const parts = Array.from(
    { length: ask.kind === 'long' ? 5 : ask.kind === 'full' ? 2 : 1 },
    (_, i) => ({
      label: partLabel(i, lang),
      body: '',
      points: 1,
    }),
  );
  return {
    id: crypto.randomUUID(),
    topic: ask.topic,
    stem: '',
    parts: scalePoints(parts, ask.points),
    solution: '',
    rubric: '',
    source: 'own',
    checked: null,
    ask,
    ...(ask.kind === 'choice' ? { options: ['', '', '', ''], correct: 0 } : {}),
    ...(ask.kind === 'truefalse'
      ? { options: lang === 'he' ? ['נכון', 'לא נכון'] : ['True', 'False'], correct: 0 }
      : {}),
  };
}

function Origin({ q, he, checking }: { q: TestQuestion; he: boolean; checking: boolean }) {
  if (q.source === 'own') return null;
  const text =
    q.source === 'site'
      ? he
        ? 'מהמאגר של האתר.'
        : 'From the site’s own questions.'
      : q.source === 'lesson'
        ? he
          ? 'משאלות השיעורים באתר. ייתכן שתלמידים כבר פגשו אותה שם.'
          : 'From the site’s lessons. Students may have met it there.'
        : checking
          ? he
            ? 'נכתבה עכשיו. פותרים אותה שוב כדי לבדוק את הפתרון…'
            : 'Written now. It is being solved again to check the solution…'
          : q.checked === true
            ? he
              ? 'נכתבה עכשיו. פתרון נוסף הגיע לאותה תוצאה, ועדיין כדאי לעבור עליה.'
              : 'Written now. A second solution reached the same result, but please read it through.'
            : q.approved
              ? he
                ? 'נכתבה עכשיו, ואישרת את הפתרון.'
                : 'Written now, and you confirmed the solution.'
              : q.checked === false
                ? he
                  ? 'נכתבה עכשיו, ופתרון נוסף הגיע לתוצאה אחרת. צריך לבדוק את הפתרון לפני ששולחים.'
                  : 'Written now, and a second solution reached a different result. Check the solution before sending.'
                : he
                  ? 'נכתבה עכשיו, והבדיקה של הפתרון לא הצליחה. צריך לעבור עליו לפני ששולחים.'
                  : 'Written now, and its solution could not be checked. Please go over it before sending.';
  const warn = q.source === 'ai' && !checking && questionProblem(q) === 'unchecked';
  return (
    <p className={`mt-3 text-sm ${warn ? 'font-semibold' : 'text-muted-foreground'}`}>{text}</p>
  );
}

function Problem({ q, he }: { q: TestQuestion; he: boolean }) {
  const problem = questionProblem(q);
  // The line above it says what to do about an unchecked solution.
  if (!problem || problem === 'unchecked') return null;
  const text = {
    options: he
      ? 'צריך לפחות שתי תשובות שונות, ולסמן איזו נכונה.'
      : 'It needs at least two different answers, with the right one marked.',
    text: he ? 'חסר הטקסט של השאלה או של סעיף.' : 'The question or one of its parts has no text.',
    points: he ? 'לכל סעיף צריך נקודות.' : 'Every part needs points.',
    solution: he
      ? 'חסר פתרון. לפיו האתר מציע נקודות כשבודקים.'
      : 'There is no solution. The site needs it to suggest points later.',
  }[problem];
  return <p className="mt-2 font-semibold text-destructive">{text}</p>;
}

function EditQuestion({
  q,
  he,
  lang,
  onChange,
  onClose,
}: {
  q: TestQuestion;
  he: boolean;
  lang: 'he' | 'en';
  onChange: (next: TestQuestion) => void;
  onClose: () => void;
}) {
  // What was checked is no longer what is written here.
  const set = (patch: Partial<TestQuestion>) =>
    onChange({
      ...q,
      ...patch,
      source: 'own',
      checked: null,
      other: undefined,
      approved: undefined,
    });
  const options = q.options;
  const setOption = (i: number, to: string) =>
    set({ options: options!.map((o, n) => (n === i ? to : o)) });
  const area = (
    label: string,
    value: string,
    rows: number,
    max: number,
    write: (v: string) => void,
  ) => (
    <label className="block font-bold">
      {label}
      <textarea
        dir="auto"
        rows={rows}
        maxLength={max}
        value={value}
        onChange={(e) => write(e.target.value)}
        className={`${field} font-normal`}
      />
    </label>
  );
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">
        {he ? 'נוסחאות כותבים בין סימני דולר: ' : 'Write formulas between dollar signs: '}
        <code dir="ltr">$x^2+1$</code>
      </p>
      {area(he ? 'השאלה' : 'The question', q.stem, 3, 6000, (stem) => set({ stem }))}
      {q.parts.map((p, i) => (
        <div key={p.label} className="grid gap-3 sm:grid-cols-[1fr_6rem]">
          {options
            ? null
            : area(
                q.parts.length === 1
                  ? he
                    ? 'סעיף (לא חובה)'
                    : 'Part (optional)'
                  : `${he ? 'סעיף' : 'Part'} ${p.label}`,
                p.body,
                2,
                4000,
                (body) => set({ parts: q.parts.map((x, n) => (n === i ? { ...x, body } : x)) }),
              )}
          <label className="font-bold">
            {he ? 'נקודות' : 'Points'}
            <input
              type="number"
              min={1}
              max={100}
              value={p.points || ''}
              onChange={(e) =>
                set({
                  parts: q.parts.map((x, n) =>
                    n === i
                      ? { ...x, points: Math.min(100, Math.max(0, Number(e.target.value))) }
                      : x,
                  ),
                })
              }
              className={`${field} font-normal`}
            />
          </label>
        </div>
      ))}
      {options ? (
        <fieldset>
          <legend className="font-bold">
            {he ? 'התשובות. מסמנים את הנכונה' : 'The answers. Mark the right one'}
          </legend>
          {options.map((o, i) => (
            <div key={i} className="mt-2 flex items-center gap-3">
              <input
                type="radio"
                name={`right-${q.id}`}
                aria-label={he ? `תשובה ${i + 1} נכונה` : `Answer ${i + 1} is right`}
                checked={q.correct === i}
                onChange={() => set({ correct: i })}
                className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
              />
              <input
                dir="auto"
                maxLength={1000}
                aria-label={he ? `תשובה ${i + 1}` : `Answer ${i + 1}`}
                value={o}
                onChange={(e) => setOption(i, e.target.value)}
                className={field}
              />
            </div>
          ))}
          <div className="flex flex-wrap gap-x-5">
            {options.length < 6 ? (
              <button
                type="button"
                className="text-link min-h-11"
                onClick={() => set({ options: [...options, ''] })}
              >
                {he ? 'להוסיף תשובה' : 'Add an answer'}
              </button>
            ) : null}
            {options.length > 2 ? (
              <button
                type="button"
                className="text-link min-h-11"
                onClick={() =>
                  set({
                    options: options.slice(0, -1),
                    // Taking away the right answer leaves none marked.
                    correct: q.correct === options.length - 1 ? undefined : q.correct,
                  })
                }
              >
                {he ? 'להסיר את התשובה האחרונה' : 'Remove the last answer'}
              </button>
            ) : null}
          </div>
        </fieldset>
      ) : (
        <div className="flex flex-wrap gap-x-5">
          {q.parts.length < 6 ? (
            <button
              type="button"
              className="text-link min-h-11"
              onClick={() =>
                set({
                  parts: [
                    ...q.parts,
                    { label: partLabel(q.parts.length, lang), body: '', points: 5 },
                  ],
                })
              }
            >
              {he ? 'להוסיף סעיף' : 'Add a part'}
            </button>
          ) : null}
          {q.parts.length > 1 ? (
            <button
              type="button"
              className="text-link min-h-11"
              onClick={() => set({ parts: q.parts.slice(0, -1) })}
            >
              {he ? 'להסיר את הסעיף האחרון' : 'Remove the last part'}
            </button>
          ) : null}
        </div>
      )}
      {area(
        options
          ? he
            ? 'הסבר לתשובה (לא חובה)'
            : 'Why it is right (optional)'
          : he
            ? 'הפתרון'
            : 'The solution',
        q.solution,
        5,
        12_000,
        (solution) => set({ solution }),
      )}
      {options
        ? null
        : area(
            he ? 'על מה נותנים נקודות (לא חובה)' : 'What earns points (optional)',
            q.rubric,
            3,
            6000,
            (rubric) => set({ rubric }),
          )}
      <button
        type="button"
        onClick={onClose}
        className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground"
      >
        {he ? 'סיימתי לערוך' : 'Done editing'}
      </button>
    </div>
  );
}
