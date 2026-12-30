import { Fragment } from 'react';
import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { auth } from '@clerk/nextjs/server';
import { LocalizedSubjectLabel } from '@/components/localized-subject-label';
import {
  dbConfigured,
  fetchLessonByConceptId,
  fetchLessonById,
  getLearnerProfile,
  type LessonPointsLevel,
} from '@/lib/neon-db';
import kg from '@/lib/kg-data.json';
import { LessonPageClient } from '@/components/lesson-page-client';
import { withConceptLinks } from '@/lib/lesson-concept-refs';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { getLessonIndexEntry } from '@/lib/lesson-index';
import { isConceptInBundle } from '@/lib/lesson-bundle-membership';
import { MathGlossaryPanel } from '@/components/math-glossary-panel';
import {
  resolveConceptTitles,
  pickConceptTitle,
  isCatalogTitleConcept,
} from '@/lib/concept-display-names';
import { isConceptInCurriculumCatalog } from '@/lib/curriculum-categories';
import { droppedFrom2027 } from '@/lib/school-scope';

export const dynamic = 'force-dynamic';

interface KgConcept {
  id: string;
  name: string;
  name_he: string | null;
  subject: string;
  level: string;
  prerequisites: string[];
}

const kgById: Record<string, KgConcept> = Object.fromEntries(
  ((kg as { concepts: KgConcept[] }).concepts).map((c) => [c.id, c]),
);

/** Legacy / catalog slugs that differ from the canonical lesson concept_id. */
import {
  aliasRedirectTarget,
  resolveLessonConceptId,
  resolveVariantLessonId,
  variantLessonIds,
} from '@/lib/lesson-concept-resolve';

/** Level values the user can explicitly select via the ?level= toggle. */
const LEVEL_QUERY_OVERRIDES = new Set<LessonPointsLevel>(['3pt', '4pt', '5pt', 'uni']);

function parseLevelQueryParam(
  value: string | string[] | undefined,
): LessonPointsLevel | null {
  const raw = Array.isArray(value) ? value[0] : value;
  if (!raw) return null;
  const normalized = raw.trim().toLowerCase();
  return LEVEL_QUERY_OVERRIDES.has(normalized as LessonPointsLevel)
    ? (normalized as LessonPointsLevel)
    : null;
}

export default async function ConceptPage({
  params,
  searchParams,
}: {
  params: Promise<{ subject: string; conceptId: string }>;
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const { subject, conceptId: rawConceptId } = await params;
  const resolvedSearchParams = await searchParams;
  const levelOverride = parseLevelQueryParam(resolvedSearchParams.level);

  const redirectTarget = aliasRedirectTarget(rawConceptId);
  if (redirectTarget) {
    const qs = new URLSearchParams();
    for (const [key, value] of Object.entries(resolvedSearchParams)) {
      const raw = Array.isArray(value) ? value[0] : value;
      if (raw) qs.set(key, raw);
    }
    const suffix = qs.toString() ? `?${qs.toString()}` : '';
    redirect(`/learn/${subject}/concept/${redirectTarget}${suffix}`);
  }

  const conceptId = rawConceptId;
  const canonicalLessonId = resolveLessonConceptId(conceptId);
  const locale = await getServerLocale();
  const t = getMessages(locale).learn;
  const concept = kgById[conceptId];

  // Infer level from subject slug so unauthenticated users get correct section gating
  function levelFromSubjectSlug(slug: string): LessonPointsLevel | null {
    if (slug.includes('3')) return '3pt';
    if (slug.includes('4')) return '4pt';
    if (slug.includes('5')) return '5pt';
    if (slug.toLowerCase().includes('phys')) return 'hs_physics';
    if (slug.toLowerCase().includes('bio')) return '4pt';
    return null;
  }

  // Resolve learner level — prefer authenticated profile, fall back to URL slug
  let learnerLevel: LessonPointsLevel | null = levelFromSubjectSlug(subject);
  try {
    const { userId } = await auth();
    if (userId) {
      const profile = await getLearnerProfile(userId);
      const pg = profile?.points_group ?? null;
      if (pg) {
        const raw = String(pg).trim().toLowerCase();
        const num = raw.replace(/pt$/i, '').trim();
        if (num === '3') learnerLevel = '3pt';
        else if (num === '4') learnerLevel = '4pt';
        else if (num === '5') learnerLevel = '5pt';
        else if (raw === 'calc1' || raw === 'calc2' || raw === 'la' || raw === 'university') {
          learnerLevel = 'uni';
        }
      } else if (profile?.goal) {
        const g = profile.goal.toLowerCase();
        if (g.includes('3')) learnerLevel = '3pt';
        else if (g.includes('4')) learnerLevel = '4pt';
        else if (g.includes('5')) learnerLevel = '5pt';
        else if (g.includes('phys')) learnerLevel = 'hs_physics';
        else if (
          g.includes('calc') ||
          g.includes('university') ||
          g.includes('אוניבר') ||
          g.includes('linear algebra') ||
          g.includes('אלגברה לינארית')
        ) {
          learnerLevel = 'uni';
        }
      }
    }
  } catch {
    // Auth not available — slug-based level already set above
  }

  if (levelOverride) {
    learnerLevel = levelOverride;
  }

  // Lesson is the new authoritative source. If it exists, render it instead
  // of the wiki-style explanation. Prefer a per-track variant (`<canonical>__<track>`)
  // matching the learner's level, then fall back to the canonical lesson.
  const variantLessonId = resolveVariantLessonId(conceptId, learnerLevel);
  const [lessonData] = await Promise.all([
    (async () => {
      if (variantLessonId !== canonicalLessonId) {
        const variant = await fetchLessonById(variantLessonId);
        if (variant) return variant;
      }
      const byCanonical = await fetchLessonByConceptId(canonicalLessonId);
      if (byCanonical) return byCanonical;
      if (canonicalLessonId !== conceptId) {
        return fetchLessonByConceptId(conceptId);
      }
      return null;
    })(),
  ]);

  const indexEntry =
    getLessonIndexEntry(variantLessonId) ??
    getLessonIndexEntry(conceptId) ??
    getLessonIndexEntry(canonicalLessonId);
  const hasDirectLesson =
    Boolean(indexEntry) ||
    isConceptInBundle(variantLessonId) ||
    isConceptInBundle(conceptId) ||
    Boolean(
      lessonData &&
        (lessonData.lesson.concept_id === conceptId ||
          lessonData.lesson.concept_id === variantLessonId ||
          lessonData.lesson.concept_id === canonicalLessonId),
    );
  const hasAuthoredLesson = hasDirectLesson;

  // Catalog-listed syllabus topics (and title-only stubs) must render a coming-soon
  // page instead of a hard 404 — they appear as clickable cards on /learn grids.
  const inCatalog =
    isConceptInCurriculumCatalog(conceptId) ||
    isConceptInCurriculumCatalog(canonicalLessonId) ||
    isCatalogTitleConcept(conceptId) ||
    isCatalogTitleConcept(canonicalLessonId);

  if (!concept && !hasAuthoredLesson && !inCatalog) {
    notFound();
  }

  const titles = resolveConceptTitles(conceptId, {
    title_en: lessonData?.lesson.title_en ?? indexEntry?.title_en ?? null,
    title_he: lessonData?.lesson.title_he ?? indexEntry?.title_he ?? concept?.name_he ?? null,
  });
  const conceptName = pickConceptTitle(titles, locale);

  const prerequisites = concept?.prerequisites ?? [];
  const dropped = droppedFrom2027(conceptId, learnerLevel);

  const tutorHref = `/app/chat/tutor?topic=${encodeURIComponent(conceptId)}`;
  const subjectLink = (
    <Link href={`/learn/${subject}`} prefetch={false} className="text-link">
      {t.moreIn} <LocalizedSubjectLabel subject={subject} />
    </Link>
  );
  const header = (
    <header>
      <nav className="text-muted-foreground">
        <Link href={`/learn/${subject}`} prefetch={false} className="hover:text-foreground hover:underline">
          <LocalizedSubjectLabel subject={subject} />
        </Link>
      </nav>
      <h1 className="mt-1.5 text-4xl font-bold leading-tight md:text-5xl">{conceptName}</h1>
      {prerequisites.length > 0 ? (
        <p className="mt-4">
          {t.prerequisites}:{' '}
          {prerequisites.map((p, i) => (
            <Fragment key={p}>
              {i > 0 ? ', ' : ''}
              <Link
                href={`/learn/${subject}/concept/${p}`}
                prefetch={false}
                className="text-primary underline underline-offset-4"
              >
                {pickConceptTitle(resolveConceptTitles(p), locale)}
              </Link>
            </Fragment>
          ))}
        </p>
      ) : null}
      {dropped ? (
        <p className="mt-4 max-w-2xl border-s-4 border-mark ps-4">
          {dropped.whole
            ? t.notIn2027Whole
            : t.notIn2027Part.replace('{part}', dropped[locale === 'he' ? 'he' : 'en'])}
        </p>
      ) : null}
    </header>
  );

  return (
    <div className="mx-auto w-full max-w-[75rem] px-5 py-8 md:py-12">
      {lessonData && hasDirectLesson ? (
        <LessonPageClient
          data={withConceptLinks(lessonData, subject)}
          conceptId={conceptId}
          learnerLevel={learnerLevel}
          variantTracks={variantLessonIds(conceptId).map((v) => v.track)}
          header={header}
          subjectLink={subjectLink}
        />
      ) : (
        <div className="max-w-2xl">
          {header}
          <h2 className="mt-10 text-2xl font-bold">
            {hasAuthoredLesson
              ? dbConfigured
                ? t.noExplanationIngested
                : t.dbNotConnected
              : t.comingSoonPageTitle}
          </h2>
          <p className="mt-2 text-muted-foreground">
            {hasAuthoredLesson
              ? dbConfigured
                ? t.tutorReadyHint
                : t.dbSetupHint
              : t.comingSoonTutorReady}
          </p>
          <div className="mt-6 flex flex-wrap items-center gap-x-6 gap-y-3">
            <Link
              href={tutorHref}
              prefetch={false}
              className="inline-flex min-h-11 items-center rounded-md bg-primary px-5 font-bold text-primary-foreground transition-[filter] hover:brightness-110"
            >
              {t.chatWithTutorAboutTopic}
            </Link>
            {subjectLink}
          </div>
        </div>
      )}

      <MathGlossaryPanel locale={locale} />
    </div>
  );
}
