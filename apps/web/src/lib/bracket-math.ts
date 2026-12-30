/** Any character of a formula; stops at \( \) \[ \], but not at a `\\[4pt]` row break. */
const TEX_CHAR = String.raw`(?:\\[^()[\]]|[^\\])`;
const NOT_BLANK_LINE = String.raw`(?!\n[ \t]*\n)`;

/** Code block, closed or still being written. */
export const CODE_BLOCK =
  '(?<=^|\\n)[ \\t>]*(?:(?:[-*+]|\\d+[.)])[ \\t]+)?(?<fence>`{3,}|~{3,})[^\\n`]*(?=\\n|$)[\\s\\S]*?(?:\\n[ \\t>]*\\k<fence>[`~]*[ \\t]*(?=\\n|$)|$)';

/** What must stay as it is, then \( \) and \[ \], then a lone dollar. The first match wins. */
const BRACKET_MATH = new RegExp(
  [
    CODE_BLOCK,
    `(?<tick>\`+)(?!\`)(?:${NOT_BLANK_LINE}[^\`])*\\k<tick>(?!\`)`,
    '\\\\[\\\\$`]',
    '\\$\\$[\\s\\S]*?(?:\\$\\$|$)',
    // A dollar formula never contains \( and neither of its dollars is a price ("3$ " or "$3").
    `(?!(?<=\\d)\\$[\\s.,;:!?)-])\\$(?:${NOT_BLANK_LINE}(?:\\\\[^()[\\]]|[^\\\\$]))+\\$(?!\\d)`,
    `\\\\\\((?<inline>(?:${NOT_BLANK_LINE}${TEX_CHAR})+)\\\\\\)`,
    `\\\\\\[(?<block>${TEX_CHAR}+)\\\\\\](?<end>[.,;:]?)`,
    '(?<price>\\$)',
  ].join('|'),
  'g',
);

/**
 * Models often write formulas as \( \) and \[ \] even when told to use dollars.
 * Markdown reads those as escaped brackets and drops the backslash, so the
 * learner sees raw LaTeX. Rewrite them to the dollar form remark-math reads.
 *
 * In such a text a dollar sign without a partner is a price: it is escaped, or
 * remark-math would pair it with the next dollar and swallow the words between.
 */
export function convertBracketMath(md: string): string {
  if (!md || !/\\[([]/.test(md)) return md;
  return md.replace(BRACKET_MATH, (all: string, ...args: unknown[]) => {
    const { inline, block, end = '', price } = args.at(-1) as Record<string, string | undefined>;
    if (price) return '\\$';
    const tex = inline ?? block;
    if (tex === undefined || !tex.trim() || tex.includes('$$')) return all;

    const at = args.at(-3) as number;
    const before = md.slice(md.lastIndexOf('\n', at) + 1, at);
    const after = md[at + all.length] ?? '\n';
    const rest = /[^\n]*/y;
    rest.lastIndex = at + all.length;
    const restOfLine = rest.exec(md)?.[0] ?? '';
    // "see \[1\]" is a reference; a number with the line to itself is an answer.
    if (block !== undefined && /^\s*\d+\s*$/.test(block) && (before.trim() || restOfLine.trim())) return all;
    // The formula's own lines repeat quote markers and are indented by list markers.
    const marker = /^(?:[ \t>]|[-*+][ \t]|\d+[.)][ \t])*/.exec(before)?.[0] ?? '';
    const margin = marker.replace(/[^>\s]/g, ' ');
    const quoteMarkers = new RegExp(`^(?:[ \\t]*>){0,${margin.split('>').length - 1}}`);
    const lines = tex.split('\n').map((line, i) => (i > 0 ? line.replace(quoteMarkers, '') : line));

    const rows = lines.map((line) => line.trim()).filter(Boolean);
    if (rows.length === 0) return all;

    // Headings, table cells and bold text cannot hold a block, and text such as
    // "- so" or "+ 1" would turn into a list if it were moved to its own line.
    const mustStayInLine =
      /\||^[ \t>]*#/.test(before) ||
      before.split('**').length % 2 === 0 ||
      /^[ \t]*(?:[-+*#>|_~\]]|\d+[.)])/.test(restOfLine);
    if (block === undefined || mustStayInLine) {
      // Spaces keep a "\$" at the edge, or a formula right beside this one, apart from the dollars.
      const gapBefore = before.endsWith('$') ? ' ' : '';
      const gapAfter = after === '\\' || after === '$' ? ' ' : '';
      return `${gapBefore}$$ ${lines.join(' ')} $$${end}${gapAfter}`;
    }
    const body = ['$$', ...rows.slice(0, -1), `${rows.at(-1)}${end}`, '$$'].join(`\n${margin}`);
    const lead = before.length === marker.length ? '' : `\n${margin}`;
    return `${lead}${body}${after === '\n' ? '' : `\n${margin}`}`;
  });
}
