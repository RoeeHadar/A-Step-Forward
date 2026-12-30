import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { currentUser } from '@clerk/nextjs/server';
import { cn } from '@asf/ui';
import { fetchBagrutExams, fetchSubjects } from '@/lib/content-api';
import { LocalizedSubjectLabel } from '@/components/localized-subject-label';
import {
  fetchConceptsWithExplanations,
  fetchLessonMetaByConceptIds,
  fetchConceptMasteryBulk,
} from '@/lib/neon-db';
import { getLessonIndexEntry } from '@/lib/lesson-index';
import { isConceptInBundle } from '@/lib/lesson-bundle-membership';
import kg from '@/lib/kg-data.json';
import { getCategoryById, SUBJECT_TO_CATEGORY } from '@/lib/curriculum-categories';
import { droppedFrom2027 } from '@/lib/school-scope';
import { resolveConceptAlias, dedupeConceptIdsForCatalog, resolveConceptAliasCanonical } from '@/lib/concept-aliases';
import { resolveLessonConceptId } from '@/lib/lesson-concept-resolve';
import { getServerLocale } from '@/i18n/locale-server';
import { getMessages } from '@/i18n/messages';
import { resolveConceptTitles, pickConceptTitle } from '@/lib/concept-display-names';

export const dynamic = 'force-dynamic';

interface KgConcept {
  id: string;
  name: string;
  name_he: string | null;
  subject: string;
}
const kgConcepts: KgConcept[] = (kg as { concepts: KgConcept[] }).concepts;

function hasHebrewText(value: string | null | undefined): boolean {
  return Boolean(value && /[\u0590-\u05FF]/.test(value));
}

function resolveConceptForCatalog(
  id: string,
  kgById: Map<string, KgConcept>,
  kgSubject: 'math' | 'physics' | null,
): KgConcept {
  const aliasId = resolveConceptAlias(id);
  const indexEntry =
    getLessonIndexEntry(id) ??
    getLessonIndexEntry(aliasId) ??
    getLessonIndexEntry(resolveConceptAlias(aliasId));
  const fromKg = kgById.get(id) ?? kgById.get(aliasId);

  const titleEn = indexEntry?.title_en ?? fromKg?.name ?? id.replace(/_/g, ' ');
  const titleHe =
    (hasHebrewText(indexEntry?.title_he) ? indexEntry!.title_he : null) ??
    (hasHebrewText(fromKg?.name_he) ? fromKg!.name_he : null);

  if (fromKg) {
    return { ...fromKg, id, name: titleEn, name_he: titleHe };
  }

  return {
    id,
    name: titleEn,
    name_he: titleHe,
    subject: kgSubject ?? 'math',
  };
}

// Legacy allowlists removed — curriculum category concept_ids drive all tracks.

interface UiSubjectFilter {
  kgSubject: 'math' | 'physics' | null;
  conceptAllowlist: string[];
  categoryId: string;
  recognized: boolean;
}

function uiSubjectFilter(uiSubject: string): UiSubjectFilter {
  const categoryId = SUBJECT_TO_CATEGORY[uiSubject] ?? uiSubject;
  const category = getCategoryById(categoryId);
  if (category) {
    const isPhysics = categoryId === 'hs_physics'
      || categoryId === 'university_physics_1'
      || categoryId === 'university_physics_2';
    return {
      kgSubject: isPhysics ? 'physics' : 'math',
      conceptAllowlist: category.concept_ids,
      categoryId: category.id,
      recognized: true,
    };
  }
  if (uiSubject === 'math') return { kgSubject: 'math', conceptAllowlist: [], categoryId: '', recognized: false };
  if (uiSubject === 'physics') return { kgSubject: 'physics', conceptAllowlist: [], categoryId: '', recognized: false };
  return { kgSubject: null, conceptAllowlist: [], categoryId: '', recognized: false };
}

/** Mastery score thresholds */
function masteryStatus(score: number | undefined): 'done' | 'in_progress' | 'needs_review' | null {
  if (score === undefined) return null;
  if (score >= 0.70) return 'done';
  if (score >= 0.40) return 'in_progress';
  return 'needs_review';
}

/** Themed section headers for physics subjects grouped by questionnaire */
const PHYSICS_SECTION_THEMES: Record<string, { label_en: string; label_he: string }> = {
  mechanics_hs: { label_en: 'Mechanics', label_he: 'מכניקה' },
  electricity_hs: { label_en: 'Electricity & Magnetism', label_he: 'חשמל ומגנטיות' },
  radiation_matter_hs: { label_en: 'Radiation & Modern Physics', label_he: 'קרינה ופיזיקה מודרנית' },
  research_lab_hs: { label_en: 'Research & Lab', label_he: 'מחקר ומעבדה' },
  // University Physics 1 — mechanics-focused sections
  kinematics_dynamics_uni: { label_en: 'Kinematics & Dynamics', label_he: 'קינמטיקה ודינמיקה' },
  energy_momentum_uni: { label_en: 'Energy & Momentum', label_he: 'אנרגיה ותנע' },
  rigid_body_statics_uni: { label_en: 'Rigid Body & Statics', label_he: 'גוף קשיח ושיווי משקל' },
  rotation_angular_momentum_uni: { label_en: 'Rotation & Angular Momentum', label_he: 'סיבוב ותנע זוויתי' },
  systems_of_particles_uni: { label_en: 'Systems of Particles', label_he: 'מערכות חלקיקים' },
  oscillations_uni: { label_en: 'Oscillations', label_he: 'תנודות' },
  fluids_uni: { label_en: 'Fluids', label_he: 'פלואידים' },
};

function isPhysicsSubject(categoryId: string): boolean {
  return categoryId === 'hs_physics'
    || categoryId === 'university_physics_1'
    || categoryId === 'high_school_physics';
}

function physicsSectionHeader(
  sectionId: string,
  fallbackEn: string,
  fallbackHe: string,
  isHe: boolean,
): string {
  const theme = PHYSICS_SECTION_THEMES[sectionId];
  if (!theme) return isHe ? fallbackHe : fallbackEn;
  return isHe ? theme.label_he : theme.label_en;
}

const SUBJECT_ALIASES: Record<string, string> = {
  'high-school-math-3-pts': 'high_school_math_3pt',
  'high-school-math-4-pts': 'high_school_math_4pt',
  'high-school-math-5-pts': 'high_school_math_5pt',
  'high_school_math_3_points': 'high_school_math_3pt',
  'high_school_math_4_points': 'high_school_math_4pt',
  'high_school_math_5_points': 'high_school_math_5pt',
  'hs-math-3': 'high_school_math_3pt',
  'hs-math-4': 'high_school_math_4pt',
  'hs-math-5': 'high_school_math_5pt',
  'math-hs-3': 'high_school_math_3pt',
  hs_math_3: 'high_school_math_3pt',
  hs_math_4: 'high_school_math_4pt',
  hs_math_5: 'high_school_math_5pt',
  'physics-hs': 'hs_physics',
  physics_high_school: 'hs_physics',
  high_school_physics: 'hs_physics',
  physics_1: 'university_physics_1',
  physics_2: 'university_physics_2',
  calculus: 'calculus_1',
  university_prep: 'makhina',
  physics_pre_university: 'makhina_physics',
  math_pre_university: 'makhina',
};

export default async function SubjectPage({ params }: { params: Promise<{ subject: string }> }) {
  const { subject } = await params;

  if (SUBJECT_ALIASES[subject]) {
    redirect(`/learn/${SUBJECT_ALIASES[subject]}`);
  }

  const locale = await getServerLocale();
  const t = getMessages(locale).learn;
  const isHe = locale === 'he';
  const allSubjects = await fetchSubjects();
  const known = allSubjects.some((s) => s.subject === subject);

  const filter = uiSubjectFilter(subject);
  const kgById = new Map(kgConcepts.map((c) => [c.id, c]));

  const conceptsForSubject = dedupeConceptIdsForCatalog(filter.conceptAllowlist).map((id) =>
    resolveConceptForCatalog(id, kgById, filter.kgSubject),
  );

  const conceptIds = conceptsForSubject.map((c) => c.id);
  const [bagrut, coverage, lessonMeta, clerkUser] = await Promise.all([
    fetchBagrutExams(subject),
    fetchConceptsWithExplanations(conceptIds),
    fetchLessonMetaByConceptIds(conceptIds),
    currentUser().catch(() => null),
  ]);

  // Fetch mastery if user is logged in
  const learnerId = clerkUser?.id ?? null;
  const masteryMap = learnerId
    ? await fetchConceptMasteryBulk(learnerId, conceptIds)
    : new Map<string, { score: number; data_points: number; last_activity: string | null; concept_id: string }>();

  const conceptsWithCoverage = conceptsForSubject
    .map((c) => {
      const lessonId = resolveLessonConceptId(c.id);
      const meta = lessonMeta.get(c.id) ?? lessonMeta.get(lessonId);
      const ownIndex = getLessonIndexEntry(c.id);
      const hasDirectLesson =
        Boolean(ownIndex) ||
        Boolean(meta && meta.concept_id === c.id) ||
        isConceptInBundle(c.id);
      const hasLesson = hasDirectLesson;
      const mastery = masteryMap.get(c.id) ?? masteryMap.get(lessonId);
      const status = masteryStatus(mastery?.score);
      return { ...c, langs: coverage.get(c.id) ?? coverage.get(lessonId) ?? [], hasLesson, inTrack: true, mastery, status };
    })
    .filter((c) => c.inTrack);

  if (!known && !filter.recognized && bagrut.length === 0 && conceptsWithCoverage.length === 0) {
    notFound();
  }

  // Build section groups using the CurriculumCategory if available
  const category = filter.categoryId ? getCategoryById(filter.categoryId) : null;

  const conceptById = new Map(conceptsWithCoverage.map((c) => [c.id, c]));

  const findTrackConcept = (id: string) => {
    const direct = conceptById.get(id);
    if (direct) return direct;
    const canon = resolveConceptAliasCanonical(id);
    for (const c of conceptsWithCoverage) {
      if (c.id === id || resolveConceptAliasCanonical(c.id) === canon) return c;
    }
    return undefined;
  };

  // Sections from the curriculum category (ordered), plus an "Other" bucket for anything not in a section
  const coveredBySection = new Set<string>();
  const sectionGroups: Array<{
    id: string;
    label_en: string;
    label_he: string;
    concepts: typeof conceptsWithCoverage;
  }> = [];

  const shownInSection = new Set<string>();

  if (category) {
    for (const section of category.sections) {
      const sectionConcepts = dedupeConceptIdsForCatalog(section.concept_ids ?? [])
        .map((id) => findTrackConcept(id))
        .filter(Boolean)
        .filter((c) => {
          const canon = resolveConceptAliasCanonical(c!.id);
          if (shownInSection.has(canon)) return false;
          return true;
        }) as typeof conceptsWithCoverage;
      if (sectionConcepts.length === 0) continue;
      for (const c of sectionConcepts) {
        coveredBySection.add(c.id);
        shownInSection.add(resolveConceptAliasCanonical(c.id));
      }
      sectionGroups.push({
        id: section.id,
        label_en: section.enLabel,
        label_he: section.heLabel,
        concepts: sectionConcepts,
      });
    }
  }

  // Any concepts not assigned to a section go in a flat fallback group
  const ungrouped = conceptsWithCoverage.filter((c) => !coveredBySection.has(c.id));
  if (sectionGroups.length === 0 || ungrouped.length > 0) {
    if (sectionGroups.length === 0) {
      // No category structure — sort: lessons first, then explanation-only, then nothing.
      const sorted = [...conceptsWithCoverage].sort((a, b) => {
        const aRank = a.hasLesson ? 2 : a.langs.length > 0 ? 1 : 0;
        const bRank = b.hasLesson ? 2 : b.langs.length > 0 ? 1 : 0;
        if (aRank !== bRank) return bRank - aRank;
        return a.name.localeCompare(b.name);
      });
      sectionGroups.push({ id: '__all__', label_en: t.allTopics, label_he: t.allTopics, concepts: sorted });
    } else if (ungrouped.length > 0) {
      sectionGroups.push({ id: '__other__', label_en: t.otherTopics, label_he: t.otherTopics, concepts: ungrouped });
    }
  }

  // Stats for header
  const doneCount = conceptsWithCoverage.filter((c) => c.status === 'done').length;
  const totalWithLesson = conceptsWithCoverage.filter((c) => c.hasLesson).length;

  const schoolTrack = category?.id.match(/^high_school_math_(\dpt)$/)?.[1];

  // The one topic to send a returning learner to: the first they have started and not finished.
  const orderedConcepts = sectionGroups
    .flatMap((g) => g.concepts)
    .filter((c) => c.hasLesson && !droppedFrom2027(c.id, schoolTrack)?.whole);
  const nextConceptId = learnerId
    ? (orderedConcepts.find((c) => c.status && c.status !== 'done') ??
        (doneCount > 0 ? orderedConcepts.find((c) => c.status === null) : undefined))?.id
    : undefined;
  const statusLabels = {
    done: t.statusDone,
    in_progress: t.statusInProgress,
    needs_review: t.statusReview,
  } as const;
  const tutorHref = `/app/chat/tutor?context=${encodeURIComponent(subject)}`;

  return (
    <div className="mx-auto w-full max-w-[75rem] px-5 py-8 md:py-12">
      <nav className="text-muted-foreground" aria-label={t.learn}>
        <Link href="/learn" prefetch={false} className="hover:text-foreground hover:underline">
          {t.learn}
        </Link>
      </nav>

      <header className="mb-10 mt-1 md:mb-14">
        <h1 className="text-4xl font-bold leading-tight md:text-5xl">
          <LocalizedSubjectLabel subject={subject} />
        </h1>
        {learnerId && totalWithLesson > 0 ? (
          <p className="mt-3 text-lg text-muted-foreground">
            {t.lessonsCompleted
              .replace('{done}', String(doneCount))
              .replace('{total}', String(totalWithLesson))}
          </p>
        ) : null}
        <div className="mt-4 flex flex-wrap gap-x-7 gap-y-2">
          {bagrut.length > 0 ? (
            <Link href={`/learn/${subject}/bagrut`} prefetch={false} className="text-link">
              {t.bagrutExams.replace('{count}', String(bagrut.length))}
            </Link>
          ) : null}
          <Link href={tutorHref} prefetch={false} className="text-link">
            {t.openTutorChat}
          </Link>
        </div>
      </header>

      {sectionGroups.length > 0 && conceptsWithCoverage.length > 0 ? (
        <div className="space-y-12 md:space-y-16">
          {sectionGroups.map((group) => {
            const lessonCount = group.concepts.filter((c) => c.hasLesson).length;
            const groupDone = group.concepts.filter((c) => c.status === 'done').length;
            const showHeading = sectionGroups.length > 1 || group.id !== '__all__';
            return (
              <section
                key={group.id}
                className={cn(
                  showHeading &&
                    'grid gap-4 md:grid-cols-[minmax(0,4fr)_minmax(0,8fr)] md:gap-14',
                )}
              >
                {showHeading ? (
                  <div>
                    <h2 className="text-2xl font-bold">
                      {isPhysicsSubject(filter.categoryId)
                        ? physicsSectionHeader(group.id, group.label_en, group.label_he, isHe)
                        : isHe
                          ? group.label_he
                          : group.label_en}
                    </h2>
                    <p className="mt-1.5 text-sm text-muted-foreground">
                      {(learnerId ? t.lessonsDone : t.lessonsCount)
                        .replace('{lessons}', String(lessonCount))
                        .replace('{done}', String(groupDone))}
                    </p>
                  </div>
                ) : null}

                <ul className="rows self-start">
                  {group.concepts.map((c) => {
                    const title = pickConceptTitle(resolveConceptTitles(c.id), locale);
                    const isNext = c.id === nextConceptId;
                    const rowClass =
                      'flex items-baseline justify-between gap-5 border-t border-border py-3';
                    const pct = c.mastery ? Math.round(c.mastery.score * 100) : null;

                    if (!c.hasLesson) {
                      return (
                        <li key={c.id} className={cn(rowClass, 'text-muted-foreground')}>
                          <span>{title}</span>
                          <span className="shrink-0 text-sm">{t.soon}</span>
                        </li>
                      );
                    }

                    return (
                      <li key={c.id}>
                        <Link
                          href={`/learn/${subject}/concept/${c.id}`}
                          // A course lists dozens of lessons; each prefetch is a server call.
                          prefetch={false}
                          className={cn(rowClass, 'group')}
                        >
                          <span
                            className={cn(
                              'text-lg font-semibold leading-snug group-hover:text-primary group-hover:underline group-hover:underline-offset-4',
                              c.status === 'done' && 'text-muted-foreground',
                              isNext &&
                                'bg-mark px-2 text-mark-foreground group-hover:text-mark-foreground',
                            )}
                          >
                            {title}
                          </span>
                          {droppedFrom2027(c.id, schoolTrack)?.whole ? (
                            <span className="shrink-0 text-sm text-muted-foreground">
                              {t.notIn2027}
                            </span>
                          ) : c.status ? (
                            <span className="shrink-0 text-sm text-muted-foreground">
                              {statusLabels[c.status]}
                              {c.status !== 'done' && pct !== null
                                ? `, ${t.masteryPct.replace('{pct}', String(pct))}`
                                : null}
                            </span>
                          ) : null}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              </section>
            );
          })}
        </div>
      ) : (
        <section className="max-w-xl">
          <h2 className="text-2xl font-bold">{t.noLessonsYet}</h2>
          <p className="mt-2 text-muted-foreground">{t.noLessonsDesc}</p>
          <Link href={tutorHref} prefetch={false} className="text-link mt-4 inline-block">
            {t.openTutorChat}
          </Link>
        </section>
      )}
    </div>
  );
}
