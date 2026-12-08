import type { ChatMessage, DocumentSummary, JobFit, Source, TurnMeta } from './types.ts';

const WORKSPACE_KEY = 'career-intel.workspace';

export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

/** The anonymous workspace id lives in localStorage and goes with every request. */
export function storedWorkspace(): string | null {
  return localStorage.getItem(WORKSPACE_KEY);
}

export async function createWorkspace(): Promise<string> {
  const { id } = await request<{ id: string }>('/api/workspaces', { method: 'POST' }, null);
  localStorage.setItem(WORKSPACE_KEY, id);
  return id;
}

export function forgetWorkspace(): void {
  localStorage.removeItem(WORKSPACE_KEY);
}

async function request<T>(path: string, init: RequestInit, workspaceId: string | null): Promise<T> {
  const headers = new Headers(init.headers);
  if (workspaceId) headers.set('X-Workspace-Id', workspaceId);
  const res = await fetch(path, { ...init, headers });
  if (res.status === 204) return undefined as T;
  const body: unknown = await res.json().catch(() => null);
  if (!res.ok) {
    const err = (body as { error?: { code?: string; message?: string } } | null)?.error;
    throw new ApiError(res.status, err?.code ?? 'error', err?.message ?? `Request failed (${res.status})`);
  }
  return body as T;
}

export function api(workspaceId: string) {
  const json = (body: unknown): RequestInit => ({
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });

  return {
    documents: () =>
      request<{ documents: DocumentSummary[] }>('/api/documents', {}, workspaceId).then((r) => r.documents),
    uploadResumePdf: (file: File) => {
      const form = new FormData();
      form.append('file', file);
      return request<{ id: string }>('/api/documents/resume', { method: 'POST', body: form }, workspaceId);
    },
    pasteResume: (text: string) => request<{ id: string }>('/api/documents/resume', json({ text }), workspaceId),
    addJob: (text: string) =>
      request<{ id: string; label: string }>('/api/documents/jobs', json({ text }), workspaceId),
    deleteDocument: (id: string) => request<void>(`/api/documents/${id}`, { method: 'DELETE' }, workspaceId),
    fit: () => request<{ fits: JobFit[]; resumeReady: boolean }>('/api/fit', {}, workspaceId),
    messages: () =>
      request<{ messages: ChatMessage[] }>('/api/messages', {}, workspaceId).then((r) => r.messages),
    resetWorkspace: () => request<void>('/api/workspace', { method: 'DELETE' }, workspaceId),
    chat: (message: string, handlers: ChatHandlers, signal: AbortSignal) =>
      streamChat(workspaceId, message, handlers, signal),
  };
}

export type Api = ReturnType<typeof api>;

export interface ChatHandlers {
  onText: (delta: string) => void;
  onTool: (name: string, input: unknown) => void;
  onToolResult: (name: string, sources: Source[]) => void;
  onDone: (result: TurnMeta & { messageId: string; text: string }) => void;
  onError: (message: string) => void;
}

/** POST + server-sent events. EventSource cannot POST, so the stream is read by hand. */
async function streamChat(
  workspaceId: string,
  message: string,
  handlers: ChatHandlers,
  signal: AbortSignal,
): Promise<void> {
  const res = await fetch('/api/chat', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Workspace-Id': workspaceId },
    body: JSON.stringify({ message }),
    signal,
  });
  if (!res.ok || !res.body) {
    const body = (await res.json().catch(() => null)) as { error?: { message?: string } } | null;
    handlers.onError(body?.error?.message ?? `The assistant is unavailable (${res.status}).`);
    return;
  }

  const reader = res.body.pipeThrough(new TextDecoderStream()).getReader();
  let buffer = '';
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    buffer += value;
    let boundary = buffer.indexOf('\n\n');
    while (boundary !== -1) {
      dispatch(buffer.slice(0, boundary), handlers);
      buffer = buffer.slice(boundary + 2);
      boundary = buffer.indexOf('\n\n');
    }
  }
}

function dispatch(block: string, handlers: ChatHandlers): void {
  let event = 'message';
  let data = '';
  for (const line of block.split('\n')) {
    if (line.startsWith('event: ')) event = line.slice(7);
    else if (line.startsWith('data: ')) data += line.slice(6);
  }
  if (!data) return;
  const payload: unknown = JSON.parse(data);
  switch (event) {
    case 'text':
      handlers.onText((payload as { delta: string }).delta);
      break;
    case 'tool': {
      const p = payload as { name: string; input: unknown };
      handlers.onTool(p.name, p.input);
      break;
    }
    case 'tool-result': {
      const p = payload as { name: string; sources: Source[] };
      handlers.onToolResult(p.name, p.sources);
      break;
    }
    case 'done':
      handlers.onDone(payload as TurnMeta & { messageId: string; text: string });
      break;
    case 'error':
      handlers.onError((payload as { message: string }).message);
      break;
  }
}
