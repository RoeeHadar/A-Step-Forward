/**
 * Live measurement of teacher tests, through the same functions the site calls.
 * TEACHER_EVAL picks one part: "write", "check" or "marks". Not part of
 * `pnpm test`; see "Teacher tests" in docs/qa/tutor-live-eval.md.
 */
import fs from 'node:fs';
import { expect, it } from 'vitest';
import bundle from '@/lib/lessons-bundle.generated.json';
import { resolveVariantLessonId } from '@/lib/lesson-concept-resolve';
import type { LessonQuestionRow } from '@/lib/neon-db';
import {
  checkGroups,
  questionPoints,
  questionProblem,
  type TestQuestion,
} from '@/lib/teacher-test';
import { LESSON_KINDS, type LessonQuestion } from '@/lib/teacher-test-bank';
import { courseChoices } from '@/lib/teacher-test-students';
import { suggestPoints } from '@/lib/teacher-test-suggest';
import { FIRST_TRY, nextTry, type Tries } from '@/lib/teacher-test-tries';
import { verifyQuestions } from '@/lib/teacher-test-verify';
import { writeQuestions } from '@/lib/teacher-test-writer';
import { meterFetch, requireLiveModel } from '../tutor/live-model';
import {
  answersOf,
  CHOICE_CHECKS,
  MARK_CASES,
  SOLUTION_CHECKS,
  WRITE_CASES,
  type CheckCase,
} from './cases';

/** Groq reports this many gpt-oss requests a day on the free plan. */
const FREE_REQUESTS_A_DAY = 100;
/** A third of the 200,000 tokens a day of each model. Learners share them. */
const TOKENS_A_RUN = 65_000;

const lessons = bundle as unknown as Record<string, { questions?: LessonQuestionRow[] }>;
const lessonsOf = (topic: string, group: string): LessonQuestion[] =>
  ((lessons[resolveVariantLessonId(topic, group)] ?? lessons[topic])?.questions ?? [])
    .filter((q) => LESSON_KINDS.includes(q.kind))
    .map((q) => ({ ...q, concept_id: topic }));

/** Everything a teacher would read, so that a person can solve and judge it. */
const shown = (q: TestQuestion) =>
  [
    q.stem,
    ...q.parts.filter((p) => p.body).map((p) => `${p.label} [${p.points}] ${p.body}`),
    ...(q.options ?? []).map((o, i) => `${i === q.correct ? '=>' : '  '} ${i + 1}. ${o}`),
    `SOLUTION: ${q.solution}`,
    ...(q.other ? [`THE WRITER'S RESULTS: ${q.other}`] : []),
    ...(q.rubric ? [`RUBRIC (${questionPoints(q)}): ${q.rubric}`] : []),
  ].join('\n');

it('teacher tests with the real model', async () => {
  const part = process.env.TEACHER_EVAL;
  if (part !== 'write' && part !== 'check' && part !== 'marks') {
    throw new Error('Set TEACHER_EVAL to write, check or marks.');
  }
  const used: Record<string, { requests: number; tokens: number; cut: number }> = {};
  /** What the model really sent, to see why something was refused. */
  let raw: string[] = [];
  const realFetch = globalThis.fetch;
  /** Requests left today for each model, everyone's use included, as Groq counts them. */
  const left: Record<string, string> = {};
  const watched: typeof fetch = async (input, init) => {
    const { model } = JSON.parse(String(init?.body)) as { model: string };
    if ((used[model]?.tokens ?? 0) >= TOKENS_A_RUN) {
      return new Response('a third of the free tokens is used', { status: 402 });
    }
    const res = await realFetch(input, init);
    const text = await res.clone().text();
    if (!res.ok) {
      process.stdout.write(
        `Groq ${res.status}: ${text.replace(/org_\w+/g, 'org').slice(0, 400)}\n`,
      );
    }
    const daily = Number(res.headers.get('x-ratelimit-limit-requests'));
    left[model] = res.headers.get('x-ratelimit-remaining-requests') ?? 'not said';
    if (res.ok && !(daily > 0 && daily <= FREE_REQUESTS_A_DAY)) {
      return new Response(`not a free plan? daily limit ${daily}`, { status: 402 });
    }
    const row = (used[model] ??= { requests: 0, tokens: 0, cut: 0 });
    row.requests += 1;
    try {
      const body = JSON.parse(text) as {
        usage?: {
          total_tokens?: number;
          completion_tokens?: number;
          completion_tokens_details?: { reasoning_tokens?: number };
        };
        choices?: Array<{ finish_reason?: string; message?: { content?: string } }>;
      };
      row.tokens += body.usage?.total_tokens ?? 0;
      process.stdout.write(
        `${model}: ${body.choices?.[0]?.finish_reason}, ${body.usage?.total_tokens} tokens, answer ${body.usage?.completion_tokens}, of it thinking ${body.usage?.completion_tokens_details?.reasoning_tokens}\n`,
      );
      if (body.choices?.[0]?.finish_reason === 'length') row.cut += 1;
      raw.push(body.choices?.[0]?.message?.content ?? text.slice(0, 600));
    } catch {
      raw.push(text.slice(0, 600));
    }
    return res;
  };
  const meter = meterFetch(watched, requireLiveModel(process.env));
  globalThis.fetch = meter.fetch;
  const pauseMs = Number(process.env.TUTOR_EVAL_PAUSE_SECONDS || 65) * 1000;
  // A stopped run can't answer anything, so there is no limit left to wait for.
  const pause = () => new Promise((r) => setTimeout(r, meter.state.stopped ? 0 : pauseMs));

  const lines: string[] = [];
  let bad = 0;
  const say = (text: string) => process.stdout.write(`${text}\n`);
  const note = (ok: boolean, text: string) => {
    if (!ok) bad += 1;
    lines.push(`- ${ok ? 'ok' : 'WRONG'}: ${text}`);
  };

  const only = (process.env.TEACHER_EVAL_ONLY ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

  if (part === 'write') {
    // "no-check" only writes, which spares the main model that learners use.
    const check = !only.includes('no-check');
    const ids = only.filter((x) => x !== 'no-check');
    const unknown = ids.filter((x) => !WRITE_CASES.some((c) => c.id === x));
    if (unknown.length > 0) throw new Error(`No such case: ${unknown.join(', ')}`);
    for (const c of WRITE_CASES.filter((x) => ids.length === 0 || ids.includes(x.id))) {
      raw = [];
      const topics = [...new Set(c.asks.flatMap((a) => [a.topic, a.also].flatMap((t) => t ?? [])))];
      const input = {
        asks: c.asks,
        lang: c.lang,
        group: c.group,
        material: c.material ?? '',
        known: [],
        topicIds: (courseChoices(new Map()).find((x) => x.group === c.group)?.topics ?? []).map(
          (t) => t.id,
        ),
        lessons: topics.flatMap((t) => lessonsOf(t, c.group)),
        seeds: c.asks.map((_, i) => `${c.id}${i}`),
      };
      // Step by step, as the page does it.
      let got: Array<TestQuestion | null> = [null];
      for (let next: Tries | null = FIRST_TRY; next; ) {
        await new Promise((done) => setTimeout(done, next!.waitMs));
        const { draft, edited } = next;
        const { questions, ...begun } = await writeQuestions({ ...input, draft, edited });
        got = questions;
        const some = got.filter((q) => q !== null);
        next = some.length > 0 ? null : nextTry(next, { questions: some, ...begun });
      }
      // With the English that a question with parts was first written in.
      say(`\n#### RAW ${c.id}\n${raw.join('\n')}`);
      const made = got.filter((q) => q !== null);
      // One request fills the free minute. The page waits and asks again too.
      const groups = check ? checkGroups(made) : [];
      const verdicts = new Map<string, boolean | null>();
      for (const group of groups) {
        await pause();
        raw = [];
        const results = await verifyQuestions(group);
        const got = results.map((r) => r.checked);
        // The page shows the second solve's solution too.
        group.forEach((q, n) => {
          if (q.parts.length > 1 && !results[n]?.solved)
            say(`${c.id}: no worked solution came back`);
          Object.assign(q, results[n]?.solved);
        });
        // Who is right, the writer or the second solve, is for the reader to judge.
        if (got.some((x) => x !== true)) say(`\n#### CHECK ${c.id}\n${raw.join('\n')}`);
        group.forEach((q, n) => verdicts.set(q.id, got[n] ?? null));
      }
      got.forEach((q, i) => {
        const a = c.asks[i]!;
        const name = `${c.id} ${i + 1}, ${a.kind}, ${a.topic ?? 'own material'}, ${a.level}`;
        if (!q) return note(false, `${name}: nothing usable`);
        const verdict = verdicts.get(q.id) ?? null;
        const problem = questionProblem({ ...q, approved: true });
        say(`\n#### ${name} | check: ${verdict} | filed under ${q.topic}\n${shown(q)}`);
        note(
          problem === null && (verdict === true || !check),
          `${name}: written${problem ? `, but ${problem}` : ''}, check: ${verdict}`,
        );
      });
      await pause();
    }
  }

  if (part === 'check') {
    const run = async (batch: CheckCase[]) => {
      raw = [];
      const got = (await verifyQuestions(batch.map((c) => c.question))).map((r) => r.checked);
      batch.forEach((c, i) =>
        note(got[i] === c.right, `${c.question.id}: ${got[i]}, should be ${c.right}`),
      );
      if (batch.some((c, i) => got[i] !== c.right)) say(`\n#### RAW\n${raw.join('\n')}`);
      await pause();
    };
    const all = [...CHOICE_CHECKS, ...SOLUTION_CHECKS];
    const some = only.length > 0 ? only.map((n) => all[Number(n) - 1]) : all;
    if (some.includes(undefined)) throw new Error(`No such group among: ${only.join(', ')}`);
    for (const batch of some as CheckCase[][]) await run(batch);
  }

  if (part === 'marks') {
    // Their names are sentences, so a few are picked by number, from 1.
    const some = only.length > 0 ? only.map((n) => MARK_CASES[Number(n) - 1]) : MARK_CASES;
    if (some.includes(undefined)) throw new Error(`No such case among: ${only.join(', ')}`);
    for (const c of some as typeof MARK_CASES) {
      const s = await suggestPoints(c.question, answersOf(c), 'he');
      if (!s) {
        note(false, `${c.id}: at the limit`);
        await pause();
        continue;
      }
      const points = c.fair.length > 1 ? s.parts?.map((p) => p.points) : [s.points];
      const fair =
        !s.failed &&
        points?.length === c.fair.length &&
        points.every((p, i) => p >= c.fair[i]![0] && p <= c.fair[i]![1]);
      const range = c.fair.map(([a, b]) => `${a}-${b}`).join(' | ');
      note(
        fair,
        `${c.id}: ${s.failed ? 'no answer' : (points?.join(' | ') ?? `${s.points}, not by section`)} (fair: ${range})`,
      );
      say(`\n#### ${c.id}\ngood: ${s.good}\nmissing: ${s.missing}\nwhy: ${s.why}\nnext: ${s.next}`);
      await pause();
    }
  }

  const { stopped } = meter.state;
  const text = [
    `## Teacher tests, ${part}: ${stopped ? 'not finished' : bad ? 'some not as expected' : 'as expected'}`,
    stopped ? `Stopped early: ${stopped}.` : '',
    `${lines.length - bad} of ${lines.length} as expected. Used: ${JSON.stringify(used)}. Requests left today: ${JSON.stringify(left)}`,
    ...lines,
  ]
    .filter(Boolean)
    .join('\n');
  say(text);
  if (process.env.GITHUB_STEP_SUMMARY)
    fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  expect(stopped, text).toBeNull();
  expect(bad, text).toBe(0);
});
