/** What teacher tests ask of the AI: the best free model or nothing, in requests it accepts. */
import {
  getLLMConfig,
  llmComplete,
  resolveModelChain,
  type LLMFailureInfo,
} from '@/lib/llm-provider';

/**
 * Writing, solving again and marking all go to the main model. Measured with the
 * real ones, the smaller model gets directions in physics wrong. When the main one
 * is at its limit the page waits and asks again, rather than settle for less.
 */
export const bestModel = (): string[] => resolveModelChain('primary').slice(0, 1);

/**
 * Puts a question into Hebrew. It is on the same free plan with a daily limit of its
 * own, which learners don't use, but it may write only 1,000 tokens a minute. Groq
 * calls it a preview and may take it away: then the main model does this too.
 */
const HEBREW_WRITER = 'qwen/qwen3.8-27b';
export const HEBREW_TOKENS = 990;

export async function inHebrew(system: string, content: string): Promise<string | null> {
  const opts = {
    system,
    messages: [{ role: 'user' as const, content }],
    temperature: 0.3,
    timeoutMs: 20_000,
  };
  // On any other provider it is not free.
  if (new URL(getLLMConfig().baseUrl).host === 'api.groq.com') {
    const failureSink: { current: LLMFailureInfo | null } = { current: null };
    const got = await llmComplete({
      ...opts,
      failureSink,
      models: [HEBREW_WRITER],
      maxTokens: HEBREW_TOKENS,
      reasoningEffort: 'none',
    });
    if (got) return got.content;
    if (![400, 404, 410].includes(failureSink.current?.status ?? 0)) return null;
  }
  const got = await llmComplete({
    ...opts,
    models: bestModel(),
    maxTokens: 2500,
    reasoningEffort: 'low',
  });
  return got?.content ?? null;
}

/**
 * The free models take 8,000 tokens a minute, the room kept for the answer included.
 * `roughTokens` was up to 5% low on Hebrew with formulas.
 */
export const REQUEST_TOKENS = 7400;

/** On the high side: Hebrew takes about half a token a letter, the rest a third. */
export const roughTokens = (text: string): number => {
  const hebrew = text.match(/[\u0590-\u05FF]/g)?.length ?? 0;
  return Math.ceil(hebrew * 0.46 + (text.length - hebrew) * 0.33);
};
