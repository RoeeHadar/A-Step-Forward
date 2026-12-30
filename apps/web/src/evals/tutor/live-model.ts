/**
 * Spending guard for the live tutor eval: refuses to start without a key, a host
 * that a person confirmed as free, and a request limit; then stops at the first
 * sign of a limit instead of retrying or moving to another model.
 */
import { getLLMConfig, resetLLMConfigCache, resolveChatModelChain } from '@/lib/llm-provider';

export interface LiveModelLimits {
  host: string;
  /** The only models that may be asked. */
  models: string[];
  maxRequests: number;
}

type Env = Record<string, string | undefined>;

/** `chain` is the tutor's own model order; tests pass a fake one. */
export function requireLiveModel(env: Env, chain = liveChain()): LiveModelLimits {
  if (!env.LLM_API_KEY?.trim() && !env.GROQ_API_KEY?.trim()) {
    throw new Error('No model key: set LLM_API_KEY or GROQ_API_KEY. The eval did not run.');
  }
  const host = env.TUTOR_EVAL_FREE_HOST?.trim();
  if (!host) {
    throw new Error(
      'TUTOR_EVAL_FREE_HOST is not set. Set it to the host the live tutor uses, once someone has confirmed that its key is on a free tier.',
    );
  }
  const actual = new URL(env.LLM_BASE_URL?.trim() || defaultBaseUrl()).host;
  if (actual !== host) {
    throw new Error(`The tutor is set to call ${actual}, but only ${host} is confirmed as free.`);
  }
  const models = (env.TUTOR_EVAL_FREE_MODELS ?? '')
    .split(',')
    .map((m) => m.trim())
    .filter(Boolean);
  if (models.length === 0) {
    throw new Error('TUTOR_EVAL_FREE_MODELS is not set. List the models confirmed as free.');
  }
  // Skipping the model learners normally get would grade a stand-in.
  const first = chain[0]!;
  if (!models.includes(first)) {
    throw new Error(`The tutor asks ${first} first, but TUTOR_EVAL_FREE_MODELS does not list it.`);
  }
  const maxRequests = Number(env.TUTOR_EVAL_MAX_REQUESTS);
  if (!Number.isInteger(maxRequests) || maxRequests < 1) {
    throw new Error('TUTOR_EVAL_MAX_REQUESTS must be a whole number above 0.');
  }
  return { host, models, maxRequests };
}

function liveChain(): string[] {
  resetLLMConfigCache();
  return resolveChatModelChain();
}

function defaultBaseUrl(): string {
  resetLLMConfigCache();
  return getLLMConfig().baseUrl;
}

export interface MeterState {
  requests: number;
  /** Why the run stopped early, or null. */
  stopped: string | null;
}

/** Out of credit, over tokens per minute, over a rate limit. */
const LIMIT_STATUS = new Set([402, 413, 429]);
const LIMIT_TEXT = /rate.?limit|quota|billing|insufficient.{0,20}(?:credit|balance|funds)/i;

function requestedModel(init?: RequestInit): string {
  try {
    return String((JSON.parse(String(init?.body)) as { model?: unknown }).model);
  } catch {
    return '';
  }
}

export function meterFetch(realFetch: typeof fetch, limits: LiveModelLimits) {
  const state: MeterState = { requests: 0, stopped: null };
  const metered: typeof fetch = async (input, init) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.host !== limits.host) return new Response('blocked by the eval', { status: 403 });
    // 403, not 429: the chat code retries a 429 and nothing may be retried here.
    if (state.stopped) return new Response(state.stopped, { status: 403 });
    if (!limits.models.includes(requestedModel(init))) {
      return new Response('model not on the free list', { status: 403 });
    }
    if (state.requests >= limits.maxRequests) {
      state.stopped = `reached this run's limit of ${limits.maxRequests} requests`;
      return new Response(state.stopped, { status: 403 });
    }
    state.requests += 1;
    const res = await realFetch(input, init);
    if (!res.ok) {
      const body = await res.clone().text();
      if (res.status === 401 || res.status === 403) {
        state.stopped = `the provider rejected the key (HTTP ${res.status})`;
      } else if (LIMIT_STATUS.has(res.status) || LIMIT_TEXT.test(body)) {
        state.stopped = `the provider reported a limit (HTTP ${res.status})`;
      }
    }
    return res;
  };
  return { fetch: metered, state };
}
