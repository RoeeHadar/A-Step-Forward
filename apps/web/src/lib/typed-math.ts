/** Shows what a student typed as real maths: "x/sqrt(x^2+9)" as a fraction with a root. */

const FUNCTIONS = /(?<![\\a-zA-Z])(sin|cos|tan|cot|ln|log|lim)(?![a-zA-Z])/g;

/** The end of the bracket that opens at `open`, or null while it is still being typed. */
function closing(s: string, open: number): number | null {
  let depth = 0;
  for (let i = open; i < s.length; i++) {
    if (s[i] === '(') depth++;
    if (s[i] === ')' && --depth === 0) return i;
  }
  return null;
}

function opening(s: string, close: number): number | null {
  let depth = 0;
  for (let i = close; i >= 0; i--) {
    if (s[i] === ')') depth++;
    if (s[i] === '(' && --depth === 0) return i;
  }
  return null;
}

/** Turns every `open...)` into `before...}`, for example "sqrt(" into "\sqrt{". */
function brace(s: string, open: string, before: string): string {
  let from = 0;
  for (;;) {
    const at = s.indexOf(open, from);
    if (at < 0) return s;
    const end = closing(s, at + open.length - 1);
    if (end == null) {
      from = at + open.length;
      continue;
    }
    s = `${s.slice(0, at)}${before}${s.slice(at + open.length, end)}}${s.slice(end + 1)}`;
  }
}

/** Left side of a fraction: a bracket, or a plain number or term. */
function topOf(before: string): { start: number; text: string } | null {
  if (before.endsWith(')')) {
    const open = opening(before, before.length - 1);
    return open == null ? null : { start: open, text: before.slice(open + 1, -1) };
  }
  const m = /(?:\d+(?:\.\d+)?)?(?:[a-zA-Z](?:\^\{[^{}]*\})?)*$/.exec(before);
  return m?.[0] ? { start: m.index, text: m[0] } : null;
}

/** Right side of a fraction: a bracket, a root, a number or one letter. */
function bottomOf(after: string): { length: number; text: string } | null {
  if (after.startsWith('(')) {
    const end = closing(after, 0);
    return end == null ? null : { length: end + 1, text: after.slice(1, end) };
  }
  const root = /^\\sqrt\{(?:[^{}]|\{[^{}]*\})*\}/;
  const term = /^(?:\d+(?:\.\d+)?|[a-zA-Z](?:\^\{[^{}]*\})?)/;
  const m = root.exec(after) ?? term.exec(after);
  return m ? { length: m[0].length, text: m[0] } : null;
}

export function typedToLatex(typed: string): string {
  let s = typed
    .trim()
    .replace(/\*\*/g, '^')
    .replace(/√\s*(?=\()/g, 'sqrt')
    .replace(/√\s*(\d+(?:\.\d+)?|[a-zA-Z])/g, 'sqrt($1)')
    .replace(/<=|≤/g, '\\le ')
    .replace(/>=|≥/g, '\\ge ')
    .replace(/∞/g, '\\infty ')
    .replace(/π|(?<![\\a-zA-Z])pi(?![a-zA-Z])/g, '\\pi ')
    .replace(/∫/g, '\\int ')
    .replace(/\*/g, '\\cdot ');
  s = brace(s, 'sqrt(', '\\sqrt{');
  s = brace(s, '^(', '^{');
  s = s.replace(/\^(-?\d+)/g, '^{$1}');

  let from = 0;
  for (;;) {
    const at = s.indexOf('/', from);
    if (at < 0) break;
    from = at + 1;
    const before = s.slice(0, at).trimEnd();
    const after = s.slice(at + 1).trimStart();
    const top = topOf(before);
    const bottom = bottomOf(after);
    if (!top || !bottom) continue;
    // Look again inside the top and the bottom.
    s = `${before.slice(0, top.start)}\\frac{${top.text}}{${bottom.text}}${after.slice(bottom.length)}`;
    from = top.start;
  }
  return s.replace(FUNCTIONS, '\\$1 ');
}

/** Hebrew stays text; the parts that are maths are drawn as maths. */
export function typedToMarkdown(typed: string): string {
  const part = (text: string): string => {
    if (/[\u0590-\u05FF]/.test(text) || !/[\da-zA-Z√π∞]/.test(text)) return text;
    // English words are not a formula.
    if (/[a-zA-Z]{3,}/.test(text.replace(/sqrt|sin|cos|tan|cot|log|lim/g, ''))) return text;
    const m = /^(\s*)(.*?)([\s.,:;]*)$/.exec(text);
    return m?.[2] ? `${m[1]}$${typedToLatex(m[2])}$${m[3]}` : text;
  };
  return typed
    .split('\n')
    .map((line) =>
      line.includes('$')
        ? line
        : line
            .split(/([\u0590-\u05FF][\u0590-\u05FF\s"'.,:;!?-]*)/)
            .map(part)
            .join(''),
    )
    .join('\n\n');
}
