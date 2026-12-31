'use client';

import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { MarkdownMath } from '@/components/markdown-math';
import { Pick } from '@/components/teacher-task-form';
import { TestOptions, TestQuestionText } from '@/components/test-question';
import { solutionText, testPoints, type TestQuestion } from '@/lib/teacher-test';
import type { TeacherTest } from '@/lib/teacher-tests';
import { useI18n } from '@/providers/i18n-provider';

/** The sheet itself is in the test's language, whatever language the site is in. */
export function TeacherTestPrint({ test, solutions }: { test: TeacherTest; solutions: boolean }) {
  const site = useI18n().locale === 'he';
  const router = useRouter();
  const { lang } = test.setup;
  const he = lang === 'he';
  const at = `/educator/tests/${test.id}`;
  return (
    <div className="mx-auto max-w-3xl">
      <div className="print:hidden">
        <Link href={at} className="text-link">
          {site ? 'חזרה לטיוטה' : 'Back to the draft'}
        </Link>
        <div className="mt-4 flex flex-wrap items-center gap-3">
          <Pick on={!solutions} onClick={() => router.replace(`${at}/print`)}>
            {site ? 'המבחן' : 'The test'}
          </Pick>
          <Pick on={solutions} onClick={() => router.replace(`${at}/print?solutions=1`)}>
            {site ? 'הפתרונות, למורה בלבד' : 'Solutions, for the teacher only'}
          </Pick>
          <button
            type="button"
            onClick={() => window.print()}
            className="min-h-11 rounded-md bg-primary px-6 font-bold text-primary-foreground"
          >
            {site ? 'להדפיס או לשמור כ-PDF' : 'Print or save as PDF'}
          </button>
        </div>
      </div>

      <article dir={he ? 'rtl' : 'ltr'} lang={lang} className="test-sheet mt-8 text-start">
        <h1 dir="auto" className="text-3xl font-bold">
          {solutions ? (he ? 'פתרונות: ' : 'Solutions: ') : ''}
          {test.title}
        </h1>
        {solutions ? null : (
          <>
            <p className="mt-2">
              {he
                ? `משך המבחן: ${test.minutes} דקות. ${testPoints(test.shared)} נקודות.`
                : `Time: ${test.minutes} minutes. ${testPoints(test.shared)} points.`}
            </p>
            {test.note ? (
              <p dir="auto" className="mt-2 whitespace-pre-line">
                {test.note}
              </p>
            ) : null}
            <p className="mt-6">{he ? 'שם: ' : 'Name: '}____________________</p>
          </>
        )}
        <ol className="mt-8 space-y-10">
          {test.shared.map((q, i) => (
            <li key={q.id}>
              {solutions ? (
                <Solution q={q} n={i + 1} lang={lang} />
              ) : (
                <>
                  <TestQuestionText n={i + 1} q={q} he={he} />
                  {q.options ? <TestOptions options={q.options} name={q.id} he={he} /> : null}
                </>
              )}
            </li>
          ))}
        </ol>
      </article>
    </div>
  );
}

function Solution({ q, n, lang }: { q: TestQuestion; n: number; lang: 'he' | 'en' }) {
  return (
    <div dir="auto">
      <h2 className="text-2xl font-bold">{lang === 'he' ? `שאלה ${n}` : `Question ${n}`}</h2>
      <MarkdownMath className="mt-2">{solutionText(q, lang)}</MarkdownMath>
      {q.rubric ? (
        <>
          <h3 className="mt-4 font-bold">{lang === 'he' ? 'חלוקת הנקודות' : 'Points'}</h3>
          <MarkdownMath>{q.rubric}</MarkdownMath>
        </>
      ) : null}
    </div>
  );
}
