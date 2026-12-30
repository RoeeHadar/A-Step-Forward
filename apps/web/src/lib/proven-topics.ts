/**
 * Which topics a student has shown they can do alone, from their own answers.
 *
 * The average in `concept_mastery` cannot say this: a right practice answer adds
 * 0.75, so perfect practice never reaches the 0.8 that counts as mastered, while
 * a 9 out of 10 the student gave themselves at sign-up does. Pure: no database.
 */
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { getFrontier, MASTERY_THRESHOLD } from '@/lib/plan-pacing';
import type { AnswerRecord } from '@/lib/student-picture';

const LATEST = 5;
const ENOUGH = 3;
const RIGHT_SHARE = 0.8;
const DAY_MS = 86_400_000;

export interface ProvenTopics {
  /** 1 for every proven topic. The others are left out. */
  scores: Record<string, number>;
  /** Days since the last answer on each proven topic. */
  days: Record<string, number>;
}

const alone = (a: AnswerRecord) => a.correct && !a.gaveUp && !a.hintsUsed;

/** `own`: the answers on one topic, oldest first. `average`: its stored score. */
function isProven(own: AnswerRecord[], average: number): boolean {
  // Old practice answers do not say whether a hint was used. Tests have no hints.
  const known = own
    .filter((a) => a.source === 'test' || a.hintsUsed != null || a.gaveUp)
    .slice(-LATEST);
  if (known.length < ENOUGH) {
    // A weekly test asks one or two questions on a topic and sets the average itself.
    return average >= MASTERY_THRESHOLD && known.some((a) => a.source === 'test' && a.correct);
  }
  const right = known.filter(alone);
  // Warm-up questions alone do not prove a topic.
  return right.length / known.length >= RIGHT_SHARE && right.some((a) => a.difficulty !== 'easy');
}

export function provenTopics(
  goalKey: string | null | undefined,
  answers: AnswerRecord[],
  mastery: Record<string, number>,
  now: Date = new Date(),
): ProvenTopics {
  const byTopic = new Map<string, AnswerRecord[]>();
  for (const a of [...answers].sort((x, y) => Date.parse(x.at) - Date.parse(y.at))) {
    const key = catalogDedupeKey(a.conceptId);
    byTopic.set(key, [...(byTopic.get(key) ?? []), a]);
  }
  const averages = new Map<string, number>();
  for (const [id, score] of Object.entries(mastery)) {
    const key = catalogDedupeKey(id);
    averages.set(key, Math.max(score, averages.get(key) ?? 0));
  }
  const out: ProvenTopics = { scores: {}, days: {} };
  for (const { id } of getFrontier(goalKey)?.core ?? []) {
    const key = catalogDedupeKey(id);
    const own = byTopic.get(key) ?? [];
    if (!isProven(own, averages.get(key) ?? 0)) continue;
    out.scores[id] = 1;
    out.days[id] = Math.max(0, (now.getTime() - Date.parse(own.at(-1)!.at)) / DAY_MS) || 0;
  }
  return out;
}
