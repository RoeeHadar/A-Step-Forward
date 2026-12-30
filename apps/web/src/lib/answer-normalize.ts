/**
 * Shared answer normalization for lesson question grading (client + server).
 */

const UNICODE_MINUS = /[\u2212\u2013\u2014]/g;
const LATEX_DELIMS = /\$\$/g;
const LATEX_INLINE = /\$/g;

/** Strip common LaTeX / formatting noise before comparing text answers. */
export function normalizeAnswerForGrading(s: string, caseSensitive = false): string {
  let t = s.trim();
  t = t.replace(LATEX_DELIMS, '').replace(LATEX_INLINE, '');
  t = t.replace(UNICODE_MINUS, '-');
  t = t.replace(/\s+/g, ' ');
  t = t.replace(/[.,;:]+$/g, '');
  return caseSensitive ? t : t.toLowerCase();
}

function isPlausibleAcceptedAnswer(a: string): boolean {
  const t = a.trim();
  if (!t || t.length > 300) return false;
  if (/\[\[|\]\]|TODO|acceptable_answers|correct_answer/i.test(t)) return false;
  if (/^[=+\-*_]{2,}$/.test(t)) return false;
  if (/^\*\*(?:Solution|Check)/i.test(t)) return false;
  if (/^Solution path:/i.test(t)) return false;
  return true;
}

/** Pull concise math answers out of long seeded explanation strings. */
function extractInlineAnswers(raw: string): string[] {
  const out: string[] = [];
  const t = raw.trim();
  if (!t) return out;

  const latexMatches = t.matchAll(/\$([^$]+)\$/g);
  for (const m of latexMatches) {
    const inner = m[1]?.trim();
    if (inner && inner.length <= 120) out.push(inner);
  }

  const boldAnswer = t.match(/\*\*(?:Answer|תשובה):\*\*\s*([^\n]+)/i);
  if (boldAnswer?.[1]) out.push(boldAnswer[1].trim());

  const trailingEq = t.match(/=\s*([^=\n]{1,80})$/);
  if (trailingEq?.[1]) {
    const tail = trailingEq[1].replace(/\.\s*$/, '').trim();
    if (tail.length >= 1 && tail.length <= 80) out.push(tail);
  }

  return out;
}

/** Build the list of strings to grade short_answer / fill_blank against. */
export function getAcceptedAnswers(
  acceptable: string[] | undefined | null,
  correctAnswer?: string | null,
): string[] {
  const expanded: string[] = [];
  for (const entry of acceptable ?? []) {
    if (isPlausibleAcceptedAnswer(entry)) {
      expanded.push(entry);
    }
    expanded.push(...extractInlineAnswers(entry));
  }

  const seen = new Set<string>();
  const out: string[] = [];
  for (const candidate of expanded) {
    const norm = normalizeAnswerForGrading(candidate);
    if (!norm || seen.has(norm)) continue;
    seen.add(norm);
    out.push(candidate.trim());
  }

  const ca = correctAnswer?.trim();
  if (ca && !seen.has(normalizeAnswerForGrading(ca))) {
    out.push(ca);
  }
  if (out.length === 0 && ca) out.push(ca);
  return out;
}

/** Coerce DB/JSON values to a finite option index (MCQ). */
export function coerceOptionIndex(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && value.trim() !== '') {
    const n = Number.parseInt(value, 10);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/** Coerce DB/JSON boolean flags (true_false). */
export function coerceBooleanAnswer(value: unknown): boolean | null {
  if (typeof value === 'boolean') return value;
  if (value === 'true') return true;
  if (value === 'false') return false;
  return null;
}

/**
 * Resolve the authored true/false key from heterogeneous seed shapes.
 * Lessons historically store `answer_payload.value` or `.correct`; graders
 * historically only read `.correct_bool` — accept all three (+ top-level).
 */
export function resolveCorrectBool(
  payload: unknown,
  fallbacks?: { correct_bool?: unknown; correct_answer?: string | null },
): boolean | null {
  if (payload && typeof payload === 'object') {
    const p = payload as Record<string, unknown>;
    const fromPayload = coerceBooleanAnswer(p.correct_bool ?? p.value ?? p.correct);
    if (fromPayload != null) return fromPayload;
  }
  const fromTop = coerceBooleanAnswer(fallbacks?.correct_bool);
  if (fromTop != null) return fromTop;
  const ca = fallbacks?.correct_answer?.trim().toLowerCase();
  if (ca === 'true' || ca === '1' || ca === 'yes') return true;
  if (ca === 'false' || ca === '0' || ca === 'no') return false;
  return null;
}

/**
 * Answer key of a matching question: for each left item, the index of its right
 * item. Lessons store it as [0, 1] or as [[0, 0], [1, 1]] (left, right), under
 * `correct_pairs` or `pairs`. Null when there is no complete key.
 */
export function resolveMatchKey(payload: unknown): number[] | null {
  if (!payload || typeof payload !== 'object') return null;
  const p = payload as Record<string, unknown>;
  const raw = p.correct_pairs ?? p.pairs;
  if (!Array.isArray(raw) || raw.length === 0) return null;
  const key: number[] = Array(raw.length).fill(-1);
  raw.forEach((entry: unknown, i) => {
    const [left, right] = Array.isArray(entry) ? entry : [i, entry];
    if (Number.isInteger(left) && left in key && Number.isInteger(right) && right >= 0) key[left] = right;
  });
  return key.includes(-1) ? null : key;
}

/** True when `picked` is the right answer for a left item, or has the same text as it. */
export function isMatchPickCorrect(payload: unknown, left: number, picked: unknown): boolean {
  const expected = resolveMatchKey(payload)?.[left];
  if (expected == null || !Number.isInteger(picked)) return false;
  if (picked === expected) return true;
  const { right_en, right_he } = payload as { right_en?: unknown[]; right_he?: unknown[] };
  const texts = right_en?.length ? right_en : right_he;
  const text = texts?.[picked as number];
  return text != null && text === texts?.[expected];
}

/** True when every left item of a matching question has a right answer picked. */
export function isMatchAnswerCorrect(payload: unknown, picks: unknown): boolean {
  const key = resolveMatchKey(payload);
  return (
    key != null &&
    Array.isArray(picks) &&
    picks.length === key.length &&
    picks.every((pick, i) => isMatchPickCorrect(payload, i, pick))
  );
}

const SUPERSCRIPTS = '⁰¹²³⁴⁵⁶⁷⁸⁹';

/**
 * One spelling for the ways of typing the same expression: x², x^2, x**2 and x^{2};
 * 2*x, 2·x and 2 x. Two digits are never joined, so 1 2 and 2*3 stay as typed.
 */
function compactMath(s: string): string {
  return s
    .replace(/\s*\*\*\s*/g, '^')
    .replace(/[⁰¹²³⁴⁵⁶⁷⁸⁹]+/g, (run) => `^${[...run].map((c) => SUPERSCRIPTS.indexOf(c)).join('')}`)
    .replace(/\^\{(\w|\d+)\}/g, '^$1')
    .replace(/\\cdot(?![a-z])|[·⋅×]/g, '*')
    .replace(/\s*([*-])\s*/g, '$1')
    .replace(/(?<!\d)[ *](?!-)|[ *](?![\d-])/g, '');
}

export function answersMatch(
  userAnswer: string,
  accepted: string[],
  caseSensitive = false,
): boolean {
  const user = normalizeAnswerForGrading(userAnswer, caseSensitive);
  if (!user) return false;
  return accepted.some((a) => {
    const norm = normalizeAnswerForGrading(a, caseSensitive);
    return norm === user || compactMath(norm) === compactMath(user);
  });
}

/** Best display string for feedback after a wrong short/fill answer. */
export function displayCorrectAnswer(
  acceptable: string[] | undefined | null,
  correctAnswer?: string | null,
): string {
  const list = getAcceptedAnswers(acceptable, correctAnswer);
  const preferred = correctAnswer?.trim() || list[0] || '';
  return preferred;
}

const NUM = '\\d+(?:\\.\\d+)?';
/** A root, pi, a variable or another number: the text goes on calculating, so it is not a unit. */
const CALCULATION = '√|π|sqrt|(?<![a-z])(?:pi|x|y)(?![a-z])|\\+|[\\s/*(]\\d|(?<!\\^\\{?)-\\d';
/** What may follow a number: nothing, or a unit such as m/s^2, %, Ω, [m] or \text{ m}. */
const UNIT = `(?:(?!.*(?:${CALCULATION}))\\s*\\[?(?:[°%₪$€Ωμµ]|\\\\?[a-zא-ת]|\\\\[,; ]).*)?$`;
const PLAIN_FRACTION = new RegExp(`^\\(?([-+]?${NUM})\\s*/\\s*(-?${NUM})\\)?${UNIT}`, 'i');
const LATEX_FRACTION = new RegExp(`^([-+]?)\\\\[dt]?frac\\{(-?${NUM})\\}\\{(-?${NUM})\\}${UNIT}`, 'i');
const NUMBER_PER_UNIT = new RegExp(`^[-+]?${NUM}\\s*/${UNIT}`, 'i');

/** A number, or a fraction such as 5/6 or \frac{5}{6}, with or without a unit. */
function readNumber(text: string): number {
  const s = text.replace(/[\s.,;]+$/, '');
  const plain = PLAIN_FRACTION.exec(s);
  if (plain) return Number(plain[1]) / Number(plain[2]);
  const latex = LATEX_FRACTION.exec(s);
  if (latex) return ((latex[1] === '-' ? -1 : 1) * Number(latex[2])) / Number(latex[3]);
  // An unfinished calculation such as 10/2-1, 10/√2 or 30/x is not a number; do not read it as 10.
  if (/^[-+(]*[\d.]+\s*\//.test(s) && !NUMBER_PER_UNIT.test(s)) return Number.NaN;
  // 10√2 and 3π are not 10 and 3.
  if (/^[-+(]*[\d.]+\s*[*·]?\s*(?:√|π|\\?sqrt|\\?pi(?![a-z]))/i.test(s)) return Number.NaN;
  return Number.parseFloat(s);
}

export function numericClose(a: string, b: string): boolean {
  const strip = (s: string) =>
    s
      .replace(LATEX_DELIMS, '')
      .replace(LATEX_INLINE, '')
      .replace(UNICODE_MINUS, '-')
      .trim();
  const na = readNumber(strip(a));
  const nb = readNumber(strip(b));
  if (Number.isNaN(na) || Number.isNaN(nb)) return false;
  const scale = Math.abs(nb);
  // For tiny-magnitude answers (e.g. photon energy 6.6e-19 J, fields ~1e-5 T),
  // a fixed 1e-3 absolute floor would accept 0 or any near-zero garbage as
  // "correct". Use a purely relative tolerance below 1e-3 so those answers are
  // actually graded; keep the forgiving 1e-3 / 1% floor for normal magnitudes.
  let tol: number;
  if (scale === 0) tol = 1e-12;
  else if (scale < 1e-3) tol = scale * 0.05;
  else tol = Math.max(1e-3, scale * 0.01);
  return Math.abs(na - nb) <= tol;
}
