import type { PublicShareStats } from '@/lib/neon-db';

// AS-201: the share page's display helpers (moved from app/progress/share/[userId]/page.tsx) + its metadata text.
export type ShareLocale = 'he' | 'en';

export function formatDate(iso: string | null, locale: ShareLocale): string {
  if (!iso) return locale === 'he' ? '—' : '—';
  try {
    return new Date(iso).toLocaleDateString(locale === 'he' ? 'he-IL' : 'en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    });
  } catch {
    return iso.slice(0, 10);
  }
}

export function subjectLabel(subject: string | null, isHe: boolean): string {
  if (!subject) return isHe ? 'מתמטיקה' : 'Math';
  if (subject === 'hs_physics') return isHe ? 'פיזיקה' : 'Physics';
  const m = subject.match(/math_(\d)/);
  if (m) return isHe ? `מתמטיקה ${m[1]} יח'` : `Math (${m[1]}pt)`;
  return isHe ? 'מתמטיקה' : 'Math';
}

/** The public numbers the page shows (and nothing else): days studying, lessons, mastery %, last active, estimated grade. */
export function shareSummary(stats: PublicShareStats) {
  const masteryPct = Math.round(stats.mastery_avg * 100);
  const studyingDays = stats.streak_days > 0 ? stats.streak_days : stats.lessons_completed_count > 0 ? 1 : 0;
  return { masteryPct, studyingDays };
}

/**
 * AS-201: per-share title and description built ONLY from what the page itself renders publicly (heading, the summary
 * line, the estimated-grade line with its course label). No user id, name, email or answers. Same EN/HE wording as the page.
 */
export function shareMetadataText(stats: PublicShareStats, locale: ShareLocale): { title: string; description: string } {
  const isHe = locale === 'he';
  const { masteryPct, studyingDays } = shareSummary(stats);
  const last = formatDate(stats.last_active_date, locale);
  // The course label is rendered only inside the estimated-grade line, so it is used only when that line is shown.
  const shown = stats.estimated_grade != null;
  const course = shown && stats.subject ? subjectLabel(stats.subject, isHe) : null;
  const lessons = stats.lessons_completed_count;
  // AS-203: singular for 1, plural otherwise (HE "יום אחד" / "שיעור אחד" / "הושלם"; EN "1 day" / "1 lesson").
  const one = (n: number, singular: string, plural: string) => (n === 1 ? singular : plural);
  if (isHe) {
    const grade = shown ? ` · ציון משוער לבגרות${course ? ` (${course})` : ''}: ~${stats.estimated_grade}` : '';
    return {
      title: `דו״ח התקדמות · שליטה: ${masteryPct}% · ${one(lessons, 'שיעור אחד', `${lessons} שיעורים`)}${course ? ` · ${course}` : ''}`,
      description: `בלמידה כבר ${one(studyingDays, 'יום אחד', `${studyingDays} ימים`)} · ${one(lessons, 'הושלם שיעור אחד', `הושלמו ${lessons} שיעורים`)} · שליטה: ${masteryPct}% · פעילות אחרונה: ${last}${grade}`,
    };
  }
  const grade = shown ? ` · Estimated Bagrut grade${course ? ` (${course})` : ''}: ~${stats.estimated_grade}` : '';
  return {
    title: `Progress Report · Mastery: ${masteryPct}% · ${lessons} ${one(lessons, 'lesson', 'lessons')}${course ? ` · ${course}` : ''}`,
    description: `Studying for ${studyingDays} ${one(studyingDays, 'day', 'days')} · Completed ${lessons} ${one(lessons, 'lesson', 'lessons')} · Mastery: ${masteryPct}% · Last active: ${last}${grade}`,
  };
}
