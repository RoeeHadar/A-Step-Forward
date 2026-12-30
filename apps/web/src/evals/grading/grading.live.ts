/**
 * Live eval of the written-answer grader and of the check on AI-written
 * solutions. About 24 requests, or 10 with GRADING_EVAL_ONLY=solutions. Not part of `pnpm test`; run `pnpm eval:grading`.
 */
import fs from 'node:fs';
import { expect, it } from 'vitest';
import { gradeOpenItemProcess } from '@/lib/process-grader';
import { checkQuizAnswers } from '@/lib/quiz-answer-check';
import { meterFetch, requireLiveModel } from '../tutor/live-model';
import { GRADE_CASES, SOLUTION_CASES, gradeInput } from './cases';

/** Each grade is asked for this many times; every one has to be in range. */
const TIMES = 2;

/** Groq reports this many gpt-oss requests a day on the free plan. */
const FREE_REQUESTS_A_DAY = 100;

/** Ends the run after one request if the key turns out not to be on the free plan. */
function freePlanOnly(realFetch: typeof fetch): typeof fetch {
  return async (input, init) => {
    const res = await realFetch(input, init);
    if (res.status === 429) {
      // Says which limit was hit. The account id in it is nobody's business.
      const text = (await res.clone().text()).replace(/org_\w+/g, 'org');
      process.stdout.write(`Groq: ${text.slice(0, 400)}\n`);
    }
    const daily = Number(res.headers.get('x-ratelimit-limit-requests'));
    if (res.ok && !(daily > 0 && daily <= FREE_REQUESTS_A_DAY)) {
      return new Response(`not a free plan? daily limit ${daily}`, { status: 402 });
    }
    return res;
  };
}

it('grades known answers fairly and tells right solutions from wrong ones', async () => {
  const byModel: Record<string, number> = {};
  const real = freePlanOnly(globalThis.fetch);
  const counted: typeof fetch = (input, init) => {
    const { model } = JSON.parse(String(init?.body)) as { model: string };
    byModel[model] = (byModel[model] ?? 0) + 1;
    return real(input, init);
  };
  const meter = meterFetch(counted, requireLiveModel(process.env));
  globalThis.fetch = meter.fetch;
  const pauseMs = Number(process.env.TUTOR_EVAL_PAUSE_SECONDS || 65) * 1000;
  // A stopped run can't answer anything, so there is no limit left to wait for.
  const pause = () => new Promise((r) => setTimeout(r, meter.state.stopped ? 0 : pauseMs));

  const lines: string[] = [];
  let bad = 0;
  const note = (ok: boolean, text: string) => {
    if (!ok) bad += 1;
    lines.push(`- ${ok ? 'ok' : 'WRONG'}: ${text}`);
  };

  for (const pair of SOLUTION_CASES) {
    const got = await checkQuizAnswers(pair.map((c) => c.question));
    pair.forEach((c, i) =>
      note(got?.[i] === c.right, `solution "${c.id}": ${got ? (got[i] ? 'accepted' : 'rejected') : 'no answer'}`),
    );
    await pause();
  }
  const times = process.env.GRADING_EVAL_ONLY === 'solutions' ? 0 : TIMES;
  for (let run = 1; run <= times; run += 1) {
    for (const c of GRADE_CASES) {
      const g = await gradeOpenItemProcess(gradeInput(c));
      const graded = g.status === 'graded';
      note(
        graded && g.process_score >= c.min && g.process_score <= c.max,
        `grade "${c.id}", run ${run}: ${graded ? `${Math.round(g.process_score * 100)}%` : 'no answer'} (expected ${c.min * 100} to ${c.max * 100}%)${graded ? `. Missing, it says: ${g.steps_skipped.slice(0, 200)}` : ''}`,
      );
      await pause();
    }
  }

  const { stopped, requests } = meter.state;
  const text = [
    `## Grading eval: ${stopped ? 'not finished' : bad ? 'failed' : 'passed'}`,
    stopped ? `Stopped early: ${stopped}.` : '',
    `${lines.length - bad} of ${lines.length} as expected. Requests: ${requests} (${JSON.stringify(byModel)}).`,
    ...lines,
  ].filter(Boolean).join('\n');
  process.stdout.write(`${text}\n`);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);

  expect(stopped, text).toBeNull();
  expect(bad, text).toBe(0);
});
