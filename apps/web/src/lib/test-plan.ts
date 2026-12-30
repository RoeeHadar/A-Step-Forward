/**
 * Chooses the test a student sees first, and the bigger ones on the way to
 * their exam, each with what is still missing for it. Pure.
 */
import kg from '@/lib/kg-data.json';
import type { MockExamIndexEntry } from '@/lib/mock-exam-seed-types';
import type { Bilingual } from '@/lib/practice-plan';
import { topicNames, type ConceptPicture, type StudentPicture } from '@/lib/student-picture';
import type { TestAttemptListItem } from '@/lib/test-attempts';

/** Opens a page, or asks for a test on these topics. */
export type TestAction = { href: string } | { topics: string[]; minutes: number };

export interface TestTopic {
  id: string;
  name: Bilingual;
  recent: boolean[];
}

export interface TestStep {
  kind: 'area' | 'full';
  title: Bilingual;
  note: Bilingual;
  /** Topics that go well, out of all the topics in the test. */
  ready: number;
  total: number;
  /** Parts of it have not been practised, so it may discourage. */
  early: boolean;
  action: TestAction;
}

export interface PastTest {
  id: string;
  title: Bilingual;
  /** Out of 100, or null while it is being checked. */
  score: number | null;
  at: string;
  fix: Bilingual[];
}

export interface TestsPlan {
  main: {
    kind: 'weekly' | 'topics' | 'not_yet';
    title: Bilingual;
    lines: Bilingual[];
    topics: TestTopic[];
    action: TestAction;
    /** Where to go first when the topics were hardly practised. */
    practise: string | null;
  };
  steps: TestStep[];
  past: PastTest[];
}

const AREAS: Record<string, Bilingual> = {
  algebra: { he: 'אלגברה', en: 'algebra' },
  functions: { he: 'פונקציות', en: 'functions' },
  sequences: { he: 'סדרות', en: 'sequences' },
  probability: { he: 'הסתברות', en: 'probability' },
  statistics: { he: 'סטטיסטיקה', en: 'statistics' },
  geometry: { he: 'גאומטריה', en: 'geometry' },
  trigonometry: { he: 'טריגונומטריה', en: 'trigonometry' },
  analytic_geometry: { he: 'גאומטריה אנליטית', en: 'analytic geometry' },
  calculus: { he: 'חשבון דיפרנציאלי', en: 'derivatives and limits' },
  integrals: { he: 'אינטגרלים', en: 'integrals' },
  vectors: { he: 'וקטורים', en: 'vectors' },
  mechanics: { he: 'מכניקה', en: 'mechanics' },
  electricity: { he: 'חשמל ומגנטיות', en: 'electricity and magnetism' },
  radiation: { he: 'קרינה וחומר', en: 'radiation and matter' },
};
const areaOf = new Map(
  (kg.concepts as Array<{ id: string; bagrut_chapter?: string | null }>).map((c) => [
    c.id,
    c.bagrut_chapter ?? null,
  ]),
);

/** Which full exams are at the student's level. */
const EXAM_SUBJECT: Record<string, string> = {
  '3pt': 'high_school_math_3pt',
  '4pt': 'high_school_math_4pt',
  '5pt': 'high_school_math_5pt',
  hs_physics: 'hs_physics',
  calc1: 'calculus_1',
  la: 'linear_algebra',
  physics1: 'university_physics_1',
};

/** Strict, unlike `examsForLevel`: an exam at another level is not one. */
export const isExamForGroup = (
  exam: Pick<MockExamIndexEntry, 'subject'>,
  pointsGroup: string | null,
): boolean => exam.subject === EXAM_SUBJECT[pointsGroup ?? ''];

export function examsForLevel<E extends Pick<MockExamIndexEntry, 'subject'>>(
  exams: E[],
  pointsGroup: string | null,
): E[] {
  const own = exams.filter((e) => isExamForGroup(e, pointsGroup));
  return own.length > 0 ? own : exams;
}

/** One or two right answers are not enough to say so. */
const goesWell = (c: ConceptPicture) =>
  c.evidence === 'solid' && (c.standing === 'strong' || c.standing === 'growing');
const topicOf = (c: ConceptPicture): TestTopic => ({
  id: c.conceptId,
  name: topicNames(c.conceptId),
  recent: c.recent,
});
const practiceOn = (id: string) => `/app/practice?concept=${encodeURIComponent(id)}`;
const MAX_TOPICS = 2;

function listOf(names: Bilingual[]): Bilingual {
  // "And 1 more" is longer than the name itself.
  const max = names.length === 3 ? 3 : 2;
  const more = names.length - max;
  const join = (lang: 'he' | 'en', and: string) =>
    names
      .slice(0, max)
      .map((n) => n[lang])
      .join(', ') + (more > 0 ? ` ${and} ${more}` : '');
  return { he: join('he', 'ועוד'), en: join('en', 'and') };
}

const minutesLine = (questions: number, minutes: number): Bilingual => ({
  he: questions === 1 ? `שאלה אחת, ${minutes} דקות.` : `${questions} שאלות, ${minutes} דקות.`,
  en:
    questions === 1
      ? `One question, ${minutes} minutes.`
      : `${questions} questions, ${minutes} minutes.`,
});

function topicsTest(
  all: TestTopic[],
  minutesPerQuestion: number,
  attentionMinutes: number | null,
  why: Bilingual,
): TestsPlan['main'] {
  // One question on each topic it names, and one only when two are too long for them.
  const fits = attentionMinutes == null || attentionMinutes >= MAX_TOPICS * minutesPerQuestion;
  const topics = all.slice(0, fits ? MAX_TOPICS : 1);
  const questions = topics.length;
  return {
    kind: 'topics',
    title: { he: 'מבחן קצר שמתאים לך עכשיו', en: 'A short test that fits you now' },
    lines: [minutesLine(questions, questions * minutesPerQuestion), why],
    topics,
    action: { topics: topics.map((t) => t.id), minutes: questions * minutesPerQuestion },
    practise: null,
  };
}

function areaStep(scope: ConceptPicture[], minutesPerQuestion: number): TestStep | null {
  const groups = new Map<string, ConceptPicture[]>();
  for (const c of scope) {
    const area = areaOf.get(c.conceptId);
    if (area && AREAS[area]) groups.set(area, [...(groups.get(area) ?? []), c]);
  }
  const best = [...groups]
    .map(([area, all]) => ({ area, all, ready: all.filter(goesWell).length }))
    .filter((g) => g.all.length >= 3 && g.ready > 0)
    .sort((a, b) => b.ready / b.all.length - a.ready / a.all.length || b.ready - a.ready)[0];
  if (!best) return null;
  const missing = best.all.filter((c) => !goesWell(c)).map((c) => topicNames(c.conceptId));
  const name = AREAS[best.area]!;
  const left = listOf(missing);
  return {
    kind: 'area',
    title: { he: `מבחן על ${name.he}`, en: `A test on ${name.en}` },
    note:
      missing.length === 0
        ? { he: 'כל הנושאים כאן הולכים טוב.', en: 'Every topic here is going well.' }
        : { he: `עוד חסרים: ${left.he}.`, en: `Still missing: ${left.en}.` },
    ready: best.ready,
    total: best.all.length,
    early: best.ready / best.all.length < 0.7,
    action: {
      topics: best.all.map((c) => c.conceptId),
      minutes: 3 * minutesPerQuestion > 90 ? 2 * minutesPerQuestion : 3 * minutesPerQuestion,
    },
  };
}

function pastTest(t: TestAttemptListItem): PastTest {
  const released = (t.grading_status ?? 'complete') === 'complete' && t.score != null;
  const kinds: Record<string, Bilingual> = {
    custom_quiz: { he: 'מבחן קצר', en: 'Short test' },
    mock_exam_seed: { he: 'מבחן מלא', en: 'Full exam' },
  };
  return {
    id: t.id,
    title:
      kinds[t.kind] ??
      (t.week_num != null
        ? { he: `המבחן של שבוע ${t.week_num}`, en: `Week ${t.week_num} test` }
        : { he: 'מבחן', en: 'Test' }),
    score: released ? Math.round(t.score! * 100) : null,
    at: t.created_at,
    // Some older rows hold question ids here, which name no topic.
    fix: released
      ? t.weak_concepts
          .filter((id) => areaOf.has(id))
          .slice(0, 2)
          .map(topicNames)
      : [],
  };
}

export function planTests(input: {
  picture: StudentPicture;
  week: { id: string; week_number: number; planId: string } | null;
  attempts: TestAttemptListItem[];
  exams: MockExamIndexEntry[];
  minutesPerQuestion: number;
  /** Keeps the topics a test can be built on; the builder swaps the others. */
  testable: (ids: string[]) => string[];
  /** Topics of the page the student came from. */
  arrivedWith?: string[];
}): TestsPlan {
  const { picture, week, attempts, minutesPerQuestion } = input;
  const testable = new Set(input.testable(picture.concepts.map((c) => c.conceptId)));
  const arrivedWith = input.testable(input.arrivedWith ?? []);
  const byId = new Map(picture.concepts.map((c) => [c.conceptId, c]));
  const scope = picture.scope.flatMap((id) => byId.get(id) ?? []);
  const inWeek = picture.thisWeek.flatMap((id) => byId.get(id) ?? []);

  const taken = attempts.filter(
    (a) => week && a.plan_id === week.planId && a.week_num === week.week_number,
  );
  const weekDone = taken.some(
    (a) => a.passed || ['pending', 'grading', 'needs_human'].includes(a.grading_status ?? ''),
  );

  const last = (c: ConceptPicture) => Date.parse(c.lastAnswerAt ?? '') || 0;
  const well = picture.concepts
    .filter((c) => goesWell(c) && testable.has(c.conceptId))
    .sort(
      (a, b) =>
        Number(b.standing === 'growing') - Number(a.standing === 'growing') || last(b) - last(a),
    );

  let main: TestsPlan['main'];
  if (arrivedWith.length > 0) {
    main = topicsTest(
      arrivedWith.map((id) => ({ id, name: topicNames(id), recent: byId.get(id)?.recent ?? [] })),
      minutesPerQuestion,
      picture.howTheyLearn.attentionMinutes,
      { he: 'על הנושאים שמהם הגעת.', en: 'On the topics you came from.' },
    );
  } else if (week && inWeek.length > 0 && !weekDone) {
    const cold = inWeek.filter((c) => c.answers === 0);
    main = {
      kind: 'weekly',
      title: { he: 'המבחן שלך השבוע', en: 'Your test this week' },
      lines: [
        { he: 'רק על נושאי השבוע שלך.', en: 'Only on your topics this week.' },
        cold.length === 0
          ? {
              he: 'מה שלא ילך כאן ייכנס לתרגול הבא.',
              en: 'Whatever does not go well here goes into your next practice.',
            }
          : cold.length === inWeek.length
            ? {
                he: 'עוד אין תשובות בנושאים האלה, אז כדאי לתרגל קודם.',
                en: 'There are no answers on these topics yet, so practise first.',
              }
            : {
                he: `כדאי לתרגל קודם: ${listOf(cold.map((c) => topicNames(c.conceptId))).he}.`,
                en: `Worth practising first: ${listOf(cold.map((c) => topicNames(c.conceptId))).en}.`,
              },
      ],
      topics: inWeek.map(topicOf),
      action: {
        href: `/quiz/${week.id}?plan_id=${encodeURIComponent(week.planId)}&week_num=${week.week_number}`,
      },
      practise: cold[0] ? practiceOn(cold[0].conceptId) : null,
    };
  } else if (well.length > 0) {
    main = topicsTest(well.map(topicOf), minutesPerQuestion, picture.howTheyLearn.attentionMinutes, {
      he: 'רק נושאים שכבר הולכים לא רע בתרגול.',
      en: 'Only topics that are already going fairly well in practice.',
    });
  } else {
    main = {
      kind: 'not_yet',
      title: { he: 'קודם קצת תרגול', en: 'A little practice first' },
      lines: [
        {
          he: 'עוד אין נושא שמוכן למבחן, ומבחן עכשיו רק ינחש. אחרי כמה תרגולים קצרים יחכה כאן מבחן מתאים.',
          en: 'No topic is ready for a test yet, so a test now would only guess. After a few short sessions a fitting test will be waiting here.',
        },
      ],
      topics: [],
      action: { href: '/app/practice' },
      practise: null,
    };
  }

  const steps: TestStep[] = [];
  const area = areaStep(
    scope.filter((c) => testable.has(c.conceptId)),
    minutesPerQuestion,
  );
  if (area) steps.push(area);
  const exams = EXAM_SUBJECT[picture.pointsGroup ?? '']
    ? examsForLevel(input.exams, picture.pointsGroup)
    : [];
  if (exams.length > 0) {
    const ready = scope.filter(goesWell).length;
    const early = scope.length === 0 || ready / scope.length < 0.7;
    const school = /pt$|^hs_/.test(picture.pointsGroup ?? '');
    const longest = Math.max(...exams.map((e) => e.duration_min));
    steps.push({
      kind: 'full',
      title: school
        ? { he: 'מבחן מלא, כמו בבגרות', en: 'A full exam, like the bagrut' }
        : { he: 'מבחן מלא, כמו באוניברסיטה', en: 'A full exam, like at university' },
      note: early
        ? {
            he: `עד ${longest} דקות. עוד מוקדם: יהיו בו שאלות על נושאים שעוד לא תורגלו.`,
            en: `Up to ${longest} minutes. Still early: it has questions on topics you have not practised.`,
          }
        : {
            he: `עד ${longest} דקות. רוב הנושאים כבר הולכים טוב.`,
            en: `Up to ${longest} minutes. Most topics are going well.`,
          },
      ready,
      total: scope.length,
      early,
      action: {
        href: `/app/quiz/mock-exam${exams.length === 1 ? `?id=${encodeURIComponent(exams[0]!.id)}` : ''}`,
      },
    });
  }
  return { main, steps, past: attempts.slice(0, 4).map(pastTest) };
}
