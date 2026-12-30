/** The blind judging sheet, its key, and the count of the judges' choices. */
import { createHash } from 'node:crypto';
import type { CompareCase } from './cases';
import type { ComparePair } from './run';

export type Side = 'ours' | 'plain';
export type Vote = 'A' | 'B' | 'same';

export interface SheetRow {
  id: string;
  question: string;
  judgeNote: string;
  A: string;
  B: string;
}

/**
 * Pairs that a judge can fairly compare: both by the same model
 * unless the site answered with a fixed text.
 * `seed` decides the order in each pair, so the key can be rebuilt.
 */
export function blindSheet(
  cases: CompareCase[],
  runs: ComparePair[],
  seed: string,
): { rows: SheetRow[]; key: Record<string, Side>; leftOut: string[] } {
  const rows: SheetRow[] = [];
  const key: Record<string, Side> = {};
  const leftOut: string[] = [];
  // Half the pairs show ours first, so an even split can't be luck of the order.
  const order = [...runs].sort((a, b) => (hash(seed, a.id) < hash(seed, b.id) ? -1 : 1));
  for (const run of order) {
    const c = cases.find((x) => x.id === run.id);
    const fair =
      (run.ours.fixedText || run.ours.model === run.plain.model) &&
      // Our own limit cut it, so losing would say nothing about the chatbot.
      !run.plain.problems.includes('cut_off');
    if (!c || !fair) {
      leftOut.push(run.id);
      continue;
    }
    const first: Side = rows.length % 2 === 0 ? 'ours' : 'plain';
    key[run.id] = first;
    rows.push({
      id: run.id,
      question: c.message,
      judgeNote: c.judgeNote,
      A: run[first].reply,
      B: run[first === 'ours' ? 'plain' : 'ours'].reply,
    });
  }
  // Show them in the order of the cases, which says nothing about who is A.
  const at = (id: string) => cases.findIndex((c) => c.id === id);
  rows.sort((a, b) => at(a.id) - at(b.id));
  return { rows, key, leftOut };
}

function hash(seed: string, id: string): string {
  return createHash('sha256').update(`${seed}:${id}`).digest('hex');
}

/**
 * Counts the votes on one question of the sheet, one vote a pair.
 * `chance`: how often a result at least this uneven would come up if ours and
 * the chatbot were equally good (two-sided sign test, ties left out).
 */
export function tally(
  key: Record<string, Side>,
  votes: Record<string, Vote>,
): { ours: number; plain: number; same: number; missing: string[]; chance: number } {
  let ours = 0;
  let plain = 0;
  let same = 0;
  for (const [id, vote] of Object.entries(votes)) {
    const first = key[id];
    if (!first) throw new Error(`No key for ${id}`);
    if (!['A', 'B', 'same'].includes(vote)) throw new Error(`Not a vote for ${id}: ${vote}`);
    if (vote === 'same') same += 1;
    else if ((vote === 'A') === (first === 'ours')) ours += 1;
    else plain += 1;
  }
  const n = ours + plain;
  let ways = 1;
  let tail = 0;
  for (let k = 0; k <= Math.min(ours, plain); k++) {
    tail += ways;
    ways = (ways * (n - k)) / (k + 1);
  }
  const missing = Object.keys(key).filter((id) => !votes[id]);
  return { ours, plain, same, missing, chance: Math.min(1, (2 * tail) / 2 ** n) };
}
