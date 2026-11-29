import Link from 'next/link';
import { cache } from 'react';
import { notFound } from 'next/navigation';
import { SiteHeader } from '@/components/site-header';
import { getVisibleShareStats } from '@/lib/share-access';
import { formatDate, shareMetadataText, shareSummary, subjectLabel } from '@/lib/share-summary';
import type { Metadata } from 'next';
import { getServerLocale } from '@/i18n/locale-server';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

export const dynamic = 'force-dynamic';

// AS-201: one loader per request for generateMetadata and the page (React cache), so the metadata adds no DB query.
// AS-204: the loader applies the /u/[username] stats rule; a viewer who may not see the stats gets the unknown-id result.
const loadShare = cache((userId: string) => getVisibleShareStats(userId));

// AS-199: own title/description, canonical + hreflang for a shared progress page. AS-201: the text comes from the share.
export async function generateMetadata({ params }: { params: Promise<{ userId: string }> }): Promise<Metadata> {
  const { userId } = await params;
  const locale = await getServerLocale();
  const stats = await loadShare(userId);
  const text = stats
    ? shareMetadataText(stats, locale)
    : { title: seoCopy('shareTitle', locale), description: seoCopy('shareDescription', locale) };
  return pageSeo({
    path: `/progress/share/${encodeURIComponent(userId)}`,
    locale,
    title: text.title,
    description: text.description,
  });
}

export default async function PublicProgressSharePage({
  params,
}: {
  params: Promise<{ userId: string }>;
}) {
  const { userId } = await params;
  const locale = await getServerLocale();
  const isHe = locale === 'he';
  const stats = await loadShare(userId);

  if (!stats) notFound();

  const { masteryPct, studyingDays } = shareSummary(stats);

  return (
    <div className="flex min-h-screen flex-col bg-background">
      <SiteHeader />
      <main
        className="mx-auto w-full max-w-lg flex-1 px-4 py-12"
        dir={isHe ? 'rtl' : 'ltr'}
      >
        <h1 className="font-display text-3xl font-bold">
          {isHe ? 'דו״ח התקדמות' : 'Progress Report'}
        </h1>
        <p className="mt-2 text-sm text-muted-foreground">
          {isHe
            ? 'סיכום למידה — ללא פרטים אישיים'
            : 'Learning summary — no personal details'}
        </p>

        <div className="card-punch mt-8 space-y-4 rounded-2xl p-6">
          <p className="text-base leading-relaxed text-foreground">
            {isHe ? (
              <>
                {/* AS-203: singular for 1 (HE "יום אחד" / "הושלם שיעור אחד"); same text nodes as before for other counts. */}
                בלמידה כבר <strong>{studyingDays === 1 ? 'יום אחד' : studyingDays}</strong>
                {`${studyingDays === 1 ? '' : ' ימים'} · ${stats.lessons_completed_count === 1 ? 'הושלם' : 'הושלמו'}`}{' '}
                <strong>{stats.lessons_completed_count === 1 ? 'שיעור אחד' : stats.lessons_completed_count}</strong>
                {`${stats.lessons_completed_count === 1 ? '' : ' שיעורים'} · שליטה:`}{' '}
                <strong>{masteryPct}%</strong> · פעילות אחרונה:{' '}
                <strong>{formatDate(stats.last_active_date, locale)}</strong>
              </>
            ) : (
              <>
                Studying for <strong>{studyingDays}</strong>
                {` ${studyingDays === 1 ? 'day' : 'days'} · Completed`}{' '}
                <strong>{stats.lessons_completed_count}</strong>
                {` ${stats.lessons_completed_count === 1 ? 'lesson' : 'lessons'} · Mastery:`}{' '}
                <strong>{masteryPct}%</strong> · Last active:{' '}
                <strong>{formatDate(stats.last_active_date, locale)}</strong>
              </>
            )}
          </p>

          {stats.estimated_grade != null ? (
            <div className="border-t border-border pt-3">
              <p className="text-sm font-semibold text-foreground">
                {isHe ? 'ציון משוער לבגרות' : 'Estimated Bagrut grade'}
                {stats.subject ? ` (${subjectLabel(stats.subject, isHe)})` : ''}
              </p>
              <p className="mt-1 text-2xl font-bold text-primary">
                ~{stats.estimated_grade}
              </p>
            </div>
          ) : null}

          {stats.week_activity.length === 7 ? (
            <div className="border-t border-border pt-3">
              <p className="mb-2 text-xs font-medium uppercase tracking-wide text-muted-foreground">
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

        <div className="mt-8 text-center">
          <Link
            href="/onboarding"
            className="inline-flex rounded-lg bg-gradient-to-r from-primary to-accent-magenta px-5 py-2.5 text-sm font-semibold text-primary-foreground"
          >
            {isHe ? 'התחילו את מסע הלמידה שלכם' : 'Start your own learning journey'}
          </Link>
        </div>
      </main>
    </div>
  );
}
