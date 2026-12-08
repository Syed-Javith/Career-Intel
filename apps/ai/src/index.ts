import {
  apiKeyConfigured,
  createDb,
  createLogger,
  createModels,
  databaseUrl,
  loadConfig,
  loadVerifyKey,
  LocalEmbedder,
  requireSecret,
} from '@ci/core';
import { FitService } from './fit/fitService.ts';
import { createHttpApp } from './http/server.ts';
import { startIngest } from './ingest/worker.ts';

/**
 * The ai service: every model call in the system happens here. One codebase,
 * two roles (AI_ROLE), so chat and ingestion scale independently:
 *   http   - chat turns and fit scoring, called by the api
 *   ingest - the document ingestion queue
 */
async function main(): Promise<void> {
  const loaded = loadConfig();
  // `--ingest` lets `npm run dev:ai-ingest` pick the role without setting env vars (Windows-friendly).
  const config = process.argv.includes('--ingest') ? { ...loaded, AI_ROLE: 'ingest' as const } : loaded;
  const service = config.AI_ROLE === 'http' ? 'ai' : 'ai-ingest';
  const log = createLogger(service);

  const url = databaseUrl(config, 'ai');
  const { db, pool } = createDb(url);
  const models = createModels(config);
  log.info(models.ids, 'llm models');
  if (!apiKeyConfigured(config)) {
    log.warn({ provider: config.LLM_PROVIDER }, 'no LLM API key set: model calls will fail until it is added');
  }

  const embedder = new LocalEmbedder(config.EMBED_MODEL, config.MODEL_CACHE_DIR);
  log.info({ model: config.EMBED_MODEL }, 'loading embedding model');
  await embedder.warmUp();

  let stop: () => Promise<void>;
  if (config.AI_ROLE === 'http') {
    const verifyKey = await loadVerifyKey(requireSecret(config.INTERNAL_JWT_PUBLIC_KEY, 'INTERNAL_JWT_PUBLIC_KEY'));
    const app = createHttpApp({ db, embedder, fit: new FitService(db, embedder), chatModel: models.chat, verifyKey, config, log });
    const server = app.listen(config.AI_PORT, () => log.info({ port: config.AI_PORT }, 'ai http ready'));
    stop = () => new Promise((resolve) => server.close(() => resolve()));
  } else {
    stop = await startIngest({ db, embedder, extractModel: models.extract, config, databaseUrl: url, log });
  }

  const shutdown = async (signal: string): Promise<void> => {
    log.info({ signal }, 'shutting down');
    await stop();
    await pool.end();
    process.exit(0);
  };
  process.on('SIGTERM', () => void shutdown('SIGTERM'));
  process.on('SIGINT', () => void shutdown('SIGINT'));
}

main().catch((err: unknown) => {
  createLogger('ai').fatal({ err }, 'ai service failed to start');
  process.exit(1);
});
