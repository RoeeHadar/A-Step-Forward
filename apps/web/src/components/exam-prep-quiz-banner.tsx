'use client';

import Link from 'next/link';
import { Button } from '@asf/ui/button';
import { useLanguagePreference } from '@/hooks/use-language-preference';

const STR = {
  he: {
    title: (n: number) =>
      n <= 7 ? 'המבחן ממש קרוב. זה הזמן למבחן תרגול' : 'המבחן מתקרב. כדאי לעשות מבחן תרגול',
    body: (n: number) =>
      n <= 7
        ? `נשארו ${n} ימים ליעד. עברו על מבחן שבועי (או כמה מבחנים קצרים) כדי לזהות פערים לפני המבחן.`
        : `נשארו ${n} ימים ליעד. מומלץ להתחיל מבחני תרגול על הנושאים בתוכנית השבועית.`,
    weekQuiz: 'מבחן שבועי',
    customQuiz: 'מבחן מותאם',
  },
  en: {
    title: (n: number) =>
      n <= 7 ? 'The exam is close. Time for a practice quiz' : 'The exam is coming up. Try a practice quiz',
    body: (n: number) =>
      n <= 7
        ? `${n} days until your target. Take the week quiz (or a few short quizzes) to find gaps before the exam.`
        : `${n} days until your target. Start practice quizzes on this week's plan topics.`,
    weekQuiz: 'Week quiz',
    customQuiz: 'Custom quiz',
  },
} as const;

export function ExamPrepQuizBanner({
  ctx,
}: {
  ctx: {
    daysLeft: number;
    weekId?: string;
    weekNumber?: number;
    planId?: string;
  };
}) {
  const [lang] = useLanguagePreference('he');
  const t = STR[lang];
  const isHe = lang === 'he';

  const weekQuizHref =
    ctx.weekId && ctx.planId && ctx.weekNumber != null
      ? `/quiz/${ctx.weekId}?plan_id=${ctx.planId}&week_num=${ctx.weekNumber}`
      : '/app/quiz';

  return (
    <div
      className="panel flex flex-wrap items-center justify-between gap-4 p-5"
      dir={isHe ? 'rtl' : 'ltr'}
      role="status"
    >
      <div className="max-w-2xl">
        <h2 className="text-lg font-bold">{t.title(ctx.daysLeft)}</h2>
        <p className="mt-1 text-muted-foreground">{t.body(ctx.daysLeft)}</p>
      </div>
      <div className="flex flex-wrap gap-2">
        <Button asChild>
          <Link href={weekQuizHref}>{t.weekQuiz}</Link>
        </Button>
        <Button asChild variant="outline">
          <Link href="/app/quiz">{t.customQuiz}</Link>
        </Button>
      </div>
    </div>
  );
}
