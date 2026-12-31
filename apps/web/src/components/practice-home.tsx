'use client';

import { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { Loader2 } from 'lucide-react';
import { AnswerDots } from '@/components/answer-dots';
import { PracticePath } from '@/components/practice-path';
import { STEP_NAMES, stepsFor, type Bilingual, type PracticeOffer } from '@/lib/practice-plan';
import type { StudentPicture } from '@/lib/student-picture';
import { cn } from '@/lib/utils';

export interface TopicRow {
  id: string;
  name: Bilingual;
  recent: boolean[];
  status: Bilingual;
}

export interface PracticeHomeData {
  /** No goal yet: nothing can be chosen for them. */
  hasGoal: boolean;
  /** A new student starts with four short questions instead of a guess. */
  isNew: boolean;
  main: PracticeOffer | null;
  others: PracticeOffer[];
  topics: TopicRow[];
  learns: Pick<StudentPicture['howTheyLearn'], 'style' | 'attentionMinutes' | 'afterHint'>;
}

const button =
  'inline-flex min-h-12 items-center gap-2 rounded-md bg-mark px-6 text-lg font-bold text-mark-foreground transition-[filter] hover:brightness-105 disabled:opacity-70';
const quiet = 'min-h-11 font-bold underline underline-offset-4';

const OTHER_TITLES: Record<PracticeOffer['kind'], Bilingual> = {
  main: { he: '', en: '' },
  short: { he: 'קצר יותר', en: 'Shorter' },
  review: {
    he: 'חזרה על משהו שהלך טוב',
    en: 'Go over something that went well',
  },
  other: { he: 'נושא אחר', en: 'Another topic' },
};

export function PracticeHome({
  data,
  he,
  busy,
  error,
  onStart,
}: {
  data: PracticeHomeData;
  he: boolean;
  busy: boolean;
  error: string | null;
  onStart: (offer: PracticeOffer | null) => void;
}) {
  const [showOthers, setShowOthers] = useState(false);
  const say = (b: Bilingual) => (he ? b.he : b.en);
  const { main, others } = data;
  const amount = (o: PracticeOffer) =>
    he
      ? `${o.items === 1 ? 'שאלה אחת' : `${o.items} שאלות`}, בערך ${o.minutes} דקות.`
      : `${o.items} ${o.items === 1 ? 'question' : 'questions'}, about ${o.minutes} minutes.`;
  const spinner = busy ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null;
  const problem = error ? (
    <p role="alert" className="mt-4 rounded-md bg-card px-4 py-3 font-semibold text-destructive">
      {error}
    </p>
  ) : null;

  if (!data.hasGoal || (!data.isNew && !main)) {
    return (
      <Band>
        <h1 className="text-4xl font-bold leading-tight md:text-5xl">
          {he ? 'קודם כול, לאן מתקדמים?' : 'First, where are you heading?'}
        </h1>
        <p className="mt-3 max-w-[48ch] text-lg">
          {he
            ? 'כדי לבחור תרגול מתאים צריך לדעת מה המטרה ומה כבר נלמד. ההרשמה לוקחת כמה דקות.'
            : 'To choose fitting practice we need your goal and what you have learned. It takes a few minutes.'}
        </p>
        <p className="mt-6">
          <Link href="/onboarding" className={button}>
            {he ? 'לספר על המטרה' : 'Set your goal'}
          </Link>
        </p>
      </Band>
    );
  }

  if (data.isNew && !main) {
    return (
      <Band>
        <h1 className="text-4xl font-bold leading-tight md:text-5xl">
          {he ? 'נתחיל בארבע שאלות קצרות' : 'Let’s start with four short questions'}
        </h1>
        <p className="mt-3 max-w-[48ch] text-lg">
          {he
            ? 'עוד אין לנו מידע על מה שהולך טוב, ולא ננחש. אחרי ארבע תשובות נבנה את התרגול הראשון.'
            : 'We don’t know yet what goes well for you, and we won’t guess. After four answers we build your first practice.'}
        </p>
        <p className="mt-3 text-lg">
          {he
            ? 'בערך 8 דקות, בלי ציון. אפשר לענות ״עוד לא למדתי״.'
            : 'About 8 minutes, no grade. “I haven’t learned this yet” is a fine answer.'}
        </p>
        <button
          type="button"
          className={cn(button, 'mt-6')}
          disabled={busy}
          onClick={() => onStart(null)}
        >
          {spinner}
          {he ? 'להתחיל' : 'Start'}
        </button>
        {problem}
      </Band>
    );
  }

  const offer = main!;
  return (
    <div>
      <header className="band full-bleed -mt-8 lg:-mt-12">
        <div className="grid items-center gap-8 py-9 md:grid-cols-[minmax(0,1fr)_minmax(0,1.05fr)] md:gap-12 md:py-12">
          <div>
            <p className="text-lg">
              {offer.taskId
                ? he
                  ? 'משימה מהמורה'
                  : 'A task from your teacher'
                : he
                  ? 'התרגול של היום'
                  : 'Today’s practice'}
            </p>
            <h1 className="mt-1.5 text-4xl font-bold leading-tight md:text-5xl" dir="auto">
              {say(offer.name)}
            </h1>
            <p className="mt-3 max-w-[46ch] text-lg">{say(offer.reason)}</p>
            <p className="mt-3 text-lg">{amount(offer)}</p>
            <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
              <button
                type="button"
                className={button}
                disabled={busy}
                onClick={() => onStart(offer)}
              >
                {spinner}
                {he ? 'להתחיל' : 'Start'}
              </button>
              {others.length > 0 ? (
                <button
                  type="button"
                  className={quiet}
                  aria-expanded={showOthers}
                  onClick={() => setShowOthers((v) => !v)}
                >
                  {he ? 'משהו אחר היום' : 'Something else today'}
                </button>
              ) : null}
            </div>
            {problem}
            {showOthers ? (
              <ul className="mt-4 rounded-xl bg-white/10 px-4 py-1">
                {others.map((o, i) => (
                  <li key={o.kind} className={i > 0 ? 'border-t border-white/20' : undefined}>
                    <button
                      type="button"
                      disabled={busy}
                      onClick={() => onStart(o)}
                      className="block min-h-11 w-full py-3 text-start hover:underline"
                    >
                      <span className="block font-bold">
                        {say(OTHER_TITLES[o.kind])}
                        {o.kind === 'short' ? null : (
                          <>
                            {': '}
                            <bdi>{say(o.name)}</bdi>
                          </>
                        )}
                      </span>
                      <span className="block opacity-90">
                        {say(o.reason)} {o.kind === 'short' ? null : amount(o)}
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
          <PracticePath labels={stepsFor(offer.items).slice(0, offer.items).map((s) => say(STEP_NAMES[s]))} rtl={he} />
        </div>
      </header>

      <div className="mt-10 grid items-start gap-12 lg:grid-cols-[minmax(0,1fr)_20rem] lg:gap-16">
        <section>
          <h2 className="text-2xl font-bold">
            {he ? 'מה ראינו עד עכשיו' : 'What we have seen so far'}
          </h2>
          {data.topics.length > 0 ? (
            <>
              <p className="mb-3 mt-1 text-muted-foreground">
                {he
                  ? 'עד חמש התשובות האחרונות בכל נושא. עיגול מלא הוא תשובה נכונה.'
                  : 'Up to five latest answers on each topic. A full dot is a right answer.'}
              </p>
              <ul className="rows">
                {data.topics.map((t) => (
                  <li key={t.id} className="border-t border-border py-3.5">
                    <div className="flex items-center justify-between gap-4">
                      <h3 className="text-lg font-bold" dir="auto">
                        {say(t.name)}
                      </h3>
                      <AnswerDots recent={t.recent} he={he} />
                    </div>
                    <p className="text-muted-foreground">{say(t.status)}</p>
                  </li>
                ))}
              </ul>
            </>
          ) : (
            <p className="mt-2 text-muted-foreground">
              {he
                ? 'עוד אין תשובות. אחרי התרגול הראשון הנושאים יופיעו כאן.'
                : 'No answers yet. Topics will show up here after your first practice.'}
            </p>
          )}
          <p className="mt-6">
            <Link href="/app/practice/history" className="text-link">
              {he ? 'התרגולים הקודמים שלך' : 'Your past practice'}
            </Link>
          </p>
        </section>
        <HowYouLearn learns={data.learns} he={he} />
      </div>
    </div>
  );
}

function Band({ children }: { children: React.ReactNode }) {
  return (
    <header className="band full-bleed -mt-8 lg:-mt-12">
      <div className="py-10 md:py-16">{children}</div>
    </header>
  );
}

const STYLES: Array<{
  value: 'theory_first' | 'practice_first' | 'mixed';
  label: Bilingual;
}> = [
  {
    value: 'theory_first',
    label: {
      he: 'קודם הסבר ודוגמה, ואז שאלה',
      en: 'An explanation and example first, then a question',
    },
  },
  {
    value: 'practice_first',
    label: {
      he: 'קודם לנסות לבד, ואז הסבר',
      en: 'Trying first, then an explanation',
    },
  },
  { value: 'mixed', label: { he: 'גם וגם', en: 'A bit of both' } },
];
const MINUTES = [20, 45, 90];

function HowYouLearn({ learns, he }: { learns: PracticeHomeData['learns']; he: boolean }) {
  const router = useRouter();
  const [editing, setEditing] = useState(false);
  const [style, setStyle] = useState(learns.style);
  const [minutes, setMinutes] = useState(learns.attentionMinutes);
  const [state, setState] = useState<'idle' | 'saving' | 'failed'>('idle');
  const told = he ? 'כך סיפרת לנו' : 'You told us';
  const chosen = STYLES.find((s) => s.value === learns.style);
  const { answers, correct } = learns.afterHint;

  const save = async () => {
    setState('saving');
    const ok = await fetch('/api/practice/preferences', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ style, attention_minutes: minutes }),
    }).then(
      (r) => r.ok,
      () => false,
    );
    setState(ok ? 'idle' : 'failed');
    if (ok) {
      setEditing(false);
      router.refresh();
    }
  };

  const facts: Array<[string, string]> = [];
  if (chosen) facts.push([he ? chosen.label.he : chosen.label.en, told]);
  if (learns.attentionMinutes) {
    facts.push([
      he
        ? `עד ${learns.attentionMinutes} דקות ברצף`
        : `Up to ${learns.attentionMinutes} minutes at a time`,
      told,
    ]);
  }
  // Fewer than three answers would be a guess.
  if (answers >= 3) {
    facts.push([
      he
        ? `אחרי רמז, ${correct} מתוך ${answers} תשובות נכונות`
        : `After a hint, ${correct} of ${answers} answers were right`,
      he ? 'נספר מהתרגולים האחרונים' : 'Counted from your recent practice',
    ]);
  }

  return (
    <aside className="rounded-xl bg-surface-2 p-5">
      <h2 className="text-xl font-bold">{he ? 'איך נוח לך ללמוד' : 'How you like to learn'}</h2>
      {editing ? (
        <form
          className="mt-3 space-y-5"
          onSubmit={(e) => {
            e.preventDefault();
            void save();
          }}
        >
          <Choices
            legend={he ? 'מה קודם?' : 'What comes first?'}
            name="style"
            options={STYLES.map((s) => ({
              value: s.value,
              label: he ? s.label.he : s.label.en,
            }))}
            value={style}
            onChange={setStyle}
          />
          <Choices
            legend={he ? 'כמה זמן ברצף?' : 'How long at a time?'}
            name="minutes"
            options={MINUTES.map((m) => ({
              value: m,
              label: he ? `עד ${m} דקות` : `Up to ${m} minutes`,
            }))}
            value={minutes}
            onChange={setMinutes}
          />
          {state === 'failed' ? (
            <p role="alert" className="font-semibold text-destructive">
              {he ? 'השמירה לא הצליחה. אפשר לנסות שוב.' : 'That was not saved. Please try again.'}
            </p>
          ) : null}
          <div className="flex items-center gap-5">
            <button
              type="submit"
              disabled={state === 'saving' || (!style && !minutes)}
              className="min-h-11 rounded-md bg-primary px-5 font-bold text-primary-foreground disabled:opacity-60"
            >
              {he ? 'לשמור' : 'Save'}
            </button>
            <button type="button" className="text-link min-h-11" onClick={() => setEditing(false)}>
              {he ? 'לבטל' : 'Cancel'}
            </button>
          </div>
        </form>
      ) : (
        <>
          {facts.length > 0 ? (
            <ul className="mt-1">
              {facts.map(([fact, source], i) => (
                <li key={fact} className={cn('py-2.5', i > 0 && 'border-t border-border')}>
                  {fact}
                  <span className="block text-sm text-muted-foreground">{source}</span>
                </li>
              ))}
            </ul>
          ) : (
            <p className="mt-2">
              {he
                ? 'עוד לא סיפרת לנו, ולכן התרגול מתחיל מהאמצע.'
                : 'You haven’t told us yet, so practice starts in the middle.'}
            </p>
          )}
          <button type="button" className="text-link min-h-11" onClick={() => setEditing(true)}>
            {facts.length > 0
              ? he
                ? 'זה לא מדויק, לשנות'
                : 'That’s not quite right, change it'
              : he
                ? 'לספר'
                : 'Tell us'}
          </button>
        </>
      )}
    </aside>
  );
}

function Choices<T extends string | number>({
  legend,
  name,
  options,
  value,
  onChange,
}: {
  legend: string;
  name: string;
  options: Array<{ value: T; label: string }>;
  value: T | null;
  onChange: (v: T) => void;
}) {
  return (
    <fieldset>
      <legend className="mb-1 font-bold">{legend}</legend>
      {options.map((o) => (
        <label key={o.value} className="flex min-h-11 cursor-pointer items-center gap-3">
          <input
            type="radio"
            name={name}
            checked={value === o.value}
            onChange={() => onChange(o.value)}
            className="h-5 w-5 accent-primary"
          />
          {o.label}
        </label>
      ))}
    </fieldset>
  );
}
