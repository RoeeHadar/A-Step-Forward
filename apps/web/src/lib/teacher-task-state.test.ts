import { describe, expect, it } from 'vitest';
import { taskProgress } from './teacher-task-state';

const now = new Date('2027-01-10T10:00:00Z');
const past = '2027-01-10T09:00:00Z';
const nothing = { doneAt: null, repliedAt: null, answers: [] };
const at = (
  task: Partial<Parameters<typeof taskProgress>[0]>,
  mine: Partial<Parameters<typeof taskProgress>[1]> = {},
) => taskProgress({ kind: 'own', items: null, dueAt: null, ...task }, { ...nothing, ...mine }, now);

describe('taskProgress', () => {
  it('is late only while something is left to do', () => {
    expect(at({ dueAt: past }).late).toBe(true);
    expect(at({ dueAt: '2027-01-10T11:00:00Z' }).late).toBe(false);
    expect(at({ dueAt: past }, { doneAt: past }).late).toBe(false);
  });

  it('does not count extra questions beyond what was asked for', () => {
    const answers = Array.from({ length: 5 }, () => ({ correct: true }));
    expect(at({ kind: 'practice', items: 3 }, { answers })).toMatchObject({
      state: 'done',
      answered: 3,
      right: 5,
    });
  });
});
