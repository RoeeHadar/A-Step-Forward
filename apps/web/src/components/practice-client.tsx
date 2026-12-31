'use client';

/** Practice: the chosen session, its questions, and how it went (ADR-0013 v3). */
import { useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { AgentSidePanel } from '@/components/agent-side-panel';
import { PracticeHome, type PracticeHomeData } from '@/components/practice-home';
import {
  PracticeFeedbackView,
  PracticeQuestion,
  type Answer,
  type Busy,
  type PracticeFeedback,
} from '@/components/practice-question';
import { useLanguagePreference } from '@/hooks/use-language-preference';
import type { PracticeChatContext, PracticeSessionPublic } from '@/lib/practice-arena';
import {
  nextStep,
  plannedCount,
  sessionDone,
  STEP_NAMES,
  type Bilingual,
  type LoggedAnswer,
  type PracticeOffer,
  type PracticeStep,
} from '@/lib/practice-plan';
import { cn } from '@/lib/utils';

/** One finished question, for the row of marks and the summary. */
interface Mark {
  name: Bilingual | null;
  result: 'right' | 'wrong' | 'unchecked' | 'not_learned';
  step?: PracticeStep;
}

interface Reply {
  session?: PracticeSessionPublic;
  feedback?: PracticeFeedback;
  ended?: boolean;
  error?: string;
}

/** Waits longer than the server may take, so a slow check is not cut off. */
async function post<T>(path: string, body: object, ms = 75_000): Promise<{ ok: boolean; data: T }> {
  const res = await fetch(`/api/practice/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  });
  return { ok: res.ok, data: (await res.json().catch(() => ({}))) as T };
}

const markOf = (f: PracticeFeedback): Mark['result'] =>
  f.correct
    ? 'right'
    : f.not_learned
      ? 'not_learned'
      : f.grading_unavailable
        ? 'unchecked'
        : 'wrong';

export function PracticeClient({ home }: { home: PracticeHomeData }) {
  const router = useRouter();
  const [lang] = useLanguagePreference();
  const he = lang === 'he';
  const [session, setSession] = useState<PracticeSessionPublic | null>(null);
  const [feedback, setFeedback] = useState<PracticeFeedback | null>(null);
  const [marks, setMarks] = useState<Mark[]>([]);
  const [done, setDone] = useState(false);
  const [starting, setStarting] = useState(false);
  const [busy, setBusy] = useState<Busy>(null);
  const [error, setError] = useState<string | null>(null);
  const top = useRef<HTMLDivElement>(null);

  const item = session?.item ?? null;
  const check = session?.queue_mode === 'check';
  const view = done ? 'done' : (item?.id ?? 'home') + (feedback ? '-feedback' : '');
  const firstView = useRef(view);
  useEffect(() => {
    if (view === firstView.current) return;
    firstView.current = '';
    window.scrollTo({ top: 0 });
    top.current?.focus({ preventScroll: true });
  }, [view]);

  const failed = (code?: string) =>
    setError(
      code === 'no_questions'
        ? he
          ? 'אין כרגע שאלות מתאימות לנושא הזה. אפשר לבחור משהו אחר.'
          : 'There are no fitting questions on this topic right now. Try something else.'
        : code === 'unknown_task'
          ? he
            ? 'המשימה הזו כבר לא פתוחה. אפשר לחזור לשבוע שלי ולראות מה יש עכשיו.'
            : 'This task is no longer open. Go back to your week to see what is there now.'
        : code === 'session_conflict' || code === 'item_mismatch' || code === 'session_not_found'
          ? he
            ? 'התרגול הזה פתוח כנראה גם בחלון אחר. אפשר לרענן את הדף ולהתחיל מחדש.'
            : 'This practice seems to be open in another window. Refresh the page to start again.'
          : he
            ? 'משהו השתבש, ושום תשובה לא נמחקה. אפשר לנסות שוב.'
            : 'Something went wrong, and no answer was lost. Please try again.',
    );

  const start = async (offer: PracticeOffer | null) => {
    if (starting) return;
    setStarting(true);
    setError(null);
    try {
      const { ok, data } = await post<PracticeSessionPublic & { error?: string }>(
        'start',
        offer
          ? {
              concept_id: offer.conceptId,
              items: offer.items,
              task_id: offer.taskId,
            }
          : {},
      );
      if (!ok || !data.item) return failed(data.error);
      setSession(data);
      setMarks([]);
      setFeedback(null);
      setDone(false);
    } catch {
      failed();
    } finally {
      setStarting(false);
    }
  };

  const hint = async () => {
    if (!session || busy) return;
    setBusy('hint');
    setError(null);
    try {
      const { ok, data } = await post<Reply>('hint', {
        session_id: session.session_id,
      });
      if (ok && data.session) setSession(data.session);
      else failed(data.error);
    } catch {
      failed();
    } finally {
      setBusy(null);
    }
  };

  const submit = async (kind: 'submit' | 'solution' | 'not_learned', answer: Answer | '') => {
    if (!session || !item || busy) return;
    setBusy(kind);
    setError(null);
    const body = {
      session_id: session.session_id,
      item_id: item.id,
      answer,
      give_up: kind === 'solution',
      not_learned: kind === 'not_learned',
    };
    try {
      // If the line dropped after the server checked it, asking again returns the same result.
      const { ok, data } = await post<Reply>('submit', body).catch(() =>
        post<Reply>('submit', body, 20_000),
      );
      if (!ok || !data.feedback || !data.session) return failed(data.error);
      const result = { ...data.feedback, not_learned: kind === 'not_learned' };
      setSession(data.session);
      setFeedback(result);
      setMarks((m) => [
        ...m,
        { name: item.concept_name, result: markOf(result), step: item.step ?? undefined },
      ]);
    } catch {
      failed();
    } finally {
      setBusy(null);
    }
  };

  const next = async (stop = false) => {
    if (!session || busy) return;
    setBusy(stop ? 'finish' : 'next');
    setError(null);
    try {
      const { ok, data } = await post<Reply>(stop ? 'finish' : 'next', {
        session_id: session.session_id,
      });
      if (!ok || !data.session) return failed(data.error);
      setSession(data.session);
      setFeedback(null);
      if (stop || data.ended || !data.session.item) setDone(true);
    } catch {
      failed();
    } finally {
      setBusy(null);
    }
  };

  const backHome = () => {
    setSession(null);
    setFeedback(null);
    setDone(false);
    setError(null);
    router.refresh();
  };

  const chat = useMemo((): PracticeChatContext | null => {
    if (!session || !item || done || check) return null;
    return {
      session_id: session.session_id,
      item_id: item.id,
      concept_id: item.concept_id,
      kind: item.kind,
      difficulty: item.difficulty,
      hint_step: item.hint_step,
      stem_en: item.stem_en,
      stem_he: item.stem_he,
      item_graded: feedback != null,
    };
  }, [session, item, done, check, feedback]);

  if (!session) {
    return (
      <PracticeHome
        data={home}
        he={he}
        busy={starting}
        error={error}
        onStart={(o) => void start(o)}
      />
    );
  }

  if (done) {
    return (
      <div ref={top} tabIndex={-1} className="outline-none">
        <Summary marks={marks} check={check} he={he} onHome={backHome} />
      </div>
    );
  }
  if (!item) return null;

  const answered = plannedCount(marks);
  const repair = item.step === 'repair';
  const number = answered + (feedback || repair ? 0 : 1);
  const last = sessionDone(session.goal_items, marks);
  const log: LoggedAnswer[] = marks.map((m) => ({
    concept_id: item.concept_id,
    correct: m.result === 'right',
    ungraded: m.result === 'unchecked' || m.result === 'not_learned',
    step: m.step,
  }));
  const where = item.concept_name ? (he ? item.concept_name.he : item.concept_name.en) : null;
  const step =
    item.step && !check ? (he ? STEP_NAMES[item.step].he : STEP_NAMES[item.step].en) : null;

  return (
    <div ref={top} tabIndex={-1} className="mx-auto max-w-3xl outline-none">
      <header className="mb-5">
        <h1 className="sr-only">{he ? 'תרגול' : 'Practice'}</h1>
        <div className="flex items-center gap-1.5" aria-hidden>
          {Array.from({ length: session.goal_items }, (_, i) => (
            <span
              key={i}
              className={cn(
                'h-2 flex-1 rounded-full',
                i < answered ? 'bg-primary' : i === answered ? 'bg-mark' : 'bg-primary/20',
              )}
            />
          ))}
        </div>
        <div className="mt-2 flex flex-wrap items-center justify-between gap-x-4">
          <p className="text-muted-foreground">
            {he
              ? `שאלה ${number} מתוך ${session.goal_items}`
              : `Question ${number} of ${session.goal_items}`}
            {where ? (
              <>
                {', '}
                <bdi>{where}</bdi>
              </>
            ) : null}
            {step ? ` (${step})` : null}
          </p>
          {last ? null : (
            <button
              type="button"
              className="text-link min-h-11"
              disabled={busy !== null}
              onClick={() => (marks.length > 0 ? void next(true) : backHome())}
            >
              {he ? 'לעצור כאן' : 'Stop here'}
            </button>
          )}
        </div>
      </header>

      {error ? (
        <p
          role="alert"
          className="mb-4 rounded-md bg-card px-4 py-3 font-semibold text-destructive"
        >
          {error}
        </p>
      ) : null}

      {feedback ? (
        <PracticeFeedbackView
          item={item}
          feedback={feedback}
          he={he}
          willRepair={!last && !check && nextStep(session.goal_items, log) === 'repair'}
          last={last}
          busy={busy}
          onNext={() => void next()}
        />
      ) : (
        <PracticeQuestion
          key={item.id}
          item={item}
          he={he}
          check={check}
          busy={busy}
          onHint={() => void hint()}
          onAnswer={(a) => void submit('submit', a)}
          onSolution={() => void submit('solution', '')}
          onNotLearned={() => void submit('not_learned', '')}
        />
      )}

      {chat ? (
        <AgentSidePanel
          practiceContext={chat}
          defaultAgent="coach"
          fabLabel={{ he: 'לשאול את המאמן', en: 'Ask the coach' }}
        />
      ) : null}
    </div>
  );
}

function Summary({
  marks,
  check,
  he,
  onHome,
}: {
  marks: Mark[];
  check: boolean;
  he: boolean;
  onHome: () => void;
}) {
  const checked = marks.filter((m) => m.result === 'right' || m.result === 'wrong');
  const right = checked.filter((m) => m.result === 'right').length;
  const unchecked = marks.filter((m) => m.result === 'unchecked').length;
  const words: Record<Mark['result'], Bilingual> = {
    right: { he: 'נכון', en: 'Right' },
    wrong: { he: 'עוד לא', en: 'Not yet' },
    unchecked: { he: 'לא נבדק', en: 'Not checked' },
    not_learned: { he: 'עוד לא נלמד', en: 'Not learned yet' },
  };
  return (
    <div>
      <header className="band full-bleed -mt-8 lg:-mt-12">
        <div className="py-10 md:py-14">
          <h1 className="text-4xl font-bold leading-tight md:text-5xl">
            {check
              ? he
                ? 'עכשיו יש ממה להתחיל'
                : 'Now there is something to start from'
              : he
                ? `${right} תשובות נכונות מתוך ${checked.length}`
                : `${right} right out of ${checked.length}`}
          </h1>
          <p className="mt-3 max-w-[50ch] text-lg">
            {check
              ? he
                ? 'ארבע שאלות הן מעט, אז זו רק נקודת התחלה. היא תתעדכן אחרי כל תרגול.'
                : 'Four questions is not much, so this is only a starting point. It updates after every practice.'
              : unchecked > 0
                ? he
                  ? 'תשובות שלא נבדקו לא נספרות כטעות. התרגול הבא ייבחר לפי מה שראינו כאן.'
                  : 'Answers that were not checked do not count as mistakes. The next practice builds on this one.'
                : he
                  ? 'התרגול הבא ייבחר לפי מה שראינו כאן.'
                  : 'The next practice builds on this one.'}
          </p>
          <button
            type="button"
            onClick={onHome}
            className="mt-6 inline-flex min-h-12 items-center rounded-md bg-mark px-6 text-lg font-bold text-mark-foreground transition-[filter] hover:brightness-105"
          >
            {check
              ? he
                ? 'לתרגול הראשון'
                : 'To your first practice'
              : he
                ? 'מה כדאי עכשיו'
                : 'What’s next'}
          </button>
        </div>
      </header>
      <section className="mt-10 max-w-2xl">
        <h2 className="text-2xl font-bold">{he ? 'השאלות של היום' : 'Today’s questions'}</h2>
        <ol className="rows mt-3">
          {marks.map((m, i) => (
            <li
              key={i}
              className="flex items-baseline justify-between gap-4 border-t border-border py-3 text-lg"
            >
              <span>
                {i + 1}.{' '}
                <bdi>{m.name ? (he ? m.name.he : m.name.en) : he ? 'שאלה' : 'Question'}</bdi>
              </span>
              <span className={m.result === 'right' ? 'font-bold' : 'text-muted-foreground'}>
                {he ? words[m.result].he : words[m.result].en}
              </span>
            </li>
          ))}
        </ol>
        <p className="mt-6">
          <Link href="/app/practice/history" className="text-link">
            {he ? 'התרגולים הקודמים שלך' : 'Your past practice'}
          </Link>
        </p>
      </section>
    </div>
  );
}
