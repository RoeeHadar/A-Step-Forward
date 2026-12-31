/**
 * What a student's real teacher sees about how the student understands and
 * solves best, and why. Server only, like everything it is made of: the page
 * passes the finished texts on, so no browser file knows the ways.
 */
import { topicNames } from '@/lib/student-picture';
import { WAY_NAMES, WAYS, type Ranking, type StudentWays, type Way } from '@/lib/student-ways';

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
    right: boolean;
    source: 'said' | 'first_check' | 'lesson' | 'practice' | 'test';
  }>;
  /** All there is, when `latest` is only the start of it. */
  total: number;
}

const LATEST = 15;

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
      right: e.right,
      source: e.source,
    })),
    total: evidence.length,
  };
}
