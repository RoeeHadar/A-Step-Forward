/**
 * Hints about the question itself, taken from its own worked solution: the
 * first steps, never the last one and never one that gives the answer away.
 */
import type { PracticeHintStep } from '@/lib/practice-arena';

/** Parts of a solution that are not steps. */
const NOT_A_STEP =
  /^(?:טיפ|תשובה|בדיקה|מסקנה|למה|טעות|הערה|אינטואיציה|tip|exam|bagrut|answer|check|conclusion|why|common|note|intuition)/i;
const STEP = /^(?:שלב|צעד|step)\s*\d+\s*[—–:.-]?\s*/i;
/** General exam advice glued to the end of a step. */
const ADVICE =
  /\s*(?:בבגרות|במבחן|בבחינה|באלגברה לינארית|בפיזיקה לבגרות|בהסתברות|On the (?:bagrut|exam)|In (?:bagrut|exam|university)|For (?:bagrut|the exam))[^$]*$/i;
const MAX_HINTS = 3;

export function solutionSteps(explanation: string): string[] {
  const parts = explanation.split(/\n\s*\n|(?=\*\*(?:שלב|צעד|step)\s*\d)/i);
  return parts.flatMap((part) => {
    const text = part.trim();
    const heading = /^\*\*(.+?)\*\*\s*/s.exec(text);
    if (!heading || !STEP.test(heading[1]!)) return [];
    const title = heading[1]!
      .replace(STEP, '')
      .replace(/[.:]\s*$/, '')
      .trim();
    if (NOT_A_STEP.test(title)) return [];
    const body = text.slice(heading[0].length).replace(ADVICE, '').trim();
    return [title && body ? `${title}: ${body}` : body || title];
  });
}

const squash = (s: string) =>
  s
    .toLowerCase()
    .replace(/\\(?:left|right|cdot|,)|[\s$*{}]/g, '')
    .replace(/\^?\\circ|°/g, '')
    .replace(/\\?frac/g, 'frac');

function givesAway(step: string, answers: string[]): boolean {
  const text = squash(step);
  // "y=5" is also given away by "5".
  return [...answers, ...answers.map((a) => a.split('=').at(-1)!)].some((answer) => {
    const a = squash(answer);
    if (!a) return false;
    // A short answer such as 2 appears everywhere; it is given away after "="
    // or in a step that says little else.
    if (a.length < 4) {
      const formulas = [...step.matchAll(/\$([^$]+)\$/g)].map((m) => squash(m[1]!));
      // Standing alone gives it away, except a single digit, which is often just a factor.
      if (a.length > 1 && formulas.includes(a)) return true;
      // So does an answer in letters, such as -x, standing as a power.
      if (/[a-z]/.test(a) && formulas.some((f) => f === a || f.includes(`^${a}`))) return true;
      if (text.length < 14 + a.length && text.includes(a)) return true;
      const literal = a.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      return new RegExp(
        `(?:[=≈:⇒→±]|\\\\pm|\\\\approx|\\\\(?:right|r)arrow)${literal}(?!\\d|\\.\\d|[a-z])`,
      ).test(text);
    }
    return text.includes(a);
  });
}

/** Steps that point at the lesson instead of saying something. */
const EMPTY = /שיעור|\blesson\b|מההגדרות|בזהירות|\bcarefully\b|\bdefinitions\b/i;

function hintsIn(explanation: string, answers: string[], open: boolean): string[] {
  const all = solutionSteps(explanation);
  // An open question has no key to compare with, so show at most the first half.
  const steps = all.slice(0, open ? Math.floor(all.length / 2) : -1);
  const until = steps.findIndex((s) => givesAway(s, answers));
  return (until < 0 ? steps : steps.slice(0, until))
    .filter((s) => (s.length >= 20 || s.includes('$')) && !EMPTY.test(s))
    .slice(0, MAX_HINTS);
}

export function hintsForQuestion(q: {
  explanationEn: string;
  explanationHe: string;
  /** Everything that must not appear in a hint. */
  answers: string[];
  kind: string;
}): PracticeHintStep[] {
  // Any step towards true or false tells which one it is.
  if (q.kind === 'true_false') return [];
  const open = q.kind === 'open' || q.answers.length === 0;
  const en = hintsIn(q.explanationEn, q.answers, open);
  const he = hintsIn(q.explanationHe, q.answers, open);
  // The two must be the same steps. When one language lost a step, trust neither.
  if (en.length !== he.length) return [];
  return he.map((text, i) => ({ he: text, en: en[i]! }));
}
