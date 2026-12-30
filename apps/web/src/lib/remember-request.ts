/**
 * "Remember that…", "from now on…": how the student asks every chat to teach.
 *
 * Only the preference is kept, as one of the lines below, never the student's
 * own words. So a name, a diagnosis or an exercise in the same message cannot be
 * stored. What fits no line is not saved; the chat still answers it, and the
 * student can write anything they like on /settings/persona.
 */
const MAX_CHARS = 200;

type Line = { he: string; en: string };
const EXAMPLE: Line = { he: 'להתחיל מדוגמה', en: 'Start with an example' };
const SHORT: Line = { he: 'הסברים קצרים', en: 'Short explanations' };
const DETAILED: Line = { he: 'הסברים מפורטים', en: 'Detailed explanations' };
const STEPS: Line = { he: 'להסביר צעד אחר צעד', en: 'Explain step by step' };
const PICTURE: Line = { he: 'להסביר בעזרת ציור או גרף', en: 'Explain with a drawing or a graph' };
const SIMPLE: Line = { he: 'להסביר במילים פשוטות', en: 'Explain in simple words' };
const SLOW: Line = { he: 'להסביר לאט', en: 'Explain slowly' };
const HINT: Line = { he: 'לתת רמז לפני הפתרון', en: 'Give a hint before the solution' };

const LONG_HE = '(?:הסבר(?:ים)?|תשוב(?:ה|ות)) (?:ארוכ(?:ים|ה|ות)|ארוך)';
const LONG_EN = 'long (?:explanations?|answers?)';
const PREFERENCES: Array<[RegExp, Line]> = [
  [/(?<!\p{L})[בלמעו]?ה?דוגמ(?:ה|א|ות|אות)(?!\p{L})|\bexamples?\b/iu, EXAMPLE],
  [/(?:הסבר(?:ים)?|תשוב(?:ה|ות)) קצר|(?<!\p{L})(?:ב|יותר )קצר(?:ה)?(?!\p{L})|\b(?:short|shorter|brief)\b/iu, SHORT],
  [/(?:הסבר(?:ים)?|תשוב(?:ה|ות)) (?:ארוכ|ארוך|מפורט)|(?<!\p{L})בפירוט(?!\p{L})|\b(?:detailed|in detail|long (?:explanations?|answers?))\b/iu, DETAILED],
  [/(?:צעד|שלב) (?:אחר|אחרי) (?:צעד|שלב)|(?<!\p{L})[בל](?:צעדים|שלבים)(?!\p{L})|\bstep[ -]by[ -]step\b|\b(?:small|short) steps\b/iu, STEPS],
  [/(?<!\p{L})(?:עם |בעזרת |דרך |[בלמ])(?:ה?(?:ציור|גרפ|שרטוט|תמונ)(?:ים|ות|ה)?|גרף)(?!\p{L})|ויזואלי|\b(?:with|use|using|like|prefer|from|through) (?:a |some )?(?:pictures?|drawings?|graphs?|diagrams?)\b|\bvisual(?:ly|s)?\b/iu, PICTURE],
  [/(?:במילים|בשפה|הסבר(?:ים)?) (?:יותר )?פשוט|(?<!\p{L})(?:בפשטות|יותר פשוט)(?!\p{L})|\b(?:simple|simpler|simply)\b/iu, SIMPLE],
  [/(?<!\p{L})(?:יותר )?לאט(?: לאט)?(?!\p{L})|\b(?:slow|slower|slowly)\b/iu, SLOW],
  [/(?<!\p{L})(?:ב?רמז(?:ים)?)(?!\p{L})|\bhints?\b/iu, HINT],
];

const he = (s: string) => `(?<!\\p{L})(?:${s})(?!\\p{L})`;
const PLEASE = '(?:(?:בבקשה|אז|ו?היי|please|ok|hey|always)[, ]+)?';
const OPENS_RE = new RegExp(
  `^${PLEASE}(?:${he('(?:אני רוצה ש)?ת?(?:זכור|זכרי|זכרו)')}|(?:i want you to )?(?:remember|keep in mind)\\b|${he('מעכשיו|מהיום|מכאן והלאה|מעתה')}|from now on\\b)`,
  'iu',
);
/** It has to be about how they learn, or ask the tutor to do something. */
const ASKS_RE = new RegExp(
  [
    he('[שו]?אני (?:\\p{L}+ ){0,2}?(?:מעדיפ?ה?|מעדיף|אוהבת?|מבינה?|לומדת?|צריכה?|רוצה)'),
    he('ש?(?:קשה|קל|נוח|עדיף|צריך|כדאי)(?: לי)?|ש?אין לי סבלנות'),
    he('ל?ת?(?:הסביר|תת|התחיל|ענות|השתמש|כתוב)|תסביר[יו]?|תן|תני|תנו|תתן|תתני|תתחיל[יו]?|תענ[הי]|תשתמש[יו]?|תכתו?ב[יו]?'),
    "\\bi(?:'m| am)? (?:\\w+ )?(?:prefer|like|love|learn|understand|need|want)\\b",
    '\\b(?:explain|start|begin|use|give|answer|write|teach)\\b',
  ].join('|'),
  'iu',
);
/** "Not", "without", "hate": the opposite of a line cannot be told apart safely. */
const NOT_RE = new RegExp(
  `${he('ש?לא|ש?אל|בלי|ללא|אין|ש?אין|פחות|מספיק עם|שונאת?|ש?קשה')}|\\b(?:not|no|never|without|less|hate|stop|hard)\\b|n't\\b|\\bdont\\b`,
  'iu',
);
/** The one opposite that is clear: long explanations are hard for them. */
const NOT_LONG_RE = new RegExp(`(?:${NOT_RE.source})[^,.]*?(?:${LONG_HE}|${LONG_EN})`, 'iu');

/** One line per message, or null. */
export function parseRememberRequest(message: string): string | null {
  const text = message.trim().replace(/\s+/g, ' ');
  if (text.length > MAX_CHARS || /[?？]/.test(text)) return null;
  if (!OPENS_RE.test(text) || !ASKS_RE.test(text)) return null;
  const lines = NOT_RE.test(text)
    ? NOT_LONG_RE.test(text) ? [SHORT] : []
    : PREFERENCES.filter(([re]) => re.test(text)).map(([, line]) => line);
  if (lines.length === 0) return null;
  const locale = /[\u0590-\u05FF]/.test(text) ? 'he' : 'en';
  return lines.map((l) => l[locale]).join('; ');
}
