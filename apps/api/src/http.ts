import type { NextFunction, Request, RequestHandler, Response } from 'express';
import type { ZodType } from 'zod';

/** An expected client error. The error middleware turns it into JSON. */
export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

/** Parses a value with a Zod schema or throws a 400 that names the bad fields. */
export function parse<T>(schema: ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success) {
    const detail = result.error.issues
      .map((i) => (i.path.length ? `${i.path.join('.')}: ${i.message}` : i.message))
      .join('; ');
    throw new HttpError(400, 'invalid_request', detail);
  }
  return result.data;
}

/** Validates and replaces req.body. */
export function validateBody<T>(schema: ZodType<T>): RequestHandler {
  return (req, _res, next) => {
    req.body = parse(schema, req.body);
    next();
  };
}

/** Express 5 forwards rejected promises to the error handler; this keeps handler types tidy. */
export function route(
  handler: (req: Request, res: Response, next: NextFunction) => Promise<void> | void,
): RequestHandler {
  return (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch(next);
  };
}

/** The workspace id set by the workspace middleware. */
export function workspaceOf(req: Request): string {
  const id = req.workspaceId;
  if (!id) throw new HttpError(500, 'internal', 'workspace middleware did not run');
  return id;
}

declare module 'express-serve-static-core' {
  interface Request {
    workspaceId?: string;
  }
}
