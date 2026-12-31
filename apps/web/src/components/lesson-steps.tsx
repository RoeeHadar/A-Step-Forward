'use client';

import { useId, useMemo, useRef, useState, type FormEvent, type RefObject } from 'react';
import { cn } from '@asf/ui';
import { MarkdownMath } from '@/components/markdown-math';
import { MathText } from '@/components/lesson-reader';
import { LessonFigureView } from '@/components/lesson-figure';
import { firstAnswers } from '@/lib/first-answer';
import { lessonTextDir } from '@/lib/lesson-locale';
import {
  checkTry,
  fillValues,
  showNumber,
  valueOf,
  type LessonStep,
  type LessonTry,
  type ViewKind,
} from '@/lib/lesson-steps';
import type { LessonSection } from '@/lib/neon-db';

type Lang = 'en' | 'he';

const STR = {
  he: {
    check: 'בדיקה',
    show: 'להראות לי',
    correct: 'נכון.',
    notYet: 'עוד לא.',
    answer: 'התשובה:',
    yours: 'התשובה שלכם',
    unread: 'כתבו תשובה ואז לחצו על בדיקה.',
    ways: 'בחרו איך נוח לכם לראות את זה',
    optional: '(לא חובה)',
    back: 'הקודם',
    next: 'הבא',
    of: (i: number, all: number) => `מסך ${i} מתוך ${all}`,
    steps: 'מסכי השיעור',
  },
  en: {
    check: 'Check',
    show: 'Show me',
    correct: 'Correct.',
    notYet: 'Not yet.',
    answer: 'The answer:',
    yours: 'Your answer',
    unread: 'Write an answer, then press Check.',
    ways: 'Pick the way that is easiest for you to see it',
    optional: '(optional)',
    back: 'Back',
    next: 'Next',
    of: (i: number, all: number) => `Screen ${i} of ${all}`,
    steps: 'Lesson screens',
  },
} as const;

const VIEW_NAME: Record<ViewKind, { he: string; en: string }> = {
  numbers: { he: 'במספרים', en: 'In numbers' },
  graph: { he: 'בגרף', en: 'On a graph' },
  drawing: { he: 'בציור', en: 'In a drawing' },
  words: { he: 'במילים', en: 'In words' },
  life: { he: 'מהחיים', en: 'From life' },
};

const QUIET =
  'min-h-11 rounded-md border-2 border-primary px-4 font-bold text-primary transition-colors hover:bg-primary hover:text-primary-foreground';
const PICKED = 'bg-primary text-primary-foreground';

function TryIt({
  item,
  lang,
  onAnswer,
}: {
  item: LessonTry;
  lang: Lang;
  onAnswer: (right: boolean) => void;
}) {
  const t = STR[lang];
  const dir = lessonTextDir(lang);
  const id = useId();
  const status = useRef<HTMLDivElement>(null);
  const [typed, setTyped] = useState('');
  const [picked, setPicked] = useState<number | null>(null);
  const [misses, setMisses] = useState(0);
  const [said, setSaid] = useState<{ good: boolean; lead: string; text: string } | null>(null);
  const pick = <T,>(he: T, en: T) => (lang === 'he' ? he : en);
  const right = pick(item.right_he, item.right_en);
  const hint = pick(item.hint_he, item.hint_en);
  const options = pick(item.options_he, item.options_en);

  const judge = (good: boolean, wrongText = hint) => {
    onAnswer(good);
    if (!good) setMisses((m) => m + 1);
    setSaid(good ? { good, lead: t.correct, text: right } : { good, lead: t.notYet, text: wrongText });
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (!typed.trim()) return setSaid({ good: false, lead: '', text: t.unread });
    const { right: good, slip } = checkTry(item, typed);
    judge(good, slip && pick(slip.say_he, slip.say_en));
  };

  return (
    <div className="mt-7 rounded-lg bg-surface-2 px-5 py-5 sm:px-7" dir={dir}>
      <div id={id} className="font-bold">
        <MarkdownMath dir={dir}>{pick(item.prompt_he, item.prompt_en)}</MarkdownMath>
      </div>
      {options ? (
        <div role="group" aria-labelledby={id} className="mt-4 flex flex-wrap gap-2.5">
          {options.map((option, i) => (
            <button
              key={i}
              type="button"
              aria-pressed={picked === i}
              onClick={() => {
                setPicked(i);
                judge(i === item.correct);
              }}
              className={cn(QUIET, 'py-1.5 text-start', picked === i && PICKED)}
            >
              <MathText text={option} dir={dir} />
            </button>
          ))}
        </div>
      ) : (
        <form onSubmit={submit} className="mt-4 flex flex-wrap items-center gap-2.5">
          <input
            value={typed}
            onChange={(e) => setTyped(e.target.value)}
            dir="ltr"
            autoComplete="off"
            autoCapitalize="off"
            aria-label={t.yours}
            aria-describedby={id}
            className="min-h-11 w-40 rounded-md border border-foreground/40 bg-card px-3 text-center"
          />
          <button type="submit" className={QUIET}>
            {t.check}
          </button>
          {misses > 1 && !said?.good ? (
            <button
              type="button"
              className="min-h-11 px-2 text-link"
              onClick={() => {
                setSaid({ good: true, lead: t.answer, text: right });
                // This button goes away, so the keyboard needs somewhere to stand.
                status.current?.focus();
              }}
            >
              {t.show}
            </button>
          ) : null}
        </form>
      )}
      <div role="status" ref={status} tabIndex={-1} className="outline-none">
        {said ? (
          <div
            className={cn('mt-4 border-s-[3px] ps-4', said.good ? 'border-primary' : 'border-mark')}
          >
            {said.lead ? <p className="font-bold">{said.lead}</p> : null}
            <MarkdownMath dir={dir}>{said.text}</MarkdownMath>
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Views({
  views,
  lang,
  onPick,
}: {
  views: NonNullable<LessonStep['views']>;
  lang: Lang;
  onPick: (kind: ViewKind) => void;
}) {
  const dir = lessonTextDir(lang);
  const [open, setOpen] = useState(0);
  const id = useId();
  const view = views[open] ?? views[0]!;
  return (
    <div className="mt-8">
      <p id={id} className="font-bold">
        {STR[lang].ways}
      </p>
      <div role="group" aria-labelledby={id} className="mt-3 flex flex-wrap gap-2.5">
        {views.map((v, i) => (
          <button
            key={v.kind}
            type="button"
            aria-pressed={i === open}
            onClick={() => {
              setOpen(i);
              onPick(v.kind);
            }}
            className={cn(QUIET, i === open && PICKED)}
          >
            {VIEW_NAME[v.kind][lang]}
          </button>
        ))}
      </div>
      <div className="mt-5" aria-live="polite">
        <MarkdownMath dir={dir}>{lang === 'he' ? view.body_he : view.body_en}</MarkdownMath>
        {view.figure ? (
          <div className="mt-4">
            <LessonFigureView
              figure={view.figure}
              lang={lang}
              caption={<Caption figure={view.figure} lang={lang} />}
            />
          </div>
        ) : null}
      </div>
    </div>
  );
}

function Caption({
  figure,
  lang,
  t = 0,
}: {
  figure: { caption_he?: string; caption_en?: string };
  lang: Lang;
  t?: number;
}) {
  const text = lang === 'he' ? figure.caption_he : figure.caption_en;
  return text ? <MathText text={fillValues(text, t)} dir={lessonTextDir(lang)} /> : null;
}

function Screen({
  section,
  lang,
  onAnswer,
}: {
  section: LessonSection;
  lang: Lang;
  /** `view`: how they picked to see the idea, if they did. */
  onAnswer: (view: ViewKind | null, right: boolean) => void;
}) {
  const dir = lessonTextDir(lang);
  const step = section.step ?? {};
  const { slider, readouts, figures, views, tries, more } = step;
  const [value, setValue] = useState(slider?.start ?? 0);
  const id = useId();
  // The first view is open without a choice, so only a press counts as picking it.
  const view = useRef<ViewKind | null>(null);
  const pick = (he?: string, en?: string) => (lang === 'he' ? he : en) ?? '';
  const key = pick(step.key_he, step.key_en);

  return (
    <>
      <MarkdownMath dir={dir}>{pick(section.body_he_md, section.body_en_md)}</MarkdownMath>

      {slider ? (
        <div className="mt-6">
          <label htmlFor={id} className="font-bold">
            {pick(slider.label_he, slider.label_en)}:{' '}
            <span dir="ltr" className="tabular-nums">
              {showNumber(value)}
            </span>
          </label>
          <input
            id={id}
            type="range"
            dir="ltr"
            min={slider.min}
            max={slider.max}
            step={slider.step}
            value={value}
            onChange={(e) => setValue(Number(e.target.value))}
            className="mt-1 block h-11 w-full accent-primary"
          />
        </div>
      ) : null}
      {readouts ? (
        <dl className="mt-2 flex flex-wrap gap-x-9 gap-y-3" aria-live="polite">
          {readouts.map((r, i) => (
            <div key={i} className="flex flex-col-reverse justify-end">
              <dt className="text-base text-muted-foreground">{pick(r.label_he, r.label_en)}</dt>
              <dd dir="ltr" className="font-display text-3xl font-bold tabular-nums rtl:text-right">
                {showNumber(valueOf(r.value, value))}
              </dd>
            </div>
          ))}
        </dl>
      ) : null}
      {figures?.length ? (
        <div className={cn('mt-6 grid gap-6', figures.length > 1 && 'sm:grid-cols-2')}>
          {figures.map((figure, i) => (
            <LessonFigureView
              key={i}
              figure={figure}
              lang={lang}
              t={value}
              caption={<Caption figure={figure} lang={lang} t={value} />}
            />
          ))}
        </div>
      ) : null}
      {key ? (
        <div className="mt-7 border-y-2 border-mark py-4 text-xl font-bold leading-relaxed">
          <MarkdownMath dir={dir}>{key}</MarkdownMath>
        </div>
      ) : null}
      {views?.length ? <Views views={views} lang={lang} onPick={(kind) => (view.current = kind)} /> : null}
      {tries?.map((item, i) => <TryIt key={i} item={item} lang={lang} onAnswer={(right) => onAnswer(view.current, right)} />)}
      {more ? (
        <details className="mt-7 border-t border-border pt-2">
          <summary className="cursor-pointer py-2.5 font-bold text-primary">
            <MathText text={pick(more.title_he, more.title_en)} dir={dir} />{' '}
            <span className="font-normal text-muted-foreground">{STR[lang].optional}</span>
          </summary>
          <MarkdownMath dir={dir}>{pick(more.body_he, more.body_en)}</MarkdownMath>
        </details>
      ) : null}
    </>
  );
}

/** Helps the site explain better next time. The lesson works the same without it. */
function sendFirstAnswer(lesson_id: string, screen: number, view: ViewKind, right: boolean) {
  void fetch('/api/lessons/answer', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ lesson_id, screen, view, right }),
    keepalive: true,
  }).catch(() => undefined);
}

/** A lesson read one screen at a time. */
export function LessonSteps({
  sections,
  titles,
  lang,
  lessonId,
  current,
  onMove,
  heading,
}: {
  lessonId: string;
  sections: LessonSection[];
  titles: string[];
  lang: Lang;
  current: number;
  onMove: (to: number) => void;
  /** Takes the focus when the screen changes. */
  heading: RefObject<HTMLHeadingElement | null>;
}) {
  const t = STR[lang];
  const answer = useMemo(
    () => firstAnswers((screen, view, right) => sendFirstAnswer(lessonId, screen, view, right)),
    [lessonId],
  );
  const section = sections[current];
  if (!section) return null;

  return (
    // A short formula broken over two lines is hard to read.
    <div
      dir={lessonTextDir(lang)}
      className="text-lg [&_.katex]:whitespace-nowrap [&_td]:px-2 [&_th]:px-2 sm:[&_td]:px-4 sm:[&_th]:px-4"
    >
      <p className="text-base text-muted-foreground">{t.of(current + 1, sections.length)}</p>
      <div className="mt-2 flex gap-1.5" aria-hidden>
        {sections.map((_, i) => (
          <span key={i} className={cn('h-1.5 flex-1 rounded-full', i <= current ? 'bg-mark' : 'bg-surface-2')} />
        ))}
      </div>
      <section>
        <h2
          ref={heading}
          tabIndex={-1}
          className="mb-4 mt-7 scroll-mt-40 text-balance text-2xl font-bold leading-snug outline-none md:text-[1.9rem]"
        >
          <MathText text={titles[current] ?? ''} dir={lessonTextDir(lang)} />
        </h2>
        {/* Answers and sliders belong to one screen in one language. */}
        <Screen
          key={`${lessonId}-${current}-${lang}`}
          section={section}
          lang={lang}
          onAnswer={(view, right) => answer(current, view, right)}
        />
      </section>
      <nav aria-label={t.steps} className="mt-10 flex justify-between gap-3">
        {current > 0 ? (
          <button type="button" className={QUIET} onClick={() => onMove(current - 1)}>
            {t.back}
          </button>
        ) : (
          <span />
        )}
        {current < sections.length - 1 ? (
          <button
            type="button"
            onClick={() => onMove(current + 1)}
            className="min-h-11 rounded-md bg-mark px-7 font-bold text-mark-foreground transition-[filter] hover:brightness-105"
          >
            {t.next}
          </button>
        ) : null}
      </nav>
    </div>
  );
}
