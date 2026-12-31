/**
 * What a student's real teacher sees about how the student understands and
 * solves best, and why. Server only, like everything it is made of: the page
 * passes the finished texts on, so no browser file knows the ways.
 */
import { topicNames } from '@/lib/student-picture';
import {
  WAY_NAMES,
  WAYS,
  type Ranking,
  type StudentWays,
  type Way,
  type WayEvidence,
} from '@/lib/student-ways';

interface Name {
  he: string;
  en: string;
}

export interface RankingView {
  sure: Ranking['sure'];
  main: Name | null;
  second: Name | null;
  /** Ways with checked answers, most answers first. */
  counts: Array<{ id: string; name: Name; answers: number; right: number }>;
}

export interface WaysView {
  understand: RankingView;
  solve: RankingView;
  choices: Array<{ id: string; name: Name }>;
  mine: {
    id: string;
    name: Name;
    reason: string;
    at: string;
    agrees: boolean | null;
  } | null;
  /** Newest first. */
  latest: Array<{
    at: string;
    about: 'understand' | 'solve';
    way: Name;
    topic: Name | null;
    /** What happened, in words that are true for its source. */
    what: Name;
    source: Name;
  }>;
  /** All there is, when `latest` is only the start of it. */
  total: number;
}

const LATEST = 15;

/** The areas the first questions ask about, shorter. A student chose an area, never a way. */
const AREA: Record<Way, Name> = {
  graph: { he: 'גרפים', en: 'graphs' },
  drawing: { he: 'צורות', en: 'shapes' },
  life: { he: 'קשרים בין גדלים', en: 'how quantities are connected' },
  numbers: { he: 'חישובים', en: 'calculating' },
  words: { he: 'קריאה והסבר במילים', en: 'reading and explaining in words' },
};

const SOURCE: Record<WayEvidence['source'], Name> = {
  said: { he: 'השאלות הראשונות', en: 'First questions' },
  first_check: { he: 'השאלות הראשונות', en: 'First questions' },
  lesson: { he: 'שאלה בשיעור', en: 'A question in a lesson' },
  practice: { he: 'תרגול', en: 'Practice' },
  test: { he: 'מבחן', en: 'Test' },
};

/** `right` means something else in each source: with a hint, practice is not `right`. */
const WHAT: Record<Exclude<WayEvidence['source'], 'said'>, { yes: Name; no: Name }> = {
  first_check: {
    yes: { he: 'הצליח', en: 'got it right' },
    no: { he: 'לא הצליח', en: 'did not get it right' },
  },
  lesson: {
    yes: { he: 'נכון בפעם הראשונה', en: 'right the first time' },
    no: { he: 'לא נכון בפעם הראשונה', en: 'not right the first time' },
  },
  practice: {
    yes: { he: 'פתר לבד', en: 'solved it alone' },
    no: { he: 'לא פתר לבד', en: 'did not solve it alone' },
  },
  test: {
    yes: { he: '60% מהנקודות או יותר', en: '60% of the points or more' },
    no: { he: 'פחות מ-60% מהנקודות', en: 'less than 60% of the points' },
  },
};

function whatHappened(e: WayEvidence, all: WayEvidence[]): Name {
  if (e.source !== 'said') return WHAT[e.source][e.right ? 'yes' : 'no'];
  // An area counts for solving too; which explanation was clearer does not. Both can
  // be saved in one moment with the same way, and then the area is the first of them.
  const same = (about: WayEvidence['about']) =>
    all.filter(
      (x) =>
        x.source === 'said' &&
        x.about === about &&
        x.way === e.way &&
        x.at === e.at &&
        x.right === e.right,
    );
  const area = same('understand').indexOf(e) < same('solve').length;
  if (!area) return { he: 'ההסבר הזה היה ברור יותר', en: 'this explanation was clearer' };
  return e.right
    ? { he: `אמר שנוח לו עם ${AREA[e.way].he}`, en: `said they are at home with ${AREA[e.way].en}` }
    : { he: `אמר שקשה לו עם ${AREA[e.way].he}`, en: `said they find it hard: ${AREA[e.way].en}` };
}

function rankingView(r: Ranking): RankingView {
  const name = (way: Way | null) => (way ? WAY_NAMES[way] : null);
  return {
    sure: r.sure,
    main: name(r.main),
    second: name(r.second),
    counts: WAYS.flatMap((way) => {
      const c = r.byWay[way];
      return c && c.answers > 0
        ? [{ id: way, name: WAY_NAMES[way], answers: c.answers, right: c.right }]
        : [];
    }).sort((a, b) => b.answers - a.answers),
  };
}

export function waysView(ways: StudentWays): WaysView {
  // What a student said about a way counts for both lists, but they said it once.
  const evidence = ways.evidence.filter((e) => e.source !== 'said' || e.about === 'understand');
  const { teacher } = ways;
  return {
    understand: rankingView(ways.understand),
    solve: rankingView(ways.solve),
    choices: WAYS.map((id) => ({ id, name: WAY_NAMES[id] })),
    mine: teacher && {
      id: teacher.way,
      name: WAY_NAMES[teacher.way],
      reason: teacher.reason,
      at: teacher.at,
      agrees: teacher.agrees,
    },
    latest: evidence.slice(0, LATEST).map((e) => ({
      at: e.at,
      about: e.about,
      way: WAY_NAMES[e.way],
      topic: e.conceptId ? topicNames(e.conceptId) : null,
      what: whatHappened(e, ways.evidence),
      source: SOURCE[e.source],
    })),
    total: evidence.length,
  };
}
