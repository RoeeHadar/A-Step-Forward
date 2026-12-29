import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Drives the real route and the real drain. Only the database driver and the
 * outgoing notifications are replaced, so no model or network call is possible.
 */
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  fail: '' as string,
  rows: [] as Row[],
  slotFree: true,
}));
const model = vi.hoisted(() => ({ reply: vi.fn() }));

vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (parts: TemplateStringsArray) => {
    const q = parts.join('?').replace(/\s+/g, ' ').trim();
    if (db.fail && q.includes(db.fail)) throw new Error('planted database failure');
    if (q.startsWith('SELECT id::text, learner_id FROM test_attempts')) return db.rows;
    if (q.startsWith('SELECT id::text, learner_id, kind')) return [attempt()];
    if (q.startsWith('UPDATE grading_slots SET active = active + 1')) {
      return db.slotFree ? [{ active: 1 }] : [];
    }
    return [];
  },
}));
vi.mock('@/lib/attempt-release-notify', () => ({
  notifyAttemptReleased: vi.fn(),
  notifyAttemptNeedsHuman: vi.fn(),
}));

vi.mock('@/lib/llm-provider', () => ({ llmCompleteJson: model.reply }));

/** Two open questions, so grading one never completes the attempt. */
function attempt(): Row {
  const q = (id: string) => ({ id, topic: 't', subject: 's', stem: '1+1?', kind: 'open' });
  return {
    id: 'a1', learner_id: 'l1', kind: 'custom', locale: 'en', pass_threshold: 0.75,
    questions: [q('q1'), q('q2')],
    answers: [{ item_id: 'q1', chosen: '2' }, { item_id: 'q2', chosen: '2' }],
    grading_status: 'pending', item_feedback: {}, item_scores: {}, open_item_ids: ['q1', 'q2'],
  };
}
const waiting = (...ids: string[]) => ids.map((id) => ({ id, learner_id: 'l1' }));

const LIST = 'SELECT id::text, learner_id FROM test_attempts';
const LOAD = 'SELECT id::text, learner_id, kind';

async function call(key: string | null = 'right-key') {
  const { POST } = await import('./route');
  const headers: Record<string, string> = key ? { 'x-cron-secret': key } : {};
  const res = await POST(
    new Request('http://test/api/cron/grade-attempts?limit=8', { method: 'POST', headers }),
  );
  return { status: res.status, text: await res.text() };
}

beforeEach(() => {
  vi.resetModules();
  vi.stubEnv('DATABASE_URL', 'postgresql://u:p@example.test/db');
  vi.stubEnv('CRON_SECRET', 'right-key');
  db.fail = '';
  db.rows = [];
  db.slotFree = true;
  model.reply.mockReset().mockResolvedValue({ json: { points_earned: 20 } });
});
afterEach(() => vi.unstubAllEnvs());

describe('grading job endpoint', () => {
  it('answers 401 when the key differs, is absent, or is not set on the site', async () => {
    expect((await call('other-key')).status).toBe(401);
    expect((await call(null)).status).toBe(401);
    vi.stubEnv('CRON_SECRET', '');
    expect((await call('right-key')).status).toBe(401);
  });

  it('answers 200 with zero counts when nothing is waiting', async () => {
    const r = await call();
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toEqual({
      ok: true, scanned: 0, advanced: 0, released: 0, needs_human: 0, failed: 0, busy: 0, ungraded: 0,
    });
  });

  it('answers 500, not "nothing waiting", when the queue cannot be read', async () => {
    db.fail = LIST;
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, error: 'queue_unavailable' });
  });

  it('answers 500 when the grading tables cannot be prepared', async () => {
    db.fail = 'CREATE TABLE IF NOT EXISTS grading_slots';
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, error: 'queue_unavailable' });
  });

  it('answers 500 and counts the attempt when a waiting attempt cannot be loaded', async () => {
    db.rows = waiting('a1');
    db.fail = LOAD;
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, scanned: 1, advanced: 0, failed: 1 });
  });

  it('answers 200 and grades one question per waiting attempt', async () => {
    db.rows = waiting('a1', 'a2');
    const r = await call();
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, scanned: 2, advanced: 2, failed: 0 });
    expect(model.reply).toHaveBeenCalledTimes(2);
  });

  it('answers 500 when every slot is taken, without calling the model', async () => {
    db.rows = waiting('a1');
    db.slotFree = false;
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, advanced: 0, busy: 1 });
    expect(model.reply).not.toHaveBeenCalled();
  });

  it('answers 500 when the model gives nothing usable for any attempt', async () => {
    db.rows = waiting('a1', 'a2');
    model.reply.mockResolvedValue(null);
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, advanced: 0, ungraded: 2 });
  });

  it('stays 200 when only some attempts got no answer, and counts them', async () => {
    db.rows = waiting('a1', 'a2');
    model.reply.mockResolvedValueOnce(null);
    const r = await call();
    expect(r.status).toBe(200);
    expect(JSON.parse(r.text)).toMatchObject({ ok: true, advanced: 1, ungraded: 1 });
  });

  it('answers 500 when grading an attempt throws, even if another succeeds', async () => {
    db.rows = waiting('a1', 'a2');
    model.reply.mockRejectedValueOnce(new Error('planted'));
    const r = await call();
    expect(r.status).toBe(500);
    expect(JSON.parse(r.text)).toMatchObject({ ok: false, advanced: 1, failed: 1 });
  });
});
