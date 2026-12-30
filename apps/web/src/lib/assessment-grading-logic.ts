/**
 * Pure helpers for feedback-first assessment grading (unit-testable, no I/O).
 * Keep this file free of `server-only` so client UI can share `gradingUiPhase`.
 */

import {
  gradingUiPhaseSealed,
  settleOpenOutcome,
} from '@/lib/sealed-attempt-visibility';

export const GRADE_ITEM_MAX_RETRIES = 3;

/**
 * The question as the learner saw it. Attempts store only `stem`, so sub-questions
 * missing from it would reach neither the grader nor the review page.
 */
export function stemWithParts(
  stem: string,
  parts: Array<{ label: string; body: string; points?: number }> | undefined,
  locale: 'he' | 'en',
): string {
  const missing = (parts ?? []).filter((p) => p.body.trim() && !stem.includes(p.body.trim()));
  const unit = locale === 'he' ? "נק'" : 'pts';
  return [
    stem.trim(),
    ...missing.map(
      (p) => `**(${p.label})**${p.points ? ` (${p.points} ${unit})` : ''}\n${p.body.trim()}`,
    ),
  ].join('\n\n');
}

/**
 * One answer text from the box under each sub-question, labelled so that the grader
 * and the review page can tell the sections apart. Empty when nothing was written.
 */
export function joinSectionAnswers(
  labels: string[],
  bySection: Record<string, string> | undefined,
  locale: 'he' | 'en',
): string {
  const written = labels.map((label) => (bySection?.[label] ?? '').trim());
  if (!written.some(Boolean)) return '';
  const none = locale === 'he' ? 'לא נענה' : 'not answered';
  return labels.map((label, i) => `(${label})\n${written[i] || none}`).join('\n\n');
}

export type FeedbackStatus = 'pending' | 'graded' | 'failed';

export interface FeedbackLike {
  status: FeedbackStatus;
  retries?: number;
  process_score?: number;
}

export function isOpenAssessmentKind(kind: string): boolean {
  return kind === 'open' || kind === 'derivation' || kind === 'extended';
}

/** Pick the next open item that still needs an LLM/process grade pass. */
export function selectNextOpenItemId(
  openIds: string[],
  feedback: Record<string, FeedbackLike | undefined>,
  maxRetries: number = GRADE_ITEM_MAX_RETRIES,
): string | null {
  for (const id of openIds) {
    const f = feedback[id];
    if (!f) return id;
    if (f.status === 'pending') return id;
    if (f.status === 'failed' && (f.retries ?? 0) < maxRetries) return id;
  }
  return null;
}

/** True when every open item is graded or permanently failed (no more retries). */
export function opensStillPending(
  openIds: string[],
  feedback: Record<string, FeedbackLike | undefined>,
  maxRetries: number = GRADE_ITEM_MAX_RETRIES,
): boolean {
  return selectNextOpenItemId(openIds, feedback, maxRetries) != null;
}

export { settleOpenOutcome };

/**
 * Apply permanent-failure zeros and fill missing open scores before aggregate.
 * Mutates `scores` in place and returns it.
 */
export function applySettledOpenScores(
  openIds: string[],
  feedback: Record<string, FeedbackLike | undefined>,
  scores: Record<string, number>,
): Record<string, number> {
  for (const id of openIds) {
    if (feedback[id]?.status === 'failed') scores[id] = 0;
    if (scores[id] === undefined) scores[id] = feedback[id]?.process_score ?? 0;
  }
  return scores;
}

/**
 * UI phase for a submit/grade-next payload.
 * Score must never show while pending/grading; failed is distinct from reviewing.
 */
export function gradingUiPhase(input: {
  grading_status?: string | null;
  score?: number | null;
}): 'pending' | 'failed' | 'complete' {
  const phase = gradingUiPhaseSealed(input);
  if (phase === 'needs_human') return 'pending';
  return phase;
}

/** Bound client poll loops so a stuck grader cannot hang the tab forever. */
export function maxGradeNextPolls(
  openTotal: number,
  maxRetries: number = GRADE_ITEM_MAX_RETRIES,
): number {
  const n = Math.max(0, openTotal);
  return Math.max(8, n * (maxRetries + 1) + 12);
}
