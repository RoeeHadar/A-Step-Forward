/**
 * AS-153 — the one rule for "the learner's current plan week". Every plan-week reader (chat,
 * coach, chat-context-policy, the learner snapshot and goal status, the educator views, the
 * dashboards, quiz-builder, exam-prep, teacher-invite, the advance's snapshot) used
 * `active ?? weeks[0]` or `active ?? upcoming ?? weeks[0]`, so with no active week (the AS-152
 * mark-then-advance fallbacks: needs_replan, no profile, a failed advance; a plan wound down at
 * its goal) they showed week 1 or a week not yet started. Now: the active week (lowest week
 * number if several), else the latest completed week (the one the learner just finished, as the
 * AS-136 advance already chose), else none. Never weeks[0]. Pure, so client components use it too.
 */
export function currentPlanWeek<W extends { week_number: number; status: string }>(
  weeks: readonly W[] | null | undefined,
): W | undefined {
  if (!weeks?.length) return undefined;
  const byNumber = [...weeks].sort((a, b) => a.week_number - b.week_number);
  return (
    byNumber.find((w) => w.status === 'active') ??
    [...byNumber].reverse().find((w) => w.status === 'completed')
  );
}
