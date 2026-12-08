import { describe, expect, it, beforeAll } from 'vitest';
import { generateInternalKeyPair, loadSigningKey, loadVerifyKey, verifyInternalToken } from '@ci/core';
import { AI_UNAVAILABLE, createAiClient, relayChat, type SigningKey } from '../src/aiClient.ts';

const WORKSPACE = '0e856a27-4116-4645-ada4-13b5551f68ac';
const call = { workspaceId: WORKSPACE, requestId: 'req-12345678', message: 'What am I missing?' };

let signingKey: SigningKey;
let verifyKey: Awaited<ReturnType<typeof loadVerifyKey>>;
beforeAll(async () => {
  const pair = generateInternalKeyPair();
  signingKey = await loadSigningKey(pair.privateKey);
  verifyKey = await loadVerifyKey(pair.publicKey);
});

function collect() {
  const parts: string[] = [];
  const decoder = new TextDecoder();
  return { parts, sink: { write: (c: string | Uint8Array) => parts.push(typeof c === 'string' ? c : decoder.decode(c)) } };
}

describe('createAiClient', () => {
  it('sends a signed token for the right workspace and the request id', async () => {
    let seen: { url: string; headers: Record<string, string> } | undefined;
    const client = createAiClient({
      baseUrl: 'http://ai:8090/',
      signingKey,
      fetchImpl: async (url, init) => {
        seen = { url: String(url), headers: init?.headers as Record<string, string> };
        return new Response('{}');
      },
    });
    await client.fit(call);
    expect(seen?.url).toBe('http://ai:8090/internal/fit');
    expect(seen?.headers['x-request-id']).toBe('req-12345678');
    const token = seen?.headers.authorization?.replace('Bearer ', '') ?? '';
    await expect(verifyInternalToken(verifyKey, token)).resolves.toEqual({ workspaceId: WORKSPACE, requestId: 'req-12345678' });
  });
});

describe('relayChat', () => {
  it('passes the event stream through unchanged', async () => {
    const body = 'event: text\ndata: {"delta":"Hi"}\n\nevent: done\ndata: {}\n\n';
    const client = createAiClient({ baseUrl: 'http://ai', signingKey, fetchImpl: async () => new Response(body) });
    const { parts, sink } = collect();
    await expect(relayChat(client, call, sink)).resolves.toBe('relayed');
    expect(parts.join('')).toBe(body);
  });

  it('turns an unreachable ai service into one error event', async () => {
    const client = createAiClient({
      baseUrl: 'http://ai',
      signingKey,
      fetchImpl: async () => {
        throw new TypeError('fetch failed');
      },
    });
    const { parts, sink } = collect();
    await expect(relayChat(client, call, sink)).resolves.toEqual({ failed: 'TypeError' });
    expect(parts.join('')).toBe(`event: error\ndata: ${JSON.stringify({ message: AI_UNAVAILABLE })}\n\n`);
  });

  it('does not leak the ai error body for a rejected or failed call', async () => {
    for (const status of [401, 500, 503]) {
      const client = createAiClient({
        baseUrl: 'http://ai',
        signingKey,
        fetchImpl: async () => new Response('{"error":{"message":"Invalid service token"}}', { status }),
      });
      const { parts, sink } = collect();
      await expect(relayChat(client, call, sink)).resolves.toEqual({ failed: `status_${status}` });
      expect(parts.join('')).not.toContain('service token');
      expect(parts.join('')).toContain(AI_UNAVAILABLE);
    }
  });

  it('writes nothing when the browser already went away', async () => {
    const controller = new AbortController();
    controller.abort();
    const client = createAiClient({
      baseUrl: 'http://ai',
      signingKey,
      fetchImpl: async () => {
        throw new DOMException('aborted', 'AbortError');
      },
    });
    const { parts, sink } = collect();
    await expect(relayChat(client, { ...call, signal: controller.signal }, sink)).resolves.toBe('aborted');
    expect(parts).toEqual([]);
  });
});
