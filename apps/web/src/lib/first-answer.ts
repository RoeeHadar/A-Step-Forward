import type { ViewKind } from '@/lib/lesson-steps';

/**
 * Passes on only the first answer on each screen, and only when the student had
 * picked how to see the idea. A later try, also after coming back, says less.
 */
export function firstAnswers(send: (screen: number, view: ViewKind, right: boolean) => void) {
  const answered = new Set<number>();
  return (screen: number, view: ViewKind | null, right: boolean) => {
    if (answered.has(screen)) return;
    answered.add(screen);
    if (view) send(screen, view, right);
  };
}
