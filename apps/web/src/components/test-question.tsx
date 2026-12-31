'use client';

import { MarkdownMath } from '@/components/markdown-math';
import { questionPoints, type OpenQuestion } from '@/lib/teacher-test';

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
