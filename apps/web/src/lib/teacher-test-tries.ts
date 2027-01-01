/** In how many requests, and how far apart, the page asks for a question. Pure. */
import type { TestQuestion } from '@/lib/teacher-test';

/** What one request gives: questions, or one with parts that is not ready yet. */
export interface Answer {
  questions: TestQuestion[];
  /** In English. Send it back for its next step. */
  draft?: TestQuestion;
  /** The draft was gone over, and only its Hebrew is missing. */
  edited?: boolean;
}

export interface Tries {
  draft?: TestQuestion;
  edited?: boolean;
  /** This step of this draft already failed once. */
  failed?: boolean;
  /** Requests that gave nothing at all. */
  empty: number;
  requests: number;
  waitMs: number;
}

export const FIRST_TRY: Tries = { empty: 0, requests: 0, waitMs: 0 };
/** The free AI counts by the minute, and a step of a question takes most of one. */
const MINUTE_MS = 61_000;
const RETRY_MS = 25_000;
const MOST_EMPTY = 3;
const MOST_REQUESTS = 8;

/**
 * What to ask next when no question came, or null to give up. A step that fails is
 * tried once more. After that one that could not be gone over moves on without, and
 * one that will not go into Hebrew makes room for a new question.
 */
export function nextTry(before: Tries, got: Partial<Answer> | null): Tries | null {
  const { draft, edited } = got ?? {};
  const requests = before.requests + 1;
  if (requests >= MOST_REQUESTS) return null;
  const next = { empty: before.empty, requests, waitMs: MINUTE_MS };
  if (draft && (!before.draft || (edited && !before.edited))) return { ...next, draft, edited };
  if (before.draft) {
    const same = { ...next, draft: before.draft };
    if (!before.failed) return { ...same, edited: before.edited, failed: true };
    return before.edited ? next : { ...same, edited: true };
  }
  const empty = before.empty + 1;
  return empty >= MOST_EMPTY ? null : { ...next, empty, waitMs: RETRY_MS };
}
