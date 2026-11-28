/**
 * AS-155: API routes must not send raw DB/driver error text to the client. Every DB-backed module the
 * routes use is mocked so that its functions throw a Postgres-shaped error (message naming a relation,
 * column and constraint, SQLSTATE code, detail, stack). Each route must answer with its usual status and
 * a generic error plus a request id; the detail must appear only in the server log (logger -> stdout)
 * under that same request id. No DB, no network; placeholder DATABASE_URL only.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const h = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgresql://placeholder:placeholder@placeholder.invalid/db'; // placeholder only; DB modules mocked
  const state = {
    message: 'column "updated_at" of relation "concept_mastery" does not exist',
    code: '42703',
  };
  const pgError = () =>
    Object.assign(new Error(state.message), {
      code: state.code,
      detail: 'Failing row contains (u1, limits, 0.5).',
      hint: 'Perhaps you meant to reference the column "concept_mastery.last_activity".',
      constraint: 'concept_mastery_pkey',
      table: 'concept_mastery',
    });
  const boom = async () => {
    throw pgError();
  };
  /** Mock factory: every function export throws pgError() unless overridden or passed through. */
  const throwing =
    (overrides: Record<string, unknown> = {}, passthrough: string[] = []) =>
    async (importOriginal: () => Promise<unknown>) => {
      const orig = (await importOriginal()) as Record<string, unknown>;
      const out: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(orig)) {
        out[k] = typeof v === 'function' && !passthrough.includes(k) ? vi.fn(boom) : v;
      }
      return { ...out, ...overrides };
    };
  return { state, throwing };
});

vi.mock('server-only', () => ({}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'u1' }) }));
vi.mock('@/lib/auth', async (importOriginal) => ({
  ...((await importOriginal()) as object),
  getAuthContext: async () => ({ userId: 'u1', role: 'educator' }),
  requireRole: () => undefined,
  syncClerkRole: async () => undefined,
}));
vi.mock(
  '@/lib/neon-db',
  h.throwing(
    {
      dbConfigured: true,
      hasActiveLearningPlan: async () => true,
      fetchLessonQuestionForGrading: async () => ({ id: 'q1', kind: 'mcq' }),
      gradeLessonAnswer: () => ({ correct: false, graded_by: 'server' }),
      getDiagnosticSession: async () => ({ learner_id: 'u1', status: 'active', results: {} }),
      getDiagnosticItemById: async () => ({
        id: 'i1',
        topic: 'limits',
        difficulty: 'easy',
        options: { choices: ['1', '2', '3', '4'], correct: 'A' },
      }),
    },
    ['itemToQuestion'],
  ),
);
vi.mock('@/lib/lesson-complete', h.throwing());
vi.mock('@/lib/mock-exam', h.throwing());
vi.mock('@/lib/seed-mock-exam-submit', h.throwing());
vi.mock('@/lib/question-store', h.throwing());
vi.mock('@/lib/learner-xp', h.throwing({}, ['answerSourceId']));
vi.mock('@/lib/onboarding-plan-bootstrap', h.throwing());
vi.mock('@/lib/diagnostic-service', () => {
  const pg = () => {
    throw Object.assign(new Error(h.state.message), { code: h.state.code });
  };
  return {
    loadDiagnosticStateFromSession: () => ({ responses: [], validation_queue: [] }),
    resumePendingDiagnosticQuestion: async () => pg(),
    initializeDiagnosticSession: async () => pg(),
    advanceDiagnosticSession: async () => pg(),
    diagnosticStateToResults: () => ({}),
    resolveDiagnosticItemFromSession: () => null,
  };
});
vi.mock('@/lib/diagnostic-plan', () => ({
  diagnosticAnsweredCount: () => 0,
  isDiagnosticSessionComplete: () => false,
  resolveCurrentDiagnosticItem: () => null,
}));
vi.mock(
  '@/lib/social-db',
  h.throwing({ assertTeacherOfStudent: async () => true }, [
    'normalizeUsername',
    'validateRealName',
    'validateUsername',
  ]),
);
vi.mock('@/lib/lesson-bookings-db', () => ({
  lessonBookingsDbConfigured: true,
  insertLessonBooking: async () => ({ id: 1, public_token: 'tok' }),
  toPublicBookingView: () => ({ id: 1 }),
}));
vi.mock('@/lib/lesson-booking', () => ({
  normalizeCreateLessonBooking: () => ({
    ok: true,
    value: { preferredStart: '2026-12-01T10:00:00Z', preferredEnd: '2026-12-01T11:00:00Z' },
  }),
}));
vi.mock('@/lib/google-calendar', () => ({ assertSlotFreeOnGoogle: async () => ({ free: true }) }));
vi.mock('@/lib/social-rate-limit', () => ({ checkSocialRateLimit: () => ({ ok: true }) }));
vi.mock('@/lib/booking-email', () => ({
  sendBookingRequestNotifyEmail: async () => ({
    ok: false,
    error: 'send_failed',
    detail: 'TypeError: fetch failed (connect ECONNREFUSED 10.0.0.7:443) at sendResendEmail',
  }),
}));

/** DB/driver text that must never reach a client. */
const LEAK_WORDS =
  /relation|column|constraint|concept_mastery|_pkey|_key\b|updated_at|42703|23505|failing row|econnrefused|fetch failed|\.ts:\d/i;
const LEAK_SQL = /\b(SELECT|INSERT|UPDATE|DELETE|FROM|WHERE)\b|\n\s+at /; // case-sensitive SQL / stack frames
const LEAK = { test: (t: string) => LEAK_WORDS.test(t) || LEAK_SQL.test(t) };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

let logged: string[] = [];
beforeEach(() => {
  h.state.message = 'column "updated_at" of relation "concept_mastery" does not exist';
  h.state.code = '42703';
  logged = [];
  vi.spyOn(process.stdout, 'write').mockImplementation((chunk: unknown) => {
    logged.push(String(chunk));
    return true;
  });
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});
afterEach(() => vi.restoreAllMocks());

function req(path: string, body?: unknown, method = body === undefined ? 'GET' : 'POST') {
  return new Request(`http://localhost${path}`, {
    method,
    headers: { 'content-type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

/** Asserts status, no DB text in the body, a request id in body + header, and the detail logged under it. */
async function expectGeneric(res: Response, status: number, error: string) {
  const text = await res.text();
  expect(res.status, text).toBe(status);
  expect(LEAK.test(text), text).toBe(false);
  const body = JSON.parse(text) as { error?: string; request_id?: string; detail?: unknown };
  expect(body.error).toBe(error);
  expect(body.detail).toBeUndefined();
  expect(body.request_id).toMatch(UUID);
  expect(res.headers.get('x-request-id')).toBe(body.request_id);
  const line = logged.find((l) => l.includes(body.request_id!));
  expect(line, 'detail logged server-side under the request id').toBeDefined();
  expect(line).toContain('concept_mastery');
  return body;
}

const CASES: Array<{
  name: string;
  run: () => Promise<Response>;
  status: number;
  error: string;
}> = [
  {
    name: 'POST /api/lessons/complete',
    run: async () =>
      (await import('../lessons/complete/route')).POST(
        req('/api/lessons/complete', { concept_id: 'limits' }),
      ),
    status: 500,
    error: 'Internal error',
  },
  {
    name: 'POST /api/quiz/mock-exam',
    run: async () =>
      (await import('../quiz/mock-exam/route')).POST(
        req('/api/quiz/mock-exam', { subject: 'math', level: '5pt' }),
      ),
    status: 500,
    error: 'Internal error',
  },
  {
    name: 'POST /api/quiz/mock-exam/submit',
    run: async () =>
      (await import('../quiz/mock-exam/submit/route')).POST(req('/x', { exam_id: 7, answers: {} })),
    status: 500,
    error: 'Internal error',
  },
  {
    name: 'POST /api/quiz/mock-exam/seed-submit',
    run: async () =>
      (await import('../quiz/mock-exam/seed-submit/route')).POST(req('/x', { exam_id: 'e1' })),
    status: 500,
    error: 'Internal error',
  },
  {
    name: 'POST /api/learner/reset-data',
    run: async () => (await import('../learner/reset-data/route')).POST(req('/x', { full: true })),
    status: 500,
    error: 'reset_failed',
  },
  {
    name: 'POST /api/identity (non-conflict DB error)',
    run: async () =>
      (await import('../identity/route')).POST(
        req('/x', { username: 'roee_h', real_name: 'Roee Hadar' }),
      ),
    status: 500,
    error: 'Save failed',
  },
  {
    name: 'POST /api/plans/generate',
    run: async () => (await import('../plans/generate/route')).POST(req('/api/plans/generate', {})),
    status: 500,
    error: 'Plan generation failed',
  },
  {
    name: 'POST /api/diagnostic/start',
    run: async () => (await import('../diagnostic/start/route')).POST(),
    status: 500,
    error: 'Failed to start diagnostic session',
  },
  {
    name: 'POST /api/diagnostic/[sessionId]/answer',
    run: async () =>
      (await import('../diagnostic/[sessionId]/answer/route')).POST(
        req('/x', { item_id: 'i1', chosen: 'A' }),
        { params: Promise.resolve({ sessionId: 's1' }) },
      ),
    status: 500,
    error: 'Could not save your answer. Please try again.',
  },
  {
    name: 'GET /api/educator/questions',
    run: async () =>
      (await import('../educator/questions/route')).GET(
        req('/api/educator/questions?concept=limits'),
      ),
    status: 503,
    error: 'question retrieval failed',
  },
  {
    name: 'POST /api/lesson/answer (ephemeral)',
    run: async () =>
      (await import('../lesson/answer/route')).POST(
        req('/x', { concept_id: 'limits', ephemeral: true, correct: false }),
      ),
    status: 500,
    error: 'failed to record',
  },
  {
    name: 'POST /api/lesson/answer (graded)',
    run: async () =>
      (await import('../lesson/answer/route')).POST(
        req('/x', { concept_id: 'limits', lesson_id: 'l1', question_id: 'q1', user_answer: 'A' }),
      ),
    status: 500,
    error: 'failed to record',
  },
  {
    name: 'POST /api/onboarding/submit',
    run: async () =>
      (await import('../onboarding/submit/route')).POST(
        req('/x', { goal: 'bagrut', subjects: ['math'] }),
      ),
    status: 500,
    error: 'Failed to save profile and create your learning plan',
  },
];

describe('AS-155: forced DB errors never leak to the client', { timeout: 30_000 }, () => {
  it.each(CASES)('$name -> generic error + request id', async ({ run, status, error }) => {
    await expectGeneric(await run(), status, error);
  });

  it('GET /api/onboarding/submit keeps 200 + completed:false, no DB text', async () => {
    const res = await (await import('../onboarding/submit/route')).GET();
    const body = await expectGeneric(res, 200, 'status_unavailable');
    expect((body as { completed?: boolean }).completed).toBe(false);
  });

  it('POST /api/identity unique violation stays 409 "Username already taken" without the constraint name', async () => {
    h.state.message = 'duplicate key value violates unique constraint "app_users_username_key"';
    h.state.code = '23505';
    const res = await (
      await import('../identity/route')
    ).POST(req('/x', { username: 'roee_h', real_name: 'Roee Hadar' }));
    const text = await res.text();
    expect(res.status).toBe(409);
    expect(LEAK.test(text), text).toBe(false);
    expect(JSON.parse(text)).toEqual({ error: 'Username already taken' });
  });

  it('POST /api/plans/modify: executePlanUpdate DB error -> generic code + request id', async () => {
    const { proposalToUpdatePayload, inferGoalMetaFromText } = await import('@/lib/plan-actions');
    const { buildPlanChangeRequest } = await import('@/lib/plan-change-template');
    const msg = buildPlanChangeRequest({ goal: 'מבחן בחדוא 1', date: 'עוד שבוע' }, 'he');
    const payload = proposalToUpdatePayload({
      reason: 'הכנה למבחן',
      ...inferGoalMetaFromText(msg),
    });
    const res = await (await import('../plans/modify/route')).POST(req('/x', payload));
    const text = await res.text();
    expect(res.status, text).toBe(500);
    expect(LEAK.test(text), text).toBe(false);
    const body = JSON.parse(text) as { error: string; request_id: string };
    expect(body.error).toBe('plan_update_failed');
    expect(body.request_id).toMatch(UUID);
    expect(logged.find((l) => l.includes(body.request_id))).toContain('concept_mastery');
  });

  it('POST /api/educator/student-action plan: teacher-plan DB error -> 400 generic + request id', async () => {
    const res = await (
      await import('../educator/student-action/route')
    ).POST(
      req('/x', { action: 'plan', student_id: 's1', reason: 'exam soon', plan: { goal: 'calc' } }),
    );
    const text = await res.text();
    expect(res.status, text).toBe(400);
    expect(LEAK.test(text), text).toBe(false);
    const body = JSON.parse(text) as { error: string; request_id: string };
    expect(body.error).toBe('Plan update failed');
    expect(body.request_id).toMatch(UUID);
    expect(logged.find((l) => l.includes(body.request_id))).toContain('concept_mastery');
  });

  it('POST /api/book: failed admin notify returns only the error code, not the transport detail', async () => {
    const res = await (await import('../book/route')).POST(req('/api/book', { name: 'x' }));
    const text = await res.text();
    expect(res.status, text).toBe(200);
    expect(LEAK.test(text), text).toBe(false);
    const body = JSON.parse(text) as { ok: boolean; notified: boolean; notifyError: string };
    expect(body).toMatchObject({ ok: true, notified: false, notifyError: 'send_failed' });
  });
});
