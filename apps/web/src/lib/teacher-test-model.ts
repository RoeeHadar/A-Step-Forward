/** What teacher tests ask of the AI: the best free model or nothing, in requests it accepts. */
import {
  llmComplete,
  resolveModelChain,
  type LLMCompletionOptions,
  type LLMFailureInfo,
} from '@/lib/llm-provider';

/**
 * Writing, solving again and marking all go to the main model. Measured with the
 * real ones, the smaller model gets directions in physics wrong. When the main one
 * is at its limit the page waits and asks again, rather than settle for less.
 */
export const bestModel = (): string[] => resolveModelChain('primary').slice(0, 1);

/**
 * Writes the questions: on Groq's free plan, with its own daily limit that learners
 * don't use. Measured, the main model wrote clumsy Hebrew and situations that cannot
 * be. Groq calls this one a preview and may take it away, and then the main one writes.
 */
const WRITER = 'qwen/qwen3.8-27b';

export async function writeWith(
  opts: Omit<LLMCompletionOptions, 'models' | 'failureSink' | 'reasoningEffort'>,
  effort: { writer: 'low' | 'medium' | 'high'; main: 'low' | 'medium' | 'high' },
) {
  if (bestModel()[0] === 'openai/gpt-oss-120b') {
    const failureSink: { current: LLMFailureInfo | null } = { current: null };
    const models = [WRITER];
    const got = await llmComplete({
      ...opts,
      models,
      failureSink,
      reasoningEffort: effort.writer,
      temperature: 0.6,
    });
    // At its limit the page waits and asks again. Only a model that is gone is replaced.
    if (got || ![400, 404, 410].includes(failureSink.current?.status ?? 0)) return got;
  }
  return llmComplete({ ...opts, models: bestModel(), reasoningEffort: effort.main });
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
