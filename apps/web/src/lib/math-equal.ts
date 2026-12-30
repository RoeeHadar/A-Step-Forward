/**
 * Tells whether two typed maths answers have the same value: "8x·cos(4x²+1)"
 * and "8*x*cos(4*x**2 + 1)". Both are read into a formula and compared at a few
 * points. No library: only what school answers use.
 *
 * `unknown` means it could not be read. That is never the same as wrong.
 */
export type MathVerdict = 'equal' | 'different' | 'unknown';

type Env = Record<string, number>;
type Fn = (env: Env) => number;

const FUNCTIONS: Record<string, (x: number) => number> = {
  sin: Math.sin,
  cos: Math.cos,
  tan: Math.tan,
  cot: (x) => 1 / Math.tan(x),
  sec: (x) => 1 / Math.cos(x),
  csc: (x) => 1 / Math.sin(x),
  arcsin: Math.asin,
  arccos: Math.acos,
  arctan: Math.atan,
  ln: Math.log,
  log: Math.log10,
  exp: Math.exp,
  sqrt: Math.sqrt,
  abs: Math.abs,
};
const isFunction = (name: string) => Object.hasOwn(FUNCTIONS, name.toLowerCase());
const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

function tidy(raw: string): string {
  let s = raw
    .replace(/\$/g, '')
    .replace(/\\(?:left|right|displaystyle)(?![a-z])/g, '')
    .replace(/\\(?:quad|,|;|!| )/g, ' ')
    .replace(/\\(?:cdot|times)(?![a-z])/g, '*')
    .replace(/\\div(?![a-z])/g, '/')
    .replace(/\\(?:d|t)frac/g, '\\frac')
    .replace(/[−–—]/g, '-')
    .replace(/[·×]/g, '*')
    .replace(/÷/g, '/')
    .replace(/\*\*/g, '^')
    .replace(/\\pi(?![a-z])|π/g, ' pi ')
    .replace(/√/g, ' sqrt ')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => `^(${[...m].map((c) => SUPERSCRIPTS.indexOf(c)).join('')})`)
    .trim()
    .replace(/[.;:]+$/, '');
  // \frac{a}{b} and \sqrt[n]{a}, innermost first.
  for (let i = 0; i < 20; i++) {
    const next = s
      .replace(/\\frac\s*\{([^{}]*)\}\s*\{([^{}]*)\}/g, '(($1)/($2))')
      .replace(/\\frac\s*(\d)\s*(\d)/g, '(($1)/($2))')
      .replace(/\\sqrt\s*\[([^[\]{}]*)\]\s*\{([^{}]*)\}/g, '(($2)^(1/($1)))')
      .replace(/\{([^{}]*)\}/g, (m, inner: string, at: number, all: string) =>
        /\\frac\s*$/.test(all.slice(0, at)) || /\\frac\s*\{[^{}]*\}\s*$/.test(all.slice(0, at))
          ? m
          : `(${inner})`,
      );
    if (next === s) break;
    s = next;
  }
  return s.replace(/\\([a-z]+)/g, ' $1 ');
}

/** Reads one formula, or returns null when any part of it is not understood. */
export function parseFormula(raw: string): { evaluate: Fn; variables: string[] } | null {
  const text = tidy(raw);
  const tokens = text.match(/\d+(?:\.\d+)?|\.\d+|[a-zA-Z]+|[-+*/^()|]|\S/g)
    // "MR^2" is M times R squared.
    ?.flatMap((t) => (/^[a-zA-Z]{2}$/.test(t) && !isFunction(t) && !/^pi$/i.test(t) ? [...t] : [t])) ?? [];
  const variables = new Set<string>();
  let at = 0;
  // Open absolute-value bars, so that a closing bar is not read as a factor.
  let bars = 0;
  const fail = (): never => {
    throw new Error('not a formula');
  };
  const take = (t: string) => (tokens[at] === t ? (at++, true) : false);

  const sum = (): Fn => {
    let left = product();
    for (;;) {
      if (take('+')) {
        const a = left;
        const b = product();
        left = (e) => a(e) + b(e);
      } else if (take('-')) {
        const a = left;
        const b = product();
        left = (e) => a(e) - b(e);
      } else return left;
    }
  };
  const startsFactor = (t: string | undefined) =>
    t !== undefined && (/^[\d.a-zA-Z(]/.test(t) || (t === '|' && bars === 0));
  const product = (inFunction = false): Fn => {
    let left = signed();
    for (;;) {
      const t = tokens[at];
      if (!inFunction && take('*')) {
        const a = left;
        const b = signed();
        left = (e) => a(e) * b(e);
      } else if (!inFunction && take('/')) {
        const a = left;
        const b = signed();
        left = (e) => a(e) / b(e);
      } else if (startsFactor(t) && !(inFunction && (isFunction(t!) || t === '('))) {
        const a = left;
        const b = power();
        left = (e) => a(e) * b(e);
      } else return left;
    }
  };
  const signed = (): Fn => {
    if (take('-')) {
      const a = signed();
      return (e) => -a(e);
    }
    if (take('+')) return signed();
    return power();
  };
  const power = (): Fn => {
    const base = atom();
    if (!take('^')) return base;
    const exponent = signed();
    return (e) => base(e) ** exponent(e);
  };
  const atom = (): Fn => {
    const t = tokens[at++];
    if (t === undefined) return fail();
    if (/^[\d.]/.test(t)) {
      const n = Number(t);
      return Number.isFinite(n) ? () => n : fail();
    }
    if (t === '(') {
      const outer = bars;
      bars = 0;
      const inner = sum();
      bars = outer;
      return take(')') ? inner : fail();
    }
    if (t === '|') {
      bars++;
      const inner = sum();
      bars--;
      return take('|') ? (e) => Math.abs(inner(e)) : fail();
    }
    if (!/^[a-zA-Z]+$/.test(t)) return fail();
    const name = t.toLowerCase();
    if (name === 'pi') return () => Math.PI;
    if (isFunction(name)) {
      const f = FUNCTIONS[name]!;
      // sin^2(x)
      let exponent: Fn | null = null;
      if (take('^')) exponent = signedNumber();
      const arg = tokens[at] === '(' ? atom() : product(true);
      return exponent ? (e) => f(arg(e)) ** exponent(e) : (e) => f(arg(e));
    }
    if (t === 'e') return () => Math.E;
    // Longer words are words.
    if (t.length > 1) return fail();
    variables.add(t);
    return (e) => e[t]!;
  };
  const signedNumber = (): Fn => {
    if (tokens[at] === '(') return atom();
    const minus = take('-');
    const n = Number(tokens[at++]);
    if (!Number.isFinite(n)) return fail();
    return () => (minus ? -n : n);
  };

  try {
    const evaluate = sum();
    return at === tokens.length ? { evaluate, variables: [...variables].sort() } : null;
  } catch {
    return null;
  }
}

const POINTS = [0.37, 1.31, 2.23, -0.71, 3.17, -1.83, 0.89, 5.41];

function compareFormulas(a: string, b: string): MathVerdict {
  const left = parseFormula(a);
  const right = parseFormula(b);
  if (!left || !right) return 'unknown';
  const names = [...new Set([...left.variables, ...right.variables])];
  if (names.length === 0) {
    const [x, y] = [left.evaluate({}), right.evaluate({})];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'unknown';
    // Rounded decimals are fine, as for number questions.
    return Math.abs(x - y) <= Math.max(Math.abs(y) * 0.01, y === 0 ? 1e-9 : 0) ? 'equal' : 'different';
  }
  let seen = 0;
  for (let i = 0; i < POINTS.length; i++) {
    const env = Object.fromEntries(names.map((n, j) => [n, POINTS[(i + j * 3) % POINTS.length]!]));
    const [x, y] = [left.evaluate(env), right.evaluate(env)];
    if (!Number.isFinite(x) && !Number.isFinite(y)) continue;
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'different';
    if (Math.abs(x - y) > 1e-7 * Math.max(1, Math.abs(x), Math.abs(y))) return 'different';
    seen++;
  }
  return seen >= 2 ? 'equal' : 'unknown';
}

/** "f'(x) = 2x" and "y = 2x" name the answer; the answer is what follows. */
const withoutName = (s: string) =>
  s.replace(/^\s*\$?\s*(?:[a-zA-Z]['′]*\s*(?:\(\s*[a-zA-Z0-9]\s*\))?)\s*=(?!=)/, '').trim();

function splitTopLevel(s: string): string[] {
  const parts: string[] = [];
  let depth = 0;
  let current = '';
  for (const c of s) {
    if ('([{'.includes(c)) depth++;
    if (')]}'.includes(c)) depth--;
    if (depth === 0 && (c === ',' || c === ';')) {
      parts.push(current);
      current = '';
    } else current += c;
  }
  return [...parts, current].map((p) => p.trim()).filter(Boolean);
}

export function compareMath(answer: string, expected: string): MathVerdict {
  const read = (raw: string) => {
    const s = raw
      .replace(/\$/g, '')
      .replace(/\\(?:left|right)/g, '')
      .replace(/\s(?:or|and|או)\s|\s+ו(?=[-\s\d(x$])-?/g, ', ')
      .trim();
    const point = /^\((.*)\)$/s.exec(s);
    const inside = point ? splitTopLevel(point[1]!) : [];
    if (inside.length > 1) return { ordered: true, parts: inside };
    return { ordered: false, parts: splitTopLevel(s).map(withoutName) };
  };
  const a = read(answer);
  const b = read(expected);
  if (a.parts.length === 0 || b.parts.length === 0) return 'unknown';
  if ([...a.parts, ...b.parts].some((p) => !parseFormula(p))) return 'unknown';
  if (a.parts.length !== b.parts.length || a.ordered !== b.ordered) return 'different';
  if (a.ordered) {
    const each = a.parts.map((p, i) => compareFormulas(p, b.parts[i]!));
    if (each.includes('different')) return 'different';
    return each.includes('unknown') ? 'unknown' : 'equal';
  }
  const left = [...b.parts];
  for (const part of a.parts) {
    const verdicts = left.map((p) => compareFormulas(part, p));
    const hit = verdicts.indexOf('equal');
    if (hit < 0) return verdicts.includes('unknown') ? 'unknown' : 'different';
    left.splice(hit, 1);
  }
  return 'equal';
}

/** Against every accepted answer. A word among them means only a person or the checker can tell. */
export function compareWithAccepted(answer: string, accepted: string[]): MathVerdict {
  const verdicts = accepted.map((a) => compareMath(answer, a));
  if (verdicts.includes('equal')) return 'equal';
  return verdicts.length === 0 || verdicts.includes('unknown') ? 'unknown' : 'different';
}
