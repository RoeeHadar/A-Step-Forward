/**
 * Deterministic response-language resolution for live chat (ADR-0015).
 *
 * Precedence:
 *   1. Explicit language request in the current (or recent) message
 *   2. Language of the latest substantive learner message
 *   3. Profile preference (personality_profile.ui_lang / preferred_lang)
 *   4. UI locale cookie
 */

import { detectProseLanguage, stripMath } from '@/lib/prose-language';

export type ChatResponseLocale = 'he' | 'en';

const HE_SMALL_WORDS = '(?: (?:לי|לנו|אותי|איתי|את זה|את ה(?:פתרון|תשובה|הסבר|דרך|נושא|חומר|שלבים|תרגיל)|זה|הכל|הכול|בבקשה|רק|עכשיו|שוב|אולי|פשוט|מעכשיו))*';
const HE_IMPERATIVE =
  '(?:ענה|עני|ענו|תענה|תעני|תענו|(?<=^(?:בבקשה )?)הסבר|הסבירי|תסביר|תסבירי|תסבירו|(?<=^(?:בבקשה )?)כתוב|כתבי|תכתוב|תכתבי|תכתבו|' +
  'דבר|דברי|תדבר|תדברי|תדברו|נדבר|נעבור|עבור|תעבור|תעברי|תחליף|תחליפי|תמשיך|תמשיכי|תן תשובה|תני תשובה)';
const HE_INFINITIVE = '(?:לענות|להסביר|לכתוב|לדבר|לעבור|להמשיך|לקבל (?:תשובה|הסבר))';
const HE_POLITE = '(?:אז|אולי|בבקשה|רק|גם|אבל|עכשיו|היי|שלום)';

/**
 * A Hebrew sentence asks for English only when it is an instruction. Every other
 * mention of English ("why do you answer in English", "I had an English exam",
 * "stop writing in English") comes from someone who is writing Hebrew.
 */
const HE_ASKS_ENGLISH = [
  new RegExp(
    `(?<![א-ת])(?<!(?:^| )(?:אל|לא|בלי|שלא|ולא|אם) )(?:(?<=(?:^|אני )(?:רוצה|מעדיפה?|מבקשת?|אשמח) )ש)?${HE_IMPERATIVE}${HE_SMALL_WORDS} [בל]?אנגלית(?![א-ת])`,
  ),
  new RegExp(
    `^(?:${HE_POLITE} )*(?:אפשר|תוכל|תוכלי|אתה יכול|את יכולה)(?: בבקשה)? ${HE_INFINITIVE}${HE_SMALL_WORDS} [בל]?אנגלית(?![א-ת])`,
  ),
  new RegExp(
    `^(?:${HE_POLITE} )*(?:(?:אפשר|עדיף|אני מעדיפה?|אני רוצה|הסבר|תשובה)(?: לי)? )?באנגלית(?: בבקשה)?$`,
  ),
];
const HE_REFUSES_HEBREW =
  /(?<![א-ת])(?:אל ת[א-ת]+(?: לי| לנו| איתי)* ב?עברית(?: בבקשה| יותר)?$|(?:בלי|די עם ה) ?עברית$|תפסיקי? ל[א-ת]+(?: לי| לנו| איתי)* ב?עברית$)/;

const enRefuses = (language: string) =>
  new RegExp(
    `(?<!\\byou )\\b(?:don't|do not|stop|never|without|no|not in)\\b[^?!]{0,40}\\b${language}\\b|` +
      `\\bwhy (?:is|are|do|does|did)\\b(?!.*(?:n't|\\bnot)\\b)[^?!]{0,40}\\bin ${language}\\b`,
    'i',
  );
const EN_REFUSES_ENGLISH = enRefuses('english');
const EN_REFUSES_HEBREW = enRefuses('hebrew');
/** "Broken Hebrew", "don't mix Hebrew and English": the learner wants better Hebrew. */
const EN_BAD_HEBREW =
  /\b(?:broken|bad|weird|wrong|poor|terrible|awful|strange|mixed|your) hebrew\b|\bmix(?:ing|ed)?\b|\b(?:stop|don't|do not) switch/i;
const EN_PREFERS_ENGLISH =
  /\bin english\b.*\b(?:not|instead of)\b.*\bhebrew\b|\bfrom hebrew to english\b|^not (?:in )?hebrew$/i;
/** "Why don't you answer in Hebrew" wants Hebrew. */
const EN_WHY_NOT = /\bwhy\b.*(?:n't|\bnot)\b/i;
const EN_ASKS_HEBREW = /\b(?:in|speak|speaking|use|using) (?:\w+ )?hebrew\b|^hebrew(?: please)?$/i;
const EN_ASKS_ENGLISH = /\b(?:in|speak|use) english\b|^english(?: please)?$/i;
const EN_ABOUT_A_WORD = /\b(?:say|word|mean|means|called|translate|translation)\b/i;

export function detectMessageLanguage(text: string): ChatResponseLocale | null {
  return detectProseLanguage(text);
}

function clauseRequest(clause: string): ChatResponseLocale | null {
  if (/עברית|אנגלית/.test(clause)) {
    if (HE_REFUSES_HEBREW.test(clause)) return 'en';
    if (HE_ASKS_ENGLISH.some((p) => p.test(clause))) return 'en';
    return 'he';
  }
  const hebrew = /\bhebrew\b/i.test(clause);
  const english = /\benglish\b/i.test(clause);
  if (!hebrew && !english) return null;
  if (EN_WHY_NOT.test(clause)) return hebrew ? 'he' : 'en';
  if (hebrew && EN_BAD_HEBREW.test(clause)) return 'he';
  if (hebrew && EN_PREFERS_ENGLISH.test(clause)) return 'en';
  if (hebrew && EN_REFUSES_HEBREW.test(clause)) return 'en';
  if (english && EN_REFUSES_ENGLISH.test(clause)) return 'he';
  if (EN_ABOUT_A_WORD.test(clause)) return null;
  if (EN_ASKS_HEBREW.test(clause)) return 'he';
  return EN_ASKS_ENGLISH.test(clause) ? 'en' : null;
}

/** What the message says about the reply's language; the last clause that says anything wins. */
export function detectExplicitLanguageRequest(text: string): ChatResponseLocale | null {
  let found: ChatResponseLocale | null = null;
  for (const part of text.replace(/[\u2018\u2019]/g, "'").split(/[,.;:?!\n]+/)) {
    found = clauseRequest(part.trim().replace(/\s+/g, ' ')) ?? found;
  }
  return found;
}

/** "chain rule" names a topic; "explain the chain rule" is written in English. */
const ENGLISH_SENTENCE =
  /\b(?:what|why|how|when|which|who|where|is|are|does|do|did|can|could|would|please|explain|solve|find|calculate|compute|prove|show|give|tell|help|need|want|the|my|me|you|i'm)\b/i;

export function resolveResponseLanguage(opts: {
  message: string;
  recentUserMessages?: string[];
  profileLang?: string | null;
  uiLocale: ChatResponseLocale;
}): ChatResponseLocale {
  const explicitCurrent = detectExplicitLanguageRequest(opts.message);
  if (explicitCurrent) return explicitCurrent;

  const fromMessage = detectMessageLanguage(opts.message);
  // Skip trivial/short affirmations so profile/recent substantive turns win.
  const trivial = /^\s*(ok|okay|sure|yes|no|כן|לא|בסדר|אוקיי|\?+|\!+)\s*$/i.test(opts.message.trim());
  const substantive = fromMessage && !trivial && opts.message.trim().length >= 8;
  const topicNameOnly = fromMessage === 'en' && !ENGLISH_SENTENCE.test(stripMath(opts.message));
  if (substantive && !topicNameOnly) return fromMessage;

  for (const prev of [...(opts.recentUserMessages ?? [])].reverse()) {
    const d = detectExplicitLanguageRequest(prev) ?? detectMessageLanguage(prev);
    if (d && prev.trim().length >= 8) return d;
  }
  if (substantive) return fromMessage;

  const profile = (opts.profileLang ?? '').trim().toLowerCase();
  if (profile === 'he' || profile === 'he-il' || profile.startsWith('he')) return 'he';
  if (profile === 'en' || profile === 'en-us' || profile.startsWith('en')) return 'en';

  return opts.uiLocale;
}

/**
 * Goes last in the prompt: most of what comes before it is in English, and the
 * model follows the language of what it read last.
 */
export function languageInstructionBlock(locale: ChatResponseLocale): string {
  if (locale === 'en') {
    return [
      '## Response language',
      '- Respond in **English** for this turn (resolved from learner request / message / profile / UI).',
      '- Do not switch to Hebrew unless the learner asks.',
    ].join('\n');
  }
  return [
    '## Response language: Hebrew (mandatory)',
    'כתוב את כל התשובה בעברית, גם כשהחומר שקיבלת למעלה כתוב באנגלית. אנגלית מותרת רק בתוך נוסחאות, או כשהלומד שואל על מונח באנגלית.',
    '- כתוב כמו מורה ישראלי טוב שמדבר עם תלמיד: משפטים קצרים, שלמים ופשוטים. אל תתרגם מאנגלית מילה במילה.',
    '- השתמש במונחים של שיעור מתמטיקה ופיזיקה בישראל: נגזרת, פונקציה קדומה, כלל השרשרת, שיפוע, גבול, אסימפטוטה, תחום הגדרה, נקודת קיצון, צמצום, הוצאת גורם משותף, מכנה משותף, הצבה, בידוד המשתנה, תאוצה, שקול הכוחות.',
    '- תרגם לעברית גם שמות נושאים ומיומנויות שמופיעים למעלה באנגלית. אל תציג מזהים כמו `chain_rule`.',
    '- פנה ללומד במין הדקדוקי שבו כתב על עצמו ("אני צריכה", "אני מבין"). אם זה לא ברור, נסח בלי לפנות במין מסוים: "אפשר להציב", "כדאי לבדוק", "נחשב יחד".',
    '- לפני השליחה קרא שוב ותקן: התאמת זכר ונקבה, יחיד ורבים, ומילים שלא קיימות בעברית.',
  ].join('\n');
}
