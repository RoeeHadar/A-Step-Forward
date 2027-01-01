/** Solutions in steps, each worth points, so that the marking always fits the solution. */
import { partLabel, scalePoints, type Lang } from '@/lib/teacher-test';
import { attr, foreignLetters, formulasShow, tag, tags } from '@/lib/teacher-test-text';

export interface Step {
  points: number;
  what: string;
}
export interface Solved {
  solution: string;
  rubric: string;
}

/** What the model keeps writing in stiff Hebrew, whatever it is told. */
export const naturalHebrew = (text: string) =>
  text
    // "בעל מסה $m$ ורדיוס $R$" goes on, and stays as it is.
    .replace(/בעל(ת?) מסה (?:של )?(\$[^$]*\$)(?! ו)/g, (_, she, m) => `שמסת${she ? 'ה' : 'ו'} ${m}`)
    .replace(/(^|[.:?!\n>]\s*)(חשב|בטא|מצא) את(?![\u0590-\u05FF])/g, '$1$2ו את');

/** Notes to self. */
export const UNFINISHED =
  /(?:^|[.,!?\n]\s*)wait\b|\bhmm\b|let me|נחשב שוב|(?:^|[.!?\n]\s*)רגע,|טעות בחישוב/i;
export const LEFT_TAG =
  /<\/?(?:question|part|task|solution|step|result|option|mistake|stem|wrong|right)\b/;

export const worth = (attrs: string) => Number(attr(attrs, 'points') ?? NaN);

/** The steps of a solution, or the whole of it as one. */
export function stepsIn(solution: string): Step[] {
  const found = tags(solution, 'step').map((s) => ({
    points: worth(s.attrs),
    // They are numbered later.
    what: s.body.replace(/^\d+[.)]\s+/, ''),
  }));
  if (found.length === 0) return solution ? [{ points: 1, what: solution }] : [];
  // A result after the last step belongs to it.
  const after = solution.slice(solution.lastIndexOf('</step>') + '</step>'.length).trim();
  if (after) found.at(-1)!.what += `\n\n${after}`;
  return found;
}

/** The model's own points often do not add up; code makes them. */
export function worked(given: Step[], points: number, lang: Lang): Solved {
  const some =
    given.length > points ? [{ points: 1, what: given.map((s) => s.what).join('\n\n') }] : given;
  const scaled = scalePoints(some, points);
  const alone = scaled.length === 1;
  return {
    solution: scaled.map((s, n) => (alone ? s.what : `**${n + 1}.** ${s.what}`)).join('\n\n'),
    rubric: alone
      ? ''
      : scaled
          .map((s, n) => `- ${lang === 'he' ? 'צעד' : 'Step'} ${n + 1} (${s.points})`)
          .join('\n'),
  };
}

/** One text for all parts, each under its letter. */
export function byPart(
  parts: Array<{ steps: Step[]; points: number; label?: string }>,
  lang: Lang,
): Solved {
  const all = parts.map((p, n) => ({
    label: p.label ?? partLabel(n, lang),
    ...worked(p.steps, p.points, lang),
  }));
  const under = (key: keyof Solved) =>
    all
      .filter((p) => p[key])
      .map((p) => `**${lang === 'he' ? 'סעיף' : 'Part'} ${p.label}**\n\n${p[key]}`)
      .join('\n\n');
  return { solution: under('solution'), rubric: under('rubric') };
}

/** The model may write "א." or "(א)". */
const bare = (label: string | null) => (label ?? '').replace(/[^\p{L}\d]/gu, '');
/** More than this is a model that repeats itself. */
const SOLUTION_CHARS = 8000;

/** The solution of every part as a second solve wrote it, or null when it cannot be shown. */
export function solvedParts(
  raw: string,
  parts: Array<{ label: string; points: number }>,
  lang: Lang,
): Solved | null {
  const text = lang === 'he' ? naturalHebrew(raw) : raw;
  const found = tags(text, 'part');
  const all = parts.map((p) => ({
    ...p,
    steps: stepsIn(found.find((f) => bare(attr(f.attrs, 'label')) === bare(p.label))?.body ?? ''),
  }));
  // Without steps it is a bare result, and says no more than the writer's own.
  if (!all.every((p) => p.steps.length > 0) || !tag(text, 'step')) return null;
  const solved = byPart(
    all.map((p) => ({
      ...p,
      steps: p.steps.map((s) => ({ ...s, points: s.points > 0 ? s.points : 1 })),
    })),
    lang,
  );
  if (solved.solution.length > SOLUTION_CHARS) return null;
  const fine =
    formulasShow(solved.solution) &&
    !foreignLetters(solved.solution) &&
    !UNFINISHED.test(solved.solution);
  return fine && !LEFT_TAG.test(solved.solution) && !/unsolvable/i.test(solved.solution)
    ? solved
    : null;
}
