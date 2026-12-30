'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { CourseRow } from '@/components/course-row';
import { useI18n } from '@/providers/i18n-provider';
import type { CurriculumCategory } from '@/lib/curriculum-categories';
import { getLessonCountForSection } from '@/lib/lessons-by-section';

export function CategoryPageContent({ category }: { category: CurriculumCategory }) {
  const { messages, locale } = useI18n();
  const t = messages.lessons;
  const label = locale === 'he' ? category.heLabel : category.enLabel;

  return (
    <div>
      <Link
        href="/app/lessons"
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        {t.backToCategories}
      </Link>
      <h1 className="mb-8 font-display text-3xl font-bold sm:text-4xl">{label}</h1>
      <div className="rows">
        {category.sections.map((section) => {
          const sectionLabel = locale === 'he' ? section.heLabel : section.enLabel;
          const lessonCount = getLessonCountForSection(category.id, section.id);
          const countLabel =
            lessonCount > 0
              ? t.lessonsCount.replace('{count}', String(lessonCount))
              : t.comingSoonTitle;

          return (
            <CourseRow
              key={section.id}
              href={`/app/lessons/${category.id}/${section.id}`}
              name={sectionLabel}
              count={countLabel}
            />
          );
        })}
      </div>
    </div>
  );
}
