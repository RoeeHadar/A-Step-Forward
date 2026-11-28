import type { Metadata } from 'next';
import { notFound } from 'next/navigation';
import { BagrutPageClient } from '@/components/bagrut-page-client';
import { fetchBagrutExams, fetchSubjects } from '@/lib/content-api';
import { getCategoryById, SUBJECT_TO_CATEGORY } from '@/lib/curriculum-categories';
import { getServerLocale } from '@/i18n/locale-server';
import { pageSeo } from '@/lib/seo-page';
import { seoCopy } from '@/lib/seo-copy';

export const dynamic = 'force-dynamic';

// AS-199: own title/description (course label + "Bagrut exams"), canonical + hreflang.
export async function generateMetadata({ params }: { params: Promise<{ subject: string }> }): Promise<Metadata> {
  const { subject } = await params;
  const locale = await getServerLocale();
  const category = getCategoryById(SUBJECT_TO_CATEGORY[subject] ?? subject);
  const course = category ? (locale === 'he' ? category.heLabel : category.enLabel) : subject;
  return pageSeo({
    path: `/learn/${subject}/bagrut`,
    locale,
    title: `${course} · ${seoCopy('bagrutTitle', locale)}`,
    description: seoCopy('bagrutDescription', locale, { course }),
  });
}

export default async function BagrutPage({ params }: { params: Promise<{ subject: string }> }) {
  const { subject } = await params;
  const allSubjects = await fetchSubjects();
  const exams = await fetchBagrutExams(subject);

  if (exams.length === 0) {
    const known = allSubjects.some((s) => s.subject === subject);
    if (!known) notFound();
    notFound();
  }

  return <BagrutPageClient subject={subject} exams={exams} />;
}
