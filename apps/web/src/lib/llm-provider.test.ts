import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  getLLMConfig,
  getChatProviders,
  isReasoningModel,
  isToolCapableModel,
  llmComplete,
  llmCompleteWithTools,
  llmConfigured,
  llmStream,
  resetLLMConfigCache,
  resolveModelChain,
  resolveChatModelChain,
  resolveClassifierModelChain,
  resolveProviderForModel,
  resolveOutputBody,
  resolveSamplingBody,
  resolveToolModelChain,
  toolCallingAvailable,
} from './llm-provider';

describe('llm-provider config', () => {
  const env = process.env;

  afterEach(() => {
    process.env = { ...env };
    resetLLMConfigCache();
  });

  it('defaults to Groq when GROQ_API_KEY is set', () => {
    process.env.GROQ_API_KEY = 'test-key';
    delete process.env.LLM_API_KEY;
    delete process.env.LLM_BASE_URL;
    delete process.env.LLM_PRIMARY_MODEL;
    delete process.env.LLM_FALLBACK_MODELS;
    delete process.env.CHAT_MODEL_POLICY;
    resetLLMConfigCache();
    const cfg = getLLMConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.baseUrl).toContain('groq.com');
    expect(cfg.primaryModels[0]).toBe('openai/gpt-oss-120b');
    expect(llmConfigured()).toBe(true);
  });

  it('supports Ollama without API key', () => {
    delete process.env.GROQ_API_KEY;
    delete process.env.LLM_API_KEY;
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1';
    resetLLMConfigCache();
    const cfg = getLLMConfig();
    expect(cfg.configured).toBe(true);
    expect(cfg.providerLabel).toBe('ollama');
    expect(cfg.apiKey).toBe('ollama');
  });

  it('respects LLM_PRIMARY_MODEL and LLM_CHEAP_MODEL lists', () => {
    process.env.LLM_API_KEY = 'k';
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1';
    process.env.LLM_PRIMARY_MODEL = 'qwen2.5:32b,llama3.3:70b';
    process.env.LLM_CHEAP_MODEL = 'llama3.1:8b';
    resetLLMConfigCache();
    expect(resolveModelChain('primary')[0]).toBe('qwen2.5:32b');
    expect(resolveModelChain('cheap')[0]).toBe('llama3.1:8b');
  });

  it('prefers LLM_API_KEY over GROQ_API_KEY', () => {
    process.env.GROQ_API_KEY = 'groq-old';
    process.env.LLM_API_KEY = 'unified-key';
    process.env.LLM_BASE_URL = 'https://api.together.xyz/v1';
    resetLLMConfigCache();
    const cfg = getLLMConfig();
    expect(cfg.apiKey).toBe('unified-key');
    expect(cfg.baseUrl).toBe('https://api.together.xyz/v1');
  });

  it('resolveChatModelChain is quality-first by default', () => {
    process.env.LLM_API_KEY = 'k';
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1';
    process.env.LLM_CHEAP_MODEL = 'llama3.1:8b';
    process.env.LLM_PRIMARY_MODEL = 'qwen2.5:32b,llama3.3:70b';
    delete process.env.CHAT_MODEL_POLICY;
    resetLLMConfigCache();
    const chain = resolveChatModelChain();
    expect(chain[0]).toBe('qwen2.5:32b');
    expect(chain.length).toBeGreaterThan(1);
  });

  it('CHAT_MODEL_POLICY=cheap restores single cheap model', () => {
    process.env.LLM_API_KEY = 'k';
    process.env.LLM_BASE_URL = 'http://localhost:11434/v1';
    process.env.LLM_CHEAP_MODEL = 'llama3.1:8b';
    process.env.LLM_PRIMARY_MODEL = 'qwen2.5:32b';
    process.env.CHAT_MODEL_POLICY = 'cheap';
    resetLLMConfigCache();
    expect(resolveChatModelChain()).toEqual(['llama3.1:8b']);
  });
});

describe('llm-provider multi-provider (NVIDIA fallback)', () => {
  const env = process.env;

  afterEach(() => {
    process.env = { ...env };
    resetLLMConfigCache();
  });

  function baseGroqEnv() {
    process.env.LLM_API_KEY = 'groq-key';
    process.env.LLM_BASE_URL = 'https://api.groq.com/openai/v1';
    process.env.LLM_PRIMARY_MODEL = 'openai/gpt-oss-120b';
    process.env.LLM_CHEAP_MODEL = 'openai/gpt-oss-20b';
    delete process.env.LLM_FALLBACK_MODELS;
    delete process.env.CHAT_MODEL_POLICY;
  }

  it('only primary provider when NVIDIA env is absent', () => {
    baseGroqEnv();
    delete process.env.NVIDIA_API_KEY;
    delete process.env.NVIDIA_FALLBACK_MODELS;
    resetLLMConfigCache();
    const providers = getChatProviders();
    expect(providers).toHaveLength(1);
    expect(providers[0]!.label).toBe('groq');
  });

  it('appends NVIDIA provider + models when configured', () => {
    baseGroqEnv();
    process.env.NVIDIA_API_KEY = 'nvapi-xxx';
    process.env.NVIDIA_BASE_URL = 'https://integrate.api.nvidia.com/v1';
    process.env.NVIDIA_FALLBACK_MODELS =
      'meta/llama-3.3-70b-instruct,qwen/qwen2.5-72b-instruct';
    resetLLMConfigCache();

    const providers = getChatProviders();
    expect(providers).toHaveLength(2);
    expect(providers[1]!.label).toBe('nvidia');

    const chain = resolveChatModelChain();
    expect(chain).toContain('openai/gpt-oss-120b');
    expect(chain).toContain('meta/llama-3.3-70b-instruct');
    expect(chain).toContain('qwen/qwen2.5-72b-instruct');
    // Primary model comes before the NVIDIA fallback.
    expect(chain.indexOf('openai/gpt-oss-120b')).toBeLessThan(
      chain.indexOf('meta/llama-3.3-70b-instruct'),
    );
  });

  it('routes each model to the provider that lists it', () => {
    baseGroqEnv();
    process.env.NVIDIA_API_KEY = 'nvapi-xxx';
    process.env.NVIDIA_FALLBACK_MODELS = 'meta/llama-3.3-70b-instruct';
    resetLLMConfigCache();

    expect(resolveProviderForModel('openai/gpt-oss-120b').label).toBe('groq');
    expect(resolveProviderForModel('meta/llama-3.3-70b-instruct').label).toBe('nvidia');
    // Unknown model falls back to the primary provider.
    expect(resolveProviderForModel('some-unknown-model').label).toBe('groq');
  });

  it('ignores NVIDIA when key present but no models listed', () => {
    baseGroqEnv();
    process.env.NVIDIA_API_KEY = 'nvapi-xxx';
    delete process.env.NVIDIA_FALLBACK_MODELS;
    resetLLMConfigCache();
    expect(getChatProviders()).toHaveLength(1);
  });
});

describe('isReasoningModel', () => {
  it('flags reasoning families', () => {
    expect(isReasoningModel('deepseek-r1')).toBe(true);
    expect(isReasoningModel('deepseek-ai/deepseek-r1')).toBe(true);
    expect(isReasoningModel('qwen/qwq-32b')).toBe(true);
    expect(isReasoningModel('qwen3-32b-thinking')).toBe(true);
  });

  it('does not flag standard instruct models', () => {
    expect(isReasoningModel('meta/llama-3.3-70b-instruct')).toBe(false);
    expect(isReasoningModel('qwen/qwen2.5-72b-instruct')).toBe(false);
    expect(isReasoningModel('llama-3.3-70b-versatile')).toBe(false);
  });
});

describe('tool-calling model selection', () => {
  const env = process.env;
  afterEach(() => {
    process.env = { ...env };
    resetLLMConfigCache();
  });

  it('flags tool-capable model families', () => {
    expect(isToolCapableModel('llama-3.3-70b-versatile')).toBe(true);
    expect(isToolCapableModel('openai/gpt-oss-120b')).toBe(true);
    expect(isToolCapableModel('qwen/qwen3.6-27b')).toBe(true);
  });

  it('excludes the flaky 8B instant and unknown NVIDIA models', () => {
    expect(isToolCapableModel('llama-3.1-8b-instant')).toBe(false);
    expect(isToolCapableModel('meta/llama-3.3-70b-instruct')).toBe(true);
    expect(isToolCapableModel('some-random-model')).toBe(false);
  });

  it('resolveToolModelChain keeps only tool-capable models', () => {
    process.env.LLM_API_KEY = 'k';
    process.env.LLM_BASE_URL = 'https://example.test/v1';
    process.env.LLM_PRIMARY_MODEL = 'openai/gpt-oss-120b';
    process.env.LLM_FALLBACK_MODELS = 'some-random-model';
    process.env.LLM_CHEAP_MODEL = 'some-random-model';
    delete process.env.CHAT_MODEL_POLICY;
    resetLLMConfigCache();
    expect(resolveToolModelChain()).toEqual(['openai/gpt-oss-120b']);
    expect(toolCallingAvailable()).toBe(true);
  });

  it('toolCallingAvailable is false when only cheap models exist', () => {
    process.env.LLM_API_KEY = 'k';
    process.env.LLM_BASE_URL = 'https://example.test/v1';
    process.env.LLM_CHEAP_MODEL = 'some-random-model';
    process.env.CHAT_MODEL_POLICY = 'cheap';
    resetLLMConfigCache();
    expect(toolCallingAvailable()).toBe(false);
  });
});

describe('resolveSamplingBody', () => {
  it('passes through per-agent temperature and top_p for standard models', () => {
    expect(
      resolveSamplingBody('meta/llama-3.3-70b-instruct', {
        messages: [],
        temperature: 0.2,
        topP: 0.9,
      }),
    ).toEqual({ temperature: 0.2, top_p: 0.9 });
  });

  it('omits top_p when undefined', () => {
    const body = resolveSamplingBody('llama-3.3-70b-versatile', {
      messages: [],
      temperature: 0.3,
    });
    expect(body).toEqual({ temperature: 0.3 });
    expect('top_p' in body).toBe(false);
  });

  it('defaults temperature to 0.4 when unset', () => {
    expect(resolveSamplingBody('llama-3.3-70b-versatile', { messages: [] })).toEqual({
      temperature: 0.4,
    });
  });

  it('clamps reasoning models regardless of requested sampling', () => {
    expect(
      resolveSamplingBody('deepseek-r1', {
        messages: [],
        temperature: 0.1,
        topP: 0.5,
      }),
    ).toEqual({ temperature: 0.6, top_p: 0.95 });
  });
});

const MODEL_ENV = [
  'LLM_API_KEY',
  'LLM_BASE_URL',
  'LLM_PRIMARY_MODEL',
  'LLM_FALLBACK_MODELS',
  'LLM_CHEAP_MODEL',
  'CHAT_MODEL_POLICY',
  'GROQ_API_KEY',
  'GROQ_BASE_URL',
  'NVIDIA_API_KEY',
  'NVIDIA_FALLBACK_MODELS',
];
const FREE_CHAIN = ['openai/gpt-oss-120b', 'openai/gpt-oss-20b'];

describe('models Groq still serves on the free plan', () => {
  const env = process.env;
  beforeEach(() => {
    process.env = { ...env };
    for (const key of MODEL_ENV) delete process.env[key];
    process.env.GROQ_API_KEY = 'k';
    resetLLMConfigCache();
  });
  afterEach(() => {
    process.env = { ...env };
    resetLLMConfigCache();
  });

  it('asks only gpt-oss on every route when nothing is configured', () => {
    expect(resolveChatModelChain()).toEqual(FREE_CHAIN);
    expect(resolveToolModelChain()).toEqual(FREE_CHAIN);
    expect(resolveClassifierModelChain()).toEqual([...FREE_CHAIN].reverse());
    expect(resolveModelChain('primary')).toEqual(FREE_CHAIN);
    expect(resolveModelChain('all')).toEqual(FREE_CHAIN);
  });

  it.each([
    ['llama-3.3-70b-versatile', 'openai/gpt-oss-120b,qwen/qwen3.6-27b,llama-3.1-8b-instant', 'llama-3.1-8b-instant'],
    ['llama-3.3-70b-versatile', 'gemma2-9b-it', 'gemma2-9b-it'],
    ['qwen/qwen3-32b', 'meta-llama/llama-4-scout-17b-16e-instruct', 'llama-3.1-8b-instant'],
  ])('skips shut-down models left in the settings: %s | %s | %s', (primary, fallbacks, cheap) => {
    process.env.LLM_PRIMARY_MODEL = primary;
    process.env.LLM_FALLBACK_MODELS = fallbacks;
    process.env.LLM_CHEAP_MODEL = cheap;
    expect(resolveChatModelChain()).toEqual(FREE_CHAIN);
    expect(resolveToolModelChain()).toEqual(FREE_CHAIN);
    expect(resolveClassifierModelChain()).toEqual([...FREE_CHAIN].reverse());
  });

  it('keeps a free model chosen in the settings', () => {
    process.env.LLM_PRIMARY_MODEL = 'openai/gpt-oss-20b';
    expect(resolveChatModelChain()).toEqual(['openai/gpt-oss-20b']);
  });

  it('replaces a retired cheap model under CHAT_MODEL_POLICY=cheap', () => {
    process.env.LLM_CHEAP_MODEL = 'llama-3.1-8b-instant';
    process.env.CHAT_MODEL_POLICY = 'cheap';
    expect(resolveChatModelChain()).toEqual(['openai/gpt-oss-20b']);
  });

  it('leaves the same names alone on another host', () => {
    process.env.LLM_BASE_URL = 'https://example.test/v1';
    process.env.LLM_PRIMARY_MODEL = 'llama-3.3-70b-versatile';
    expect(resolveChatModelChain()[0]).toBe('llama-3.3-70b-versatile');
  });
});

describe('room for hidden reasoning', () => {
  const env = process.env;
  const sent: Array<Record<string, unknown>> = [];
  beforeEach(() => {
    process.env = { ...env };
    for (const key of MODEL_ENV) delete process.env[key];
    process.env.GROQ_API_KEY = 'k';
    resetLLMConfigCache();
    sent.length = 0;
    vi.stubGlobal('fetch', async (_url: string, init: RequestInit) => {
      const body = JSON.parse(String(init.body)) as Record<string, unknown>;
      sent.push(body);
      if (body.stream) {
        return new Response('data: {"choices":[{"delta":{"content":"ok"}}]}\n\ndata: [DONE]\n\n');
      }
      return Response.json({ choices: [{ message: { content: 'ok' } }] });
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    process.env = { ...env };
    resetLLMConfigCache();
  });

  it('adds room and low effort for gpt-oss, and changes nothing for other models', () => {
    expect(resolveOutputBody('openai/gpt-oss-20b', 64)).toEqual({
      max_tokens: 832,
      reasoning_effort: 'low',
    });
    expect(resolveOutputBody('qwen2.5:32b', 64)).toEqual({ max_tokens: 64 });
    expect(resolveOutputBody('qwen/qwen3.8-27b', 4000, 'medium')).toEqual({
      max_tokens: 4000,
      reasoning_effort: 'medium',
      reasoning_format: 'hidden',
    });
  });

  it('does not grow budgets that are already large', () => {
    expect(resolveOutputBody('openai/gpt-oss-120b', 6000).max_tokens).toBe(6000);
  });

  it('is sent by the plain, streaming and tool calls', async () => {
    const messages = [{ role: 'user' as const, content: 'hi' }];
    await llmComplete({ messages, maxTokens: 768 });
    for await (const _ of llmStream({ messages, maxTokens: 768 })) void _;
    await llmCompleteWithTools({ messages, tools: [], maxTokens: 768 });
    expect(sent).toHaveLength(3);
    for (const body of sent) {
      expect(body).toMatchObject({
        model: 'openai/gpt-oss-120b',
        max_tokens: 1536,
        reasoning_effort: 'low',
      });
    }
  });
});
