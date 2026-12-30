'use client';

import { useLanguagePreference } from '@/hooks/use-language-preference';
import type { DailyActivity, WeeklyRecap } from '@/lib/neon-db';

/**
 * 30-day activity heatmap + this-week recap, sat on /dashboard.
 *
 * The heatmap renders a fixed-width grid (oldest → newest) coloured by
 * activity intensity (chat + concept touches + atom practice combined).
 * The recap shows aggregated counts for the current ISO week so the user
 * has a "what did I actually do this week" panel — same as GitHub's
 * contributions surface, but for learning.
 *
 * No interactivity beyond tooltips; data comes from server props.
 */
const STR = {
  he: {
    title: 'הפעילות שלך',
    last_30: '30 הימים האחרונים',
    no_data: 'עוד אין פעילות. השיעור הראשון יצבע כאן משבצת.',
    intensity: (n: number) =>
      n === 0 ? 'אין פעילות' : n === 1 ? 'פעולה אחת' : `${n} פעולות`,
    this_week: 'השבוע',
    chat_turns: 'הודעות צ׳אט',
    concepts: 'נושאים שנגעת בהם',
    atoms: 'מיומנויות שתורגלו',
    mastery_gain: 'נקודות שליטה נצברו',
    best_day: 'היום הכי פעיל',
    best_none: 'אין יום בולט',
    day_count: (n: number) => `${n} פעולות`,
  },
  en: {
    title: 'Your activity',
    last_30: 'Last 30 days',
    no_data: 'No activity yet. Your first lesson will fill in a square.',
    intensity: (n: number) =>
      n === 0 ? 'no activity' : n === 1 ? '1 action' : `${n} actions`,
    this_week: 'This week',
    chat_turns: 'chat messages',
    concepts: 'concepts touched',
    atoms: 'skills practised',
    mastery_gain: 'mastery points',
    best_day: 'Best day',
    best_none: 'No standout day yet',
    day_count: (n: number) => `${n} actions`,
  },
} as const;

function levelOf(count: number): 0 | 1 | 2 | 3 | 4 {
  if (count <= 0) return 0;
  if (count <= 1) return 1;
  if (count <= 3) return 2;
  if (count <= 6) return 3;
  return 4;
}

const LEVEL_CLASSES: Record<number, string> = {
  0: 'bg-surface-2',
  1: 'bg-primary/20',
  2: 'bg-primary/40',
  3: 'bg-primary/70',
  4: 'bg-primary',
};

function formatShortDate(iso: string, isHe: boolean): string {
  try {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString(
      isHe ? 'he-IL' : 'en-GB',
      { month: 'short', day: 'numeric' },
    );
  } catch {
    return iso;
  }
}

export function ActivityHeatmap({
  daily,
  weekly,
}: {
  daily: DailyActivity[];
  weekly: WeeklyRecap;
}) {
  const [lang] = useLanguagePreference('he');
  const t = STR[lang];
  const isHe = lang === 'he';

  const hasData = daily.some((d) => d.count > 0);

  return (
    <section className="rounded-lg bg-card p-5 md:p-7" dir={isHe ? 'rtl' : 'ltr'}>
      <h2 className="font-display text-2xl font-bold">{t.title}</h2>
      <p className="text-muted-foreground">{t.last_30}</p>
      <div className="mt-4 space-y-5">
        {/* Heatmap: 30-cell grid, oldest → newest. The grid is always shown
            LTR (calendars read left → right in both languages here), and we
            render in chronological order so it's intuitive regardless of UI dir. */}
        <div
          className="grid max-w-md grid-cols-[repeat(10,minmax(0,1fr))]"
          dir="ltr"
          aria-label={t.title}
        >
          {daily.map((d) => {
            const lvl = levelOf(d.count);
            const label = `${formatShortDate(d.date, isHe)}: ${t.intensity(d.count)}`;
            return (
              <div
                key={d.date}
                className={`-mb-px -me-px aspect-square border border-border ${LEVEL_CLASSES[lvl]}`}
                title={label}
                aria-label={label}
              />
            );
          })}
        </div>

        {!hasData && (
          <p className="text-sm text-muted-foreground">{t.no_data}</p>
        )}

        <div>
          <p className="mb-2 font-semibold">
            {t.this_week}
          </p>
          <div className="grid grid-cols-2 gap-2 text-sm sm:grid-cols-4">
            <Stat label={t.chat_turns} value={weekly.chat_turns} />
            <Stat label={t.concepts} value={weekly.concepts_touched} />
            <Stat label={t.atoms} value={weekly.atoms_practiced} />
            <Stat label={t.mastery_gain} value={weekly.mastery_gain} />
          </div>
          <p className="mt-3 text-xs text-muted-foreground">
            {weekly.best_day
              ? `${t.best_day}: ${formatShortDate(weekly.best_day.date, isHe)}: ${t.day_count(weekly.best_day.count)}`
              : t.best_none}
          </p>
        </div>
      </div>
    </section>
  );
}

function Stat({ label, value }: { label: string; value: number }) {
  return (
    <div>
      <div className="font-display text-2xl font-bold tabular-nums">{value}</div>
      <div className="text-xs text-muted-foreground">
        {label}
      </div>
    </div>
  );
}
