/**
 * Asks each question through the real POST /api/chat handler: live prompt, model
 * chain, repair pass and clean-up. The caller must mock Clerk, the Next request
 * APIs and the learner's database rows (see learner.ts).
 */
import { parseLogLines, runChatTurn, type LogLine } from '@/test-utils/chat-turn';
import type { TutorCase } from './cases';
import { gradeReply, summarise, type Summary } from './grade';
import { evalLearner } from './learner';
import { meterFetch, type LiveModelLimits } from './live-model';

export interface EvalRun {
  id: string;
  run: number;
  problems: string[];
  /** From the route's own `chat: reply outcome` log line. */
  outcome: string | null;
  model: string | null;
  reply: string;
}

export interface EvalReport {
  summary: Summary;
  requests: number;
  runs: EvalRun[];
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runTutorEval(opts: {
  cases: TutorCase[];
  realFetch: typeof fetch;
  limits: LiveModelLimits;
  repeats?: number;
  /** Wait between questions, to stay under a tokens-per-minute limit. */
  pauseMs?: number;
  /** Runs kept from an earlier unfinished report on the same code. */
  previous?: EvalRun[];
  /** A reply that takes longer stops the eval as not finished. */
  turnTimeoutMs?: number;
  /** Called after every reply, so a killed job keeps its results. */
  onRun?: (report: EvalReport) => void;
}): Promise<EvalReport> {
  const { cases, limits, repeats = 3, pauseMs = 0, turnTimeoutMs = 180_000 } = opts;
  const { POST } = await import('@/app/api/chat/route');
  const meter = meterFetch(opts.realFetch, limits);
  const runs: EvalRun[] = [...(opts.previous ?? [])];
  const report = (): EvalReport => ({
    summary: summarise(
      cases.map((c) => c.id),
      runs,
      repeats,
      meter.state.stopped,
    ),
    requests: meter.state.requests,
    runs: [...runs],
  });
  let asked = 0;
  let abandoned = false;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = meter.fetch;
  try {
    for (const c of cases) {
      const done = runs.filter((r) => r.id === c.id).length;
      for (let run = done + 1; run <= repeats && !meter.state.stopped; run++) {
        if (pauseMs && asked++ > 0) await pause(pauseMs);
        evalLearner.current = { mode: c.mode, history: c.history };
        const { result: reply, lines } = await captureLog(() =>
          within(
            turnTimeoutMs,
            runChatTurn(POST, { message: c.message, topic: c.topic, agent: c.agent }),
          ),
        );
        if (reply === null) {
          abandoned = true;
          meter.state.stopped = `a reply to ${c.id} took too long`;
          break;
        }
        // A limit part-way through may have changed the answer; don't grade it.
        if (meter.state.stopped) break;
        const line = lines.find((l) => l.message === 'chat: reply outcome');
        runs.push({
          id: c.id,
          run,
          problems: line ? gradeReply(c, reply) : ['no_model_answer', ...gradeReply(c, reply)],
          outcome: typeof line?.outcome === 'string' ? line.outcome : null,
          model: typeof line?.model === 'string' ? line.model : null,
          reply,
        });
        opts.onRun?.(report());
      }
    }
  } finally {
    // A reply we gave up on is still running: leave it only a fetch that refuses.
    globalThis.fetch = abandoned ? meter.fetch : originalFetch;
  }
  return report();
}

/** The promise's value, or null if it takes longer than `ms`. */
export async function within<T>(ms: number, work: Promise<T>): Promise<T | null> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<null>((resolve) => {
    timer = setTimeout(() => resolve(null), ms);
  });
  try {
    return await Promise.race([work, late]);
  } finally {
    clearTimeout(timer);
  }
}

export async function captureLog<T>(fn: () => Promise<T>): Promise<{ result: T; lines: LogLine[] }> {
  const chunks: unknown[][] = [];
  const write = process.stdout.write;
  process.stdout.write = ((chunk: unknown) => {
    chunks.push([chunk]);
    return true;
  }) as typeof process.stdout.write;
  try {
    return { result: await fn(), lines: parseLogLines(chunks) };
  } finally {
    process.stdout.write = write;
  }
}
