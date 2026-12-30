import { cn } from '@/lib/utils';

/** The latest answers on a topic, oldest first. A full dot is a right answer. */
export function AnswerDots({ recent, he }: { recent: boolean[]; he: boolean }) {
  const right = recent.filter(Boolean).length;
  const label =
    recent.length === 0
      ? he
        ? 'עוד אין תשובות'
        : 'No answers yet'
      : he
        ? `${right} נכונות מתוך ${recent.length}`
        : `${right} right out of ${recent.length}`;
  return (
    <span role="img" aria-label={label} className="inline-flex shrink-0 gap-1.5">
      {Array.from({ length: 5 }, (_, i) => {
        const answer = recent[i];
        return (
          <span
            key={i}
            className={cn(
              'h-3.5 w-3.5 rounded-full border-2',
              answer === undefined ? 'border-dashed border-input' : 'border-primary',
              answer && 'bg-primary',
            )}
          />
        );
      })}
    </span>
  );
}
