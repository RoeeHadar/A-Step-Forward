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
  // AS-157: older 4xx/5xx texts and codes that reached the educator, onboarding and persona screens.
  'Invalid JSON': 'invalidRequest',
  'Missing required fields': 'missingFields',
  'Reason required': 'reasonRequired',
  'Reason/feedback required': 'feedbackRequired',
  'Student has no learning profile yet.': 'noLearningProfile',
  'Database not configured. Set DATABASE_URL in Vercel.': 'serviceUnavailable',
  'DB unavailable': 'serviceUnavailable',
  db_unavailable: 'serviceUnavailable',
  Unauthorized: 'signedOut',
  Forbidden: 'forbidden',
  consolidation_failed: 'rebuildFailed',
  llm_misconfigured: 'rebuildUnavailable',
  // persona rebuild skip reasons (ConsolidationResult.reason; notes_below_threshold carries "(n < m)")
  consolidation_in_progress: 'rebuildBusy',
  notes_below_threshold: 'rebuildTooFewNotes',
  llm_unavailable_or_parse_failed: 'rebuildUnavailable',
  no_llm: 'rebuildUnavailable',
  // AS-158: generic 503 for missing server configuration (lib/api-error.ts serviceUnavailableResponse)
  service_unavailable: 'serviceUnavailable',
  // AS-159: practice, friends/invites, identity and quiz-builder errors that reached the screen as text.
  'Too many searches. Try again shortly.': 'tooManySearches',
  'User not found': 'userNotFound',
  'Friends are for students only': 'friendsStudentsOnly',
  'No teacher linked': 'noTeacherLinked',
  'Username already taken': 'usernameTaken',
  'Username must be at least 3 characters (English letters, numbers, underscore). Spaces become underscores.':
    'usernameFormat',
  'Username must be 3–24 characters: English letters, numbers, and underscore only (no spaces).':
    'usernameFormat',
  'Real name is required (English letters).': 'realNameRequired',
  'Real name is too long.': 'realNameTooLong',
  'Real name must use English letters only (spaces, hyphen, and apostrophe allowed).':
    'realNameEnglishOnly',
  session_conflict: 'practiceSessionConflict',
  session_not_found: 'practiceSessionNotFound',
  session_create_failed: 'practiceStartFailed',
  thin_topic: 'practiceThinTopic',
  topics_required: 'practiceTopicsRequired',
  'Select at least one practice topic before starting.': 'practiceTopicsRequired',
  'No more unused exam-style items for these topics right now.': 'practiceNoMoreItems',
  'Submit or give up before loading the next item.': 'practiceSubmitFirst',
  quiz_generation_failed: 'quizGenerationFailed',
  quiz_persist_failed: 'quizSaveFailed',
  'Could not save the quiz. Please retry.': 'quizSaveFailed',
};

export function localizeApiError(locale: Locale, error: unknown): string | undefined {
  if (typeof error !== 'string' || !Object.prototype.hasOwnProperty.call(API_ERROR_KEYS, error)) {
    return undefined;
  }
  return getMessages(locale).apiErrors[API_ERROR_KEYS[error]!];
}

/** AS-157: copy for one apiErrors key (used as a screen's localized fallback). */
export function apiErrorCopy(locale: Locale, key: ApiErrorKey): string {
  return getMessages(locale).apiErrors[key];
}

/** AS-157: an Error whose message is already learner copy, so a catch block may render it. */
export class LocalizedApiError extends Error {
  override name = 'LocalizedApiError';
}

/**
 * AS-157: learner copy for a failed response. Reads only a JSON `error` field and maps it through
 * localizeApiError; the raw body (HTML error page, plain text, stack) is never read as text, and an
 * unknown value gives the caller's localized fallback.
 */
export async function apiErrorFromResponse(
  locale: Locale,
  res: Response,
  fallback: string,
): Promise<LocalizedApiError> {
  const body: unknown = await res.json().catch(() => null);
  const error = body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
  return new LocalizedApiError(localizeApiError(locale, error) ?? fallback);
}
