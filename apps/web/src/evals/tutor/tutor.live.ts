/**
 * Live tutor eval: 20 invented questions, 3 times each, through the live prompt
 * and model. Not part of `pnpm test`; run it with `pnpm eval:tutor`.
 * A missing key, an unconfirmed host or a free limit makes the run red.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import {
  getLLMConfig,
  resolveChatModelChain,
  resolveClassifierModelChain,
} from '@/lib/llm-provider';
import { TUTOR_CASES } from './cases';
import { requireLiveModel } from './live-model';
import { earlierRuns, fingerprint, saveReport } from './resume';
import { runTutorEval, type EvalReport, type EvalRun } from './run';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'eval_learner', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => ({
  ...(await original<typeof import('@/lib/neon-db')>()),
  ...(await import('./learner')).learnerDb,
}));

const REPORT = path.resolve(process.cwd(), 'test-results/tutor-live.json');

/** The commit under test, or null when files differ from it. */
function commit(): string | null {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  return git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD') : null;
}

it('answers every question right 3 times out of 3', async () => {
  const limits = requireLiveModel(process.env);
  const print = fingerprint({
    commit: commit(),
    baseUrl: getLLMConfig().baseUrl,
    chain: [...resolveChatModelChain(), ...resolveClassifierModelChain()],
    models: limits.models,
  });
  if (!print) process.stdout.write('Uncommitted changes: this run cannot be resumed.\n');
  const save = (r: EvalReport) => saveReport(REPORT, print, r);
  const previous = earlierRuns<EvalRun>(REPORT, print);
  const report = await runTutorEval({
    cases: TUTOR_CASES,
    realFetch: globalThis.fetch,
    limits,
    previous,
    onRun: save,
    pauseMs: Number(process.env.TUTOR_EVAL_PAUSE_SECONDS || 65) * 1000,
  });
  save(report);

  const { summary, runs, requests } = report;
  const models = [...new Set(runs.map((r) => r.model ?? 'none'))].join(', ');
  const text = [
    `## Tutor eval: ${summary.status.replace('_', ' ')}`,
    summary.stopped ? `Stopped early: ${summary.stopped}.` : '',
    `Passed 3 of 3: ${summary.passed.length} of ${TUTOR_CASES.length}. Failed: ${summary.failed.length}. Not finished: ${summary.unfinished.length}.`,
    `Host: ${limits.host}. Models that answered: ${models || 'none'}. Requests this time: ${requests}. Replies kept from earlier: ${previous.length}.`,
    ...runs
      .filter((r) => r.problems.length > 0)
      .map((r) => `- ${r.id}, run ${r.run}: ${r.problems.join(', ')}`),
  ]
    .filter(Boolean)
    .join('\n');
  process.stdout.write(`${text}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) {
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  }

  expect(summary.status, text).toBe('passed');
});
