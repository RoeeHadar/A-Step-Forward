import { auth } from '@clerk/nextjs/server';
import { CourseRow } from '@/components/course-row';
import { fetchSubjects } from '@/lib/content-api';
import { COURSE_GROUPS } from '@/lib/course-index';
import { getServerLocale } from '@/i18n/locale-server';

export const dynamic = 'force-dynamic';

export default async function LearnPage() {
  const locale = await getServerLocale();
  const isHe = locale === 'he';
  const { userId } = await auth();
  const signedIn = Boolean(userId);
  const subjects = await fetchSubjects();
  const sectionCount = new Map(subjects.map((s) => [s.subject, s.section_count]));

  const intro = signedIn
    ? isHe
      ? 'בוחרים נושא וממשיכים מהמקום שבו עצרתם.'
      : 'Pick a topic and carry on from where you stopped.'
    : isHe
      ? 'אפשר לקרוא את כל השיעורים בלי הרשמה.'
      : 'Every lesson is open to read without signing up.';

  return (
    <div className="mx-auto w-full max-w-[75rem] px-5 py-10 md:py-16">
      <header className="mb-10 md:mb-14">
        <h1 className="text-4xl font-bold leading-tight md:text-5xl">
          {isHe ? 'לימוד' : 'Learn'}
        </h1>
        <p className="mt-3 max-w-2xl text-xl text-muted-foreground">{intro}</p>
      </header>

      <div className="space-y-14 md:space-y-20">
        {COURSE_GROUPS.map((group) => {
          const note = isHe ? group.note_he : group.note_en;
          return (
            <section
              key={group.id}
              id={group.id}
              className="grid gap-5 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] md:gap-14"
            >
              <div>
                <h2 className="text-2xl font-bold">{isHe ? group.title_he : group.title_en}</h2>
                {note ? (
                  <p className="mt-2.5 max-w-sm text-sm text-muted-foreground">{note}</p>
                ) : null}
              </div>
              <div className="rows">
                {group.courses.map((course) => {
                  const count = sectionCount.get(course.slug) ?? 0;
                  return (
                    <CourseRow
                      key={course.slug}
                      href={`/learn/${course.slug}`}
                      code={course.code}
                      name={isHe ? course.name_he : course.name_en}
                      note={isHe ? course.note_he : course.note_en}
                      count={
                        count > 0 ? (isHe ? `${count} פרקים` : `${count} sections`) : undefined
                      }
                    />
                  );
                })}
              </div>
            </section>
          );
        })}
      </div>
    </div>
  );
}
