/**
 * What the chats are told about the student, on every question.
 *
 * Pure. Facts come from `student-picture.ts`; a topic with few answers behind it
 * is never written as a fact. Topic names are in the reply's language.
 */
import { catalogDedupeKey } from '@/lib/concept-aliases';
import { goalKeyLabel } from '@/lib/plan-catalog';
import type { ConceptPicture, StudentPicture } from '@/lib/student-picture';
import type { WebLiveAgent } from '@/lib/web-agents';

const DAY_MS = 86_400_000;
const MAX_TOPICS = 4;
const MAX_QUESTION_TOPICS = 2;
/** Below this, "how they do after a hint" is chance. */
const MIN_HINTED = 4;
const HIGH_ANXIETY = 7;

const LEVEL_NAMES: Record<string, { he: string; en: string }> = {
  '3pt': { he: 'מתמטיקה 3 יח״ל', en: 'math, 3 units' },
  '4pt': { he: 'מתמטיקה 4 יח״ל', en: 'math, 4 units' },
  '5pt': { he: 'מתמטיקה 5 יח״ל', en: 'math, 5 units' },
  hs_physics: { he: 'פיזיקה לבגרות', en: 'high-school physics' },
  calc1: { he: 'חדו״א 1', en: 'Calculus 1' },
  la: { he: 'אלגברה לינארית', en: 'Linear algebra' },
  physics1: { he: 'פיזיקה 1', en: 'Physics 1' },
};

export interface StudentBlockOptions {
  agent: WebLiveAgent;
  locale: 'he' | 'en';
  /** Topics this question is about, most relevant first. */
  questionTopics?: string[];
  /** What those topics build on. */
  prerequisites?: string[];
  /** This turn has its own rules for what may be shown: a hint only, or an open exercise. */
  hintsOnly?: boolean;
  now?: Date;
}

function ago(iso: string, now: number): string | null {
  const days = Math.floor((now - Date.parse(iso)) / DAY_MS);
  if (Number.isNaN(days) || days < 0) return null;
  return days === 0 ? 'in the last day' : days === 1 ? '1 day ago' : `${days} days ago`;
}

/** Days to a calendar date, counted from today in Israel. */
function daysUntil(date: string, now: number): number {
  const today = new Date(now).toLocaleDateString('en-CA', { timeZone: 'Asia/Jerusalem' });
  return Math.round((Date.parse(date) - Date.parse(today)) / DAY_MS);
}

/** A change in the latest answers, oldest first: two alike after at least two of the other kind. */
function trend(recent: boolean[]): string {
  const latest = recent.at(-1);
  if (recent.length < 4 || recent.at(-2) !== latest) return '';
  if (recent.slice(0, -2).filter((right) => right !== latest).length < 2) return '';
  return latest ? ', improving: the latest 2 are right' : ', slipping: the latest 2 are wrong';
}

/** The block for the system prompt, or '' when the goal and level are unknown and nothing was answered. */
export function buildStudentBlock(picture: StudentPicture, opts: StudentBlockOptions): string {
  const { agent, locale } = opts;
  const now = (opts.now ?? new Date()).getTime();
  const name = (c: { nameEn: string; nameHe: string | null }) =>
    (locale === 'he' && c.nameHe) || c.nameEn;
  const byTopic = new Map(picture.concepts.map((c) => [catalogDedupeKey(c.conceptId), c]));
  const find = (ids: string[] = []) => [
    ...new Set(
      ids.map((id) => byTopic.get(catalogDedupeKey(id))).filter((c): c is ConceptPicture => !!c),
    ),
  ];
  const score = (c: ConceptPicture) =>
    c.recent.length > 0
      ? ` (${c.recent.filter(Boolean).length} of the last ${c.recent.length} right${trend(c.recent)})`
      : '';
  const list = (topics: ConceptPicture[]) =>
    topics
      .slice(0, MAX_TOPICS)
      .map((c) => `${name(c)}${score(c)}`)
      .join('; ');

  const facts: string[] = [];

  const level = LEVEL_NAMES[picture.pointsGroup ?? '']?.[locale];
  const goal = goalKeyLabel(picture.goalKey, locale);
  if (goal || level) {
    facts.push(
      `- Studying for: ${goal || level}. In this subject, use the methods and wording of this level. If a question needs more than that, say it is beyond their level and help anyway.`,
    );
  }
  if (picture.examDate) {
    const days = daysUntil(picture.examDate, now);
    if (days >= 0) facts.push(`- Next exam: ${days === 0 ? 'today' : days === 1 ? 'tomorrow' : `in ${days} days`}.`);
  }
  const week = find(picture.thisWeek);
  if (week.length > 0) {
    facts.push(`- This week's topics: ${week.slice(0, MAX_TOPICS).map(name).join('; ')}.`);
  }

  const asked = find(opts.questionTopics).slice(0, MAX_QUESTION_TOPICS);
  for (const c of asked) {
    const mistake = picture.recentMistakes.find((m) => m.conceptId === c.conceptId);
    const when = mistake && ago(mistake.at, now);
    const last = when
      ? ` Last mistake here: ${when}${mistake.gaveUp ? ', they gave up on it' : mistake.hintsUsed ? ', even after a hint' : ''}.`
      : '';
    if (c.evidence === 'solid') {
      const meaning = {
        weak: 'they struggle here, so take smaller steps and check the first one',
        growing: 'partly there, so skip what they know and focus on the hard step',
        strong:
          'usually good at this, so skip the basics and go to the hard part. If they say they are lost, believe them and explain that step fully',
        unknown: 'no clear picture yet',
      }[c.standing];
      facts.push(`- THIS QUESTION, ${name(c)}${score(c)}: ${meaning}.${last}`);
    } else if (c.answers > 0) {
      facts.push(
        `- THIS QUESTION, ${name(c)}${score(c)}: not clear yet how they do here, so check before assuming.${last}`,
      );
    } else {
      facts.push(`- THIS QUESTION, ${name(c)}: no answers to go by here. Do not assume they know it or that they don't.`);
    }
  }
  const shaky = find(opts.prerequisites).filter(
    (c) => c.standing === 'weak' && c.evidence === 'solid' && !asked.includes(c),
  );
  if (shaky.length > 0) {
    facts.push(
      `- It builds on topics they struggle with: ${list(shaky)}. Remind them of the needed step in one line.`,
    );
  }

  const others = picture.concepts.filter((c) => !asked.includes(c) && !shaky.includes(c));
  const solid = (standing: ConceptPicture['standing']) =>
    others.filter((c) => c.evidence === 'solid' && c.standing === standing);
  const share = (c: ConceptPicture) => c.recent.filter(Boolean).length / (c.recent.length || 1);
  const weak = solid('weak').sort((a, b) => share(a) - share(b));
  const strong = solid('strong').sort((a, b) => share(b) - share(a));
  const maybeWeak = others.filter((c) => c.evidence === 'thin' && c.standing === 'weak');
  const due = others.filter((c) => c.reviewDue && c.evidence === 'solid');
  if (weak.length > 0) facts.push(`- Weak: ${list(weak)}.`);
  const moving = solid('growing').filter((c) => trend(c.recent));
  if (moving.length > 0) facts.push(`- Partly there, and changing: ${list(moving)}.`);
  if (strong.length > 0) facts.push(`- Strong: ${list(strong)}.`);
  if (maybeWeak.length > 0) {
    facts.push(
      `- Maybe weak, not certain: ${maybeWeak.slice(0, MAX_TOPICS).map(name).join('; ')}. Never state this as a fact. Check with a short question.`,
    );
  }
  if (due.length > 0 && agent !== 'reviewer') {
    facts.push(`- Due for a short review: ${due.slice(0, MAX_TOPICS).map(name).join('; ')}.`);
  }

  const { afterHint, anxiety } = picture.howTheyLearn;
  if (!opts.hintsOnly && afterHint.answers >= MIN_HINTED) {
    const right = afterHint.correct / afterHint.answers;
    facts.push(
      `- After a hint they got ${afterHint.correct} of ${afterHint.answers} right, so ${
        right >= 0.6
          ? 'a small hint is often enough'
          : 'a hint alone is often not enough: show a similar solved example'
      }.`,
    );
  }
  if (anxiety != null && anxiety >= HIGH_ANXIETY) {
    facts.push(
      '- Exams stress them: stay calm and show what already works. Do not press them about time, and do not tell them you know this.',
    );
  }

  if (facts.length === 0) return '';
  if (picture.isNew) {
    facts.push(
      '- There are no graded answers to go by. Do not claim to know their strengths or weaknesses. When it helps, ask one short question that shows where to start.',
    );
  }

  return [
    '## This student',
    ...facts,
    '- Let this shape the answer. Mention a fact only when it helps them now, in natural words, and never add facts about them.',
  ].join('\n');
}
