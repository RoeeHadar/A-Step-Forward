/** Cut at the end of a sentence or line, never inside a formula. */
export function cutText(text: string, max: number): string {
  if (text.length <= max) return text;
  let cut = text.slice(0, max);
  const end = Math.max(cut.lastIndexOf('\n'), cut.lastIndexOf('. '), cut.lastIndexOf('? '));
  cut = cut.slice(0, end > max / 2 ? end + 1 : Math.max(cut.lastIndexOf(' '), 1));
  if ((cut.match(/\$/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf('$'));
  // An opened $$ block leaves its first $ behind.
  if ((cut.match(/\$\$/g) ?? []).length % 2 === 1) cut = cut.slice(0, cut.lastIndexOf('$$'));
  return `${cut.trimEnd()}…`;
}
