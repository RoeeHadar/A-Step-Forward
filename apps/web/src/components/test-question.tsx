'use client';

import { MarkdownMath } from '@/components/markdown-math';
import { partLabel, questionPoints, type OpenQuestion } from '@/lib/teacher-test';

const pointsText = (n: number, he: boolean) =>
  he ? (n === 1 ? 'נקודה אחת' : `${n} נקודות`) : `${n} ${n === 1 ? 'point' : 'points'}`;

/** A question as the student reads it. `after` puts something under a section, like its answer. */
export function TestQuestionText({
  n,
  q,
  he,
  after,
}: {
  n: number;
  q: OpenQuestion;
  he: boolean;
  after?: (label: string) => React.ReactNode;
}) {
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="text-2xl font-bold">{he ? `שאלה ${n}` : `Question ${n}`}</h2>
        <span className="text-muted-foreground">{pointsText(questionPoints(q), he)}</span>
      </div>
      <div dir="auto" className="mt-2">
        <MarkdownMath className="prose-lg">{q.stem}</MarkdownMath>
      </div>
      {q.parts.map((p) => (
        <div key={p.label} className="mt-4">
          {q.parts.length > 1 || p.body ? (
            <div className="flex gap-3">
              {q.parts.length > 1 ? <strong className="text-lg">{p.label}.</strong> : null}
              <div dir="auto" className="min-w-0 flex-1">
                <MarkdownMath className="prose-lg">{p.body}</MarkdownMath>
              </div>
              {q.parts.length > 1 ? (
                <span className="shrink-0 text-sm text-muted-foreground">({p.points})</span>
              ) : null}
            </div>
          ) : null}
          {after?.(p.label)}
        </div>
      ))}
    </div>
  );
}

/**
 * The answers to choose from. With `onPick` a student chooses; without it the
 * teacher sees which is right and, when checking, which was chosen.
 */
export function TestOptions({
  options,
  name,
  he,
  chosen,
  correct,
  disabled,
  onPick,
}: {
  options: string[];
  name: string;
  he: boolean;
  chosen?: string;
  correct?: number;
  disabled?: boolean;
  onPick?: (value: string) => void;
}) {
  const label = (i: number) => partLabel(i, he ? 'he' : 'en');
  if (!onPick) {
    return (
      <ul className="mt-3 space-y-1">
        {options.map((o, i) => (
          <li key={i} className={`flex gap-3 ${i === correct ? 'font-bold' : ''}`}>
            <span>{label(i)}.</span>
            <div dir="auto" className="min-w-0 flex-1">
              <MarkdownMath>{o}</MarkdownMath>
            </div>
            <span className="shrink-0 text-sm">
              {[
                i === correct ? (he ? 'התשובה הנכונה' : 'Right answer') : '',
                chosen === String(i) ? (he ? 'נבחרה' : 'Chosen') : '',
              ]
                .filter(Boolean)
                .join(', ')}
            </span>
          </li>
        ))}
      </ul>
    );
  }
  return (
    <div role="radiogroup" aria-label={he ? 'תשובות' : 'Answers'} className="mt-3 space-y-2">
      {options.map((o, i) => (
        <label
          key={i}
          className="flex min-h-12 cursor-pointer items-center gap-3 rounded-md border border-border-bright bg-card px-4 py-2 has-[:checked]:border-primary has-[:checked]:ring-1 has-[:checked]:ring-primary"
        >
          <input
            type="radio"
            name={name}
            disabled={disabled}
            checked={chosen === String(i)}
            onChange={() => onPick(String(i))}
            className="h-5 w-5 shrink-0 accent-[hsl(var(--primary))]"
          />
          <span>{label(i)}.</span>
          <div dir="auto" className="min-w-0 flex-1">
            <MarkdownMath>{o}</MarkdownMath>
          </div>
        </label>
      ))}
    </div>
  );
}
