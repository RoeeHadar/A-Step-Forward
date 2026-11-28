/**
 * AS-156: every fixed server error string/code from AS-155 that reaches the UI has learner copy in
 * both locales (i18n/messages.ts `apiErrors`), raw codes are never returned as copy, and each UI
 * consumer that displays the server `error` goes through localizeApiError.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { API_ERROR_KEYS, localizeApiError } from './api-errors';
import { getMessages } from './messages';

const src = (p: string) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const HEBREW = /[\u0590-\u05FF]/;
const CODE = /\b[a-z]+_[a-z_]+\b/;

/** Server `error` values that a UI consumer displays (census: items/AS-156/logs/census-*.log). */
const UI_REACHING = [
  'Save failed', // /api/identity -> identity-setup-form
  'reset_failed', // /api/learner/reset-data -> persona-editor
  'Failed to save profile and create your learning plan', // /api/onboarding/submit -> onboarding page
  'Plan was not saved. Please try again.', // /api/onboarding/submit (pre-existing) -> onboarding page
  'Plan update failed', // /api/educator/student-action -> educator workspace
  'plan_update_failed', // chat plan notice
  'missing_payload', // chat plan notice
  'invalid_payload', // chat plan notice
  // AS-157 (census: items/AS-157/logs/census-*.log)
  'Reason required', // educator plan
  'Reason/feedback required', // educator grading
  'Student has no learning profile yet.', // educator plan
  'Invalid JSON', // onboarding + educator
  'Missing required fields', // onboarding
  'Database not configured. Set DATABASE_URL in Vercel.', // onboarding 503 (config detail)
  'DB unavailable', // educator 503
  'db_unavailable', // persona 503
  'Unauthorized',
  'Forbidden',
  'consolidation_failed', // persona rebuild
  'llm_misconfigured', // persona rebuild
  'consolidation_in_progress', // persona rebuild skip
  'notes_below_threshold', // persona rebuild skip
  'llm_unavailable_or_parse_failed', // persona rebuild skip
  'service_unavailable', // AS-158: generic 503 for missing server configuration
];

describe('AS-156 localizeApiError', () => {
  it.each(UI_REACHING)('%s has natural HE + EN copy, never the raw value', (code) => {
    const he = localizeApiError('he', code);
    const en = localizeApiError('en', code);
    expect(he, 'he').toMatch(HEBREW);
    expect(he).not.toMatch(/[A-Za-z]/);
    expect(en, 'en').toBeTruthy();
    expect(en).not.toMatch(HEBREW);
    for (const s of [he!, en!]) {
      expect(s).not.toBe(code);
      expect(s).not.toMatch(CODE);
      expect(s).toMatch(/[.!?]$/); // a full sentence
    }
  });

  it('generic codes map too; unknown text and prototype keys are never echoed', () => {
    expect(localizeApiError('he', 'internal_error')).toBe(getMessages('he').apiErrors.generic);
    expect(localizeApiError('he', 'Internal error')).toBe(getMessages('he').apiErrors.generic);
    for (const v of [
      'column "x" of relation "y" does not exist',
      'constructor',
      'toString',
      '',
      null,
      7,
    ]) {
      expect(localizeApiError('he', v)).toBeUndefined();
    }
  });

  it('he and en apiErrors have the same keys and every mapped key exists', () => {
    const en = Object.keys(getMessages('en').apiErrors).sort();
    expect(Object.keys(getMessages('he').apiErrors).sort()).toEqual(en);
    for (const k of Object.values(API_ERROR_KEYS)) expect(en).toContain(k);
  });

  it.each([
    ['components/identity-setup-form.tsx', 'localizeApiError(locale, data.error)'],
    ['lib/persona-actions.ts', 'throw await apiErrorFromResponse(locale, res, fallback)'],
    ['app/onboarding/page.tsx', 'throw await apiErrorFromResponse(locale, res, '],
    ['components/educator-student-workspace.tsx', 'localizeApiError(locale, data.error)'],
  ])('%s shows the server error through localizeApiError', (file, call) => {
    const s = src(file);
    expect(s).toContain(call);
    expect(s).not.toContain('.text()');
  });
});

describe('AS-157 no raw server text on the educator / onboarding screens', () => {
  it('educator workspace: every server error goes through localizeApiError with a localized fallback', () => {
    const s = src('components/educator-student-workspace.tsx');
    // the only allowed use of the server text is as the input of localizeApiError
    expect(s.replaceAll('localizeApiError(locale, data.error)', '')).not.toMatch(/\bdata\.error\b/);
    expect(s).not.toMatch(/\?\?\s*'Failed|'Failed to load'/);
    for (const k of [
      'attemptLoadFailed',
      'teacherPlanFailed',
      'teacherNoteFailed',
      'teacherGradeFailed',
    ]) {
      expect(s).toContain(`apiErrorCopy(locale, '${k}')`);
    }
  });
  it('onboarding: no raw body, no err.message, plural try-again', () => {
    const s = src('app/onboarding/page.tsx');
    expect(s).not.toContain('res.text()');
    expect(s).not.toMatch(/err instanceof Error \? err\.message/);
    expect(s).toContain('err instanceof LocalizedApiError ? err.message');
    expect(s).not.toMatch(/נסה\/י|נסה שוב/);
  });
  it('apiErrorFromResponse never echoes a non-JSON body or an unknown code', async () => {
    const { apiErrorFromResponse } = await import('./api-errors');
    const page = new Response('<html>error: relation "x" does not exist</html>', { status: 500 });
    expect((await apiErrorFromResponse('he', page, 'FB')).message).toBe('FB');
    const odd = new Response(JSON.stringify({ error: 'duplicate key value violates' }), {
      status: 500,
    });
    expect((await apiErrorFromResponse('he', odd, 'FB')).message).toBe('FB');
    const known = new Response(JSON.stringify({ error: 'Reason required' }), { status: 400 });
    expect((await apiErrorFromResponse('he', known, 'FB')).message).toBe(
      getMessages('he').apiErrors.reasonRequired,
    );
  });
});
