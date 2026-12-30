import { describe, expect, it, vi } from 'vitest';
import { meterFetch, requireLiveModel } from './live-model';

const ENV = {
  LLM_API_KEY: 'k',
  LLM_BASE_URL: 'https://llm.test/v1',
  TUTOR_EVAL_FREE_HOST: 'llm.test',
  TUTOR_EVAL_FREE_MODELS: 'm1, m2',
  TUTOR_EVAL_MAX_REQUESTS: '5',
};
const LIMITS = { host: 'llm.test', models: ['m1', 'm2'], maxRequests: 5 };

describe('requireLiveModel', () => {
  it('returns the host and request cap when all is set', () => {
    expect(requireLiveModel(ENV, ['m1'])).toEqual(LIMITS);
  });

  it('throws when the key is missing, rather than skipping', () => {
    expect(() => requireLiveModel({ ...ENV, LLM_API_KEY: '' }, ['m1'])).toThrow(/LLM_API_KEY/);
  });

  it('throws when nobody confirmed the host as free', () => {
    expect(() => requireLiveModel({ ...ENV, TUTOR_EVAL_FREE_HOST: undefined }, ['m1'])).toThrow(
      /TUTOR_EVAL_FREE_HOST/,
    );
  });

  it('throws when nobody confirmed the models as free', () => {
    expect(() => requireLiveModel({ ...ENV, TUTOR_EVAL_FREE_MODELS: ' ' }, ['m1'])).toThrow(
      /TUTOR_EVAL_FREE_MODELS/,
    );
  });

  it("throws when the tutor's first model is not on the free list", () => {
    expect(() => requireLiveModel(ENV, ['big', 'm1'])).toThrow(/big/);
  });

  it('throws when the tutor is set to another host than the confirmed one', () => {
    expect(() => requireLiveModel({ ...ENV, LLM_BASE_URL: 'https://paid.test/v1' }, ['m1'])).toThrow(
      /paid\.test/,
    );
  });

  it.each(['', '0', 'many'])('throws on request limit %j', (v) => {
    expect(() => requireLiveModel({ ...ENV, TUTOR_EVAL_MAX_REQUESTS: v }, ['m1'])).toThrow(
      /TUTOR_EVAL_MAX_REQUESTS/,
    );
  });
});

describe('meterFetch', () => {
  const call = (f: typeof fetch, url = 'https://llm.test/v1/chat/completions') =>
    f(url, { method: 'POST', body: JSON.stringify({ model: 'm1' }) });

  it('passes requests through and counts them', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const meter = meterFetch(real, LIMITS);
    expect(await (await call(meter.fetch)).text()).toBe('ok');
    expect(meter.state).toMatchObject({ requests: 1, stopped: null });
  });

  it('stops at the request limit without sending more', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const meter = meterFetch(real, { ...LIMITS, maxRequests: 1 });
    await call(meter.fetch);
    expect((await call(meter.fetch)).status).toBe(403);
    expect(real).toHaveBeenCalledTimes(1);
    expect(meter.state.stopped).toMatch(/limit of 1/);
  });

  it('stops for good after the provider reports a rate limit', async () => {
    const real = vi.fn(async () => new Response('slow down', { status: 429 }));
    const meter = meterFetch(real, LIMITS);
    await call(meter.fetch);
    await call(meter.fetch);
    expect(real).toHaveBeenCalledTimes(1);
    expect(meter.state.stopped).toMatch(/HTTP 429/);
  });

  it.each([
    [402, 'credit used up'],
    [413, 'Request too large, tokens per minute'],
    [400, '{"error":{"message":"You exceeded your current quota"}}'],
    [503, 'rate_limit_exceeded'],
  ])('stops on a limit reported as %i', async (status, body) => {
    const real = vi.fn(async () => new Response(body, { status }));
    const meter = meterFetch(real, LIMITS);
    const res = await call(meter.fetch);
    expect(await res.text()).toBe(body);
    expect(meter.state.stopped).not.toBeNull();
  });

  it.each([401, 403])('stops when the provider rejects the key (%i)', async (status) => {
    const real = vi.fn(async () => new Response('no', { status }));
    const meter = meterFetch(real, LIMITS);
    await call(meter.fetch);
    await call(meter.fetch);
    expect(real).toHaveBeenCalledTimes(1);
    expect(meter.state.stopped).toMatch(/rejected the key/);
  });

  it('carries on after an ordinary server error', async () => {
    const meter = meterFetch(async () => new Response('oops', { status: 500 }), LIMITS);
    await call(meter.fetch);
    expect(meter.state.stopped).toBeNull();
  });

  it('never asks a model outside the confirmed list', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const meter = meterFetch(real, { ...LIMITS, models: ['m2'] });
    expect((await call(meter.fetch)).status).toBe(403);
    expect(real).not.toHaveBeenCalled();
    expect(meter.state.requests).toBe(0);
  });

  it('never sends to any other host', async () => {
    const real = vi.fn(async () => new Response('ok'));
    const meter = meterFetch(real, LIMITS);
    expect((await call(meter.fetch, 'https://paid.test/v1/chat/completions')).status).toBe(403);
    expect(real).not.toHaveBeenCalled();
  });
});
