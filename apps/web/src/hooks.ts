import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { api, ApiError, createWorkspace, forgetWorkspace, storedWorkspace, type Api } from './api.ts';
import type { ChatMessage, DocumentSummary, JobFit } from './types.ts';

type Load<T> = { status: 'loading' } | { status: 'error'; message: string } | { status: 'ready'; data: T };

/** Finds or creates the anonymous workspace, and recovers if the server no longer knows it. */
export function useWorkspace() {
  const [workspaceId, setWorkspaceId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const start = useCallback(async (forceNew: boolean) => {
    try {
      setError(null);
      let id = forceNew ? null : storedWorkspace();
      if (id) {
        try {
          await api(id).documents();
        } catch (err) {
          if (err instanceof ApiError && err.status === 401) id = null;
          else throw err;
        }
      }
      setWorkspaceId(id ?? (await createWorkspace()));
    } catch {
      setError('Could not reach the server. Is the API running?');
    }
  }, []);

  useEffect(() => {
    void start(false);
  }, [start]);

  const client = useMemo(() => (workspaceId ? api(workspaceId) : null), [workspaceId]);

  const reset = useCallback(async () => {
    if (client) await client.resetWorkspace().catch(() => undefined);
    forgetWorkspace();
    setWorkspaceId(null);
    await start(true);
  }, [client, start]);

  return { workspaceId, client, error, reset, retry: () => void start(false) };
}

/** Documents, polled while any of them is still being processed by the ai service. */
export function useDocuments(client: Api) {
  const [state, setState] = useState<Load<DocumentSummary[]>>({ status: 'loading' });

  const refresh = useCallback(async () => {
    try {
      setState({ status: 'ready', data: await client.documents() });
    } catch (err) {
      setState({ status: 'error', message: err instanceof Error ? err.message : 'Could not load documents' });
    }
  }, [client]);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const busy = state.status === 'ready' && state.data.some((d) => d.status === 'queued' || d.status === 'processing');
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void refresh(), 1500);
    return () => clearInterval(timer);
  }, [busy, refresh]);

  return { state, refresh };
}

/** Fit results; recomputed whenever the set of processed documents changes. */
export function useFit(client: Api, readyKey: string) {
  const [state, setState] = useState<Load<{ fits: JobFit[]; resumeReady: boolean }>>({ status: 'loading' });

  useEffect(() => {
    let cancelled = false;
    setState((s) => (s.status === 'ready' ? s : { status: 'loading' }));
    client
      .fit()
      .then((data) => !cancelled && setState({ status: 'ready', data }))
      .catch((err: unknown) => {
        if (!cancelled) setState({ status: 'error', message: err instanceof Error ? err.message : 'Could not load fit' });
      });
    return () => {
      cancelled = true;
    };
  }, [client, readyKey]);

  return state;
}

/** Chat history plus one streaming turn at a time. */
export function useChat(client: Api) {
  const [messages, setMessages] = useState<ChatMessage[]>([]);
  const [loaded, setLoaded] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
  const busy = messages.some((m) => m.pending);

  useEffect(() => {
    client
      .messages()
      .then(setMessages)
      .catch(() => setMessages([]))
      .finally(() => setLoaded(true));
    return () => abortRef.current?.abort();
  }, [client]);

  const send = useCallback(
    async (text: string) => {
      const question = text.trim();
      if (!question || busy) return;
      const draftId = `draft-${Date.now()}`;
      setMessages((m) => [
        ...m,
        { id: `user-${Date.now()}`, role: 'user', content: question },
        { id: draftId, role: 'assistant', content: '', pending: true, activity: 'Thinking' },
      ]);
      const update = (fn: (m: ChatMessage) => ChatMessage) =>
        setMessages((all) => all.map((m) => (m.id === draftId ? fn(m) : m)));

      const controller = new AbortController();
      abortRef.current = controller;
      try {
        await client.chat(
          question,
          {
            onText: (delta) => update((m) => ({ ...m, content: m.content + delta, activity: undefined })),
            onTool: (name, input) => update((m) => ({ ...m, activity: describeTool(name, input) })),
            onToolResult: () => undefined,
            onDone: ({ messageId, text: final, ...meta }) =>
              update((m) => ({ ...m, id: messageId, content: final, meta, pending: false, activity: undefined })),
            onError: (message) => update((m) => ({ ...m, pending: false, activity: undefined, error: message })),
          },
          controller.signal,
        );
        // Stream ended without a done event (e.g. connection dropped).
        update((m) => (m.pending ? { ...m, pending: false, activity: undefined, error: m.error ?? 'The answer was cut off.' } : m));
      } catch {
        if (!controller.signal.aborted) {
          update((m) => ({ ...m, pending: false, activity: undefined, error: 'Could not reach the assistant.' }));
        }
      }
    },
    [client, busy],
  );

  /** Stop the answer being streamed. The server stops generating when the connection closes. */
  const stop = useCallback(() => {
    abortRef.current?.abort();
    setMessages((all) =>
      all.map((m) => (m.pending ? { ...m, pending: false, activity: undefined, stopped: true } : m)),
    );
  }, []);

  /**
   * Ask the last question again. Covers an answer that failed or was stopped,
   * and a question left without an answer (failed answers are not saved, so
   * after a reload the question is the last message).
   */
  const retry = useCallback(() => {
    const last = messages.at(-1);
    if (!last || busy) return;
    const unanswered = last.role === 'user';
    const failed = last.role === 'assistant' && (last.error !== undefined || last.stopped === true);
    const question = unanswered ? last : failed ? messages.at(-2) : undefined;
    if (question?.role !== 'user') return;
    setMessages((all) => all.slice(0, unanswered ? -1 : -2));
    void send(question.content);
  }, [messages, busy, send]);

  return { messages, loaded, busy, send, stop, retry };
}

export function describeTool(name: string, input: unknown): string {
  const job = typeof input === 'object' && input && 'job' in input ? String((input as { job: unknown }).job) : null;
  switch (name) {
    case 'compareFit':
      return `Comparing your skills with ${job ?? 'the job'}`;
    case 'searchChunks':
      return job ? `Searching ${job}` : 'Searching your documents';
    case 'getJob':
      return `Reading ${job ?? 'the job posting'}`;
    case 'getProfile':
      return 'Reading your resume profile';
    default:
      return 'Working';
  }
}
