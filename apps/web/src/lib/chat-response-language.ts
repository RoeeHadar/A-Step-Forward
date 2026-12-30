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

const HE_FILLER =
  '(?:אתה|את|אתם|זה|הכ[ו]?ל|שוב|עדיין|תמיד|כל|הזמן|לי|לנו|אותי|רוצה|צריכה?|עם|התשובות|התשובה|תשובות|' +
  '(?:ש|ל)?[תנימ]?(?:ענה|עני|ענו|ענות|עונה|עונים|כתוב|כתבי|כותב|כותבת|דבר|דברי|מדבר|מדברת|הסביר|סביר|סבירי|מסביר|מסבירה|ענית|כתבת))';
const heNegated = (language: string) =>
  new RegExp(
    `(?<![א-ת])ו?(?:אל|לא|בלי|די|מספיק|תפסיקי?|תפסיקו|למה|מדוע)(?: ${HE_FILLER}){0,5} [בל]?${language}(?![א-ת])`,
  );
const heAsked = (language: string) =>
  new RegExp(
    '(?<![א-ת])(?:ענה|עני|תענה|תעני|תענו|לענות|הסבר|תסביר|תסבירי|תסבירו|להסביר|(?<=^|[,.!?] ?)כתוב|כתבי|תכתוב|תכתבי|לכתוב|' +
      'דבר|דברי|תדבר|תדברי|לדבר|נדבר|תעבור|תעברי|עבור|לעבור|תמשיך|תמשיכי|רק|אפשר|אשמח|רוצה|מעדיפה?)' +
      `(?: (?!מה|מהי|כתוב|שכתוב|המילה|המונח|איך|אומרים)[^\\s,.?!]+){0,4} [בל]${language}(?![א-ת])`,
  );

const EN_NEGATED = "(?:don't|dont|do not|stop|not|why(?: \\w+)?|no)(?: (?:you|are|do|keep|me|to|always|still|answer\\w*|respond\\w*|repl\\w*|writ\\w*|speak\\w*|talk\\w*|explain\\w*)){0,5}(?: in)? ";

/** Refusing one language, or complaining about it, asks for the other one. */
const NO_ENGLISH = [heNegated('אנגלית'), new RegExp(`\\b${EN_NEGATED}english\\b`, 'i')];
const NO_HEBREW = [heNegated('עברית'), new RegExp(`\\b${EN_NEGATED}hebrew\\b`, 'i')];
const WHY_NOT_HEBREW = /(?:למה|מדוע) (?:\S+ )?לא .{0,30}עברית|\bwhy (?:not|aren't|don't|won't|can't)\b.{0,40}\bhebrew\b/i;
const WHY_NOT_ENGLISH = /(?:למה|מדוע) (?:\S+ )?לא .{0,30}אנגלית|\bwhy (?:not|aren't|don't|won't|can't)\b.{0,40}\benglish\b/i;

const ABOUT_A_WORD = /(?:פירוש|אומרים|נקרא(?:ת)?|המילה|המונח|תרגום|קוראים ל)|\b(?:say|word|mean|means|called|translate|translation)\b/i;
const ASKS_HEBREW = [heAsked('עברית'), /(?<![א-ת])(?:ב?עברית)(?![א-ת])/, /\b(?:in|speak|use) hebrew\b/i];
const ASKS_ENGLISH = [
  heAsked('אנגלית'),
  /^\s*(?:רק )?(?:ב?אנגלית|english)(?: בבקשה| please)?[\s.!?]*$/i,
  /\b(?:in|speak|use) english\b/i,
];

const some = (patterns: RegExp[], text: string) => patterns.some((p) => p.test(text));

export function detectMessageLanguage(text: string): ChatResponseLocale | null {
  return detectProseLanguage(text);
}

export function detectExplicitLanguageRequest(text: string): ChatResponseLocale | null {
  const t = text.replace(/[\u2018\u2019]/g, "'").replace(/\s+/g, ' ');
  if (WHY_NOT_HEBREW.test(t)) return 'he';
  if (WHY_NOT_ENGLISH.test(t)) return 'en';
  if (some(NO_ENGLISH, t)) return 'he';
  if (some(NO_HEBREW, t)) return 'en';
  if (ABOUT_A_WORD.test(t)) return null;
  if (some(ASKS_HEBREW, t)) return 'he';
  if (some(ASKS_ENGLISH, t)) return 'en';
  return null;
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
