'use client';

import Link from 'next/link';
import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { cn } from '@asf/ui';
import { LessonFigureView } from '@/components/lesson-figure';
import { MathText } from '@/components/lesson-reader';
import { MarkdownMath } from '@/components/markdown-math';
import {
  AREAS,
  CLEARER,
  SOLVE_QUESTIONS,
  type Clearer,
  type Explanation,
  type FirstQuestion,
} from '@/lib/first-questions-text';
import { lessonTextDir } from '@/lib/lesson-locale';
import { useI18n } from '@/providers/i18n-provider';

const STR = {
  he: {
    title: 'כמה שאלות קצרות',
    intro: 'אין ציון ואין מה להתכונן. התשובות עוזרות לנו להסביר לך טוב יותר. אם לא יודעים, אפשר להגיד.',
    strong: 'איפה הכי נוח לך?',
    weak: 'ואיפה קשה יותר?',
    unsure: 'לא בטוח/ה',
    read: 'קראו את ההסבר, ואז נסו.',
    clearer: 'איזה משני ההסברים היה ברור יותר?',
    yours: 'התשובה שלך',
    next: 'הבא',
    dontKnow: 'לא יודע/ת',
    done: 'תודה, זה עוזר',
    doneText: 'מעכשיו ננסה להסביר לך לפי מה שעבד טוב יותר, ונמשיך ללמוד מהתשובות שלך. אפשר תמיד לכתוב למורה בצ׳אט איזה הסבר עוזר לך.',
    home: 'לדף הבית',
    failed: 'זה לא עבד. התשובות שלך עדיין כאן.',
    again: 'לנסות שוב',
    short: 'שאלה קצרה',
    wait: 'רגע…',
    of: (i: number, all: number) => `${i} מתוך ${all}`,
  },
  en: {
    title: 'A few short questions',
    intro: "No grade, and nothing to prepare. Your answers help us explain things better to you. If you don't know, just say so.",
    strong: 'Where do you feel most at home?',
    weak: 'And where is it harder?',
    unsure: 'Not sure',
    read: 'Read the explanation, then try.',
    clearer: 'Which of the two explanations was clearer?',
    yours: 'Your answer',
    next: 'Next',
    dontKnow: "I don't know",
    done: 'Thank you, this helps',
    doneText: 'From now on we will try to explain in the way that worked better, and keep learning from your answers. You can always tell the tutor in the chat which kind of explanation helps you.',
    home: 'Home',
    failed: 'That did not work. Your answers are still here.',
    again: 'Try again',
    short: 'A short question',
    wait: 'One moment…',
    of: (i: number, all: number) => `${i} of ${all}`,
  },
} as const;

type Lang = 'he' | 'en';
type Given = number | string | null;
const OPTION =
  'min-h-12 w-full rounded-md border-2 border-primary px-4 py-2 text-start font-bold text-primary transition-colors hover:bg-primary hover:text-primary-foreground';
const MAIN =
  'inline-flex min-h-11 items-center rounded-md bg-mark px-7 font-bold text-mark-foreground transition-[filter] hover:brightness-105';

function Options({ options, onPick }: { options: Array<{ text: string }>; onPick: (i: number) => void }) {
  return (
    <div className="mt-6 grid gap-2.5">
      {options.map(({ text }, i) => (
        <button key={i} type="button" className={OPTION} onClick={() => onPick(i)}>
          <MathText text={text} />
        </button>
      ))}
    </div>
  );
}

function Question({ item, lang, onAnswer }: { item: FirstQuestion; lang: Lang; onAnswer: (given: Given) => void }) {
  const t = STR[lang];
  const he = lang === 'he';
  const id = useId();
  const [typed, setTyped] = useState('');
  const options = he ? item.options_he : item.options_en;
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (typed.trim()) onAnswer(typed.trim());
  };
  return (
    <>
      <div id={id} className="text-xl font-bold">
        <MarkdownMath dir={lessonTextDir(lang)}>{he ? item.prompt_he : item.prompt_en}</MarkdownMath>
      </div>
      {item.figure ? (
        <div className="mt-5">
          <LessonFigureView figure={item.figure} lang={lang} />
        </div>
      ) : null}
      {options ? (
        <Options options={options.map((text) => ({ text }))} onPick={onAnswer} />
      ) : (
        <form onSubmit={submit} className="mt-6 flex flex-wrap items-center gap-2.5">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            dir="ltr"
            maxLength={60}
            autoComplete="off"
            aria-label={t.yours}
            aria-describedby={id}
            className="min-h-11 w-40 rounded-md border border-foreground/40 bg-card px-3 text-center"
          />
          <button type="submit" className={MAIN}>
            {t.next}
          </button>
        </form>
      )}
      <button type="button" className="mt-4 min-h-11 text-link" onClick={() => onAnswer(null)}>
        {t.dontKnow}
      </button>
    </>
  );
}

async function send(body: object): Promise<{ explanations?: Explanation[] }> {
  const res = await fetch('/api/first-questions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) throw new Error(String(res.status));
  return res.json();
}

export function FirstQuestions() {
  const lang: Lang = useI18n().locale === 'he' ? 'he' : 'en';
  const t = STR[lang];
  const [step, setStep] = useState(0);
  const [strong, setStrong] = useState<number | null>(null);
  const [weak, setWeak] = useState<number | null>(null);
  const [told, setTold] = useState<Explanation[]>([]);
  const [ideas, setIdeas] = useState<Given[]>([]);
  const [clearer, setClearer] = useState<Clearer>('neither');
  const [solve, setSolve] = useState<Given[]>([]);
  const [state, setState] = useState<'ready' | 'busy' | 'failed'>('ready');
  const retry = useRef<() => void>(() => undefined);
  const heading = useRef<HTMLHeadingElement>(null);

  // Two about the student, two explanations, which was clearer, then the questions.
  const SOLVE_FROM = 5;
  const all = SOLVE_FROM + SOLVE_QUESTIONS.length;
  useEffect(() => {
    if (step > 0) heading.current?.focus();
    // The pressed button is gone, so the keyboard and a screen reader go to the new heading.
  }, [step, state]);

  const run = async (work: () => Promise<void>) => {
    retry.current = () => void run(work);
    setState('busy');
    try {
      await work();
      setState('ready');
    } catch {
      setState('failed');
    }
  };
  const pickWeak = (area: number | null) => {
    setWeak(area);
    void run(async () => {
      setTold((await send({ strong, weak: area })).explanations ?? []);
      setStep(2);
    });
  };
  const answerSolve = (given: Given) => {
    const answers = [...solve, given];
    if (answers.length < SOLVE_QUESTIONS.length) {
      setSolve(answers);
      return setStep(step + 1);
    }
    void run(async () => {
      await send({ strong, weak, ideas, clearer, solve: answers });
      setStep(all);
    });
  };

  const areas = [...AREAS, { he: STR.he.unsure, en: STR.en.unsure }].map((a) => ({ text: a[lang] }));
  const area = (i: number) => (i < AREAS.length ? i : null);
  const idea = told[step - 2];

  let title: string;
  let body: ReactNode;
  if (state === 'failed') {
    title = t.failed;
    body = (
      <button type="button" className={cn(MAIN, 'mt-6')} onClick={() => retry.current()}>
        {t.again}
      </button>
    );
  } else if (state === 'busy') {
    title = t.wait;
    body = null;
  } else if (step === 0) {
    title = t.strong;
    body = (
      <Options
        options={areas}
        onPick={(i) => {
          setStrong(area(i));
          setStep(1);
        }}
      />
    );
  } else if (step === 1) {
    title = t.weak;
    body = <Options options={areas} onPick={(i) => pickWeak(area(i))} />;
  } else if (idea && step < 4) {
    title = lang === 'he' ? idea.title_he : idea.title_en;
    body = (
      <>
        <p className="mb-4 text-muted-foreground">{t.read}</p>
        <MarkdownMath dir={lessonTextDir(lang)}>{lang === 'he' ? idea.body_he : idea.body_en}</MarkdownMath>
        {idea.picture ? (
          <div className="mt-5">
            <LessonFigureView figure={idea.picture} lang={lang} />
          </div>
        ) : null}
        <div className="mt-8 rounded-lg bg-surface-2 px-5 py-5 sm:px-7">
          <Question
            key={step}
            item={idea}
            lang={lang}
            onAnswer={(given) => {
              setIdeas([...ideas, given]);
              setStep(step + 1);
            }}
          />
        </div>
      </>
    );
  } else if (step === 4) {
    title = t.clearer;
    body = (
      <Options
        options={CLEARER.map((c, i) => {
          const about = told[i];
          const name = about ? `: ${lang === 'he' ? about.title_he : about.title_en}` : '';
          return { text: `${c[lang]}${name}` };
        })}
        onPick={(i) => {
          setClearer(CLEARER[i]!.id);
          setStep(SOLVE_FROM);
        }}
      />
    );
  } else if (step < all) {
    title = t.short;
    body = <Question key={step} item={SOLVE_QUESTIONS[step - SOLVE_FROM]!} lang={lang} onAnswer={answerSolve} />;
  } else {
    title = t.done;
    body = (
      <>
        <p>{t.doneText}</p>
        <Link href="/app" className={cn(MAIN, 'mt-6')}>
          {t.home}
        </Link>
      </>
    );
  }

  return (
    <div dir={lessonTextDir(lang)} className="mx-auto max-w-2xl px-4 py-10 text-lg [&_.katex]:whitespace-nowrap">
      <h1 className="text-3xl font-bold">{t.title}</h1>
      {step === 0 ? <p className="mt-3 text-muted-foreground">{t.intro}</p> : null}
      {step < all ? (
        <>
          <p className="mt-6 text-base text-muted-foreground">{t.of(step + 1, all)}</p>
          <div className="mt-2 flex gap-1.5" aria-hidden>
            {Array.from({ length: all }, (_, i) => (
              <span key={i} className={cn('h-1.5 flex-1 rounded-full', i <= step ? 'bg-mark' : 'bg-surface-2')} />
            ))}
          </div>
        </>
      ) : null}
      <h2
        ref={heading}
        tabIndex={-1}
        className="mb-4 mt-8 text-balance text-2xl font-bold leading-snug outline-none"
      >
        <MathText text={title} dir={lessonTextDir(lang)} />
      </h2>
      {body}
    </div>
  );
}
