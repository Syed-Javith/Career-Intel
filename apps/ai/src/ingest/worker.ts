import http from 'node:http';
import { connectQueue, INGEST_QUEUE, IngestJobSchema, type Config, type Db, type Embedder, type Logger } from '@ci/core';
import type { LanguageModel } from 'ai';
import { ingestDocument } from './pipeline.ts';

/**
 * AI_ROLE=ingest: consume the ingestion queue. Scales on queue depth,
 * independently of the chat (HTTP) role.
 */
export async function startIngest(deps: {
  db: Db;
  embedder: Embedder;
  extractModel: LanguageModel;
  config: Config;
  databaseUrl: string;
  log: Logger;
}): Promise<() => Promise<void>> {
  const { db, embedder, extractModel, config, log } = deps;
  const boss = await connectQueue(deps.databaseUrl);
  let processed = 0;

  await boss.work<unknown>(INGEST_QUEUE, { batchSize: 1 }, async ([job]) => {
    if (!job) return;
    const payload = IngestJobSchema.safeParse(job.data);
    if (!payload.success) {
      log.error({ jobId: job.id }, 'invalid queue payload, dropping');
      return;
    }
    await ingestDocument({ db, embedder, extractModel, provider: config.LLM_PROVIDER, log }, payload.data);
    processed++;
  });

  const health = http.createServer((_req, res) => {
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ status: 'ok', service: 'ai-ingest', processed }));
  });
  health.listen(config.AI_INGEST_HEALTH_PORT);
  log.info({ queue: INGEST_QUEUE, healthPort: config.AI_INGEST_HEALTH_PORT }, 'ai ingest ready');

  return async () => {
    health.close();
    await boss.stop({ graceful: true, timeout: 20_000 });
  };
}
