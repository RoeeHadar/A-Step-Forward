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
    ['components/persona-editor.tsx', 'localizeApiError(lang, body?.error) ?? t.reset_error'],
    ['app/onboarding/page.tsx', 'localizeApiError(locale, body.error)'],
    ['components/educator-student-workspace.tsx', 'localizeApiError(locale, data.error)'],
  ])('%s shows the server error through localizeApiError', (file, call) => {
    const s = src(file);
    expect(s).toContain(call);
    if (file.includes('persona-editor')) {
      const reset = s.slice(s.indexOf('/api/learner/reset-data'), s.indexOf('function save()'));
      expect(reset).not.toContain('await res.text()');
    }
  });
});
