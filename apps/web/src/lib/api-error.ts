/**
 * AS-155: never send raw DB/driver error text (messages, SQLSTATE codes, relation/column/constraint
 * names, stacks) to clients. Log the detail server-side with a request id and return only a generic
 * error plus that id, so a support report can be matched to the server log line.
 */
import { randomUUID } from 'node:crypto';
import { logger } from '@/lib/logger';

/** Log `err` (server-side only) under `tag` with a fresh request id; returns the id. */
export function logErrorWithRequestId(
  tag: string,
  err: unknown,
  meta?: Record<string, unknown>,
): string {
  const requestId = randomUUID();
  logger.error(tag, {
    ...meta,
    request_id: requestId,
    err: err instanceof Error ? err.message : String(err),
    code: (err as { code?: unknown } | null)?.code,
    stack: err instanceof Error ? err.stack : undefined,
  });
  return requestId;
}

/**
 * Generic error Response: `{ ...body, error, request_id }` with the given status (default 500) and an
 * `x-request-id` header. `error` must be a fixed, client-safe string, never derived from `err`.
 */
export function internalErrorResponse(
  tag: string,
  err: unknown,
  opts: { error?: string; status?: number; body?: Record<string, unknown> } = {},
): Response {
  const requestId = logErrorWithRequestId(tag, err);
  return Response.json(
    { ...opts.body, error: opts.error ?? 'Internal error', request_id: requestId },
    { status: opts.status ?? 500, headers: { 'x-request-id': requestId } },
  );
}
