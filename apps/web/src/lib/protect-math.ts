/**
 * Two formulas that are correct LaTeX but that markdown breaks before KaTeX
 * sees them:
 *
 * 1. `| $|x|<3$ | open |`: a table row is cut at every `|`, also inside a
 *    formula, so the formula is torn apart and later cells disappear.
 * 2. `$\$90$`: remark-math has no escaped dollar, so the formula ends at `\$`
 *    and the page shows a red backslash.
 */

/** Code and $$ blocks stay as they are; an escaped dollar outside a formula is only skipped. */
const SKIP_OR_INLINE =
  /(`+)(?!`)[\s\S]*?[^`]\1(?!`)|\$\$[\s\S]*?\$\$|\\[\s\S]|\$((?:\\[\s\S]|\n(?![ \t]*\n)|[^$\\\n])+)\$/g;

/** Two dollars on one line are still an inline formula, and may hold a single one. */
function protectPrices(md: string): string {
  if (!md.includes('\\$')) return md;
  return md.replace(SKIP_OR_INLINE, (all: string, _ticks: string | undefined, tex: string | undefined) => {
    if (tex === undefined || !tex.includes('\\$')) return all;
    // A space keeps a formula that ends in "\$" apart from the closing dollars.
    return `$$${tex}${tex.endsWith('\\$') ? ' ' : ''}$$`;
  });
}

const TABLE_DIVIDER = /^[ \t>]*\|?[ \t]*:?-+:?[ \t]*(?:\|[ \t]*:?-+:?[ \t]*)*\|?[ \t]*$/;

/**
 * A formula inside a table row. No space just inside the dollars and no digit
 * after them, so that "| $5 | $6 |" stays two prices.
 */
const ROW_FORMULA = /(?<![\\$])(\$\$?)(?![\s$])((?:\\.|[^$\\])*?(?:\\\S|[^\s$\\]))\1(?![\d$])/g;

/** `\|` (a norm) is already safe in a table. A column line in {c|c} has no other spelling. */
function hideBars(tex: string): string {
  if (/\\begin\{array\}/.test(tex)) return tex;
  return tex.replace(/\\.|\|/g, (m) => (m === '|' ? '\\vert ' : m));
}

function protectTableBars(md: string): string {
  if (!md.includes('|') || !md.includes('$')) return md;
  const lines = md.split('\n');
  let inTable = false;
  let fence = '';
  return lines
    .map((line, i) => {
      const mark = /^[ \t>]*(`{3,}|~{3,})/.exec(line)?.[1]?.slice(0, 3);
      if (mark && (!fence || fence === mark)) {
        fence = fence ? '' : mark;
        inTable = false;
        return line;
      }
      if (fence) return line;
      const next = lines[i + 1] ?? '';
      if (line.includes('|') && next.includes('|') && TABLE_DIVIDER.test(next)) inTable = true;
      else if (!line.trim()) inTable = false;
      if (!inTable || !line.includes('|')) return line;
      return line.replace(
        ROW_FORMULA,
        (_all: string, dollars: string, tex: string) => `${dollars}${hideBars(tex)}${dollars}`,
      );
    })
    .join('\n');
}

export function protectMath(md: string): string {
  if (!md) return md;
  return protectTableBars(protectPrices(md));
}
