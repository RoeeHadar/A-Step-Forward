/**
 * /app/practice/history — review past practice sessions.
 */
import Link from 'next/link';
import { redirect } from 'next/navigation';
import { getAuthContext } from '@/lib/auth';
import { listPracticeSessionsForLearner } from '@/lib/practice-session';
import { checkedCount } from '@/lib/practice-arena';
import { practiceTopicLabels } from '@/lib/practice-topics';
import { topicNames } from '@/lib/student-picture';
import { cookies } from 'next/headers';
import { LOCALE_COOKIE, resolveLocale } from '@/i18n/locale-storage';

export const dynamic = 'force-dynamic';

export default async function PracticeHistoryPage() {
  const ctx = await getAuthContext();
  if (!ctx) redirect('/sign-in');
  const cookieStore = await cookies();
  const locale = resolveLocale(cookieStore.get(LOCALE_COOKIE)?.value);
  const he = locale === 'he';

  const rows = await listPracticeSessionsForLearner(ctx.userId, 40);

  return (
    <div className="flex max-w-3xl flex-col gap-6">
      <header className="space-y-2">
        <h1 className="font-display text-3xl font-bold sm:text-4xl">
          {he ? 'היסטוריית תרגולים' : 'Practice history'}
        </h1>
        <Link href="/app/practice" className="text-link">
          {he ? 'חזרה לתרגול' : 'Back to practice'}
        </Link>
      </header>

      {!rows.length ? (
        <p className="text-sm text-muted-foreground">
          {he ? 'עדיין אין תרגולים.' : 'No sessions yet.'}
        </p>
      ) : (
        <ul className="rows">
          {rows.map((r) => {
            const labels = r.concept_filter
              ? [topicNames(r.concept_filter)[he ? 'he' : 'en']]
              : practiceTopicLabels(r.topic_ids, he ? 'he' : 'en');
            return (
              <li
                key={r.id}
                className="border-t border-border py-4"
              >
                <Link
                  href={`/app/practice/history/${r.id}`}
                  className="text-lg font-semibold underline-offset-2 hover:underline"
                >
                  {r.created_at
                    ? new Date(r.created_at).toLocaleString(he ? 'he-IL' : 'en-GB')
                    : r.id.slice(0, 8)}
                </Link>
                <p className="mt-1 text-muted-foreground">
                  {he
                    ? `${r.correct_count} נכונות מתוך ${checkedCount(r)}`
                    : `${r.correct_count} of ${checkedCount(r)} correct`}
                  {checkedCount(r) < r.attempted
                    ? he
                      ? `. לא נבדקו: ${r.attempted - checkedCount(r)}`
                      : `. Not checked: ${r.attempted - checkedCount(r)}`
                    : ''}
                  {labels.length ? `. ${labels.join(', ')}` : ''}
                </p>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}
