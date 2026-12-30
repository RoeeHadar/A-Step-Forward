/**
 * Response-quality heuristics for buffered chat retries (ADR-0015).
 * No network — pure string checks. Failures trigger one compact repair pass.
 */

import type { ChatResponseLocale } from '@/lib/chat-response-language';
import { hebrewWords, latinProseWords, stripMath } from '@/lib/prose-language';
import {
  FILLER_RE,
  GARBAGE_HEBREW_RE,
  DUMP_RE,
} from '@/lib/agent-communication-score';

export type QualityFailure =
  | 'too_short'
  | 'garbage_hebrew'
  | 'filler'
  | 'raw_dump'
  | 'script_mismatch'
  | 'english_in_hebrew'
  | 'foreign_script'
  | 'empty'
  | 'status_denial'
  | 'invented_plan_offer';

export interface QualityScoreOpts {
  /** True when profile/status packs were injected for this turn. */
  statusTurn?: boolean;
  /** A script the learner used themselves is not a slip of the model. */
  learnerMessage?: string;
}

const PROMPT_LABEL_LEAK_RE =
  /הצעה להמשך|הצעד הבא המומלץ עכשיו|AUTHORITATIVE|THIS TURN|bagrut_math_|## Active week/i;

/** English filler phrases that should not dominate a Hebrew reply. */
const EN_FILLER_IN_HE_RE =
  /\b(I think|I need to|Let me|Don't worry|you can do everything)\b/i;

/** Knowledge denial / fishing for facts the site already stores. */
const STATUS_DENIAL_RE =
  /אין מידע על (?:ה)?(?:סטטוס|התקדמות|תוכנית)|אין לי (?:את )?(?:ה)?מידע|לא יכול לראות מידע|לא רואה מידע על|אני זקוק למידע נוסף|אין לי מספיק מידע|אין לי פרטים על|מהו הקצב הנוכחי שלך|כמה חומר תיאורטי|האם אתה מרגיש שאתה מתקדם|לא נבנית עקב חוסר מידע|חוסר מידע על הנושאים|פנה למנטור|לפנות למנטור|לבדוק את הפרופיל|I (?:don't|do not) (?:have|see) (?:any )?(?:info|information)|I need (?:more|additional) information|what(?:'s| is) your current (?:pace|rate)|check (?:your )?profile|ask (?:your )?mentor/i;

const INVENTED_PLAN_OFFER_RE =
  /לבנות תוכנית לימודים חדשה|תוכנית לימודים חדשה שתתאים|ליצור תוכנית לימודים אישית|help you build a new (?:study )?plan|build a new (?:study |learning )?plan/i;

const STATUS_RAW_DUMP_RE =
  /Pass Bagrut|\d{4}-\d{2}-\d{2}/;

/** Letters from alphabets that belong in neither Hebrew nor English. Greek is maths. */
const FOREIGN_SCRIPTS = [
  /\p{Script=Cyrillic}/u,
  /\p{Script=Arabic}/u,
  /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u,
  /[\p{Script=Devanagari}\p{Script=Thai}\p{Script=Armenian}\p{Script=Georgian}]/u,
];

const QUOTED_RE = /(?<!\p{L})"[^"\n]{1,400}"(?!\p{L})|“[^”\n]{1,400}”|(?<!\p{L})״[^״\n]{1,400}״(?!\p{L})|\*\*[A-Za-z' -]{1,40}\*\*|(?<!\p{L})'[^'\n]{1,400}'(?!\p{L})|«[^»\n]{1,400}»|^\s*>.*$|\([^()\n]{1,80}\)/gmu;
const ENGLISH_RUN_RE = /[A-Za-z][A-Za-z'’]+(?:[ ,-]+[A-Za-z'’]+){2,}/g;
/** Words that make a run of English a sentence and not the name of a term. */
const SENTENCE_WORD_RE = /\b(?:the|is|are|was|we|you|it|this|that|then|let's|let|our|your|will|can|how|what)\b/i;
/** Asks for an English term. Complaining about English must keep the check on. */
const ASKS_ENGLISH_TERM_RE =
  /(?:איך (?:אומרים|קוראים|כותבים)|מה (?:המילה|השם|המונח|פירוש|התרגום)|תרגמ?[םי]?(?= )|לתרגם).*אנגלית|\b(?:how do (?:you|i|we) say|translate|what is .* called)\b/i;
const MAX_ENGLISH_SHARE = 0.33;
const MIN_ENGLISH_WORDS = 4;

/**
 * English prose inside a Hebrew reply. Quotes, terms in brackets and words the
 * learner wrote are allowed: a rewrite costs one of the day's few free requests.
 */
function hasEnglishProse(reply: string, learnerMessage: string): boolean {
  if (ASKS_ENGLISH_TERM_RE.test(learnerMessage)) return false;
  const known = new Set((learnerMessage.match(/[A-Za-z'’]+/g) ?? []).map((w) => w.toLowerCase()));
  const prose = stripMath(reply.replace(QUOTED_RE, ' ')).replace(/[A-Za-z'’]+/g, (w) =>
    known.has(w.toLowerCase()) ? ' ' : w,
  );
  if ((prose.match(ENGLISH_RUN_RE) ?? []).some((run) => SENTENCE_WORD_RE.test(run))) return true;
  const english = latinProseWords(prose).length;
  return (
    english >= MIN_ENGLISH_WORDS &&
    english / (english + hebrewWords(prose).length) > MAX_ENGLISH_SHARE
  );
}

export function scoreResponseQuality(
  reply: string,
  locale: ChatResponseLocale,
  opts: QualityScoreOpts = {},
): { ok: boolean; failures: QualityFailure[] } {
  const failures: QualityFailure[] = [];
  const text = reply.trim();
  if (!text) {
    failures.push('empty');
    return { ok: false, failures };
  }
  if (text.length < 12) failures.push('too_short');
  if (GARBAGE_HEBREW_RE.test(text)) failures.push('garbage_hebrew');
  if (FILLER_RE.test(text)) failures.push('filler');
  if (DUMP_RE.test(text) || PROMPT_LABEL_LEAK_RE.test(text)) failures.push('raw_dump');

  const learner = opts.learnerMessage ?? '';
  if (FOREIGN_SCRIPTS.some((re) => re.test(text) && !re.test(learner))) {
    failures.push('foreign_script');
  }

  const hebrew = (text.match(/[\u0590-\u05FF]/g) ?? []).length;
  const latin = (text.match(/[A-Za-z]/g) ?? []).length;

  if (locale === 'he') {
    if (hebrew < 8 && latin > hebrew * 2) failures.push('script_mismatch');
    if ((EN_FILLER_IN_HE_RE.test(text) && hebrew > 0) || hasEnglishProse(text, learner)) failures.push('english_in_hebrew');
  } else if (locale === 'en') {
    if (latin < 8 && hebrew > latin * 2) failures.push('script_mismatch');
  }

  if (opts.statusTurn) {
    if (STATUS_DENIAL_RE.test(text)) failures.push('status_denial');
    if (INVENTED_PLAN_OFFER_RE.test(text)) failures.push('invented_plan_offer');
    if (STATUS_RAW_DUMP_RE.test(text)) failures.push('raw_dump');
  }

  return { ok: failures.length === 0, failures };
}

/** What the learner ended up seeing, judged on the final text. */
export type ReplyOutcome = 'passed_first_time' | 'repaired' | 'shown_although_failed';

export function classifyReplyOutcome(firstOk: boolean, shownOk: boolean): ReplyOutcome {
  if (!shownOk) return 'shown_although_failed';
  return firstOk ? 'passed_first_time' : 'repaired';
}

export function qualityRepairInstruction(
  locale: ChatResponseLocale,
  failures: QualityFailure[],
): string {
  const reasons = failures.join(', ');
  const statusRepair = failures.includes('status_denial') || failures.includes('invented_plan_offer');
  if (locale === 'he') {
    const extra = statusRepair
      ? 'ענה ישירות מחבילת הסטטוס והפרופיל: יעד, תאריך, שעות/שבוע, קצב, שבוע פעיל. אסור להגיד שאין מידע. אסור לבקש מהלומד את הקצב או השעות. אסור להציע תוכנית חדשה.'
      : 'בלי תוויות פנימיות, בלי מילוי, בלי לערבב אנגלית, בלי לחזור על סטטוס/תוכנית אלא אם נשאלו במפורש.';
    return [
      '## THIS TURN — quality repair (mandatory)',
      `הטיוטה הקודמת נכשלה בבדיקת איכות (${reasons}).`,
      'כתוב מחדש תשובה אחת ברורה בעברית תקינה שעונה ישירות על שאלת הלומד.',
      ...(failures.includes('foreign_script')
        ? ['הטיוטה הכילה אותיות משפה זרה. כתוב רק באותיות עבריות, ובנוסחאות בלבד באותיות לטיניות או יווניות.']
        : []),
      extra,
    ].join('\n');
  }
  const extra = statusRepair
    ? 'Answer from the AUTHORITATIVE status pack and profile: goal, date, hours/week, pace, active week. Never claim missing info. Never ask the learner for pace or hours. Never offer a new plan.'
    : 'No internal labels, no filler, no Hebrew unless asked, no status/plan dump unless asked.';
  return [
    '## THIS TURN — quality repair (mandatory)',
    `The previous draft failed quality checks (${reasons}).`,
    'Rewrite one clear answer in English that directly answers the learner question.',
    extra,
  ].join('\n');
}
