/**
 * Which topics a student has shown they can do alone, from their own answers.
 *
 * The average in `concept_mastery` cannot say this: a right practice answer adds
 * 0.75, so perfect practice never reaches the 0.8 that counts as mastered, while
 * a 9 out of 10 the student gave themselves at sign-up does. Pure: no database.
 */
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { getFrontier } from '@/lib/plan-pacing';

/** One graded answer that says something about working alone. */
export interface ProofAnswer {
  conceptId: string;
  at: string;
  /** Right, with no hint and without being shown the solution. */
  alone: boolean;
  /** A warm-up question. */
  easy: boolean;
  /** From a weekly test, which asks only one or two questions on a topic. */
  weekly: boolean;
}

/** The latest answers on a topic decide. */
export const LATEST_ANSWERS = 5;
const ENOUGH = 3;
const RIGHT_SHARE = 0.8;
const DAY_MS = 86_400_000;

export interface ProvenTopics {
  /** 1 for every proven topic. The others are left out. */
  scores: Record<string, number>;
  /** Days since the last answer that proves each topic. */
  days: Record<string, number>;
}

function isProven(latest: ProofAnswer[]): boolean {
  const right = latest.filter((a) => a.alone);
  if (latest.length < ENOUGH) return right.length === latest.length && right.some((a) => a.weekly);
  // Warm-up questions alone do not prove a topic.
  return right.length / latest.length >= RIGHT_SHARE && right.some((a) => !a.easy);
}

export function provenTopics(
  goalKey: string | null | undefined,
  answers: ProofAnswer[],
  now: Date = new Date(),
): ProvenTopics {
  const byTopic = new Map<string, ProofAnswer[]>();
  for (const a of [...answers].sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const key = catalogDedupeKey(a.conceptId);
    byTopic.set(key, [...(byTopic.get(key) ?? []), a]);
  }
  const out: ProvenTopics = { scores: {}, days: {} };
  for (const { id } of getFrontier(goalKey)?.core ?? []) {
    const latest = (byTopic.get(catalogDedupeKey(id)) ?? []).slice(-LATEST_ANSWERS);
    if (!isProven(latest)) continue;
    const last = latest.findLast((a) => a.alone)!;
    out.scores[id] = 1;
    out.days[id] = Math.max(0, (now.getTime() - Date.parse(last.at)) / DAY_MS);
  }
  return out;
}
