/**
 * AS-157: the persona editor's three requests (save, rebuild, reset). Every failure resolves to learner
 * copy: a known server code maps through i18n `apiErrors`, anything else (HTML error page, plain text,
 * stack, network error) gives the screen's own localized fallback. The raw body is never shown.
 */
import type { Locale } from '@/i18n/config';
import {
  apiErrorCopy,
  apiErrorFromResponse,
  localizeApiError,
  LocalizedApiError,
} from '@/i18n/api-errors';

export interface RebuildResult {
  ran: boolean;
  reason?: string;
  notes_considered: number;
  notes_archived: number;
}

export type PersonaFailure = { ok: false; msg: string };

function failure(err: unknown, fallback: string): PersonaFailure {
  return { ok: false, msg: err instanceof LocalizedApiError ? err.message : fallback };
}

const JSON_POST = { method: 'POST', headers: { 'Content-Type': 'application/json' } } as const;

export async function savePersonaText(
  locale: Locale,
  text: string,
  fallback: string,
): Promise<{ ok: true } | PersonaFailure> {
  try {
    const res = await fetch('/api/agent-memory/persona', {
      ...JSON_POST,
      body: JSON.stringify({ text }),
    });
    if (!res.ok) throw await apiErrorFromResponse(locale, res, fallback);
    return { ok: true };
  } catch (err) {
    return failure(err, fallback);
  }
}

export async function rebuildPersona(
  locale: Locale,
  fallback: string,
): Promise<
  { ok: true; result: RebuildResult; text?: string; updatedAt?: string | null } | PersonaFailure
> {
  try {
    const res = await fetch('/api/agent-memory/consolidate', {
      ...JSON_POST,
      body: JSON.stringify({ force: false }),
    });
    if (!res.ok) {
      // AS-159: the generic 503 (service_unavailable, AS-158) keeps the rebuild-specific sentence.
      const body: unknown = await res.json().catch(() => null);
      const error =
        body && typeof body === 'object' ? (body as { error?: unknown }).error : undefined;
      throw new LocalizedApiError(
        error === 'service_unavailable'
          ? apiErrorCopy(locale, 'rebuildUnavailable')
          : (localizeApiError(locale, error) ?? fallback),
      );
    }
    const result = (await res.json()) as RebuildResult;
    // Pull the fresh persona back so the textarea reflects the LLM-merged body.
    const next = await fetch('/api/agent-memory/persona');
    if (!next.ok) return { ok: true, result };
    const body = (await next.json()) as { text: string | null; updated_at: string | null };
    return { ok: true, result, text: body.text ?? '', updatedAt: body.updated_at };
  } catch (err) {
    return failure(err, fallback);
  }
}

export async function resetLearningData(
  locale: Locale,
  fallback: string,
): Promise<{ ok: true } | PersonaFailure> {
  try {
    const res = await fetch('/api/learner/reset-data', {
      ...JSON_POST,
      body: JSON.stringify({ full: true }),
    });
    if (!res.ok) throw await apiErrorFromResponse(locale, res, fallback);
    return { ok: true };
  } catch (err) {
    return failure(err, fallback);
  }
}

/** Copy for a skipped rebuild; the reason code (e.g. "notes_below_threshold (2 < 5)") is never shown. */
export function rebuildSkippedText(locale: Locale, reason: unknown, fallback: string): string {
  const code = typeof reason === 'string' ? reason.split(' ')[0] : undefined;
  return localizeApiError(locale, code) ?? fallback;
}
