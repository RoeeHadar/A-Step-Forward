/**
 * Which language is the prose in, once formulas and code are set aside?
 *
 * Formulas are written in Latin letters, so counting letters alone reads
 * "x^2 - 5x + 6 = 0" or a Hebrew answer full of LaTeX as English.
 */

const MATH_WORDS = new Set(
  (
    'sin cos tan cot sec csc arcsin arccos arctan sinh cosh tanh ln log exp lim inf infty sup max min mod gcd lcm det ' +
    'dim sqrt frac dfrac tfrac int sum prod cdot times div pm leq geq neq approx deg rad ' +
    'alpha beta gamma delta epsilon theta lambda mu pi rho sigma tau phi omega ' +
    'dx dy dz dt du dv df dr cm mm km kg mg ml ms hz kj kw cv atm'
  ).split(' '),
);

export function stripMath(text: string): string {
  return text
    .replace(/\[\[ASF_[\s\S]*?\]\]/g, ' ')
    .replace(/```[\s\S]*?(?:```|$)/g, ' ')
    .replace(/`[^`\n]*`/g, ' ')
    .replace(/\$\$[\s\S]*?\$\$/g, ' ')
    .replace(/\\\[[\s\S]*?\\\]/g, ' ')
    .replace(/\\\([\s\S]*?\\\)/g, ' ')
    .replace(/\$[^$\n]*\$/g, ' ')
    .replace(/https?:\/\/\S+|(?:^|\s)\/[a-z][\w/?=&.-]*/gi, ' ')
    .replace(/\\[A-Za-z]+/g, ' ');
}

/** English-looking words that are not symbols, units or labels such as ABC. */
export function latinProseWords(strippedText: string): string[] {
  return (strippedText.match(/(?<![\p{L}\d_^])[A-Za-z][A-Za-z'’]+(?![\p{L}\d_^(])/gu) ?? []).filter(
    (w) => !MATH_WORDS.has(w.toLowerCase()) && w !== w.toUpperCase(),
  );
}

export function hebrewWords(strippedText: string): string[] {
  return strippedText.match(/[\u05D0-\u05EA][\u0590-\u05FF"'׳״]+/g) ?? [];
}

/** Null when there is no prose to judge, such as a bare formula. */
export function detectProseLanguage(text: string): 'he' | 'en' | null {
  const prose = stripMath(text);
  const he = hebrewWords(prose).length;
  const en = latinProseWords(prose).length;
  if (he === 0) return en === 0 ? null : 'en';
  if (he >= 3 || he >= en) return 'he';
  // A few Hebrew words before a pasted English exercise: the learner speaks Hebrew.
  const first = /[\u05D0-\u05EA]{2}|[A-Za-z]{2}/.exec(prose)?.[0] ?? '';
  return /[\u05D0-\u05EA]/.test(first) ? 'he' : 'en';
}
