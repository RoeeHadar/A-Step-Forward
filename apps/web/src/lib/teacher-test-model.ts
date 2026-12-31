/** What teacher tests ask of the AI: the best free model or nothing, in requests it accepts. */
import { resolveModelChain } from '@/lib/llm-provider';

/**
 * Writing, solving again and marking all go to the main model. Measured with the
 * real ones, the smaller model gets directions in physics wrong. When the main one
 * is at its limit the page waits and asks again, rather than settle for less.
 */
export const bestModel = (): string[] => resolveModelChain('primary').slice(0, 1);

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
