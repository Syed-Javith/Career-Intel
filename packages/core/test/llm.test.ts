import { APICallError, LoadAPIKeyError } from 'ai';
import { describe, expect, it } from 'vitest';
import type { Config } from '../src/config.ts';
import { apiKeyConfigured, describeLlmError, estimateCostUsd, missingKeyMessage, modelIds } from '../src/llm.ts';

function apiError(statusCode: number, message: string, isRetryable = false, responseBody?: string): APICallError {
  return new APICallError({
    message,
    url: 'https://api.example/v1',
    requestBodyValues: {},
    statusCode,
    isRetryable,
    responseBody,
  });
}

function config(overrides: Partial<Config>): Config {
  return { LLM_PROVIDER: 'google', ...overrides } as Config;
}

describe('modelIds', () => {
  it('uses the provider defaults', () => {
    expect(modelIds(config({}))).toEqual({ provider: 'google', chat: 'gemini-2.5-flash', extract: 'gemini-3.5-flash-lite' });
    expect(modelIds(config({ LLM_PROVIDER: 'anthropic' })).chat).toMatch(/^claude-/);
  });

  it('lets env overrides win', () => {
    expect(modelIds(config({ CHAT_MODEL: 'gemini-2.5-pro' })).chat).toBe('gemini-2.5-pro');
  });
});

describe('apiKeyConfigured', () => {
  it('checks the key of the selected provider only', () => {
    expect(apiKeyConfigured(config({ ANTHROPIC_API_KEY: 'x' }))).toBe(false);
    expect(apiKeyConfigured(config({ GOOGLE_GENERATIVE_AI_API_KEY: 'x' }))).toBe(true);
  });
});

describe('describeLlmError', () => {
  it('reports a missing key as permanent and names the env var', () => {
    expect(describeLlmError(new LoadAPIKeyError({ message: 'no key' }), 'google')).toEqual({
      permanent: true,
      message: missingKeyMessage('google'),
    });
    expect(missingKeyMessage('google')).toContain('GOOGLE_GENERATIVE_AI_API_KEY');
  });

  it('reports a rejected key as permanent', () => {
    expect(describeLlmError(apiError(401, 'invalid x-api-key'), 'anthropic')).toMatchObject({ permanent: true });
    expect(
      describeLlmError(apiError(400, 'API key not valid. Please pass a valid API key.', false, '{"reason":"API_KEY_INVALID"}'), 'google'),
    ).toMatchObject({ permanent: true, message: expect.stringContaining('GOOGLE_GENERATIVE_AI_API_KEY') });
  });

  it('reports an empty balance as permanent, with a clear message', () => {
    const result = describeLlmError(apiError(400, 'Your credit balance is too low to access the Anthropic API.'), 'anthropic');
    expect(result).toEqual({ permanent: true, message: expect.stringMatching(/no credits/) });
  });

  it('reports an unknown model as permanent', () => {
    expect(describeLlmError(apiError(404, 'models/gemini-9 is not found'), 'google')).toMatchObject({ permanent: true });
  });

  it('lets rate limits and overloads retry', () => {
    expect(describeLlmError(apiError(429, 'quota exceeded', true), 'google')).toMatchObject({ permanent: false });
    expect(describeLlmError(apiError(529, 'overloaded', true), 'anthropic')).toMatchObject({ permanent: false });
  });

  it('finds the provider error when it is wrapped', () => {
    expect(describeLlmError(new Error('wrapped', { cause: apiError(401, 'bad key') }), 'google')).toMatchObject({
      permanent: true,
    });
  });

  it('recognises a provider overload raised mid-stream, without a status code', () => {
    const err = Object.assign(new Error('This model is currently experiencing high demand. Please try again later.'), {
      name: 'AI_StreamProviderError',
    });
    expect(describeLlmError(err, 'google')).toEqual({ permanent: false, message: expect.stringMatching(/busy/) });
  });

  it('returns null for errors it does not recognise', () => {
    expect(describeLlmError(new Error('db down'), 'google')).toBeNull();
  });
});

describe('estimateCostUsd', () => {
  it('prices known Claude tiers', () => {
    expect(estimateCostUsd('claude-sonnet-5-5', 1_000_000, 0)).toBe(3);
    expect(estimateCostUsd('claude-haiku-5-5', 0, 1_000_000)).toBe(5);
  });

  it('reports unknown prices as null rather than guessing', () => {
    expect(estimateCostUsd('gemini-2.5-flash', 1000, 1000)).toBeNull();
  });
});
