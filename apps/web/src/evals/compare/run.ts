/**
 * Our chat against a regular chatbot: the same question, once through the real
 * POST /api/chat with an invented student behind it, once to the same model with
 * a one-line prompt and no knowledge of the student. People judge the pairs
 * blind (see sheet.ts); the code only checks facts it can be sure of.
 */
import { runChatTurn } from '@/test-utils/chat-turn';
import { plain, showsRawFormula } from '@/evals/tutor/grade';
import { meterFetch, type LiveModelLimits } from '@/evals/tutor/live-model';
import { captureLog, within } from '@/evals/tutor/run';
import { getLLMConfig } from '@/lib/llm-provider';
import type { CompareCase } from './cases';
import { setStudent } from './student';

export const PLAIN_PROMPT = 'You are a helpful assistant. Answer in Hebrew.';

export interface Answer {
  reply: string;
  model: string | null;
  problems: string[];
  /** Ours only: the site answered with a fixed text and never asked the model to write. */
  fixedText?: boolean;
  /** Length of the system prompt behind this answer. */
  promptChars: number;
}

export interface ComparePair {
  id: string;
  ours: Answer;
  plain: Answer;
}

export interface CompareReport {
  summary: { status: 'finished' | 'not_finished'; stopped: string | null };
  requests: number;
  runs: ComparePair[];
}

export function check(c: CompareCase, reply: string): string[] {
  if (!reply.trim()) return ['no_model_answer'];
  const text = plain(reply);
  const problems: string[] = [];
  if (c.must && !c.must.every((re) => re.test(text))) problems.push('missing_answer');
  if (c.mustNot?.some((re) => re.test(text))) problems.push('forbidden_content');
  if (showsRawFormula(reply)) problems.push('raw_formula');
  return problems;
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function runComparison(opts: {
  cases: CompareCase[];
  realFetch: typeof fetch;
  limits: LiveModelLimits;
  /** Wait between answers, to stay under a tokens-per-minute limit. */
  pauseMs?: number;
  /** Pairs kept from an earlier unfinished report on the same code. */
  previous?: ComparePair[];
  turnTimeoutMs?: number;
  onPair?: (report: CompareReport) => void;
}): Promise<CompareReport> {
  const { cases, limits, pauseMs = 0, turnTimeoutMs = 180_000 } = opts;
  const { POST } = await import('@/app/api/chat/route');
  const meter = meterFetch(opts.realFetch, limits);
  const runs = [...(opts.previous ?? [])];
  const report = (): CompareReport => ({
    summary: {
      status: cases.every((c) => runs.some((r) => r.id === c.id)) ? 'finished' : 'not_finished',
      stopped: meter.state.stopped,
    },
    requests: meter.state.requests,
    runs: [...runs],
  });

  let promptChars = 0;
  /** Notes the system prompt of the last streamed request: the one that wrote the answer. */
  const noting: typeof fetch = (input, init) => {
    const body = JSON.parse(String(init?.body ?? '{}')) as {
      stream?: boolean;
      messages?: Array<{ content?: unknown }>;
    };
    if (body.stream) promptChars = String(body.messages?.[0]?.content ?? '').length;
    return meter.fetch(input, init);
  };

  let asked = 0;
  const ask = async <T>(work: () => Promise<T>): Promise<T | null> => {
    if (pauseMs && asked++ > 0) await pause(pauseMs);
    const result = await within(turnTimeoutMs, work());
    if (result === null) meter.state.stopped ??= 'a reply took too long';
    // A limit part-way through may have changed the answer; don't keep it.
    return meter.state.stopped ? null : result;
  };

  const originalFetch = globalThis.fetch;
  globalThis.fetch = noting;
  try {
    for (const c of cases) {
      if (runs.some((r) => r.id === c.id)) continue;
      setStudent(c);
      promptChars = 0;
      const ours = await ask(async () => {
        const { result, lines } = await captureLog(() =>
          runChatTurn(POST, { message: c.message, topic: c.topic, agent: c.agent }),
        );
        const line = lines.find((l) => l.message === 'chat: reply outcome');
        return { reply: result, model: typeof line?.model === 'string' ? line.model : null };
      });
      if (!ours) break;
      const other = await ask(() => askPlainly(meter.fetch, limits.models[0]!, c));
      if (!other) break;
      runs.push({
        id: c.id,
        ours: {
          ...ours,
          promptChars,
          ...(promptChars === 0 && { fixedText: true }),
          // Asked but not answered by a model: the reply is only an error text.
          problems: promptChars > 0 && !ours.model ? ['no_model_answer'] : check(c, ours.reply),
        },
        plain: {
          reply: other.reply,
          model: other.model,
          promptChars: PLAIN_PROMPT.length,
          problems: [...check(c, other.reply), ...(other.cutOff ? ['cut_off'] : [])],
        },
      });
      opts.onPair?.(report());
    }
  } finally {
    // A reply we gave up on may still be running: it may only reach a fetch that refuses.
    globalThis.fetch = meter.state.stopped ? meter.fetch : originalFetch;
  }
  return report();
}

/** Room for the model's own reasoning, which it spends from the same budget. */
const PLAIN_MAX_TOKENS = 4096;

/** The model with its own default settings, as a regular chatbot would use it. */
async function askPlainly(
  send: typeof fetch,
  model: string,
  c: CompareCase,
): Promise<{ reply: string; model: string; cutOff: boolean }> {
  const { baseUrl, apiKey } = getLLMConfig();
  const res = await send(`${baseUrl}/chat/completions`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
    body: JSON.stringify({
      model,
      max_completion_tokens: PLAIN_MAX_TOKENS,
      messages: [
        { role: 'system', content: PLAIN_PROMPT },
        ...(c.history ?? []),
        { role: 'user', content: c.message },
      ],
    }),
  });
  if (!res.ok) return { reply: '', model, cutOff: false };
  const body = (await res.json()) as {
    choices?: Array<{ message?: { content?: string | null }; finish_reason?: string }>;
  };
  const choice = body.choices?.[0];
  return {
    reply: choice?.message?.content ?? '',
    model,
    cutOff: choice?.finish_reason === 'length',
  };
}
