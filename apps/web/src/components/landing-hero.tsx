'use client';

import Link from 'next/link';
import type { ReactNode } from 'react';
import { useI18n } from '@/providers/i18n-provider';
import { COURSE_GROUPS } from '@/lib/course-index';
import { CourseRow } from '@/components/course-row';
import { TangentLab } from '@/components/tangent-lab';

const SAMPLE_LESSON = '/learn/calculus_1/concept/limits_intro';

const bagrutCourses = COURSE_GROUPS.find((group) => group.id === 'bagrut')!.courses;

/** Typeset like the lessons, without loading the maths library for two lines. */
function MathLine({ children }: { children: ReactNode }) {
  return (
    <span
      dir="ltr"
      className="text-xl sm:text-2xl"
      style={{ fontFamily: '"Cambria Math", "STIX Two Math", "Times New Roman", serif' }}
    >
      {children}
    </span>
  );
}

function Section({
  title,
  body,
  children,
}: {
  title: string;
  body: string;
  children: ReactNode;
}) {
  return (
    <div className="mx-auto grid max-w-[75rem] gap-7 px-5 py-14 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] md:gap-14 md:py-20">
      <div>
        <h2 className="text-3xl font-bold leading-tight md:text-[2.125rem]">{title}</h2>
        <p className="mt-3.5 max-w-sm text-muted-foreground">{body}</p>
      </div>
      {children}
    </div>
  );
}

export function LandingHero() {
  const { messages, locale } = useI18n();
  const t = messages.landing;
  const isHe = locale === 'he';

  return (
    <>
      <section className="band overflow-hidden">
        <div className="mx-auto grid max-w-[75rem] px-5 md:grid-cols-[minmax(0,5fr)_minmax(0,7fr)]">
          <div className="pb-8 pt-10 md:pb-16 md:pe-10 md:pt-20">
            <h1 className="text-[2.375rem] font-bold leading-[1.1] md:text-5xl lg:text-[3.625rem]">
              {t.title}
            </h1>
            <p className="mb-8 mt-5 max-w-[30em] text-xl leading-normal">{t.subtitle}</p>
            <div className="flex flex-wrap items-center gap-x-6 gap-y-3.5">
              <Link
                href="/sign-up"
                prefetch={false}
                className="inline-flex min-h-12 items-center rounded-md bg-mark px-6 font-bold text-mark-foreground transition-[filter] hover:brightness-105"
              >
                {t.planCta}
              </Link>
              <Link href={SAMPLE_LESSON} prefetch={false} className="font-bold underline underline-offset-4 hover:decoration-2">
                {t.sampleLesson}
              </Link>
            </div>
          </div>
          {/* The graph runs to the edge of the window. */}
          <div className="-mx-5 md:mx-0 md:me-[calc((min(100vw,75rem)-100vw)/2-1.25rem)]">
            <TangentLab />
          </div>
        </div>
      </section>

      <section>
        <Section title={t.coursesTitle} body={t.coursesBody}>
          <div className="rows">
            {bagrutCourses.map((course) => (
              <CourseRow
                key={course.slug}
                href={`/learn/${course.slug}`}
                code={course.code}
                name={isHe ? course.name_he : course.name_en}
                note={isHe ? course.note_he : course.note_en}
              />
            ))}
            <CourseRow
              href="/learn#university"
              code={t.universityCode}
              name={t.universityName}
              note={t.universityNote}
            />
            <CourseRow
              href="/learn#makhina"
              code={t.makhinaCode}
              name={t.makhinaName}
              note={t.makhinaNote}
            />
          </div>
        </Section>
      </section>

      <section className="bg-surface-2">
        <Section title={t.tutorTitle} body={t.tutorBody}>
          <div className="max-w-3xl self-start overflow-hidden rounded-lg bg-card">
            <div dir="ltr" className="space-y-4 px-5 py-7 sm:px-10 sm:py-9">
              <p>
                <MathLine>
                  <i>f</i>(<i>x</i>) = (3<i>x</i>
                  <sup>2</sup> + 1)<sup>4</sup>
                </MathLine>
              </p>
              <p>
                <span className="border-b-[3px] border-destructive pb-0.5">
                  <MathLine>
                    <i>f</i> ′(<i>x</i>) = 4(3<i>x</i>
                    <sup>2</sup> + 1)<sup>3</sup>
                  </MathLine>
                </span>
              </p>
            </div>
            <p className="border-t border-border px-5 py-5 text-lg font-semibold leading-normal text-destructive sm:px-10">
              {t.tutorHint}
            </p>
          </div>
        </Section>
      </section>

      <section className="band">
        <div className="mx-auto flex max-w-[75rem] flex-wrap items-center justify-between gap-6 px-5 py-14 md:py-16">
          <h2 className="max-w-2xl text-3xl font-bold leading-tight md:text-[2.125rem]">
            {t.closingTitle}
          </h2>
          <Link
            href="/sign-up"
            prefetch={false}
            className="inline-flex min-h-12 items-center rounded-md bg-mark px-6 font-bold text-mark-foreground"
          >
            {t.planCta}
          </Link>
        </div>
      </section>
    </>
  );
}
