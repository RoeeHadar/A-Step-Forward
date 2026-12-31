import { answersMatch } from './answer-normalize';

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
    .replace(/פאי/g, ' pi ')
    .replace(/√/g, ' sqrt ')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (m) => `^(${[...m].map((c) => SUPERSCRIPTS.indexOf(c)).join('')})`)
    // "5 x 10^14": here x is a times sign.
    .replace(/(\d)\s*[xX]\s*(?=10\s*\^)/g, '$1*')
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
export function parseFormula(
  raw: string,
  /** Whether "5e14" is 5·10^14. Otherwise it is 5·e·14. */
  scientific = true,
): { evaluate: Fn; variables: string[] } | null {
  const text = scientific
    ? tidy(raw).replace(/(\d|\d\.)[eE]([-+]?\d+)(?![\d.a-zA-Z^])/g, '$1*10^($2)')
    : tidy(raw);
  const tokens =
    text
      .match(/\d+(?:\.\d+)?|\.\d+|[a-zA-Z]+|[-+*/^()|]|\S/g)
      // "MR^2" is M times R squared.
      ?.flatMap((t) =>
        /^[a-zA-Z]{2}$/.test(t) && !isFunction(t) && !/^pi$/i.test(t) ? [...t] : [t],
      ) ?? [];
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

/** Within 1%, or rounded correctly to two digits or more ("0.17" for 1/6). Whole numbers are exact. */
function closeNumbers(typed: number, key: number, asTyped: string): boolean {
  const gap = Math.abs(typed - key);
  if (Number.isInteger(typed) && Number.isInteger(key) && Math.abs(key) <= 1000) return gap === 0;
  if (gap <= Math.max(Math.abs(key) * 0.01, key === 0 ? 1e-9 : 0)) return true;
  const decimals = /^\s*[-+−]?\s*(\d*)\.(\d+)\s*$/.exec(asTyped);
  if (!decimals || (decimals[1]! + decimals[2]!).replace(/^0+/, '').length < 2) return false;
  return gap <= 0.5 * 10 ** -decimals[2]!.length + 1e-12;
}

function compareOnce(a: string, b: string, scientific: boolean, fold: boolean): MathVerdict {
  const left = parseFormula(a, scientific);
  const right = parseFormula(b, scientific);
  if (!left || !right) return 'unknown';
  const key = (n: string) => (fold ? n.toLowerCase() : n);
  const names = [...new Set([...left.variables, ...right.variables].map(key))];
  if (names.length === 0) {
    const [x, y] = [left.evaluate({}), right.evaluate({})];
    if (!Number.isFinite(x) || !Number.isFinite(y)) return 'unknown';
    return closeNumbers(x, y, a) ? 'equal' : 'different';
  }
  let seen = 0;
  let close = true;
  let same = true;
  for (let i = 0; i < POINTS.length; i++) {
    const values = Object.fromEntries(
      names.map((n, j) => [n, POINTS[(i + j * 3) % POINTS.length]!]),
    );
    const envFor = (f: { variables: string[] }) =>
      Object.fromEntries(f.variables.map((n) => [n, values[key(n)]!]));
    const [x, y] = [left.evaluate(envFor(left)), right.evaluate(envFor(right))];
    // 2ln(x) and ln(x^2) agree wherever both exist.
    if (!Number.isFinite(x) || !Number.isFinite(y)) continue;
    const gap = Math.abs(x - y);
    if (gap > 1e-7 * Math.max(1, Math.abs(x), Math.abs(y))) same = false;
    if (gap > 0.02 * Math.abs(y)) close = false;
    seen++;
  }
  if (seen < 2) return 'unknown';
  if (same) return 'equal';
  // "0.33x" for x/3 is rounding, which a person has to judge.
  return close ? 'unknown' : 'different';
}

const lettersTwoWays = (names: string[]) =>
  new Set(names).size !== new Set(names.map((n) => n.toLowerCase())).size;

function compareFormulas(a: string, b: string): MathVerdict {
  // A phone starts with a capital: "X^2" is x^2, unless one side uses both letters.
  const fold = ![a, b].some((s) => lettersTwoWays(parseFormula(s)?.variables ?? []));
  const verdicts = [true, false].map((scientific) => compareOnce(a, b, scientific, fold));
  if (verdicts.includes('equal')) return 'equal';
  return verdicts.includes('unknown') ? 'unknown' : 'different';
}

/** Units by word, without quotes. Case matters: "20 n" could be a formula in n. */
const UNITS = new Set(
  (
    'N K J m g s h V A W C T F L Ω kg km cm mm nm ms min mol rad deg degree degrees hour hours sec ' +
    'Hz kHz MHz Pa kPa eV MeV kN kJ kW mA mL ml Wb meters units ' +
    'מטר מטרים סמ קמ ממ מר סמר קמש קג גרם ניוטון גאול וואט וולט אמפר הרץ מעלות מעלה ' +
    'שניות שנייה שניה דקות שעות יחידות יחר יחש מול קלווין'
  ).split(' '),
);
/** Case matters for one letter only: "Kg" is kg, but "20 n" could be a formula. */
const isUnit = (word: string) =>
  UNITS.has(word) || (word.length > 1 && LOWER_UNITS.has(word.toLowerCase()));
const LOWER_UNITS = new Set([...UNITS].map((u) => u.toLowerCase()));
/** Nothing longer is one formula, and reading it would only cost time. */
const MAX_LENGTH = 200;

/** Whether text after a number is only units: "m/s^2", "J/(kg·K)", 'ס"מ'. */
function onlyUnits(tail: string): boolean {
  const s = tail
    .replace(/["'״׳]/g, '')
    .replace(/(?:\^|\*\*)\s*[({]?-?\d[)}]?|[²³]/g, ' ')
    // "cm2" and "m/s2" are how people type a power without a key for it.
    .replace(/([a-zA-Zא-ת])\s?[23](?!\d)/g, '$1 ');
  const words = s.match(/[a-zA-ZΩ]+|[א-ת]+/g) ?? [];
  return words.length > 0 && words.every(isUnit) && /^[^\d\-+=]*$/.test(s);
}

/** The number without its unit: "9.8 m/s^2" is 9.8. Null when there is no known unit. */
function withoutUnit(raw: string): string | null {
  const s = raw
    .replace(/\\(?:text|mathrm)\s*\{([^{}]*)\}/g, ' $1 ')
    .replace(/\^\s*\{?\s*\\circ\s*\}?|\\circ|°/g, ' deg ')
    .replace(/\s+\^/g, '^')
    .replace(/[\s.]+$/, '');
  // The unit starts at the start of a word. "3e-19 J" and "2 pi m" have more than one.
  for (const word of s.matchAll(/[a-zA-ZΩ]+|[א-ת]+/g)) {
    if (word.index === 0 || !onlyUnits(s.slice(word.index))) continue;
    const number = s.slice(0, word.index).replace(/[\s*·]+$/, '');
    return parseFormula(number)?.variables.length === 0 ? number : null;
  }
  return null;
}

/** "1,250", "2 1/2" and "75%" as formulas. */
function plainForms(raw: string): string[] {
  let s = raw.trim();
  if (/^[-+−]?[1-9]\d{0,2}(?:,\d{3})+(?:\.\d+)?(?!\d)/.test(s)) s = s.replace(/,(?=\d{3})/g, '');
  s = s.replace(/^([-+−]?)(\d+)\s+(\d+)\s*\/\s*(\d+)$/, '$1($2+$3/$4)');
  const percent = /^(.*\d)\s*\\?%$/.exec(s);
  return percent ? [percent[1]!, `(${percent[1]})/100`] : [s];
}

/** Factors between common units. Off by one of these with a unit typed is not simply wrong. */
const UNIT_FACTORS = [60, 3600, 3.6, 1000 / 60];
const maybeOtherUnit = (x: number, y: number) => {
  if (!x || !y || x / y < 0) return false;
  const near = (r: number, f: number) => Math.abs(r / f - 1) < 0.01;
  const ratio = Math.max(x / y, y / x);
  return (
    near(ratio, 10 ** Math.round(Math.log10(ratio))) || UNIT_FACTORS.some((f) => near(ratio, f))
  );
};

function comparePart(answer: string, expected: string): MathVerdict {
  const key = parseFormula(expected);
  const direct = key ? plainForms(answer).map((a) => compareFormulas(a, expected)) : [];
  if (direct.includes('equal')) return 'equal';
  if (key?.variables.length === 0) {
    const number = withoutUnit(answer);
    if (number != null) {
      const verdict = compareFormulas(plainForms(number)[0]!, expected);
      if (verdict !== 'different') return verdict;
      const x = parseFormula(number)!.evaluate({});
      return maybeOtherUnit(x, key.evaluate({})) ? 'unknown' : 'different';
    }
    // Letters next to a number may be a unit we do not know. Only x, y and z never are.
    if (parseFormula(answer)?.variables.some((v) => !/^[xyz]$/i.test(v))) return 'unknown';
  } else {
    // The key itself has a unit. A bare number, or another unit, is for the checker.
    const number = withoutUnit(expected);
    const typed = withoutUnit(answer) ?? answer;
    if (number != null && parseFormula(typed)?.variables.length === 0) {
      const same = answer.replace(/[\s$]/g, '') === expected.replace(/[\s$]/g, '');
      return same ? 'equal' : 'unknown';
    }
  }
  return direct.length === 0 || direct.includes('unknown') ? 'unknown' : 'different';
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
  if (answer.length > MAX_LENGTH || expected.length > MAX_LENGTH) return 'unknown';
  // "2,5" is two answers, unless one number is expected. Then the comma may be a decimal point.
  if (/^[^,]*\d,\d[^,]*$/.test(answer) && !expected.includes(',')) {
    if (compareLists(answer.replace(',', '.'), expected) === 'equal') return 'equal';
  }
  return compareLists(answer, expected);
}

function compareLists(answer: string, expected: string): MathVerdict {
  const read = (raw: string) => {
    const s = raw
      .replace(/^\s*\$?\s*([-+−]?[1-9]\d{0,2}(?:,\d{3})+)(?![\d,])/, (m) => m.replace(/,/g, ''))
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
  const readable = (p: string) =>
    plainForms(p).every((f) => parseFormula(f)) || withoutUnit(p) != null;
  if (![...a.parts, ...b.parts].every(readable)) return 'unknown';
  if (a.parts.length !== b.parts.length || a.ordered !== b.ordered) return 'different';
  if (a.ordered) {
    const each = a.parts.map((p, i) => comparePart(p, b.parts[i]!));
    if (each.includes('different')) return 'different';
    return each.includes('unknown') ? 'unknown' : 'equal';
  }
  const left = [...b.parts];
  for (const part of a.parts) {
    const verdicts = left.map((p) => comparePart(part, p));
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

/**
 * A short lesson answer. With `any_form` every way of writing the same value counts,
 * so x^2+x^3/3+C is as good as x^3/3+x^2+C. Leave it off when the form is the question.
 */
export function shortAnswerMatches(
  typed: string,
  accepted: string[],
  payload?: { case_sensitive?: boolean; any_form?: boolean } | null,
): boolean {
  return (
    answersMatch(typed, accepted, payload?.case_sensitive ?? false) ||
    (payload?.any_form === true && compareWithAccepted(typed, accepted) === 'equal')
  );
}
