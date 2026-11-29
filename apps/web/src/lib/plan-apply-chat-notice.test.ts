/**
 * AS-156 (adopts the AS-155 Reviewer scratch test reviewer-as155-planapply.test.ts): the chat
 * plan-update failure notice must be a learner sentence, never a code or DB text, on every path:
 *  - maybeApplyConfirmedPlanSession with a DB error inside executePlanUpdate (Reviewer's case);
 *  - the outer catches (a throw escaping executePlanUpdate) -> planApplyThrewResult;
 *  - the chat route catch, which is wired statically (not reachable through POST: the template
 *    turn always takes the eager applyPlanFromUserMessage path).
 * neon-db is mocked to throw a Postgres-shaped error; no DB, no network.
 */
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => ({
  PG: 'column "updated_at" of relation "concept_mastery" does not exist',
  sanitizeThrows: false,
}));
vi.mock('server-only', () => ({}));
vi.mock('@/lib/neon-db', async (io) => {
  const orig = (await io()) as Record<string, unknown>;
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(orig)) {
    out[k] =
      typeof v === 'function'
        ? vi.fn(async () => {
            throw Object.assign(new Error(h.PG), { code: '42703' });
          })
        : v;
  }
  return { ...out, dbConfigured: true, clearPlanChangeSession: async () => undefined };
});
vi.mock('@/lib/plan-catalog', async (io) => {
  const orig = (await io()) as Record<string, unknown> & {
    sanitizePlanUpdatePayload: (p: unknown) => unknown;
  };
  return {
    ...orig,
    sanitizePlanUpdatePayload: (p: unknown) => {
      if (h.sanitizeThrows) throw Object.assign(new Error(h.PG), { code: '42703' });
      return orig.sanitizePlanUpdatePayload(p);
    },
  };
});

const LEAK =
  /relation|column|constraint|concept_mastery|updated_at|violates|\b[0-9A-Z]{2}[0-9]{3}\b|SELECT|INSERT|UPDATE|plan_update_failed|missing_payload|invalid_payload|פרטים:|Details:/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const read = (p: string) =>
  readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

async function confirmedSession() {
  const neon = await import('@/lib/neon-db');
  const { inferGoalMetaFromText } = await import('@/lib/plan-actions');
  const { buildPlanChangeRequest } = await import('@/lib/plan-change-template');
  const msg = buildPlanChangeRequest({ goal: 'מבחן בחדוא 1', date: 'עוד שבוע' }, 'he');
  (neon.getPlanChangeSession as unknown as ReturnType<typeof vi.fn>).mockResolvedValue({
    status: 'awaiting_confirm',
    agent: 'tutor',
    proposal: { reason: 'הכנה למבחן', ...inferGoalMetaFromText(msg) },
  });
}

async function applyConfirmed(locale: 'he' | 'en') {
  const { maybeApplyConfirmedPlanSession } = await import('@/lib/plan-apply');
  for (const yes of ['כן', 'yes', 'כן, תעדכן', 'מאשר']) {
    const r = await maybeApplyConfirmedPlanSession('u1', 'tutor', yes, locale);
    if (r) return r;
  }
  throw new Error('no affirmative accepted');
}

beforeEach(() => {
  h.sanitizeThrows = false;
  vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
});

describe('AS-156 chat plan-apply notice', () => {
  it.each(['he', 'en'] as const)(
    'DB error inside executePlanUpdate -> sentence, no code/DB text (%s)',
    async (locale) => {
      await confirmedSession();
      const { getMessages } = await import('@/i18n/messages');
      const r = await applyConfirmed(locale);
      expect(r.applied).toBe(false);
      expect(r.error).toBe('plan_update_failed');
      expect(r.failureNotice).toContain(getMessages(locale).apiErrors.planUpdateFailed);
      expect(LEAK.test(r.failureNotice ?? ''), r.failureNotice).toBe(false);
    },
  );

  it('a throw escaping executePlanUpdate (outer catch) -> generic code, request id, sentence', async () => {
    await confirmedSession();
    h.sanitizeThrows = true;
    const { getMessages } = await import('@/i18n/messages');
    const r = await applyConfirmed('he');
    expect(r.applied).toBe(false);
    expect(r.error).toBe('plan_update_failed');
    expect(r.requestId).toMatch(UUID);
    expect(r.failureNotice).toContain(getMessages('he').apiErrors.planUpdateFailed);
    expect(LEAK.test(JSON.stringify({ ...r, error: undefined })), JSON.stringify(r)).toBe(false);
  });

  it('planApplyThrewResult (used by the chat route catch) never carries the error text', async () => {
    const { planApplyThrewResult } = await import('@/lib/plan-apply');
    const { getMessages } = await import('@/i18n/messages');
    const r = planApplyThrewResult('en', 'test', new Error(h.PG));
    expect(r).toMatchObject({ applied: false, error: 'plan_update_failed' });
    expect(r.requestId).toMatch(UUID);
    expect(r.failureNotice).toContain(getMessages('en').apiErrors.planUpdateFailed);
    expect(LEAK.test(r.failureNotice), r.failureNotice).toBe(false);
  });

  it.each([
    ['plan_update_failed', 'planUpdateFailed'],
    ['missing_payload', 'planMissingPayload'],
    ['invalid_payload', 'planInvalidPayload'],
  ] as const)(
    'buildPlanApplyFailureNotice(%s) shows the sentence in he + en',
    async (code, key) => {
      const { buildPlanApplyFailureNotice } = await import('@/lib/plan-apply');
      const { getMessages } = await import('@/i18n/messages');
      for (const locale of ['he', 'en'] as const) {
        const n = buildPlanApplyFailureNotice(locale, code);
        expect(n).toContain(getMessages(locale).apiErrors[key]);
        expect(LEAK.test(n), n).toBe(false);
      }
      expect(LEAK.test(buildPlanApplyFailureNotice('he', h.PG))).toBe(false);
    },
  );

  it('chat route + plan-apply pass only fixed codes to the notice builder; the route catch uses planApplyThrewResult', () => {
    for (const [file, body] of [
      ['app/api/chat/route.ts', read('app/api/chat/route.ts')],
      ['lib/plan-apply.ts', read('lib/plan-apply.ts')],
    ] as const) {
      const args = [
        ...body.matchAll(/buildPlanApplyFailureNotice\(\s*locale,\s*([^)]*?)\s*\)/g),
      ].map((m) => m[1]);
      expect(args.length, file).toBeGreaterThan(0);
      for (const a of args) expect(a, `${file}: ${a}`).toMatch(/^'[a-z_]+'$|^result\.error$/);
    }
    const route = read('app/api/chat/route.ts');
    const at = route.indexOf('const result = await executePlanUpdate(userId, payload');
    const tail = route.slice(at);
    const catchBlock = tail.slice(tail.indexOf('} catch (err) {'), tail.indexOf('return failed;'));
    expect(catchBlock).toContain("planApplyThrewResult(locale, 'chat: plan update threw', err)");
    expect(catchBlock).not.toMatch(/String\(err\)|err\.message|err instanceof/);
  });
});
