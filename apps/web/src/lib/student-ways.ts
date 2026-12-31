/**
 * How one student understands and solves best, out of Roee's five ways.
 *
 * It starts as a guess and gets better with every answer. For the site's own
 * teachers and the student's real teacher ONLY: nothing here may reach a page,
 * a chat reply or a response that the student can read.
 *
 * Pure: no database. `student-ways-load.ts` reads the rows.
 */
import type { ViewKind } from '@/lib/lesson-steps';

/** The five ways, under the ids that the lessons use for their views. */
export type Way = ViewKind;
export const WAYS: Way[] = ['graph', 'drawing', 'life', 'numbers', 'words'];

/** For the teacher's pages. */
export const WAY_NAMES: Record<Way, { he: string; en: string }> = {
  graph: { he: 'גרפי', en: 'Graphical' },
  drawing: { he: 'חזותי', en: 'Visual' },
  life: { he: 'יחסי', en: 'Relational' },
  numbers: { he: 'מתמטי', en: 'Mathematical' },
  words: { he: 'מילולי', en: 'Verbal' },
};

export interface WayEvidence {
  about: 'understand' | 'solve';
  way: Way;
  conceptId: string | null;
  at: string;
  /** For `said`: true when they said it suits them, false when they said it is hard. */
  right: boolean;
  source: 'said' | 'first_check' | 'lesson' | 'practice' | 'test';
}

export interface Ranking {
  /** none: nothing points to a way yet. guess, likely, known: how clear the difference is. */
  sure: 'none' | 'guess' | 'likely' | 'known';
  main: Way | null;
  second: Way | null;
  /** Ways with nothing behind them are missing. `percent`: how often an answer this way is expected to be right. */
  byWay: Partial<Record<Way, { answers: number; right: number; percent: number }>>;
}

export interface TeacherWay {
  way: Way;
  reason: string;
  at: string;
  /** Whether the answers agree. Null until they are clear (`known`). */
  agrees: boolean | null;
}

export interface StudentWays {
  understand: Ranking;
  solve: Ranking;
  teacher: TeacherWay | null;
  /** Newest first. */
  evidence: WayEvidence[];
}

const LATEST = 200;
/** A way starts out as if it already had this many answers at the student's usual rate. */
const START = 4;
/** What the student says moves that start by this much. */
const SAID = 0.15;

/** How far one way is above the others together, in standard errors. */
function lead(way: { n: number; right: number }, rest: { n: number; right: number }): number {
  if (way.n < 4 || rest.n < 4) return 0;
  const all = (way.right + rest.right + 1) / (way.n + rest.n + 2);
  return (
    (way.right / way.n - rest.right / rest.n) /
    Math.sqrt(all * (1 - all) * (1 / way.n + 1 / rest.n))
  );
}

export function rankWays(evidence: WayEvidence[], about: WayEvidence['about']): Ranking {
  const own = evidence.filter((e) => e.about === about);
  const said = own.filter((e) => e.source === 'said');
  const answers = own
    .filter((e) => e.source !== 'said')
    .sort((a, b) => Date.parse(b.at) - Date.parse(a.at))
    .slice(0, LATEST);
  const right = answers.filter((e) => e.right).length;
  const usual = (right + 1.2) / (answers.length + 2);

  const byWay: Ranking['byWay'] = {};
  const scored: Array<{ way: Way; share: number; n: number; right: number }> = [];
  for (const way of WAYS) {
    const mine = answers.filter((e) => e.way === way);
    const told = said.filter((e) => e.way === way);
    if (mine.length + told.length === 0) continue;
    const got = mine.filter((e) => e.right).length;
    const shift = told.reduce((sum, e) => sum + (e.right ? SAID : -SAID), 0);
    const start = Math.min(0.95, Math.max(0.05, usual + shift));
    const share = (got + START * start) / (mine.length + START);
    byWay[way] = { answers: mine.length, right: got, percent: Math.round(share * 100) };
    if (share > usual) scored.push({ way, share, n: mine.length, right: got });
  }
  scored.sort((a, b) => b.share - a.share);
  const [main, second] = scored;
  if (!main) return { sure: 'none', main: null, second: null, byWay };

  const z = lead(main, { n: answers.length - main.n, right: right - main.right });
  return {
    // The best of five always looks a little better than the rest, so the bar is high.
    sure: z >= 2.5 && main.n >= 8 ? 'known' : z >= 1.9 ? 'likely' : 'guess',
    main: main.way,
    second: second?.way ?? null,
    byWay,
  };
}

/** The way to explain in: the teacher's when they set one, else how the student understands best. */
export function leadingWay(ways: Pick<StudentWays, 'understand' | 'solve' | 'teacher'>): Way | null {
  return ways.teacher?.way ?? ways.understand.main;
}
