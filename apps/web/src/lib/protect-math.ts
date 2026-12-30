import { CODE_BLOCK } from '@/lib/bracket-math';

/**
 * Two formulas that are correct LaTeX but that markdown breaks before KaTeX
 * sees them:
 *
 * 1. `| $|x|<3$ | open |`: a table row is cut at every `|`, also inside a
 *    formula, so the formula is torn apart and later cells disappear.
 * 2. `$\$90$`: remark-math has no escaped dollar, so the formula ends at `\$`
 *    and the page shows a red backslash.
 */

/**
 * Inline code, $$ blocks and escaped dollars are skipped. A formula does not end
 * in a space: "$5. With \$2 off, solve $x$" starts with a price.
 */
const SKIP_OR_INLINE =
  /(`+)(?!`)[\s\S]*?[^`]\1(?!`)|\$\$[\s\S]*?\$\$|\\[\s\S]|\$((?:\\[\s\S]|\n(?![ \t]*\n)|[^$\\\n])*(?:\\[\s\S]|[^$\\\s]))\$/g;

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

/** Inline code, or a formula with no space just inside its dollars and no digit after them. */
const CODE_OR_FORMULA =
  /(`+)(?!`).*?[^`]\1(?!`)|(?<![\\$])(\$\$?)(?![\s$])((?:\\.|[^$\\])*?(?:\\\S|[^\s$\\]))\2(?![\d$])/g;

/**
 * Tells a formula's own bars from the border between two cells, as in
 * "|$5|$x$|". Bars of a formula come in pairs, stand inside brackets as in
 * P(A|B), carry limits as in x|_0^1, or follow \right, \big and the like.
 */
function barsBelongToFormula(tex: string): boolean {
  let depth = 0;
  let unpaired = 0;
  for (const [token] of tex.matchAll(/\\(?:left|right|middle|[bB]igg?[lrm]?)\s*\||\\.|[\s\S]/g)) {
    if (token === '(' || token === '{' || token === '[') depth += 1;
    else if (token === ')' || token === '}' || token === ']') depth -= 1;
    else if (token === '|' && depth <= 0) unpaired += 1;
  }
  return unpaired % 2 === 0 || /\|\s*[_^]/.test(tex);
}

/** `\|` (a norm) is already safe in a table. A column line in {c|c} has no other spelling. */
function hideBars(tex: string): string {
  if (/\\begin\{array\}/.test(tex)) return tex;
  return tex.replace(/\\.|\|/g, (m) => (m === '|' ? '\\vert ' : m));
}

function protectRow(line: string): string {
  let out = '';
  let from = 0;
  CODE_OR_FORMULA.lastIndex = 0;
  for (let m = CODE_OR_FORMULA.exec(line); m; m = CODE_OR_FORMULA.exec(line)) {
    const [all, , dollars, tex] = m;
    if (dollars === undefined || tex === undefined || !tex.includes('|')) continue;
    if (!barsBelongToFormula(tex)) {
      // This dollar is a price; the next one may still open a formula.
      CODE_OR_FORMULA.lastIndex = m.index + dollars.length;
      continue;
    }
    out += line.slice(from, m.index) + dollars + hideBars(tex) + dollars;
    from = m.index + all.length;
  }
  return out + line.slice(from);
}

function protectTableBars(md: string): string {
  if (!md.includes('|') || !md.includes('$')) return md;
  const lines = md.split('\n');
  let inTable = false;
  return lines
    .map((line, i) => {
      const next = lines[i + 1] ?? '';
      if (line.includes('|') && next.includes('|') && TABLE_DIVIDER.test(next)) inTable = true;
      else if (!line.trim()) inTable = false;
      return inTable && line.includes('|') ? protectRow(line) : line;
    })
    .join('\n');
}

export function protectMath(md: string): string {
  if (!md || !md.includes('$')) return md;
  let out = '';
  let from = 0;
  for (const block of md.matchAll(new RegExp(CODE_BLOCK, 'g'))) {
    out += protectTableBars(protectPrices(md.slice(from, block.index))) + block[0];
    from = block.index + block[0].length;
  }
  return out + protectTableBars(protectPrices(md.slice(from)));
}
