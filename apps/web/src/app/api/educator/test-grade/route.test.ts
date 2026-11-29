/**
 * AS-140 — teacher test-grade route: a reopen QUEUED behind an earlier active week
 * (AS-137) must not send the learner a 'test reopened' notification (the week is still
 * upcoming); an immediate reopen still does. Teacher fail keeps its 'test_checked' notice.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => ({
  sync: vi.fn(),
  createNotification: vi.fn(async () => undefined),
  writeTeacherAudit: vi.fn(async () => undefined),
  appendLearnerPersonaLine: vi.fn(async () => undefined),
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: 'teacher-1' }) }));
vi.mock('@/lib/neon-db', () => ({
  appendLearnerPersonaLine: m.appendLearnerPersonaLine,
  dbConfigured: true,
}));
vi.mock('@/lib/social-db', () => ({
  assertTeacherOfStudent: async () => true,
  createNotification: m.createNotification,
  writeTeacherAudit: m.writeTeacherAudit,
}));
vi.mock('@/lib/test-attempts', () => ({
  getTestAttempt: async () => ({ kind: 'weekly_gate', plan_id: 'plan-1', week_num: 3 }),
  teacherUpdateTestAttempt: async () => true,
}));
vi.mock('@/lib/teacher-gate-sync', () => ({ syncGateAfterTeacherOverride: m.sync }));

import { POST } from './route';

const post = (body: Record<string, unknown>) =>
  POST(
    new Request('http://local/api/educator/test-grade', {
      method: 'POST',
      body: JSON.stringify({ student_id: 'learner-1', attempt_id: 'a1', reason: 'redo', ...body }),
    }),
  );
const notifiedKinds = () =>
  (m.createNotification.mock.calls as unknown as Array<[{ kind: string }]>).map((c) => c[0].kind);
const QUEUED = { advanced: false, revoked: false, queued: true };
const REVOKED = { advanced: false, revoked: true, queued: false };

beforeEach(() => {
  m.sync.mockReset();
  m.createNotification.mockClear();
  m.writeTeacherAudit.mockClear();
});

describe('AS-140 queued teacher reopen sends no reopened notice', () => {
  it('queued reopen: no learner notification; teacher gets gate.queued; audit says queued', async () => {
    m.sync.mockResolvedValue(QUEUED);
    const res = await post({ reopen: true });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, gate: QUEUED });
    expect(notifiedKinds()).toEqual([]);
    expect(m.writeTeacherAudit).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'test_reopen',
        payload: expect.objectContaining({ gate_revoked: false, gate_queued: true }),
      }),
    );
  });

  it('immediate reopen: revoked, learner gets the test_reopened notification', async () => {
    m.sync.mockResolvedValue(REVOKED);
    const res = await post({ reopen: true });
    expect(await res.json()).toEqual({ ok: true, gate: REVOKED });
    expect(notifiedKinds()).toEqual(['test_reopened']);
  });

  it('reopen with a no-op gate sync (e.g. not a weekly gate): still sends test_reopened', async () => {
    m.sync.mockResolvedValue({ advanced: false, revoked: false, queued: false });
    await post({ reopen: true });
    expect(notifiedKinds()).toEqual(['test_reopened']);
  });

  it('teacher fail queued: no reopened notice; the grade-checked notice still goes out', async () => {
    m.sync.mockResolvedValue(QUEUED);
    await post({ passed: false, score: 0.3 });
    expect(notifiedKinds()).toEqual(['test_checked']);
  });
});
