/**
 * Retrieval quality check: real fixture documents, the real chunker and
 * redaction, the real local embedding model and real pgvector search.
 * No LLM is involved, so the result is deterministic and costs nothing.
 *
 * Needs Postgres (`docker compose up -d db` and `npm run db:migrate`).
 * Skips with a message if the database is not reachable.
 */
import { randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  createDb,
  databaseUrl,
  loadConfig,
  LocalEmbedder,
  redactPII,
  tables,
  type DocumentType,
} from '@ci/core';
import { chunkDocument, embeddingInput } from '../apps/ai/src/ingest/chunker.ts';
import { SEARCH_MIN_SCORE } from '../apps/ai/src/chat/tools.ts';
import { searchChunks, type ChunkHit } from '../apps/ai/src/repo.ts';
import { createWorkspace, deleteWorkspace } from '../apps/api/src/repo.ts';

const config = loadConfig();

async function databaseReachable(): Promise<boolean> {
  const client = new pg.Client({ connectionString: databaseUrl(config, 'admin'), connectionTimeoutMillis: 2000 });
  try {
    await client.connect();
    await client.query('select 1 from chunks limit 1');
    return true;
  } catch {
    return false;
  } finally {
    await client.end().catch(() => undefined);
  }
}

const reachable = await databaseReachable();
if (!reachable) {
  process.stdout.write('\n[retrieval.int.test] Postgres not reachable; start it with `docker compose up -d db`.\n');
}

describe.skipIf(!reachable)('retrieval over fixture documents', () => {
  const { db, pool } = createDb(databaseUrl(config, 'admin'));
  const embedder = new LocalEmbedder(config.EMBED_MODEL, config.MODEL_CACHE_DIR);
  const workspaceId = randomUUID();
  const docIds: Record<string, string> = {};

  async function ingest(file: string, type: DocumentType, label: string): Promise<void> {
    const raw = await readFile(new URL(`../fixtures/${file}`, import.meta.url), 'utf8');
    const { text } = redactPII(raw, { detectName: type === 'resume' });
    const pieces = chunkDocument(text, type);
    const vectors = await embedder.embedDocuments(pieces.map((c) => embeddingInput(label, c)));
    const [doc] = await db
      .insert(tables.documents)
      .values({ workspaceId, type, label, status: 'ready' })
      .returning({ id: tables.documents.id });
    if (!doc) throw new Error('insert failed');
    docIds[label] = doc.id;
    await db.insert(tables.chunks).values(
      pieces.map((c, i) => ({
        documentId: doc.id,
        workspaceId,
        section: c.section,
        position: c.position,
        content: c.content,
        embedding: vectors[i] ?? [],
      })),
    );
  }

  async function search(query: string, options: { label?: string; type?: DocumentType } = {}): Promise<ChunkHit[]> {
    const vector = await embedder.embedQuery(query);
    return searchChunks(db, workspaceId, vector, {
      documentId: options.label ? docIds[options.label] : undefined,
      type: options.type,
      limit: 3,
      minScore: SEARCH_MIN_SCORE,
    });
  }

  const describeHits = (hits: ChunkHit[]) => hits.map((h) => `${h.label} · ${h.section} (${h.score.toFixed(3)})`);

  /** VERBOSE=1 prints the scores, which is how SEARCH_MIN_SCORE was chosen. */
  function report(title: string, lines: string[]): void {
    if (process.env.VERBOSE) process.stdout.write(`\n${title}\n  ${lines.join('\n  ')}\n`);
  }

  beforeAll(async () => {
    await createWorkspace(db, workspaceId);
    await ingest('resume.txt', 'resume', 'Resume');
    await ingest('job-1-platform.txt', 'job', 'Job #1');
    await ingest('job-2-fullstack.txt', 'job', 'Job #2');
    await ingest('job-3-data-injection.txt', 'job', 'Job #3');
  });

  afterAll(async () => {
    await deleteWorkspace(db, workspaceId);
    await pool.end();
  });

  it.each([
    ['production Kubernetes experience', { label: 'Job #1' }, 'Job #1', 'Requirements'],
    ['which testing frameworks are expected', { label: 'Job #2' }, 'Job #2', "What We're Looking For"],
    ['experience designing PostgreSQL schemas', { type: 'resume' as const }, 'Resume', 'Experience'],
    ['Kafka streaming pipelines', {}, 'Job #3', undefined],
    ['what cloud certifications does the candidate hold', { type: 'resume' as const }, 'Resume', 'Certifications'],
  ])('"%s" finds the right chunk in the top 3', async (query, options, label, section) => {
    const hits = await search(query, options);
    const summary = describeHits(hits);
    report(query, summary);
    expect(
      hits.some((h) => h.label === label && (section === undefined || h.section === section)),
      `top 3 was: ${summary.join(' | ')}`,
    ).toBe(true);
  });

  it('scoping to one job never returns another document', async () => {
    const hits = await search('requirements', { label: 'Job #2' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((h) => h.label === 'Job #2')).toBe(true);
  });

  it('returns no evidence for an unrelated question', async () => {
    const hits = await search('best pizza topping in Naples');
    if (process.env.VERBOSE) {
      const vector = await embedder.embedQuery('best pizza topping in Naples');
      const all = await searchChunks(db, workspaceId, vector, { limit: 3, minScore: 0 });
      report('off-topic, without the score floor', describeHits(all));
    }
    expect(hits, describeHits(hits).join(' | ')).toHaveLength(0);
  });

  it('stores only redacted text', async () => {
    const rows = await db.select({ content: tables.chunks.content }).from(tables.chunks);
    const all = rows.map((r) => r.content).join('\n');
    expect(all).not.toContain('maya.okafor@example.com');
    expect(all).not.toContain('7946 0958');
    expect(all).not.toContain('Maya Okafor');
  });
});
