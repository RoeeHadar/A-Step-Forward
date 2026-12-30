/**
 * /app/practice/history/[sessionId] — one session review for the learner.
 */
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth';
import { getPracticeSessionForLearner } from '@/lib/practice-session';
import { checkedCount } from '@/lib/practice-arena';
import { practiceTopicLabels } from '@/lib/practice-topics';
import { topicNames } from '@/lib/student-picture';
import { cookies } from 'next/headers';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/locale-storage';
import { cn } from '@/lib/utils';
import { MarkdownMath } from '@/components/markdown-math';

export const dynamic = 'force-dynamic';

export default async function PracticeSessionReviewPage({
  params,
}: {
  params: Promise<{ sessionId: string }>;
}) {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  const { sessionId } = await params;
  const row = await getPracticeSessionForLearner(ctx.userId, sessionId);
  if (!row) notFound();

  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  const he = locale === 'he';
  const labels = row.concept_filter
    ? [topicNames(row.concept_filter)[he ? 'he' : 'en']]
    : practiceTopicLabels(row.topic_ids, he ? 'he' : 'en');
  const summary = row.summary;

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="space-y-2">
        <Link
          href="/app/practice/history"
          className="text-link"
        >
          {he ? 'כל התרגולים' : 'All practice'}
        </Link>
        <h1 className="font-display text-3xl font-bold sm:text-4xl">
          {he ? 'סיכום תרגול' : 'Practice review'}
        </h1>
        <p className="text-sm text-muted-foreground">
          {he
            ? `${row.correct_count} נכונות מתוך ${checkedCount(row)}`
            : `${row.correct_count} of ${checkedCount(row)} correct`}
          {summary?.avg_process_score != null
            ? ` (${(summary.avg_process_score * 100).toFixed(0)}%)`
            : ''}
          {labels.length ? `. ${labels.join(', ')}` : ''}
        </p>
      </header>

      <ul className="space-y-4">
        {(summary?.attempts ?? row.attempt_log).map((a, i) => (
          <li
            key={`${a.item_id}-${i}`}
            className="border-t border-border pt-4"
          >
            <p
              className={cn(
                'mb-2 font-semibold',
                a.ungraded ? 'text-muted-foreground' : a.correct ? 'text-primary' : 'text-destructive',
              )}
            >
              {a.not_learned
                ? he
                  ? 'עוד לא נלמד'
                  : 'Not learned yet'
                : a.ungraded
                ? he
                  ? 'לא נבדק'
                  : 'Not checked'
                : a.correct
                  ? he
                    ? 'נכון'
                    : 'Correct'
                  : he
                    ? 'לא נכון'
                    : 'Not correct'}
              {a.process_score != null ? ` (${(a.process_score * 100).toFixed(0)}%)` : ''}
            </p>
            <div className="prose prose-sm dark:prose-invert max-w-none" dir={he ? 'rtl' : 'ltr'}>
              <MarkdownMath>{he ? a.stem_he : a.stem_en}</MarkdownMath>
            </div>
          </li>
        ))}
      </ul>
    </div>
  );
}
