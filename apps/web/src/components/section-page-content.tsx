'use client';

import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Button } from '@asf/ui/button';
import { CourseRow } from '@/components/course-row';
import { useI18n } from '@/providers/i18n-provider';
import type { CurriculumCategory, CurriculumSection } from '@/lib/curriculum-categories';
import type { LessonSummary } from '@/lib/lessons-by-section';
import { pickLessonText } from '@/lib/lesson-locale';

export function SectionPageContent({
  category,
  section,
  lessons,
}: {
  category: CurriculumCategory;
  section: CurriculumSection;
  lessons: LessonSummary[];
}) {
  const { messages, locale } = useI18n();
  const t = messages.lessons;
  const dashboard = messages.dashboard;
  const categoryLabel = locale === 'he' ? category.heLabel : category.enLabel;
  const sectionLabel = locale === 'he' ? section.heLabel : section.enLabel;

  return (
    <div>
      <Link
        href={`/app/lessons/${category.id}`}
        className="mb-3 inline-flex min-h-11 items-center gap-2 text-muted-foreground hover:text-foreground"
      >
        <ArrowLeft className="h-4 w-4 rtl:rotate-180" aria-hidden />
        {t.backTo} {categoryLabel}
      </Link>
      <h1 className="mb-8 font-display text-3xl font-bold sm:text-4xl">{sectionLabel}</h1>

      {lessons.length > 0 ? (
        <div className="rows">
          {lessons.map((lesson) => (
            <CourseRow
              key={lesson.id}
              href={`/app/lessons/l/${lesson.id}`}
              name={pickLessonText(locale, lesson.title_he, lesson.title)}
              count={`${lesson.est_minutes} ${dashboard.minutes}`}
            />
          ))}
        </div>
      ) : (
        <div className="border-t border-border pt-6">
          <p className="text-lg text-muted-foreground">{t.comingSoonHeading}</p>
          <Button asChild className="mt-4">
            <Link href={`/app/chat/tutor?topic=${encodeURIComponent(section.id)}`}>{t.comingSoonCta}</Link>
          </Button>
        </div>
      )}
    </div>
  );
}
