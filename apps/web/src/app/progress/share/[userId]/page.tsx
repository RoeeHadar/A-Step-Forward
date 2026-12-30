import Link from 'next/link';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { getPublicShareStats } from '@/lib/neon-db';
import { getServerLocale } from '@/i18n/locale-server';

export const dynamic = 'force-dynamic';

function formatDate(iso: string | null, locale: 'he' | 'en'): string {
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

function subjectLabel(subject: string | null, isHe: boolean): string {
  if (!subject) return isHe ? 'מתמטיקה' : 'Math';
  if (subject === 'hs_physics') return isHe ? 'פיזיקה' : 'Physics';
  const m = subject.match(/math_(\d)/);
  if (m) return isHe ? `מתמטיקה ${m[1]} יח'` : `Math (${m[1]}pt)`;
  return isHe ? 'מתמטיקה' : 'Math';
}

export default async function PublicProgressSharePage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const locale = await getServerLocale();
  const isHe = locale === 'he';
  const stats = await getPublicShareStats(userId);

  if (!stats) notFound();

  const masteryPct = Math.round(stats.mastery_avg * 100);
  const studyingDays = stats.streak_days > 0 ? stats.streak_days : stats.lessons_completed_count > 0 ? 1 : 0;

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main
        className="mx-auto w-full max-w-lg flex-1 px-4 py-12"
        dir={isHe ? 'rtl' : 'ltr'}
      >
        <h1 className="font-display text-3xl font-bold sm:text-4xl">
          {isHe ? 'דו״ח התקדמות' : 'Progress Report'}
        </h1>
        <p className="mt-2 text-lg text-muted-foreground">
          {isHe
            ? 'סיכום למידה, ללא פרטים אישיים'
            : 'A learning summary with no personal details'}
        </p>

        <div className="mt-8 space-y-6">
          <dl className="divide-y divide-border border-y border-border">
            {[
              [isHe ? 'ימי לימוד' : 'Days studying', studyingDays],
              [isHe ? 'שיעורים שהושלמו' : 'Lessons finished', stats.lessons_completed_count],
              [isHe ? 'שליטה' : 'Mastery', `${masteryPct}%`],
              [isHe ? 'פעילות אחרונה' : 'Last active', formatDate(stats.last_active_date, locale)],
            ].map(([label, value]) => (
              <div key={label} className="flex items-baseline justify-between gap-4 py-3">
                <dt className="text-muted-foreground">{label}</dt>
                <dd className="font-display text-xl font-bold">{value}</dd>
              </div>
            ))}
          </dl>

          {stats.estimated_grade != null ? (
            <div>
              <p className="text-sm font-semibold text-foreground">
                {isHe ? 'ציון משוער לבגרות' : 'Estimated Bagrut grade'}
                {stats.subject ? ` (${subjectLabel(stats.subject, isHe)})` : ''}
              </p>
              <p className="mt-1 font-display text-4xl font-bold">
                ~{stats.estimated_grade}
              </p>
            </div>
          ) : null}

          {stats.week_activity.length === 7 ? (
            <div>
              <p className="mb-2 text-muted-foreground">
                {isHe ? 'פעילות שבועית' : 'Week activity'}
              </p>
              <div className="flex gap-1.5">
                {stats.week_activity.map((active, i) => (
                  <div
                    key={i}
                    className={`h-6 w-6 rounded-sm ${active ? 'bg-primary' : 'bg-muted'}`}
                    title={active ? (isHe ? 'פעיל' : 'Active') : (isHe ? 'לא פעיל' : 'Inactive')}
                  />
                ))}
              </div>
            </div>
          ) : null}
        </div>

        <div className="mt-10">
          <Link
            href="/onboarding"
            className="inline-flex rounded-md bg-primary px-5 py-2.5 font-semibold text-primary-foreground"
          >
            {isHe ? 'התחילו ללמוד' : 'Start learning'}
          </Link>
        </div>
      </main>
    </div>
  );
}
