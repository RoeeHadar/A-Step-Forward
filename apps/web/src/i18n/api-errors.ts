/**
 * AS-156: client copy for the fixed server error strings/codes from AS-155 (and the chat plan-update
 * codes). Raw server text is never shown: a known string/code maps to i18n/messages.ts `apiErrors`;
 * anything else returns undefined so the caller keeps its own (already localized) fallback.
 */
import type { Locale } from './config';
import { getMessages, type Messages } from './messages';

type ApiErrorKey = keyof Messages['apiErrors'];

/** Server `error` value (exact) -> copy key. */
export const API_ERROR_KEYS: Readonly<Record<string, ApiErrorKey>> = {
  'Internal error': 'generic',
  internal_error: 'generic',
  'Save failed': 'saveFailed',
  reset_failed: 'resetFailed',
  'Failed to save profile and create your learning plan': 'profileSaveFailed',
  'Plan was not saved. Please try again.': 'planNotSaved',
  'Plan update failed': 'teacherPlanFailed',
  plan_update_failed: 'planUpdateFailed',
  missing_payload: 'planMissingPayload',
  invalid_payload: 'planInvalidPayload',
};

export function localizeApiError(locale: Locale, error: unknown): string | undefined {
  if (typeof error !== 'string' || !Object.prototype.hasOwnProperty.call(API_ERROR_KEYS, error)) {
    return undefined;
  }
  return getMessages(locale).apiErrors[API_ERROR_KEYS[error]!];
}
