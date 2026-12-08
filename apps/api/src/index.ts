import { connectQueue, createDb, createLogger, databaseUrl, loadConfig, loadSigningKey, requireSecret } from '@ci/core';
import { createAiClient } from './aiClient.ts';
import { createApp } from './app.ts';

const log = createLogger('api');

/**
 * The public edge: validation, rate limits, workspaces and documents. Chat and
 * fit scoring are relayed to the ai service; the api holds no LLM key and
 * loads no model.
 */
async function main(): Promise<void> {
  const config = loadConfig();
  const url = databaseUrl(config, 'api');
  const { db, pool } = createDb(url);
  const boss = await connectQueue(url);
  const signingKey = await loadSigningKey(requireSecret(config.INTERNAL_JWT_PRIVATE_KEY, 'INTERNAL_JWT_PRIVATE_KEY'));
  const ai = createAiClient({ baseUrl: config.AI_URL, signingKey });

  const app = createApp({ db, boss, ai, config, log });
  const server = app.listen(config.PORT, () => log.info({ port: config.PORT, aiUrl: config.AI_URL }, 'api ready'));

  const shutdown = (signal: string): void => {
    log.info({ signal }, 'shutting down');
    server.close(() => {
      void boss.stop({ graceful: true, timeout: 10_000 }).then(() => pool.end()).then(() => process.exit(0));
    });
  };
  process.on('SIGTERM', () => shutdown('SIGTERM'));
  process.on('SIGINT', () => shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  log.fatal({ err }, 'api failed to start');
  process.exit(1);
});
