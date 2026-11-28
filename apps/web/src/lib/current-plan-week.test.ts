/**
 * AS-153: the shared current-week rule and the readers routed through it. The plan shapes are the
 * states pg_as153.py produced on the real DDL (items/AS-153/logs/pg-before.log, "states seen"):
 * c = completed, a = active, u = upcoming, by week number. No DB, no network.
 */
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

vi.mock('server-only', () => ({}));

import type { LearningPlan } from '@asf/schemas/learning_path';
import { currentPlanWeek } from './current-plan-week';
import { formatPlanWeeksCompact } from './chat-context-policy';
import { pickCoachPlannerGoal } from './coach-session-context';
import { currentActiveWeek as currentActiveWeekExamPrep } from './exam-prep';
import { currentActiveWeek as currentActiveWeekTypes } from './learning-path-types';

const ST = { c: 'completed', a: 'active', u: 'upcoming' } as const;
const weeks = (shape: string) =>
  [...shape].map((ch, i) => ({
    id: `w${i + 1}`,
    week_number: i + 1,
    status: ST[ch as keyof typeof ST],
    quiz_due_at: null,
    concepts: [{ concept_id: `concept-wk${i + 1}`, name: `Week ${i + 1} topic`, kind: 'lesson' }],
  }));
const plan = (shape: string) => ({ id: 'p1', weeks: weeks(shape) }) as unknown as LearningPlan;

// state -> the current week number (active, else the latest completed)
const CURRENT: Record<string, number> = {
  cca: 3,
  ccau: 3,
  cc: 2, // needs_replan / no profile / failed advance (ca), goal reached
  ccu: 2, // needs_replan / no profile / failed advance (cau)
  au: 1,
  acu: 1,
  acuu: 1,
  auu: 1,
  accu: 1,
  ccauu: 3,
  cccauu: 4,
};
const NO_ACTIVE = ['cc', 'ccu'];

describe('AS-153 currentPlanWeek', () => {
  for (const [shape, n] of Object.entries(CURRENT)) {
    it(`${shape} -> week ${n}`, () => {
      expect(currentPlanWeek(weeks(shape))?.week_number).toBe(n);
    });
  }
  it('never weeks[0]: nothing active or completed -> undefined', () => {
    expect(currentPlanWeek(weeks('uu'))).toBeUndefined();
    expect(currentPlanWeek([])).toBeUndefined();
    expect(currentPlanWeek(null)).toBeUndefined();
  });
  it('input order does not matter; several active -> the lowest week number', () => {
    expect(currentPlanWeek([...weeks('ccu')].reverse())?.week_number).toBe(2);
    expect(currentPlanWeek([...weeks('caa')].reverse())?.week_number).toBe(2);
  });
});

describe('AS-153 readers use the current week when no week is active', () => {
  for (const shape of NO_ACTIVE) {
    const n = CURRENT[shape]!;
    it(`${shape}: chat-context-policy shows week ${n}, not week 1`, () => {
      const out = formatPlanWeeksCompact(weeks(shape), 'minimal');
      expect(out).toContain(`Week ${n} topic`);
      expect(out).not.toContain('Week 1 topic');
    });
    it(`${shape}: coach planner goal (normal + exam cram) is week ${n}'s concept`, () => {
      const base = {
        relatedConceptId: null,
        topicInKg: false,
        currentPlan: plan(shape),
        weakConcepts: [],
        goalKey: null,
      };
      expect(pickCoachPlannerGoal({ ...base, daysUntilExam: null })).toBe(`concept-wk${n}`);
      expect(pickCoachPlannerGoal({ ...base, daysUntilExam: 3 })).toBe(`concept-wk${n}`);
    });
    it(`${shape}: currentActiveWeek (exam-prep, learning-path-types) is week ${n}`, () => {
      expect(currentActiveWeekExamPrep(plan(shape))?.week_number).toBe(n);
      expect(currentActiveWeekTypes(plan(shape))?.week_number).toBe(n);
    });
  }
});

describe('AS-153 no reader falls back to weeks[0]', () => {
  const READERS = [
    'app/api/chat/route.ts',
    'lib/chat-context-policy.ts',
    'lib/coach-session-context.ts',
    'lib/neon-db.ts',
    'app/educator/students/[studentId]/page.tsx',
    'components/educator-student-workspace.tsx',
    'lib/exam-prep.ts',
    'lib/learning-path-types.ts',
  ];
  for (const file of READERS) {
    it(`${file}: no "?? …weeks[0]" / "?? kept[0]" and uses currentPlanWeek`, () => {
      const src = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
      expect(src).not.toMatch(/\?\?\s*[\w?.!]*(weeks|Weeks|kept)\[0\]/);
      expect(src).toMatch(/currentPlanWeek\(/);
    });
  }
});
