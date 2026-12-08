import { readdir, readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';
import pg from 'pg';
import { databaseUrl, DB_ROLES, loadConfig, type Config } from '../config.ts';
import { createLogger } from '../logger.ts';
import { installQueue, QUEUE_SCHEMA } from '../queue.ts';

/**
 * The migrate step, run as the admin role before the services start:
 *  1. schema migrations: each .sql file in order, once, in a transaction;
 *  2. pg-boss: install its schema and create the ingestion queue;
 *  3. service roles: create or update `ci_api` and `ci_ai` and grant each only
 *     what it uses. Neither owns a table, so neither can change or drop one.
 */
const log = createLogger('migrate');
const dir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'migrations');

async function applyMigrations(client: pg.Client): Promise<void> {
  await client.query(
    'CREATE TABLE IF NOT EXISTS schema_migrations (name text PRIMARY KEY, applied_at timestamptz NOT NULL DEFAULT now())',
  );
  const applied = await client.query<{ name: string }>('SELECT name FROM schema_migrations');
  const done = new Set(applied.rows.map((r) => r.name));
  const files = (await readdir(dir)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    if (done.has(file)) continue;
    const sql = await readFile(path.join(dir, file), 'utf8');
    await client.query('BEGIN');
    try {
      await client.query(sql);
      await client.query('INSERT INTO schema_migrations (name) VALUES ($1)', [file]);
      await client.query('COMMIT');
      log.info({ migration: file }, 'migration applied');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    }
  }
  log.info({ total: files.length }, 'migrations up to date');
}

/** Table privileges per service role. Anything not listed is denied. */
const GRANTS: Record<'api' | 'ai', Record<string, string>> = {
  // The edge: creates and deletes workspaces and documents, lists them, reads chat history.
  api: {
    workspaces: 'SELECT, INSERT, DELETE',
    documents: 'SELECT, INSERT, DELETE',
    messages: 'SELECT',
  },
  // Ingestion and chat: updates documents it processes, owns chunks, stores answers.
  ai: {
    workspaces: 'SELECT',
    documents: 'SELECT, UPDATE',
    chunks: 'SELECT, INSERT, DELETE',
    messages: 'SELECT, INSERT',
  },
};

async function applyRoles(client: pg.Client, config: Config): Promise<void> {
  for (const service of ['api', 'ai'] as const) {
    const { user, password: passwordVar } = DB_ROLES[service];
    const password = config[passwordVar];
    if (!password) throw new Error(`${passwordVar} is not set. Run \`npm run setup\` to create it.`);
    const role = client.escapeIdentifier(user);
    const secret = client.escapeLiteral(password);
    const exists = await client.query('SELECT 1 FROM pg_roles WHERE rolname = $1', [user]);
    // A plain login role: not a superuser, cannot create databases or roles.
    await client.query(
      exists.rowCount
        ? `ALTER ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${secret}`
        : `CREATE ROLE ${role} WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE PASSWORD ${secret}`,
    );

    // Start from nothing on every run, so a removed grant really goes away.
    await client.query(`REVOKE ALL ON ALL TABLES IN SCHEMA public FROM ${role}`);
    await client.query(`GRANT USAGE ON SCHEMA public TO ${role}`);
    for (const [table, privileges] of Object.entries(GRANTS[service])) {
      await client.query(`GRANT ${privileges} ON ${client.escapeIdentifier(table)} TO ${role}`);
    }

    // pg-boss: data and functions in its own schema, but no schema changes (the
    // queue is created above, by the admin role).
    const queue = client.escapeIdentifier(QUEUE_SCHEMA);
    await client.query(`GRANT USAGE ON SCHEMA ${queue} TO ${role}`);
    await client.query(`GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA ${queue} TO ${role}`);
    await client.query(`GRANT USAGE, SELECT, UPDATE ON ALL SEQUENCES IN SCHEMA ${queue} TO ${role}`);
    await client.query(`GRANT EXECUTE ON ALL FUNCTIONS IN SCHEMA ${queue} TO ${role}`);
    log.info({ role: user, tables: Object.keys(GRANTS[service]) }, 'service role granted');
  }
  // No role but the admin may create objects in the app schema.
  await client.query('REVOKE CREATE ON SCHEMA public FROM PUBLIC');
}

async function main(): Promise<void> {
  const config = loadConfig();
  const adminUrl = databaseUrl(config, 'admin');
  const client = new pg.Client({ connectionString: adminUrl });
  await client.connect();
  try {
    await applyMigrations(client);
    await installQueue(adminUrl);
    log.info({ schema: QUEUE_SCHEMA }, 'queue installed');
    await applyRoles(client, config);
  } finally {
    await client.end();
  }
}

main().catch((err: unknown) => {
  log.fatal({ err }, 'migration failed');
  process.exit(1);
});
