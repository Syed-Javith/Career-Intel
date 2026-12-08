import { signInternalToken } from '@ci/core';

/**
 * The api's only way to reach the ai service. Every call carries a fresh
 * signed token (workspace id + request id, 60 s), so the ai service can trust
 * who is asking and for which workspace.
 */
export type SigningKey = Parameters<typeof signInternalToken>[0];
type Fetch = typeof fetch;

export interface AiCall {
  workspaceId: string;
  requestId: string;
  signal?: AbortSignal;
}

export interface AiClient {
  chat(call: AiCall & { message: string }): Promise<Response>;
  fit(call: AiCall): Promise<Response>;
}

export function createAiClient(options: { baseUrl: string; signingKey: SigningKey; fetchImpl?: Fetch }): AiClient {
  const fetchImpl = options.fetchImpl ?? fetch;
  const base = options.baseUrl.replace(/\/$/, '');

  async function headers(call: AiCall): Promise<Record<string, string>> {
    const token = await signInternalToken(options.signingKey, { workspaceId: call.workspaceId, requestId: call.requestId });
    return { authorization: `Bearer ${token}`, 'x-request-id': call.requestId };
  }

  return {
    async chat(call) {
      return fetchImpl(`${base}/internal/chat`, {
        method: 'POST',
        headers: { ...(await headers(call)), 'content-type': 'application/json', accept: 'text/event-stream' },
        body: JSON.stringify({ message: call.message }),
        signal: call.signal,
      });
    },
    async fit(call) {
      return fetchImpl(`${base}/internal/fit`, { headers: await headers(call), signal: call.signal ?? AbortSignal.timeout(30_000) });
    },
  };
}

export const AI_UNAVAILABLE = 'The assistant is unavailable right now. Please try again in a minute.';

/**
 * Streams the ai service's chat events to the browser unchanged. Any failure to
 * reach it, or a non-200 answer, becomes one SSE error event the UI already
 * understands. Returns a short outcome for the log.
 */
export async function relayChat(
  client: AiClient,
  call: AiCall & { message: string },
  sink: { write: (chunk: string | Uint8Array) => void },
): Promise<'relayed' | 'aborted' | { failed: string }> {
  const fail = (reason: string) => {
    sink.write(`event: error\ndata: ${JSON.stringify({ message: AI_UNAVAILABLE })}\n\n`);
    return { failed: reason };
  };
  let response: Response;
  try {
    response = await client.chat(call);
  } catch (err) {
    if (call.signal?.aborted) return 'aborted';
    return fail(err instanceof Error ? err.name : 'fetch_failed');
  }
  if (!response.ok || !response.body) return fail(`status_${response.status}`);
  try {
    for await (const chunk of response.body) sink.write(chunk);
    return 'relayed';
  } catch (err) {
    if (call.signal?.aborted) return 'aborted';
    return fail(err instanceof Error ? err.name : 'stream_failed');
  }
}
