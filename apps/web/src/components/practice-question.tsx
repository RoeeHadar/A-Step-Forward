'use client';

import { useMemo, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import { MarkdownMath } from '@/components/markdown-math';
import { solutionSteps } from '@/lib/practice-hints';
import type { PracticeItemPublic } from '@/lib/practice-arena';
import type { Bilingual } from '@/lib/practice-plan';
import { typedToMarkdown } from '@/lib/typed-math';
import { cn } from '@/lib/utils';

export interface PracticeFeedback {
  correct: boolean;
  gave_up: boolean;
  not_learned?: boolean;
  grading_unavailable?: boolean;
  process?: {
    strengths: string;
    steps_skipped: string;
    next_fix: string;
  } | null;
  explanation_en: string;
  explanation_he: string;
  correct_answer?: string;
}

export type Answer = string | number | boolean;
export type Busy = 'hint' | 'submit' | 'solution' | 'not_learned' | 'next' | 'finish' | null;

const primary =
  'inline-flex min-h-12 items-center gap-2 rounded-md bg-primary px-6 text-lg font-bold text-primary-foreground transition-[filter] hover:brightness-110 disabled:opacity-60';
const link = 'text-link min-h-11 disabled:opacity-60';

function Spinner({ on }: { on: boolean }) {
  return on ? <Loader2 className="h-5 w-5 animate-spin" aria-hidden /> : null;
}

export function PracticeQuestion({
  item,
  he,
  check,
  busy,
  onHint,
  onAnswer,
  onSolution,
  onNotLearned,
}: {
  item: PracticeItemPublic;
  he: boolean;
  /** One of a new student's first four questions. */
  check: boolean;
  busy: Busy;
  onHint: () => void;
  onAnswer: (answer: Answer) => void;
  onSolution: () => void;
  onNotLearned: () => void;
}) {
  const [answer, setAnswer] = useState<Answer | null>(null);
  const dir = he ? 'rtl' : 'ltr';
  const options: Array<{ value: Answer; label: string }> | null =
    item.kind === 'mcq'
      ? ((he ? item.options_he : item.options_en) ?? []).map((label, value) => ({ value, label }))
      : item.kind === 'true_false'
        ? [
            { value: true, label: he ? 'נכון' : 'True' },
            { value: false, label: he ? 'לא נכון' : 'False' },
          ]
        : null;
  // The example is the last hint, and belongs where the hints are.
  const fromHint = item.hint_step > item.unlocked_hints.length;
  const ready = typeof answer === 'string' ? answer.trim() !== '' : answer !== null;

  return (
    <div className="space-y-6">
      {item.example && !fromHint ? (
        <section className="rounded-xl bg-surface-2 p-5 md:p-6">
          <h2 className="mb-2 text-xl font-bold">
            {he ? 'קודם דוגמה פתורה' : 'First, a solved example'}
          </h2>
          <MarkdownMath dir={dir} className="md:prose-base">
            {he ? item.example.he : item.example.en}
          </MarkdownMath>
        </section>
      ) : null}

      <section className="rounded-xl bg-card p-5 md:p-7">
        {item.example && !fromHint ? (
          <h2 className="mb-2 text-xl font-bold">{he ? 'עכשיו לבד' : 'Now you'}</h2>
        ) : null}
        <MarkdownMath dir={dir} className="prose-lg">
          {he ? item.stem_he : item.stem_en}
        </MarkdownMath>

        <form
          className="mt-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (ready && !busy) onAnswer(answer!);
          }}
        >
          {options ? (
            <fieldset>
              <legend className="sr-only">{he ? 'התשובה שלך' : 'Your answer'}</legend>
              {options.map((o) => (
                <label
                  key={String(o.value)}
                  className={cn(
                    'mb-2.5 flex min-h-12 cursor-pointer items-center gap-3 rounded-md border-2 px-4 py-2.5',
                    answer === o.value
                      ? 'border-primary bg-surface-2'
                      : 'border-input hover:border-primary',
                  )}
                >
                  <input
                    type="radio"
                    name="answer"
                    className="h-5 w-5 shrink-0 accent-primary"
                    checked={answer === o.value}
                    onChange={() => setAnswer(o.value)}
                  />
                  <MarkdownMath dir={dir} className="md:prose-base prose-p:my-0">
                    {o.label}
                  </MarkdownMath>
                </label>
              ))}
            </fieldset>
          ) : (
            <TypedAnswer
              he={he}
              long={item.kind === 'open'}
              value={typeof answer === 'string' ? answer : ''}
              onChange={setAnswer}
            />
          )}

          {item.unlocked_hints.length > 0 || fromHint ? (
            <div
              className="mt-5 rounded-lg border-s-4 border-mark bg-surface-2 px-4 py-3"
              aria-live="polite"
            >
              {item.unlocked_hints.map((h, i) => (
                <div key={i} className={i > 0 ? 'mt-3 border-t border-border pt-3' : undefined}>
                  <p className="font-bold">{he ? `רמז ${i + 1}` : `Hint ${i + 1}`}</p>
                  <MarkdownMath dir={dir} className="md:prose-base">
                    {he ? h.he : h.en}
                  </MarkdownMath>
                </div>
              ))}
              {item.example && fromHint ? (
                <div
                  className={
                    item.unlocked_hints.length > 0 ? 'mt-3 border-t border-border pt-3' : undefined
                  }
                >
                  <p className="font-bold">
                    {he ? 'שאלה פתורה מאותו נושא' : 'A solved question on this topic'}
                  </p>
                  <MarkdownMath dir={dir} className="md:prose-base">
                    {he ? item.example.he : item.example.en}
                  </MarkdownMath>
                </div>
              ) : null}
            </div>
          ) : null}

          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-2">
            <button type="submit" className={primary} disabled={!ready || busy !== null}>
              <Spinner on={busy === 'submit'} />
              {he ? 'לבדוק' : 'Check'}
            </button>
            {check ? (
              <button
                type="button"
                className={link}
                disabled={busy !== null}
                onClick={onNotLearned}
              >
                {he ? 'עוד לא למדתי את זה' : 'I haven’t learned this yet'}
              </button>
            ) : (
              <>
                {item.hints_left > 0 ? (
                  <button type="button" className={link} disabled={busy !== null} onClick={onHint}>
                    {item.unlocked_hints.length > 0
                      ? he
                        ? 'עוד רמז'
                        : 'Another hint'
                      : he
                        ? 'רמז'
                        : 'Hint'}
                  </button>
                ) : null}
                <button
                  type="button"
                  className={link}
                  disabled={busy !== null}
                  onClick={onSolution}
                >
                  {he ? 'להראות לי את הפתרון' : 'Show me the solution'}
                </button>
              </>
            )}
          </div>
          {busy === 'submit' && item.kind === 'open' ? (
            <p className="mt-3 text-muted-foreground" role="status">
              {he
                ? 'קוראים את הדרך שלך. זה יכול לקחת כמה שניות.'
                : 'Reading your work. This can take a few seconds.'}
            </p>
          ) : null}
        </form>
      </section>
    </div>
  );
}

/** Shown on the button, put in the text, how far the cursor goes back, read aloud. */
const KEYS: Array<[label: string, text: string, back: number, name: Bilingual]> = [
  ['x²', '^2', 0, { he: 'בריבוע', en: 'squared' }],
  ['xⁿ', '^()', 1, { he: 'חזקה', en: 'power' }],
  ['√', '√()', 1, { he: 'שורש', en: 'root' }],
  ['a/b', '()/()', 4, { he: 'שבר', en: 'fraction' }],
  ['π', 'π', 0, { he: 'פאי', en: 'pi' }],
  ['∞', '∞', 0, { he: 'אינסוף', en: 'infinity' }],
  ['≤', '≤', 0, { he: 'קטן או שווה', en: 'at most' }],
  ['≥', '≥', 0, { he: 'גדול או שווה', en: 'at least' }],
];

function TypedAnswer({
  he,
  long,
  value,
  onChange,
}: {
  he: boolean;
  long: boolean;
  value: string;
  onChange: (v: string) => void;
}) {
  const box = useRef<HTMLTextAreaElement>(null);
  const insert = (text: string, back: number) => {
    const el = box.current;
    if (!el) return;
    el.focus();
    el.setRangeText(text, el.selectionStart, el.selectionEnd, 'end');
    const at = el.selectionStart - back;
    onChange(el.value);
    // After React has written the new value.
    requestAnimationFrame(() => el.setSelectionRange(at, at));
  };
  // A short answer is a formula; a long one is text with formulas in it.
  const dir = long ? (he ? 'rtl' : 'ltr') : 'ltr';

  return (
    <div>
      <label htmlFor="practice-answer" className="font-bold">
        {long
          ? he
            ? 'הדרך והתשובה שלך'
            : 'Your work and answer'
          : he
            ? 'התשובה שלך'
            : 'Your answer'}
      </label>
      <div className={cn('mt-2 flex flex-wrap gap-1.5', he && 'justify-end')} dir="ltr">
        {KEYS.map(([label, text, back, name]) => (
          <button
            key={label}
            type="button"
            aria-label={he ? name.he : name.en}
            onClick={() => insert(text, back)}
            className="min-h-11 min-w-11 rounded-md bg-surface-2 px-2.5 text-lg hover:brightness-95"
          >
            {label}
          </button>
        ))}
      </div>
      <textarea
        id="practice-answer"
        ref={box}
        dir={dir}
        rows={long ? 6 : 1}
        value={value}
        autoComplete="off"
        autoCapitalize="off"
        autoCorrect="off"
        spellCheck={false}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (!long && e.key === 'Enter' && !e.shiftKey) {
            e.preventDefault();
            e.currentTarget.form?.requestSubmit();
          }
        }}
        className={cn(
          'mt-2 w-full rounded-md border-2 border-input bg-background px-3 py-2.5 text-lg',
          !long && 'resize-none',
        )}
      />
      {value.trim() ? (
        <div className="mt-2" aria-live="off">
          <p className="text-sm text-muted-foreground">
            {he ? 'כך זה נקרא' : 'This is how it reads'}
          </p>
          <MarkdownMath dir={dir} className="prose-lg prose-p:my-1">
            {long
              ? typedToMarkdown(value)
              : typedToMarkdown(value).replace('$', '$\\displaystyle ')}
          </MarkdownMath>
        </div>
      ) : (
        <p className="mt-1.5 text-sm text-muted-foreground">
          {he ? 'אפשר לכתוב למשל ' : 'You can type, for example, '}
          <bdi dir="ltr">3x^2/(x+1)</bdi>
        </p>
      )}
    </div>
  );
}

export function PracticeFeedbackView({
  item,
  feedback,
  he,
  willRepair,
  last,
  busy,
  onNext,
}: {
  item: PracticeItemPublic;
  feedback: PracticeFeedback;
  he: boolean;
  /** The next question is a shorter one on the same skill. */
  willRepair: boolean;
  last: boolean;
  busy: Busy;
  onNext: () => void;
}) {
  const dir = he ? 'rtl' : 'ltr';
  const solution = he ? feedback.explanation_he : feedback.explanation_en;
  const steps = useMemo(() => solutionSteps(solution), [solution]);
  const { process } = feedback;
  const unchecked = feedback.grading_unavailable && !feedback.correct;

  let title: string;
  let detail: string | null = null;
  let firstStep: string | null = null;
  if (feedback.correct) {
    title = he ? 'נכון' : 'Correct';
    detail = process?.strengths || null;
  } else if (feedback.not_learned) {
    title = he ? 'בסדר גמור' : 'That’s fine';
    detail = he ? 'נתחיל מוקדם יותר במסלול.' : 'We will start earlier on the track.';
  } else if (feedback.gave_up) {
    title = he ? 'הנה הפתרון' : 'Here is the solution';
  } else if (unchecked) {
    title = he ? 'התשובה לא נבדקה' : 'Your answer was not checked';
    detail = he
      ? 'הבדיקה לא זמינה כרגע, והתשובה לא נספרת כטעות. אפשר להשוות לפתרון.'
      : 'Checking is not available right now, and this does not count as a mistake. You can compare with the solution.';
  } else {
    title = he ? 'עוד לא' : 'Not yet';
    detail = process?.next_fix || process?.steps_skipped || null;
    if (!detail && steps.length > 1) firstStep = steps[0]!;
  }
  // Someone who asked to see it, or whose answer nobody checked, needs it open.
  const open =
    !feedback.not_learned &&
    (feedback.gave_up || unchecked || (!feedback.correct && !detail && !firstStep));

  return (
    <div className="space-y-6">
      <section className="rounded-xl bg-card p-5 md:p-7">
        <MarkdownMath dir={dir} className="md:prose-base text-muted-foreground">
          {he ? item.stem_he : item.stem_en}
        </MarkdownMath>
        <div className="mt-5 border-t border-border pt-5" role="status">
          <h2 className="text-2xl font-bold">{title}</h2>
          {detail ? (
            <MarkdownMath dir={dir} className="mt-1 prose-lg">
              {detail}
            </MarkdownMath>
          ) : null}
          {firstStep ? (
            <div className="mt-3 rounded-lg border-s-4 border-mark bg-surface-2 px-4 py-3">
              <p className="font-bold">
                {he ? 'הצעד הראשון בפתרון' : 'The first step of the solution'}
              </p>
              <MarkdownMath dir={dir} className="md:prose-base">
                {firstStep}
              </MarkdownMath>
            </div>
          ) : null}
          {willRepair ? (
            <p className="mt-3 text-lg">
              {he
                ? 'השאלה הבאה קצרה, ובאותו נושא.'
                : 'The next question is short, and on the same topic.'}
            </p>
          ) : null}
        </div>
        {solution && !feedback.not_learned ? (
          <details open={open} className="mt-5 border-t border-border pt-3">
            <summary className="min-h-11 cursor-pointer py-2 text-lg font-bold">
              {he ? 'הפתרון המלא' : 'The full solution'}
            </summary>
            {feedback.correct_answer ? (
              <p className="mb-2 flex flex-wrap items-baseline gap-2">
                {he ? 'התשובה:' : 'Answer:'}
                <MarkdownMath dir={dir} className="md:prose-base prose-p:my-0">
                  {typedToMarkdown(feedback.correct_answer)}
                </MarkdownMath>
              </p>
            ) : null}
            <MarkdownMath dir={dir} className="md:prose-base">
              {solution}
            </MarkdownMath>
          </details>
        ) : null}
      </section>
      <button type="button" className={primary} disabled={busy !== null} onClick={onNext}>
        <Spinner on={busy === 'next'} />
        {last ? (he ? 'לסיכום' : 'See how it went') : he ? 'לשאלה הבאה' : 'Next question'}
      </button>
    </div>
  );
}
