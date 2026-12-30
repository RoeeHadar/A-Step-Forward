'use client';

import { useState, useEffect } from 'react';
import { MarkdownMath } from '@/components/markdown-math';
import { Eye, EyeOff } from 'lucide-react';

type Lang = 'en' | 'he';

function MarkdownBlock({ content, dir }: { content: string; dir: 'ltr' | 'rtl' }) {
  return <MarkdownMath dir={dir}>{content}</MarkdownMath>;
}

export type OpenWrittenQuestionContent = {
  body: string;
  points?: number;
  expectedSteps?: string[];
  sampleSolution?: string;
  rubric?: string;
};

export function OpenWrittenQuestion({
  content,
  lang,
  answer,
  onAnswerChange,
  questionLabel,
  revealLabel,
  hideLabel,
  writtenAnswerLabel,
  expectedStepsLabel,
  sampleSolutionLabel,
  rubricLabel,
  placeholder,
  className = '',
  allowReveal = true,
  forceRevealed = false,
}: {
  content: OpenWrittenQuestionContent;
  lang: Lang;
  answer: string;
  onAnswerChange: (value: string) => void;
  questionLabel?: string;
  revealLabel?: string;
  hideLabel?: string;
  writtenAnswerLabel?: string;
  expectedStepsLabel?: string;
  sampleSolutionLabel?: string;
  rubricLabel?: string;
  placeholder?: string;
  className?: string;
  /** When false, hides the per-question reveal control (parent controls timing). */
  allowReveal?: boolean;
  /** When true, shows solution block without user clicking reveal. */
  forceRevealed?: boolean;
}) {
  const [revealed, setRevealed] = useState(forceRevealed);
  const dir = lang === 'he' ? 'rtl' : 'ltr';
  const isHe = lang === 'he';

  useEffect(() => {
    if (forceRevealed) setRevealed(true);
  }, [forceRevealed]);

  return (
    <div className={className} dir={dir}>
      <div className="mb-3 flex flex-wrap items-baseline gap-x-3">
        <span className="font-display text-xl font-bold">
          {questionLabel ?? writtenAnswerLabel ?? (isHe ? 'תשובה בכתב' : 'Written answer')}
        </span>
        {content.points != null ? (
          <span className="text-muted-foreground">
            {content.points} {isHe ? 'נקודות' : 'points'}
          </span>
        ) : null}
      </div>

      <div className="mb-4 text-lg">
        <MarkdownBlock content={content.body} dir={dir} />
      </div>

      <textarea
        value={answer}
        onChange={(e) => onAnswerChange(e.target.value)}
        rows={6}
        placeholder={
          placeholder ??
          (isHe ? 'כתבו את הפתרון המלא שלכם כאן, והציגו כל שלב…' : 'Write your full solution here and show all steps…')
        }
        className="w-full rounded-md border border-border bg-background px-3 py-2.5 focus:border-primary focus:outline-none"
        dir={dir}
      />

      {allowReveal ? (
        <div className="mt-3">
          <button
            type="button"
            onClick={() => setRevealed((v) => !v)}
            className="inline-flex items-center gap-2 min-h-11 rounded-md border border-border px-3 py-2 font-semibold hover:bg-surface-2"
          >
            {revealed ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
            {revealed
              ? (hideLabel ?? (isHe ? 'הסתירו פתרון' : 'Hide Solution'))
              : (revealLabel ?? (isHe ? 'חשפו פתרון' : 'Reveal Solution'))}
          </button>
        </div>
      ) : null}

      {revealed && (allowReveal || forceRevealed) ? (
        <div className="mt-4 space-y-4 border-s-[3px] border-primary ps-4">
          {content.expectedSteps && content.expectedSteps.length > 0 ? (
            <div>
              <p className="mb-2 font-semibold">
                {expectedStepsLabel ?? (isHe ? 'שלבים צפויים' : 'Expected Steps')}
              </p>
              <ol className="list-decimal space-y-1 ps-5">
                {content.expectedSteps.map((step, i) => (
                  <li key={i} className="text-foreground/90">
                    <MarkdownBlock content={step} dir={dir} />
                  </li>
                ))}
              </ol>
            </div>
          ) : null}

          {content.sampleSolution ? (
            <div>
              <p className="mb-2 font-semibold">
                {sampleSolutionLabel ?? (isHe ? 'פתרון לדוגמה' : 'Sample Solution')}
              </p>
              <MarkdownBlock content={content.sampleSolution} dir={dir} />
            </div>
          ) : null}

          {content.rubric ? (
            <div className="border-t border-border/40 pt-3">
              <p className="mb-2 font-semibold">
                {rubricLabel ?? (isHe ? 'מחוון ניקוד' : 'Grading Rubric')}
              </p>
              <MarkdownBlock content={content.rubric} dir={dir} />
              <p className="mt-2 text-sm text-muted-foreground">
                {isHe
                  ? 'שאלה זו מדורגת עצמית: השוו את עבודתכם למחוון.'
                  : 'Self-assessed: compare your work against the rubric.'}
              </p>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
