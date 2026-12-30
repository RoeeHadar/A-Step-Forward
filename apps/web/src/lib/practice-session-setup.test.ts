import { beforeEach, describe, expect, it, vi } from 'vitest';

const ran: string[] = [];
let failSetup = false;

vi.mock('server-only', () => ({}));
vi.mock('@neondatabase/serverless', () => ({
  neonConfig: {},
  neon: () => async (strings: TemplateStringsArray) => {
    const text = strings.join('?').trim();
    ran.push(text);
    if (failSetup && /^(CREATE|ALTER)/.test(text)) throw new Error('setup failed');
    return [];
  },
}));

const setupRuns = () => ran.filter((q) => q.includes('CREATE TABLE IF NOT EXISTS practice_sessions'));
const setupStatements = () => ran.filter((q) => /^(CREATE|ALTER)/.test(q));

describe('practice table setup', () => {
  beforeEach(() => {
    vi.resetModules();
    vi.stubEnv('DATABASE_URL', 'postgres://test');
    ran.length = 0;
    failSetup = false;
  });

  it('runs once per server, not before every read', async () => {
    const db = await import('./practice-session');
    await db.getPracticeSessionForLearner('u1', 's1');
    const first = setupStatements().length;
    expect(first).toBeGreaterThan(0);

    await db.getPracticeSessionForLearner('u1', 's1');
    await db.listPracticeFingerprintsSeen('u1');
    await db.markPracticeFingerprintSeen({ learnerId: 'u1', fingerprint: 'f', conceptId: 'c' });
    expect(setupStatements()).toHaveLength(first);
  });

  it('is shared by reads that start together', async () => {
    const db = await import('./practice-session');
    await Promise.all([
      db.getPracticeSessionForLearner('u1', 's1'),
      db.listPracticeFingerprintsSeen('u1'),
    ]);
    expect(setupRuns()).toHaveLength(1);
    // Both waited for it: no read went out before the last setup statement.
    const n = setupStatements().length;
    expect(ran.slice(0, n)).toEqual(setupStatements());
    expect(ran).toHaveLength(n + 2);
  });

  it('is tried again after it failed', async () => {
    const db = await import('./practice-session');
    failSetup = true;
    await db.getPracticeSessionForLearner('u1', 's1');
    failSetup = false;
    await db.getPracticeSessionForLearner('u1', 's1');
    expect(setupRuns()).toHaveLength(2);
    await db.getPracticeSessionForLearner('u1', 's1');
    expect(setupRuns()).toHaveLength(2);
  });
});
