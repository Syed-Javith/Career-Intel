import { randomUUID } from 'node:crypto';
import type { ErrorRequestHandler, RequestHandler } from 'express';
import { rateLimit } from 'express-rate-limit';
import multer from 'multer';
import { pinoHttp } from 'pino-http';
import { z } from 'zod';
import type { Db, Logger } from '@ci/core';
import { HttpError, workspaceOf } from './http.ts';
import { workspaceExists } from './repo.ts';

/** Request id + one structured log line per request. Bodies are never logged. */
export function requestLogging(log: Logger): RequestHandler {
  return pinoHttp({
    logger: log,
    genReqId: (req, res) => {
      const incoming = req.headers['x-request-id'];
      const id = typeof incoming === 'string' && /^[\w-]{8,64}$/.test(incoming) ? incoming : randomUUID();
      res.setHeader('x-request-id', id);
      return id;
    },
    customProps: (req) => ({ workspaceId: (req as { workspaceId?: string }).workspaceId }),
    serializers: {
      req: (req: { id: string; method: string; url: string }) => ({ id: req.id, method: req.method, url: req.url }),
      res: (res: { statusCode: number }) => ({ statusCode: res.statusCode }),
    },
    autoLogging: { ignore: (req) => req.url === '/health' },
  });
}

const WorkspaceHeader = z.string().uuid();

/**
 * Every /api route except workspace creation needs a valid, existing workspace.
 * All data access below this point is scoped to req.workspaceId.
 */
export function requireWorkspace(db: Db): RequestHandler {
  return (req, _res, next) => {
    const parsed = WorkspaceHeader.safeParse(req.headers['x-workspace-id']);
    if (!parsed.success) {
      next(new HttpError(401, 'workspace_required', 'Missing or invalid X-Workspace-Id header'));
      return;
    }
    workspaceExists(db, parsed.data)
      .then((exists) => {
        if (!exists) throw new HttpError(401, 'workspace_unknown', 'Workspace not found; create a new one');
        req.workspaceId = parsed.data;
        next();
      })
      .catch(next);
  };
}

/** Per-workspace rate limit. Chat and uploads cost money, so they get tighter limits. */
export function limitPerWorkspace(limit: number, windowMinutes: number): RequestHandler {
  return rateLimit({
    windowMs: windowMinutes * 60_000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    keyGenerator: (req) => workspaceOf(req),
    handler: (_req, _res, next) =>
      next(new HttpError(429, 'rate_limited', 'Too many requests. Wait a minute and try again.')),
  });
}

export function pdfUpload(maxBytes: number): RequestHandler {
  return multer({ storage: multer.memoryStorage(), limits: { fileSize: maxBytes, files: 1 } }).single('file');
}

export function errorHandler(log: Logger): ErrorRequestHandler {
  return (err: unknown, req, res, _next) => {
    if (err instanceof HttpError) {
      res.status(err.status).json({ error: { code: err.code, message: err.message } });
      return;
    }
    if (err instanceof multer.MulterError) {
      const tooBig = err.code === 'LIMIT_FILE_SIZE';
      res.status(tooBig ? 413 : 400).json({
        error: { code: tooBig ? 'file_too_large' : 'invalid_upload', message: tooBig ? 'The file is too large (max 5 MB).' : err.message },
      });
      return;
    }
    if (err instanceof SyntaxError && 'status' in err && err.status === 400) {
      res.status(400).json({ error: { code: 'invalid_json', message: 'Request body is not valid JSON' } });
      return;
    }
    log.error({ err, requestId: req.id }, 'unhandled error');
    res.status(500).json({ error: { code: 'internal', message: 'Something went wrong. Please try again.' } });
  };
}
