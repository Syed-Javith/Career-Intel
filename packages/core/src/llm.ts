import { createAnthropic } from '@ai-sdk/anthropic';
import { createGoogleGenerativeAI } from '@ai-sdk/google';
import { APICallError, LoadAPIKeyError, type LanguageModel } from 'ai';
import type { Config } from './config.ts';

/**
 * The only place that knows which LLM provider is in use. Everything else
 * receives a LanguageModel from the AI SDK, so switching provider is a config
 * change (LLM_PROVIDER), not a code change.
 *
 * The API key is checked when a model is called, not at startup, so the app
 * still runs without one and the UI can say exactly what is missing.
 */
export const MODEL_DEFAULTS = {
  google: { chat: 'gemini-2.5-flash', extract: 'gemini-3.5-flash-lite' },
  anthropic: { chat: 'claude-sonnet-5-5', extract: 'claude-haiku-5-5' },
} as const;

const KEY_VAR = { google: 'GOOGLE_GENERATIVE_AI_API_KEY', anthropic: 'ANTHROPIC_API_KEY' } as const;

export interface ModelIds {
  provider: Config['LLM_PROVIDER'];
  chat: string;
  extract: string;
}

export function modelIds(config: Config): ModelIds {
  const defaults = MODEL_DEFAULTS[config.LLM_PROVIDER];
  return {
    provider: config.LLM_PROVIDER,
    chat: config.CHAT_MODEL ?? defaults.chat,
    extract: config.EXTRACT_MODEL ?? defaults.extract,
  };
}

export function apiKeyConfigured(config: Config): boolean {
  return Boolean(config.LLM_PROVIDER === 'google' ? config.GOOGLE_GENERATIVE_AI_API_KEY : config.ANTHROPIC_API_KEY);
}

export function createModels(config: Config): { chat: LanguageModel; extract: LanguageModel; ids: ModelIds } {
  const ids = modelIds(config);
  if (config.LLM_PROVIDER === 'google') {
    const google = createGoogleGenerativeAI({ apiKey: config.GOOGLE_GENERATIVE_AI_API_KEY });
    return { chat: google(ids.chat), extract: google(ids.extract), ids };
  }
  const anthropic = createAnthropic({ apiKey: config.ANTHROPIC_API_KEY });
  return { chat: anthropic(ids.chat), extract: anthropic(ids.extract), ids };
}

export function missingKeyMessage(provider: Config['LLM_PROVIDER']): string {
  return `The server has no ${KEY_VAR[provider]}. Add it to .env and restart the ai service.`;
}

export function isMissingApiKey(err: unknown): boolean {
  if (LoadAPIKeyError.isInstance(err)) return true;
  return err instanceof Error && 'cause' in err && LoadAPIKeyError.isInstance(err.cause);
}

/**
 * Turns a model-provider failure into something a user can act on, and says
 * whether retrying can help. A bad key or an empty balance fails the same way
 * every time, so those are not retried; rate limits are.
 */
export function describeLlmError(
  err: unknown,
  provider: Config['LLM_PROVIDER'],
): { permanent: boolean; message: string } | null {
  if (isMissingApiKey(err)) return { permanent: true, message: missingKeyMessage(provider) };
  const apiError = APICallError.isInstance(err)
    ? err
    : err instanceof Error && APICallError.isInstance(err.cause)
      ? err.cause
      : null;
  if (!apiError) {
    // Errors raised mid-stream (e.g. Gemini's "high demand" 503) arrive as a
    // StreamProviderError without a status code: recognise them by their text.
    const message = err instanceof Error ? `${err.name} ${err.message}` : '';
    if (/high demand|overloaded|unavailable|try again later/i.test(message)) {
      return { permanent: false, message: 'The AI provider is busy. Please try again in a minute.' };
    }
    return null;
  }
  const text = `${apiError.message} ${apiError.responseBody ?? ''}`;
  if (
    apiError.statusCode === 401 ||
    apiError.statusCode === 403 ||
    /API_KEY_INVALID|api key not valid|invalid x-api-key/i.test(text)
  ) {
    return { permanent: true, message: `The AI provider rejected the API key. Check ${KEY_VAR[provider]} in .env.` };
  }
  if (/credit balance/i.test(text)) {
    return { permanent: true, message: 'The AI account has no credits left. Add credits, then try again.' };
  }
  if (apiError.statusCode === 404 && /model/i.test(text)) {
    return { permanent: true, message: 'The configured model is not available for this API key. Check CHAT_MODEL / EXTRACT_MODEL.' };
  }
  if (apiError.statusCode === 429) {
    return { permanent: false, message: 'The AI provider rate limit or free-tier quota was reached. Wait a minute and try again.' };
  }
  if (apiError.isRetryable) {
    return { permanent: false, message: 'The AI provider is busy. Please try again in a minute.' };
  }
  return null;
}

/**
 * Rough cost per turn for the logs and the trace panel, in USD per million
 * tokens. Only models with a known list price are priced; for the rest (and
 * for Gemini's free tier) the cost is reported as unknown rather than guessed.
 */
const PRICES: { match: RegExp; input: number; output: number }[] = [
  { match: /claude-.*sonnet/, input: 3, output: 15 },
  { match: /claude-.*haiku/, input: 1, output: 5 },
  { match: /claude-.*opus/, input: 5, output: 25 },
];

export function estimateCostUsd(model: string, inputTokens = 0, outputTokens = 0): number | null {
  const price = PRICES.find((p) => p.match.test(model));
  if (!price) return null;
  return Number(((inputTokens * price.input + outputTokens * price.output) / 1_000_000).toFixed(5));
}
