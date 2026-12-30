/**
 * "Remember that…", "from now on…": something the student asks every chat to keep.
 *
 * Only a plain, short request counts. An exercise ("remember that x > 0"), a
 * question, and anything that says who the student is are left alone.
 */
const MIN_CHARS = 8;
const MAX_CHARS = 200;

const PLEASE = '(?:(?:בבקשה|אז|ו?היי|please|ok|hey)[, ]+)?';
const REMEMBER_HE = `^${PLEASE}(?:תזכור|תזכרי|תזכרו|זכור|זכרי|זכרו)(?: לך| לי| בבקשה)? ?(?:,|:|-)? ?(?:ש|כי )(?=\\S)`;
const FROM_NOW_HE = `^${PLEASE}(?=(?:מעכשיו|מהיום|מכאן והלאה|מעתה)(?: והלאה| ואילך)?[, ])`;
const REMEMBER_EN = `^${PLEASE}(?:remember|keep in mind)(?: please)? that (?=\\S)`;
const FROM_NOW_EN = `^${PLEASE}(?=from now on[, ])`;
const REQUEST_RE = new RegExp([REMEMBER_HE, FROM_NOW_HE, REMEMBER_EN, FROM_NOW_EN].join('|'), 'i');

/** Signs that the sentence belongs to an exercise. */
const MATHS_RE = /[=<>≤≥^\\$√∫±]|(?:^|[^\p{L}])[a-z]\s*[+*/()]|\p{N}\s*[+*/]\s*\p{N}|(?<!\p{L})ש?-?[xyzn](?!\p{L})/iu;
const IDENTITY_RE =
  /@|\d{7,}|\d{2,3}-\d{6,}|https?:|קוראים לי|השם שלי|שמי(?!\p{L})|גר(?:ה)? ב|(?<!\p{L})[בלהמ]?בית[ -]ה?ספר|תיכון|הכתובת|הטלפון|my name|i live|my (?:address|phone|school)/iu;

/** The text to keep, or null. */
export function parseRememberRequest(message: string): string | null {
  const text = message.trim().replace(/\s+/g, ' ');
  if (text.length > MAX_CHARS || /[?？]/.test(text)) return null;
  const asked = REQUEST_RE.exec(text);
  if (!asked) return null;
  const keep = text.slice(asked[0].length).replace(/^[-–:, ]+/, '').replace(/[.! ]+$/, '');
  if (keep.length < MIN_CHARS || MATHS_RE.test(keep) || IDENTITY_RE.test(keep)) return null;
  return keep;
}
