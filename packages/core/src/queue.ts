import { PgBoss } from 'pg-boss';
import { INGEST_QUEUE } from './schemas.ts';

/**
 * The job queue between the api and the ai service lives in the same Postgres
 * (pg-boss), so there is no extra broker to run. The interface is small enough
 * to swap for SQS or Pub/Sub when the services are deployed separately.
 *
 * Two entry points, because the services run as least-privilege roles that
 * cannot change the schema: the migrate step installs pg-boss and creates the
 * queue as the admin role; the services only connect to it.
 */
export const QUEUE_SCHEMA = 'pgboss';

/** Migrate step only (admin role): install or upgrade pg-boss and create the queue. */
export async function installQueue(databaseUrl: string): Promise<void> {
  const boss = new PgBoss({ connectionString: databaseUrl, schema: QUEUE_SCHEMA, supervise: false, schedule: false });
  await boss.start();
  await boss.createQueue(INGEST_QUEUE, { retryLimit: 2, retryDelay: 5, retryBackoff: true });
  await boss.stop({ graceful: false });
}

/** Services: use the installed queue without touching its schema. */
export async function connectQueue(databaseUrl: string): Promise<PgBoss> {
  const boss = new PgBoss({ connectionString: databaseUrl, schema: QUEUE_SCHEMA, migrate: false, createSchema: false });
  await boss.start();
  return boss;
}
