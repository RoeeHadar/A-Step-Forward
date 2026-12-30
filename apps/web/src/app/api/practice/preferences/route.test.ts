import { beforeEach, describe, expect, it, vi } from 'vitest';

const m = vi.hoisted(() => {
  process.env.DATABASE_URL = 'postgres://made-up';
  return { user: 'made-up' as string | null, sql: vi.fn() };
});
vi.mock('@clerk/nextjs/server', () => ({ auth: async () => ({ userId: m.user }) }));
vi.mock('@neondatabase/serverless', () => ({
  neon:
    () =>
    (_text: TemplateStringsArray, ...values: unknown[]) =>
      m.sql(values),
  neonConfig: {},
}));

import { POST } from './route';

const send = (body: unknown) =>
  POST(new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));

beforeEach(() => {
  vi.clearAllMocks();
  m.user = 'made-up';
  m.sql.mockResolvedValue([{ learner_id: 'made-up' }]);
});

describe('POST /api/practice/preferences', () => {
  it('saves only for the signed-in student, whatever id the body names', async () => {
    const res = await send({ style: 'practice_first', learner_id: 'someone-else' });
    expect(res.status).toBe(200);
    const values = m.sql.mock.calls[0]![0] as unknown[];
    expect(values).toContain('practice_first');
    expect(values.at(-1)).toBe('made-up');
    expect(values).not.toContain('someone-else');
  });

  it.each([{}, { style: 'visual' }, { attention_minutes: 5 }, { attention_minutes: '45' }, null])(
    'changes nothing for %j',
    async (body) => {
      expect((await send(body)).status).toBe(400);
      expect(m.sql).not.toHaveBeenCalled();
    },
  );

  it('refuses a visitor who is not signed in', async () => {
    m.user = null;
    expect((await send({ style: 'mixed' })).status).toBe(401);
    expect(m.sql).not.toHaveBeenCalled();
  });

  it('never says it saved when it did not', async () => {
    m.sql.mockResolvedValueOnce([]);
    expect((await send({ style: 'mixed' })).status).toBe(404);
    m.sql.mockRejectedValueOnce(new Error('down'));
    expect((await send({ style: 'mixed' })).status).toBe(503);
  });
});
