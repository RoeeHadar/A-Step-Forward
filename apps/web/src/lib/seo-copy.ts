import 'server-only';

import type { Locale } from '@/i18n/config';

/**
 * AS-199: page titles/descriptions that had no existing EN/HE string (server-only, so client bundles do not grow).
 * Hebrew uses the plural address (אתם). Pages with existing strings (home, /book, legal titles, sign-in/up labels,
 * course and lesson titles) use those instead.
 */
export const SEO_COPY = {
  learnDescription: {
    en: 'Browse every course on A Step Forward: Bagrut math and physics, pre-academic prep and more, each with lessons, practice and an AI tutor.',
    he: 'עיינו בכל הקורסים ב-A Step Forward: מתמטיקה ופיזיקה לבגרות, מכינה ועוד — בכל קורס שיעורים, תרגול ומורה AI.',
  },
  bagrutTitle: { en: 'Bagrut exams', he: 'מבחני בגרות' },
  bagrutDescription: {
    en: 'Past Bagrut exams for {course}, with full solutions you can practice step by step.',
    he: 'מבחני בגרות קודמים ב{course}, עם פתרונות מלאים שאפשר לתרגל צעד אחר צעד.',
  },
  bookStatusTitle: { en: 'Lesson request status', he: 'סטטוס בקשת השיעור' },
  bookStatusDescription: {
    en: 'Check the status of your private lesson request with Roee Hadar.',
    he: 'בדקו את הסטטוס של בקשת השיעור הפרטי שלכם עם רועי הדר.',
  },
  signInDescription: {
    en: 'Sign in to A Step Forward to continue your lessons, plan and progress with your AI tutors.',
    he: 'התחברו ל-A Step Forward כדי להמשיך את השיעורים, התוכנית וההתקדמות שלכם עם מורי ה-AI.',
  },
  signUpDescription: {
    en: 'Create a free A Step Forward account: a personal weekly plan and AI tutors that remember what you have learned.',
    he: 'פתחו חשבון חינמי ב-A Step Forward: תוכנית שבועית אישית ומורי AI שזוכרים מה למדתם.',
  },
  privacyDescription: {
    en: 'How A Step Forward collects, uses and protects your personal data, and how to exercise your privacy rights.',
    he: 'איך A Step Forward אוסף, משתמש ומגן על המידע האישי שלכם, ואיך לממש את זכויות הפרטיות שלכם.',
  },
  termsDescription: {
    en: 'The terms for using A Step Forward: accounts, AI tutors, private lessons, content and your responsibilities.',
    he: 'תנאי השימוש ב-A Step Forward: חשבונות, מורי AI, שיעורים פרטיים, תוכן והאחריות שלכם.',
  },
  accessibilityDescription: {
    en: 'The A Step Forward accessibility statement: what we support, known limitations and how to report an accessibility issue.',
    he: 'הצהרת הנגישות של A Step Forward: מה נתמך, מגבלות ידועות ואיך לדווח לנו על בעיית נגישות.',
  },
  shareTitle: { en: 'Learning progress shared with friends', he: 'התקדמות בלמידה ששותפה עם חברים' },
  shareDescription: {
    en: 'Progress on A Step Forward is shared with friends only: just the learner and their friends on the site can open this page.',
    he: 'ההתקדמות ב-A Step Forward משותפת עם חברים בלבד: רק הלומד והחברים שלו באתר יכולים לפתוח את הדף.',
  },
} as const satisfies Record<string, Record<Locale, string>>;

export function seoCopy(key: keyof typeof SEO_COPY, locale: Locale, vars: Record<string, string> = {}): string {
  return SEO_COPY[key][locale].replace(/\{(\w+)\}/g, (_, k: string) => vars[k] ?? '');
}
