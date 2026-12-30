/** Visible HTML cut at every table, paragraph, list item and heading. */
const blocks = (html) => html.split(/(?=<(?:table|p|li|h[1-6])\b)/);

/**
 * KaTeX's red for something it could not read, a raw dollar in the text that is
 * no price ("$100"), or the |---| line of a table that was not read as a table.
 */
const showsBrokenFormula = (block) => {
  const text = block.replace(/<\/t[dh]>/g, ' ').replace(/<[^>]*>/g, '');
  return /#cc0000/i.test(block) || /\$(?!\d)/.test(text) || /\|\s*:?-{3,}/.test(text);
};

/**
 * True when two versions of a page differ only in passages that showed a broken
 * formula before and show none now. Any other change, a new error or a missing
 * passage makes it false, so a page cannot get worse unnoticed.
 *
 * A broken passage may become several: a table whose heading was cut used to be
 * shown as one paragraph.
 */
export function onlyRepairsFormulas(before, after) {
  if (before === after) return false;
  const [a, b] = [blocks(before), blocks(after)];
  let j = 0;
  for (let i = 0; i < a.length; ) {
    if (a[i] === b[j]) {
      i += 1;
      j += 1;
      continue;
    }
    const start = i;
    while (i < a.length && showsBrokenFormula(a[i])) i += 1;
    if (i === start) return false;
    // The repaired passages end where the next sound one begins.
    const end = i < a.length ? b.indexOf(a[i], j + i - start) : b.length;
    if (end - j < i - start || b.slice(j, end).some(showsBrokenFormula)) return false;
    j = end;
  }
  return j === b.length;
}
