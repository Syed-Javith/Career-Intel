import { randomUUID } from 'node:crypto';
import express, { type ErrorRequestHandler, type Express, type Request, type RequestHandler } from 'express';
import { sql } from 'drizzle-orm';
import type { LanguageModel } from 'ai';
import { pinoHttp } from 'pino-http';
import { z } from 'zod';
import { describeLlmError, verifyInternalToken, type Config, type Db, type Embedder, type Logger } from '@ci/core';
import { runChatTurn, type ChatEvent } from '../chat/chat.ts';
import type { FitService } from '../fit/fitService.ts';

/**
 * AI_ROLE=http: chat and fit, called only by the api over the internal
 * network. Every /internal route needs the api's signed token; the workspace id
 * comes from that token, never from the request.
 */
export interface HttpDeps {
  db: Db;
  embedder: Embedder;
  fit: FitService;
  chatModel: LanguageModel;
  verifyKey: Parameters<typeof verifyInternalToken>[0];
  config: Config;
  log: Logger;
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
  }
}

declare module 'express-serve-static-core' {
  interface Request {
    workspaceId?: string;
  }
}

function workspaceOf(req: Request): string {
  if (!req.workspaceId) throw new HttpError(500, 'internal', 'auth middleware did not run');
  return req.workspaceId;
}

/** Verifies the api's token and takes the workspace id from it. */
export function requireInternalToken(verifyKey: HttpDeps['verifyKey']): RequestHandler {
  return (req, _res, next) => {
    const header = req.headers.authorization;
    const token = header?.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) {
      next(new HttpError(401, 'unauthorized', 'Missing service token'));
      return;
    }
    verifyInternalToken(verifyKey, token)
      .then((claims) => {
        req.workspaceId = claims.workspaceId;
        next();
      })
      .catch(() => next(new HttpError(401, 'unauthorized', 'Invalid service token')));
  };
}

const ChatBody = z.object({ message: z.string().trim().min(1).max(2000) });

export function createHttpApp(deps: HttpDeps): Express {
  const { log } = deps;
  const app = express();
  app.disable('x-powered-by');
  app.use(
    pinoHttp({
      logger: log,
      // The api forwards its request id, so one id follows a request across services.
      genReqId: (req, res) => {
        const incoming = req.headers['x-request-id'];
        const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
        res.setHeader('x-request-id', id);
        return id;
      },
      serializers: {
        req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
        res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
      },
      autoLogging: { ignore: (req) => req.url === '/health' },
    }),
  );
  app.use(express.json({ limit: '50kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await deps.db.execute(sql`select 1`);
      res.json({ status: 'ok', service: 'ai' });
    } catch {
      res.status(503).json({ status: 'degraded', service: 'ai', db: 'unreachable' });
    }
  });

  const internal = express.Router();
  internal.use(requireInternalToken(deps.verifyKey));

  internal.get('/fit', (req, res, next) => {
    deps.fit
      .forWorkspace(workspaceOf(req))
      .then((fits) => res.json({ fits: fits ?? [], resumeReady: fits !== null }))
      .catch(next);
  });

  internal.post('/chat', (req, res, next) => {
    const body = ChatBody.safeParse(req.body);
    if (!body.success) {
      next(new HttpError(400, 'invalid_request', 'message is required (1-2000 characters)'));
      return;
    }
    const controller = new AbortController();
    // The api closes this connection when the browser disconnects or presses Stop.
    res.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });
    res.writeHead(200, { 'Content-Type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-cache, no-transform' });
    const emit = (e: ChatEvent): void => {
      res.write(`event: ${e.event}\ndata: ${JSON.stringify(e.data)}\n\n`);
    };
    runChatTurn(
      { db: deps.db, embedder: deps.embedder, fit: deps.fit, model: deps.chatModel, config: deps.config, log },
      { workspaceId: workspaceOf(req), requestId: String(req.id), message: body.data.message, signal: controller.signal },
      emit,
    )
      .catch((err: unknown) => {
        if (controller.signal.aborted) return;
        const llm = describeLlmError(err, deps.config.LLM_PROVIDER);
        req.log.error({ err, provider: llm?.message }, 'chat turn failed');
        emit({ event: 'error', data: { message: llm?.message ?? 'The assistant could not answer. Please try again.' } });
      })
      .finally(() => res.end());
  });

  app.use('/internal', internal);
  app.use(errorHandler(log));
  return app;
}

function errorHandler(log: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    log.error({ err, requestId: req.id }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong.' } });
  };
}
