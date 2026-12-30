/**
 * "Remember that…", "from now on…": something the student asks every chat to keep.
 *
 * Only a short request about HOW to teach them is kept: it has to open like one
 * and name something about explaining or learning. Everything else is left
 * alone, so an exercise or a personal detail is not stored by accident. Names
 * cannot be recognised for certain; the student sees and edits the text on
 * /settings/persona.
 */
const MIN_CHARS = 8;
const MAX_CHARS = 200;

const PLEASE = '(?:(?:בבקשה|אז|ו?היי|please|ok|hey)[, ]+)?';
// After "ש" only words that open a statement about the student, so that a word
// that starts with this letter (שיטה, שאלה, שורש) is not cut.
const ABOUT_ME_HE = '(?=(?:אני|לי|קשה|קל|יותר|עדיף|נוח|תמיד|כדאי|הכי)(?!\\p{L}))';
const REMEMBER_HE =
  `^${PLEASE}(?:אני רוצה שת|ת)?(?:זכור|זכרי|זכרו)(?: לך| לי| בבקשה| תמיד)*[,: -]*(?:ש|כי )?${ABOUT_ME_HE}`;
const FROM_NOW_HE = `^${PLEASE}(?=(?:מעכשיו|מהיום|מכאן והלאה|מעתה)(?: והלאה| ואילך)?[, ])`;
const REMEMBER_EN =
  `^${PLEASE}(?:always )?(?:remember|keep in mind)(?: please)?[,:]?(?: that)? (?=(?:i|i'm|it's|it is|my)(?!\\p{L}))`;
const FROM_NOW_EN = `^${PLEASE}(?=from now on[, ])`;
const REQUEST_RE = new RegExp([REMEMBER_HE, FROM_NOW_HE, REMEMBER_EN, FROM_NOW_EN].join('|'), 'iu');

/** The request has to be about explaining or learning. */
const TEACHING_RE =
  /דוגמ|הסבר|תסביר|להסביר|צעד|שלב|ציור|גרף|גרפי|שרטוט|תמונ|מילים|במילה|קצר|ארוכ|ארוך|פשוט|לאט|לפרט|פירוט|רמז|נוסח|הוכח|אינטואיצי|סיפור|בעברית|באנגלית|מבינ?ה? (?:יותר|טוב|הכי)|לומדת? (?:יותר|טוב|הכי)|(?<!\p{L})(?:example|explain|explanation|step|picture|drawing|diagram|graph|visual|words|short|long|simpl|slow|detail|hint|formula|proof|intuition|story|hebrew|english|(?:learn|understand) (?:best|better))/iu;

const MATHS_RE = /[=<>≤≥^\\$√∫±]|(?:^|[^\p{L}])[a-z]\s*[+*/()]|\p{N}\s*[+*/]\s*\p{N}|(?<!\p{L})ש?-?[xyzn](?!\p{L})/iu;

const PRIVATE_RE = new RegExp(
  [
    '@|https?:|www\\.',
    // Who they are
    '(?<!\\p{L})(?:ש?קוראים לי|ת?קרא(?:י|ו)? לי|ה?שם שלי|שמי|ב[ןת] \\p{N}|גילי|הגיל שלי|גרה?|כתובת\\p{L}*|\\p{L}*טלפון|\\p{L}*פלאפון|מספר שלי)(?!\\p{L})',
    'my name|call me|years old|i live|my (?:age|address|phone|number|school|teacher|class)|(?:^|\\s)i(?: am|\'m) \\p{N}',
    // School and people around them
    '\\p{L}*תיכון|בית[ -]ה?ספר|(?<!\\p{L})[בלהמ]?כית[הת](?!\\p{L})|(?<!\\p{L})[וש]?ה?מורה(?!\\p{L})|(?<!\\p{L})(?:אמא|אבא|אח|אחות)(?: שלי)?(?!\\p{L})|\\bschool\\b|\\bgrade\\b|\\bteacher\\b',
    // Health
    'דיכאון|חרד[הו]|הפרעת|דיסלקצי|תרופ|depress|anxi|disorder|dyslex|adhd|medicat',
    // Not a way to get around a test
    '(?<!\\p{L})\\p{L}?מבח(?:ן|נים)|\\btests?\\b|\\bexams?\\b',
  ].join('|'),
  'iu',
);
const LONG_NUMBER_RE = /\d{7}/;

/** The text to keep, or null. */
export function parseRememberRequest(message: string): string | null {
  const text = message.trim().replace(/\s+/g, ' ');
  if (text.length > MAX_CHARS || /[?？]/.test(text)) return null;
  const asked = REQUEST_RE.exec(text);
  if (!asked) return null;
  const keep = text.slice(asked[0].length).replace(/^[-–:, ]+/, '').replace(/[.! ]+$/, '');
  if (keep.length < MIN_CHARS || !TEACHING_RE.test(keep)) return null;
  if (MATHS_RE.test(keep) || PRIVATE_RE.test(keep)) return null;
  return LONG_NUMBER_RE.test(keep.replace(/[^\p{L}\p{N}]/gu, '')) ? null : keep;
}
