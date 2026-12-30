import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const neon = vi.hoisted(() => ({ neonConfigured: true, neonFetchSubjects: vi.fn() }));
vi.mock('@/lib/neon-content', () => ({
  get neonConfigured() {
    return neon.neonConfigured;
  },
  neonFetchSubjects: neon.neonFetchSubjects,
}));

import { fetchSubjects } from '@/lib/content-api';

const render = vi.fn();

beforeEach(() => {
  neon.neonConfigured = true;
  neon.neonFetchSubjects.mockReset();
  render.mockReset().mockRejectedValue(new Error('Render is down'));
  vi.stubGlobal('fetch', render);
});
afterEach(() => vi.unstubAllGlobals());

describe('fetchSubjects', () => {
  it('lists every course without asking Render when the database has no sections', async () => {
    neon.neonFetchSubjects.mockResolvedValue([]);
    const slugs = (await fetchSubjects()).map((s) => s.subject);
    expect(slugs).toHaveLength(11);
    expect(slugs).toContain('hs_physics');
    expect(render).not.toHaveBeenCalled();
  });

  it('keeps the section counts the database has', async () => {
    neon.neonFetchSubjects.mockResolvedValue([
      { subject: 'calculus_1', section_count: 49, sample_grade: null },
    ]);
    const found = await fetchSubjects();
    expect(found.find((s) => s.subject === 'calculus_1')?.section_count).toBe(49);
    expect(found).toHaveLength(11);
    expect(render).not.toHaveBeenCalled();
  });

  it('still asks Render when no database is set up', async () => {
    neon.neonConfigured = false;
    render.mockResolvedValue(
      new Response(JSON.stringify([{ subject: 'extra', section_count: 2, sample_grade: null }])),
    );
    expect((await fetchSubjects()).map((s) => s.subject)).toContain('extra');
    expect(render).toHaveBeenCalledTimes(1);
  });
});
