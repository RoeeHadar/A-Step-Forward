import 'server-only';
import type { Locale } from '@/i18n/config';
import { getMessages } from '@/i18n/messages';
import type { ProgressSnapshot } from '@/lib/neon-db';

/**
 * AS-206: the /app/progress count strings with their singular/plural choice (AS-203 wording, unchanged), computed in the server
 * page and passed down as props, so the client components ship no plural logic or count templates.
 */
export interface ProgressCountText {
  /** Unit after the dashboard streak counter ("יום" / "day" at 1, else messages.progress.days). */
  streakUnit: string;
  /** Tail of the dashboard mastery line: practiced skills / atoms. */
  skills: string;
  /** Heatmap "best day" count, when there is a best day this week. */
  bestDay: string | null;
  /** Streak-card relative time for each shown recent-activity item (first 6). */
  recent: string[];
}

type CountSnapshot = Pick<ProgressSnapshot, 'streak' | 'atoms_practiced' | 'weekly_recap' | 'recent_activity'>;

function relativeTime(iso: string, isHe: boolean, now: number): string {
  const t = new Date(iso).getTime();
  const diffMin = Math.max(0, Math.floor((now - t) / 60000));
  if (diffMin < 1) return isHe ? 'עכשיו' : 'just now';
  if (diffMin < 60) return isHe ? `לפני ${diffMin} ד׳` : `${diffMin}m ago`;
  const hr = Math.floor(diffMin / 60);
  if (hr < 24) return isHe ? `לפני ${hr} ש׳` : `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return isHe ? (d === 1 ? 'לפני יום' : `לפני ${d} ימים`) : `${d}d ago`;
}

export function progressCountText(snapshot: CountSnapshot | null, locale: Locale, now: number = Date.now()): ProgressCountText {
  const isHe = locale === 'he';
  const streak = snapshot?.streak.current_days ?? 0;
  const atoms = snapshot?.atoms_practiced ?? 0;
  const best = snapshot?.weekly_recap.best_day ?? null;
  return {
    streakUnit: streak === 1 ? (isHe ? 'יום' : 'day') : getMessages(locale).progress.days,
    skills: isHe
      ? atoms === 1
        ? 'מיומנות אחת שתורגלה'
        : `${atoms} מיומנויות שתורגלו`
      : `${atoms} ${atoms === 1 ? 'atom' : 'atoms'} practiced`,
    bestDay: best ? (best.count === 1 ? (isHe ? 'פעולה אחת' : '1 action') : isHe ? `${best.count} פעולות` : `${best.count} actions`) : null,
    recent: (snapshot?.recent_activity ?? []).slice(0, 6).map((a) => relativeTime(a.created_at, isHe, now)),
  };
}

/** Both locales, so the client picks the one it renders (no mismatch while a language switch refreshes the page). */
export type ProgressCounts = Record<Locale, ProgressCountText>;

export function progressCounts(snapshot: CountSnapshot | null, now: number = Date.now()): ProgressCounts {
  return { he: progressCountText(snapshot, 'he', now), en: progressCountText(snapshot, 'en', now) };
}
