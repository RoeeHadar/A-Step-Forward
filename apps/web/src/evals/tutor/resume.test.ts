import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { earlierRuns, fingerprint, saveReport } from './resume';
import type { EvalReport } from './run';

const SETUP = { commit: 'abc', baseUrl: 'https://llm.test/v1', chain: ['m1', 'm2'], models: ['m1'] };
const report = (status: EvalReport['summary']['status']): EvalReport => ({
  summary: { status, passed: [], failed: [], unfinished: ['a'], stopped: null },
  requests: 1,
  runs: [{ id: 'a', run: 1, problems: [], outcome: 'repaired', model: 'm1', reply: 'x' }],
});

describe('resuming an unfinished eval', () => {
  let file: string;
  beforeEach(() => {
    file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'tutor-eval-')), 'out/report.json');
  });

  it('keeps the replies of an unfinished run on the same setup', () => {
    const print = fingerprint(SETUP);
    saveReport(file, print, report('not_finished'));
    expect(earlierRuns(file, print)).toHaveLength(1);
  });

  it.each([
    ['commit', { commit: 'def' }],
    ['provider', { baseUrl: 'https://other.test/v1' }],
    ['model order', { chain: ['m2', 'm1'] }],
    ['allowed models', { models: ['m1', 'm2'] }],
  ])('starts over when the %s changed', (_what, change) => {
    saveReport(file, fingerprint(SETUP), report('not_finished'));
    expect(earlierRuns(file, fingerprint({ ...SETUP, ...change }))).toEqual([]);
  });

  it('starts over when the code has uncommitted changes', () => {
    const print = fingerprint({ ...SETUP, commit: null });
    saveReport(file, print, report('not_finished'));
    expect(earlierRuns(file, print)).toEqual([]);
  });

  it.each(['passed', 'failed'] as const)('starts over after a run that %s', (status) => {
    const print = fingerprint(SETUP);
    saveReport(file, print, report(status));
    expect(earlierRuns(file, print)).toEqual([]);
  });

  it('starts over when there is no file or it is unreadable', () => {
    const print = fingerprint(SETUP);
    expect(earlierRuns(file, print)).toEqual([]);
    saveReport(file, print, report('not_finished'));
    fs.writeFileSync(file, '{"fingerprint":');
    expect(earlierRuns(file, print)).toEqual([]);
  });
});
