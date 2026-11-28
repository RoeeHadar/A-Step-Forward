/**
 * AS-159: the remaining client spots that showed raw server text (practice, friends and
 * notification invites, plan setup, admin bookings, identity, quiz builder, error pages) now go
 * through localizeApiError / apiErrorCopy, and learner Hebrew uses plural address.
 */
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';

vi.mock('@asf/ui/button', () => ({
  Button: (p: { children?: unknown }) => createElement('button', null, p.children as string),
}));
vi.mock('lucide-react', () => ({ MessageCircleWarning: () => null }));
import AppError from '@/app/(app)/app/error';
import ChatError from '@/app/(app)/app/chat/[agent]/error';
import { learnerErrorKindLabel } from '@/lib/chat-context-policy';
import { buildChatFailureMessage } from '@/lib/learner-llm-errors';
import { validateRealName, validateUsername } from '@/lib/social-identity';
import { API_ERROR_KEYS, localizeApiError } from './api-errors';
import { getMessages } from './messages';

const SRC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => readFileSync(path.join(SRC, p), 'utf8');
const HEB = /[\u0590-\u05FF]/;
const he = getMessages('he');
const en = getMessages('en');

const NEW_KEYS = [
  'requestFailed',
  'inviteFailed',
  'friendsLoadFailed',
  'friendRequestFailed',
  'userNotFound',
  'friendsStudentsOnly',
  'tooManySearches',
  'studentSearchFailed',
  'studentInviteFailed',
  'noTeacherLinked',
  'usernameTaken',
  'usernameFormat',
  'realNameRequired',
  'realNameTooLong',
  'realNameEnglishOnly',
  'practiceStartFailed',
  'practiceNextFailed',
  'practiceFinishFailed',
  'practiceHintFailed',
  'practiceSubmitFailed',
  'practiceSessionConflict',
  'practiceSessionNotFound',
  'practiceThinTopic',
  'practiceTopicsRequired',
  'practiceNoMoreItems',
  'practiceSubmitFirst',
  'quizGenerationFailed',
  'quizSaveFailed',
  'gradingAwaitingReview',
  'gradingTooLong',
  'aiUnavailable',
  'pageErrorTitle',
  'pageLoadFailed',
  'chatErrorTitle',
  'chatLoadFailed',
  'tryAgain',
] as const;

/** Singular (non-plural) address: imperatives, the pronoun, 2nd-person slash forms. Same lexicon as tools/census159.py. */
const IMP =
  'נסה|המתן|שאל|שוחח|הוסף|שמור|צור|לחץ|בחר|הזן|כתוב|הקלד|היכנס|התחבר|חזור|שלח|ערוך|מחק|פתח|סגור|התחל|המשך|' +
  'הירשם|בדוק|ענה|קרא|השלם|רענן|בטל|אשר|צפה|תרגל|למד|השתמש|פנה|הגדר|עדכן|בנה|אפס|בקש|השאר|הראה|העתק|הסתר|תאר|ספר|דרג|פרט|נווט|גלול|' +
  // AS-159 r2 (Reviewer P1-1)
  'חפש|הצג|סמן';
const SINGULAR = new RegExp(
  `(?<![\\u0590-\\u05FF])(?:(?:${IMP})(?:/י)?|(?:ש|כש|ו)?(?:אתה|את/ה)|ת[\\u0590-\\u05FF]+/י|שאלת(?=:))(?![\\u0590-\\u05FF])`,
);
const flat = (v: unknown): string[] =>
  typeof v === 'string' ? [v] : v && typeof v === 'object' ? Object.values(v).flatMap(flat) : [];

describe('AS-159 copy keys', () => {
  it.each(NEW_KEYS)('%s has EN copy and Hebrew HE copy in plural address', (k) => {
    expect(en.apiErrors[k]).toMatch(/[A-Za-z]/);
    expect(he.apiErrors[k]).toMatch(HEB);
    expect(he.apiErrors[k]).not.toMatch(SINGULAR);
  });
  it('he.chat and he.apiErrors use plural address (no singular imperatives or אתה)', () => {
    const bad = [...flat(he.chat), ...flat(he.apiErrors)].filter((t) => SINGULAR.test(t));
    expect(bad).toEqual([]);
  });
});

describe('AS-159 server strings and codes -> learner copy', () => {
  it.each([
    ['Too many searches. Try again shortly.', 'tooManySearches'],
    ['User not found', 'userNotFound'],
    ['Friends are for students only', 'friendsStudentsOnly'],
    ['No teacher linked', 'noTeacherLinked'],
    ['Username already taken', 'usernameTaken'],
    ['session_conflict', 'practiceSessionConflict'],
    ['session_not_found', 'practiceSessionNotFound'],
    ['session_create_failed', 'practiceStartFailed'],
    ['thin_topic', 'practiceThinTopic'],
    ['topics_required', 'practiceTopicsRequired'],
    ['Select at least one practice topic before starting.', 'practiceTopicsRequired'],
    ['No more unused exam-style items for these topics right now.', 'practiceNoMoreItems'],
    ['Submit or give up before loading the next item.', 'practiceSubmitFirst'],
    ['quiz_generation_failed', 'quizGenerationFailed'],
    ['quiz_persist_failed', 'quizSaveFailed'],
    ['Could not save the quiz. Please retry.', 'quizSaveFailed'],
  ] as const)('%s', (raw, key) => {
    expect(API_ERROR_KEYS[raw]).toBe(key);
    expect(localizeApiError('he', raw)).toBe(he.apiErrors[key]);
    expect(localizeApiError('en', raw)).toBe(en.apiErrors[key]);
  });
  it('every identity validation message maps to HE+EN copy (the form never shows the raw text)', () => {
    const msgs = [
      validateUsername('a'),
      validateUsername('a'.repeat(30)),
      validateUsername('bad name!'),
      validateRealName(''),
      validateRealName('a'.repeat(90)),
      validateRealName('שם בעברית'),
    ].filter((m): m is string => Boolean(m));
    expect(msgs.length).toBeGreaterThanOrEqual(4);
    for (const m of msgs) {
      expect(localizeApiError('he', m), m).toMatch(HEB);
      expect(localizeApiError('en', m), m).toBeTruthy();
    }
  });
});

describe('AS-159 learner chat: AI not configured', () => {
  it.each(['he', 'en'] as const)('%s label is friendly learner copy, not the server state', (l) => {
    const label = learnerErrorKindLabel('not_configured', l);
    expect(label).toBe(getMessages(l).apiErrors.aiUnavailable);
    expect(label).not.toMatch(/configured|מוגדר/i);
  });
});

describe('AS-159 error pages never render error.message', () => {
  const secret = new Error('DATABASE_URL=postgres://user:pw@host/db relation "x" does not exist');
  it.each([
    ['app', AppError, 'pageErrorTitle', 'pageLoadFailed'],
    ['chat', ChatError, 'chatErrorTitle', 'chatLoadFailed'],
  ] as const)(
    '%s error boundary shows localized copy (default locale he)',
    (_n, C, title, body) => {
      const html = renderToStaticMarkup(createElement(C, { error: secret, reset: () => {} }));
      expect(html).not.toMatch(/DATABASE_URL|relation|postgres/);
      expect(html).toContain(he.apiErrors[title]);
      expect(html).toContain(he.apiErrors[body]);
      expect(html).toContain(he.apiErrors.tryAgain);
    },
  );
});

describe('AS-159 static: the spots render no raw server text', () => {
  const SPOTS: Array<[string, RegExp]> = [
    ['components/admin-bookings-client.tsx', /json\.error \?\?/],
    ['components/educator-students-client.tsx', /data\.error \?\? '/],
    [
      'components/friends-page-client.tsx',
      /setMsg\(data\.error\)|data\.error \?\? 'Failed'|data\.error \|\|/,
    ],
    ['components/notifications-bell.tsx', /data\.error \|\|/],
    ['components/notifications-page-client.tsx', /data\.error \|\|/],
    ['components/practice-arena-client.tsx', /data\.(message|error) \|\|/],
    ['components/identity-setup-form.tsx', /data\.error \?\?|heError/],
    ['components/quiz-page-client.tsx', /body\?\.message/],
    ['components/week-quiz-client.tsx', /\{result\.message/],
    [
      'app/plan-setup/page.tsx',
      /res\.text\(\)|err\.message : labels|err instanceof Error \? err\.message/,
    ],
    ['app/(app)/app/error.tsx', /\? error\.message/],
    ['app/(app)/app/chat/[agent]/error.tsx', /\? error\.message/],
  ];
  it.each(SPOTS)('%s', (file, raw) => {
    const s = read(file);
    expect(s).not.toMatch(raw);
    if (
      !file.includes('error.tsx') &&
      !file.includes('plan-setup') &&
      !file.includes('week-quiz')
    ) {
      expect(s).toMatch(/localizeApiError\(/);
    }
  });
  it('learner HE in onboarding, persona editor, quiz page and notifications uses plural address', () => {
    for (const f of [
      'app/onboarding/page.tsx',
      'components/persona-editor.tsx',
      'components/quiz-page-client.tsx',
      'components/notifications-bell.tsx',
      'components/notifications-page-client.tsx',
    ]) {
      const lits = [...read(f).matchAll(/'([^'\n]*[\u0590-\u05FF][^'\n]*)'/g)].map((m) => m[1]!);
      const bad = lits.filter((t) => SINGULAR.test(t) && t !== 'הסבר לי ישירות');
      expect(bad, f).toEqual([]);
    }
  });
});

describe('AS-159 r2: the live chat-failure message (learner-llm-errors) is plural', () => {
  const KINDS = [
    'not_configured',
    'auth_failure',
    'rate_limited',
    'timeout',
    'context_too_large',
    'provider_error',
    'empty_response',
    'network_error',
    'stream_interrupted',
    'unknown',
  ] as const;
  it.each(KINDS)('%s', (kind) => {
    const msg = buildChatFailureMessage({
      agent: 'tutor',
      locale: 'he',
      failure: { kind },
      messagePreview: 'שאלה',
    });
    const bad = msg.split('\n').filter((l) => SINGULAR.test(l));
    expect(bad).toEqual([]);
  });
});
