import { isStepCount, streamText, type LanguageModel, type LanguageModelUsage, type ModelMessage } from 'ai';
import {
  checkCitations,
  estimateCostUsd,
  listDocuments,
  listMessages,
  modelIds,
  SourceRegistry,
  type Config,
  type Db,
  type Embedder,
  type Job,
  type Logger,
  type Profile,
  type Source,
} from '@ci/core';
import type { FitService } from '../fit/fitService.ts';
import { insertExchange } from '../repo.ts';
import { buildHistory } from './context.ts';
import { buildSystemPrompt, REFUSAL, type WorkspaceSummary } from './prompts.ts';
import { createTools, type ToolTraceEntry } from './tools.ts';

export interface ChatDeps {
  db: Db;
  embedder: Embedder;
  fit: FitService;
  model: LanguageModel;
  config: Config;
  log: Logger;
}

/** Events streamed to the browser over SSE. */
export type ChatEvent =
  | { event: 'text'; data: { delta: string } }
  | { event: 'tool'; data: { name: string; input: unknown } }
  | { event: 'tool-result'; data: { name: string; sources: Source[] } }
  | { event: 'done'; data: ChatTurnResult }
  | { event: 'error'; data: { message: string } };

export interface ChatTurnResult {
  messageId: string;
  text: string;
  verified: boolean;
  refused: boolean;
  sources: Source[];
  invalidCitations: string[];
  trace: ToolTraceEntry[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null };
  ms: number;
}

export async function summariseWorkspace(db: Db, workspaceId: string): Promise<WorkspaceSummary> {
  const docs = await listDocuments(db, workspaceId);
  const resume = docs.find((d) => d.type === 'resume');
  const profile = resume?.status === 'ready' ? (resume.extracted as Profile | null) : null;
  return {
    candidate: profile
      ? { headline: profile.headline, years: profile.totalYearsExperience, skillCount: profile.skills.length }
      : null,
    resumeStatus: resume?.status ?? 'missing',
    jobs: docs
      .filter((d) => d.type === 'job')
      .map((d) => {
        const job = d.status === 'ready' ? (d.extracted as Job | null) : null;
        return { label: d.label, title: job?.title ?? null, company: job?.company ?? null, status: d.status };
      }),
  };
}

/**
 * One chat turn: store the question, run the tool loop with streaming, check
 * the citations, store the answer with its trace. Emits events as it goes.
 */
export async function runChatTurn(
  deps: ChatDeps,
  args: { workspaceId: string; requestId: string; message: string; signal: AbortSignal },
  emit: (e: ChatEvent) => void,
): Promise<void> {
  const { db, config } = deps;
  const started = performance.now();
  const log = deps.log.child({ requestId: args.requestId, workspaceId: args.workspaceId });

  const askedAt = new Date();
  const [summary, past] = await Promise.all([
    summariseWorkspace(db, args.workspaceId),
    listMessages(db, args.workspaceId, 40),
  ]);
  // The question is stored with its answer at the end (insertExchange), so it is
  // added to the history here rather than read back from the database.
  const history = buildHistory(
    [...past.map((m) => ({ role: m.role, content: m.content })), { role: 'user' as const, content: args.message }],
    config.CHAT_HISTORY_TOKEN_BUDGET,
  );

  const sources = new SourceRegistry();
  const trace: ToolTraceEntry[] = [];
  const tools = createTools({ db, embedder: deps.embedder, fit: deps.fit, workspaceId: args.workspaceId, sources, trace });

  const result = streamText({
    model: deps.model,
    system: buildSystemPrompt(summary),
    messages: history as ModelMessage[],
    tools,
    stopWhen: isStepCount(config.CHAT_MAX_STEPS),
    maxOutputTokens: config.CHAT_MAX_OUTPUT_TOKENS,
    temperature: 0.2,
    abortSignal: args.signal,
  });

  let text = '';
  let usage: LanguageModelUsage | undefined;
  for await (const part of result.fullStream) {
    switch (part.type) {
      case 'text-delta':
        text += part.text;
        emit({ event: 'text', data: { delta: part.text } });
        break;
      case 'tool-call':
        emit({ event: 'tool', data: { name: part.toolName, input: part.input } });
        break;
      case 'tool-result': {
        const ids = trace.findLast((t) => t.tool === part.toolName)?.sources ?? [];
        emit({
          event: 'tool-result',
          data: { name: part.toolName, sources: ids.flatMap((id) => sources.get(id) ?? []) },
        });
        break;
      }
      case 'finish':
        usage = part.totalUsage;
        break;
      case 'error':
        throw part.error instanceof Error ? part.error : new Error('The model stream failed');
      default:
        break;
    }
  }

  // On abort the stream ends quietly instead of throwing. A stopped answer is
  // incomplete, so nothing is stored (the client shows it as stopped).
  if (args.signal.aborted) {
    log.info({ ms: Math.round(performance.now() - started), tools: trace.length }, 'chat turn stopped by client');
    return;
  }

  const check = checkCitations(text, sources);
  const refused = check.text.trim() === REFUSAL;
  const inputTokens = usage?.inputTokens ?? 0;
  const outputTokens = usage?.outputTokens ?? 0;
  const cited = check.cited.flatMap((id) => sources.get(id) ?? []);
  const turn: Omit<ChatTurnResult, 'messageId'> = {
    text: check.text,
    verified: check.verified || refused,
    refused,
    sources: cited,
    invalidCitations: check.invalid,
    trace,
    usage: { inputTokens, outputTokens, costUsd: estimateCostUsd(modelIds(config).chat,inputTokens, outputTokens) },
    ms: Math.round(performance.now() - started),
  };

  const messageId = await insertExchange(db, args.workspaceId, {
    question: args.message,
    askedAt,
    answer: check.text,
    meta: { verified: turn.verified, refused, sources: cited, trace, usage: turn.usage, ms: turn.ms },
  });

  // One line per turn with everything needed to debug quality, and no text.
  log.info(
    {
      tools: trace.map((t) => ({ tool: t.tool, ms: t.ms, sources: t.sources.length, hits: t.hits, error: t.error })),
      historyMessages: history.length,
      citations: { valid: check.cited.length, invalid: check.invalid.length },
      verified: turn.verified,
      refused,
      ...turn.usage,
      ms: turn.ms,
    },
    'chat turn',
  );
  if (check.invalid.length > 0) log.warn({ invalid: check.invalid }, 'citation_invalid');

  emit({ event: 'done', data: { ...turn, messageId } });
}
