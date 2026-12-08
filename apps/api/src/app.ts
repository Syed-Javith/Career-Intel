import express, { type Express } from 'express';
import { sql } from 'drizzle-orm';
import type { PgBoss } from 'pg-boss';
import type { Config, Db, Logger } from '@ci/core';
import type { AiClient } from './aiClient.ts';
import { errorHandler, requestLogging } from './middleware.ts';
import { createRouter } from './routes.ts';

export interface AppDeps {
  db: Db;
  boss: PgBoss;
  /** The ai service: chat and fit scoring. The api itself never calls a model. */
  ai: AiClient;
  config: Config;
  log: Logger;
}

/** Builds the Express app from its dependencies, so tests can pass their own. */
export function createApp(deps: AppDeps): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', 1);
  app.use(requestLogging(deps.log));
  app.use(express.json({ limit: '200kb' }));

  app.get('/health', async (_req, res) => {
    try {
      await deps.db.execute(sql`select 1`);
      res.json({ status: 'ok', service: 'api' });
    } catch {
      res.status(503).json({ status: 'degraded', service: 'api', db: 'unreachable' });
    }
  });

  app.use('/api', createRouter(deps));
  app.use(errorHandler(deps.log));
  return app;
}
