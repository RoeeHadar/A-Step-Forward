/**
 * Reads what the model wrote for a teacher's test. It answers between tags and
 * not in JSON: in JSON every backslash of a formula has to be doubled, and where
 * the model forgot, "\text" arrived as a tab and "ext", and "^\circ" as "^circ".
 */
import katex from 'katex';

/** Everything between `<name ...>` and `</name>`, in order, with the opening tag's attributes. */
export function tags(text: string, name: string): Array<{ attrs: string; body: string }> {
  const found = text.matchAll(new RegExp(`<${name}(\\s[^>]*)?>([\\s\\S]*?)</${name}>`, 'g'));
  return [...found].map((m) => ({ attrs: m[1] ?? '', body: tidy(m[2]!) }));
}

export const tag = (text: string, name: string): string => tags(text, name)[0]?.body ?? '';

export const attr = (attrs: string, name: string): string | null =>
  new RegExp(`${name}\\s*=\\s*["']?([^"'\\s>]+)`).exec(attrs)?.[1] ?? null;

export const FORMULA = /\$\$([\s\S]+?)\$\$|\$((?:\\[\s\S]|[^$\\])+?)\$/g;

/** Small slips that can be put right without guessing. */
export function tidy(text: string): string {
  return (
    text
      .replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
      .replace(/[\u00a0\u202f]|&nbsp;/g, ' ')
      .replace(/\u2011/g, '-')
      .replace(/\r\n/g, '\n')
      .replace(/\\\[([\s\S]+?)\\\]/g, (_, tex: string) => `$$${tex.trim()}$$`)
      .replace(/\\\(([\s\S]+?)\\\)/g, (_, tex: string) => `$${tex.trim()}$`)
      // A line break written out, not the start of \nu or \neq.
      .replace(/\\n(?![a-zA-Z])/g, '\n')
      // In LaTeX a bare % hides the rest of the formula.
      .replace(FORMULA, (all) => all.replace(/(?<!\\)%/g, '\\%'))
      .trim()
  );
}

/** Command names that lost their backslash: "30^circ", "2,mathrm{kg}". */
const BARE_COMMAND =
  /(?<![\\a-zA-Z{])(?:mathrm|text|frac|dfrac|tfrac|sqrt|circ|cdot|times|ln|log|sin|cos|tan|lim|int|sum|infty|vec|approx|pm|leq?|geq?|neq|left|right|Rightarrow|alpha|beta|gamma|delta|Delta|theta|lambda|mu|pi|rho|sigma|tau|phi|varphi|Phi|omega|Omega|varepsilon|displaystyle)(?![a-zA-Z])/;

/** Chinese, Arabic or Cyrillic letters that a model mixes into its words. */
export const foreignLetters = (text: string) =>
  /[^\P{L}\p{Script=Hebrew}\p{Script=Latin}\p{Script=Greek}\p{Script=Common}]/u.test(text);

/** Whether every formula shows as a formula, and nothing outside one looks like code. */
export function formulasShow(text: string): boolean {
  // What "\t" of \text, "\f" of \frac or "\b" of \beta turn into.
  let fine = !/[\t\f\v\u0008\r]/.test(text);
  const rest = text.replace(FORMULA, (_, block?: string, inline?: string) => {
    const tex = block ?? inline ?? '';
    const maths = tex.replace(/\\(?:text|mathrm|operatorname)\{[^}]*\}/g, '');
    if (BARE_COMMAND.test(maths) || /[\u0590-\u05FF]/.test(maths)) fine = false;
    try {
      katex.renderToString(tex, { displayMode: Boolean(block), strict: false, throwOnError: true });
    } catch {
      fine = false;
    }
    return ' ';
  });
  return fine && !/\$|\\[a-zA-Z]|<\/?[a-z]+>/.test(rest);
}
