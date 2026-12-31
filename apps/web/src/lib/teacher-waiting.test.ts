import { expect, it } from 'vitest';
import type { StudentTask } from './teacher-tools';
import { waitingFor } from './teacher-waiting';

const now = new Date('2027-01-10T10:00:00Z');
const task = (studentId: string, progress: object) =>
  ({
    id: 't',
    studentId,
    studentName: studentId,
    title: 'x',
    conceptId: null,
    progress,
  }) as unknown as StudentTask;

it('lists answers to read first, then late tasks and students who are away, in this class only', () => {
  const list = waitingFor({
    now,
    attention: [],
    students: [
      { id: 'noa', name: 'noa', lastActive: '2027-01-09T10:00:00Z' },
      { id: 'dan', name: 'dan', lastActive: '2027-01-01T10:00:00Z' },
      { id: 'new', name: 'new', lastActive: null },
    ],
    tasks: [
      task('dan', { state: 'new', late: true }),
      task('noa', { state: 'sent', late: false }),
      task('noa', { state: 'done', late: false }),
      task('elsewhere', { state: 'sent', late: false }),
    ],
  });
  expect(list.map((w) => w.key)).toEqual(['task:t:noa', 'task:t:dan', 'away:dan']);
  expect(list.at(-1)!.detail.en).toBe('No activity for 9 days');
});
