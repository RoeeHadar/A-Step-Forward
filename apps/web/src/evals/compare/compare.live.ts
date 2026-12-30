/**
 * Asks the real model every question twice: through our chat and as a plain
 * chatbot. Run it with `pnpm eval:compare`. Red only when it is not finished:
 * people decide which answers are better, from the blind sheet it writes.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { expect, it, vi } from 'vitest';
import { requireLiveModel } from '@/evals/tutor/live-model';
import { earlierRuns, fingerprint, saveReport } from '@/evals/tutor/resume';
import {
  getLLMConfig,
  resolveChatModelChain,
  resolveClassifierModelChain,
} from '@/lib/llm-provider';
import { COMPARE_CASES } from './cases';
import { runComparison, type ComparePair } from './run';
import { blindSheet } from './sheet';

vi.mock('@clerk/nextjs/server', () => ({
  auth: async () => ({ userId: 'eval_learner', sessionClaims: null }),
}));
vi.mock('next/headers', () => ({ cookies: async () => ({ get: () => undefined }) }));
vi.mock('next/server', () => ({ after: () => undefined }));
vi.mock('@/lib/neon-db', async (original) => ({
  ...(await original<typeof import('@/lib/neon-db')>()),
  ...(await import('./student')).studentDb,
}));
vi.mock('@/lib/student-picture-load', async () => ({
  loadStudentPicture: (await import('./student')).loadStudentPicture,
}));
vi.mock('@/lib/learner-xp', async (original) => ({
  ...(await original<typeof import('@/lib/learner-xp')>()),
  ...(await import('./student')).noXp,
}));
vi.mock('@/lib/learning-plan', async (original) => ({
  ...(await original<typeof import('@/lib/learning-plan')>()),
  ...(await import('./student')).noSkillPath,
}));

const OUT = path.resolve(process.cwd(), 'test-results');
const REPORT = path.join(OUT, 'compare-live.json');
const SHEET = path.join(OUT, 'compare-sheet.json');
const KEY = path.join(OUT, 'compare-key.json');

function commit(): string | null {
  const git = (...args: string[]) => execFileSync('git', args, { encoding: 'utf8' }).trim();
  return git('status', '--porcelain') === '' ? git('rev-parse', 'HEAD') : null;
}

it('answers every question as our chat and as a plain chatbot', async () => {
  const limits = requireLiveModel(process.env);
  const head = commit();
  const print = fingerprint({
    commit: head,
    baseUrl: getLLMConfig().baseUrl,
    chain: [...resolveChatModelChain(), ...resolveClassifierModelChain()],
    models: limits.models,
  });
  // A sheet from an earlier version must not travel with this run's replies.
  for (const f of [SHEET, KEY]) fs.rmSync(f, { force: true });
  const previous = earlierRuns<ComparePair>(REPORT, print);
  const report = await runComparison({
    cases: COMPARE_CASES,
    realFetch: globalThis.fetch,
    // The plain chatbot gets the model learners are answered by.
    limits: { ...limits, models: [...new Set([resolveChatModelChain()[0]!, ...limits.models])] },
    previous,
    onPair: (r) => saveReport(REPORT, print, r),
    pauseMs: Number(process.env.TUTOR_EVAL_PAUSE_SECONDS || 65) * 1000,
  });
  saveReport(REPORT, print, report);

  const { rows, key, leftOut } = blindSheet(COMPARE_CASES, report.runs, head ?? 'uncommitted');
  if (report.summary.status === 'finished') {
    fs.writeFileSync(SHEET, JSON.stringify(rows, null, 2));
    fs.writeFileSync(KEY, JSON.stringify(key, null, 2));
  }
  const problems = report.runs.flatMap((r) => [
    ...(r.ours.fixedText ? [`- ${r.id}, ours: a fixed text, the model was not asked`] : []),
    ...r.ours.problems.map((p) => `- ${r.id}, ours: ${p}`),
    ...r.plain.problems.map((p) => `- ${r.id}, plain chatbot: ${p}`),
  ]);
  const text = [
    `## Our chat against a plain chatbot: ${report.summary.status.replace('_', ' ')}`,
    report.summary.stopped ? `Stopped early: ${report.summary.stopped}.` : '',
    `Pairs: ${report.runs.length} of ${COMPARE_CASES.length}. Can be judged: ${rows.length}. Requests this time: ${report.requests}.`,
    report.unanswered.length > 0
      ? `No answer from the model; start again to ask these: ${report.unanswered.join(', ')}.`
      : '',
    leftOut.length > 0 ? `Left out (plain answer cut short, or two different models): ${leftOut.join(', ')}.` : '',
    ...problems,
  ]
    .filter(Boolean)
    .join('\n');
  process.stdout.write(`${text}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);

  expect(report.summary.status, text).toBe('finished');
});
