import { and, asc, eq, sql } from 'drizzle-orm';
import { tables, type Db, type DocumentType, type Job, type Profile } from '@ci/core';

/**
 * Database access for the AI service. Every function takes the workspace id
 * first and filters by it. The workspace id comes from the api's signed token,
 * never from a request body.
 */
const { documents, chunks, messages } = tables;

export interface ReadyDocument<T> {
  id: string;
  label: string;
  data: T;
}

export async function getReadyResume(db: Db, workspaceId: string): Promise<ReadyDocument<Profile> | null> {
  const [row] = await db
    .select({ id: documents.id, label: documents.label, extracted: documents.extracted })
    .from(documents)
    .where(
      and(eq(documents.workspaceId, workspaceId), eq(documents.type, 'resume'), eq(documents.status, 'ready')),
    );
  return row?.extracted ? { id: row.id, label: row.label, data: row.extracted as Profile } : null;
}

export async function getReadyJobs(db: Db, workspaceId: string): Promise<ReadyDocument<Job>[]> {
  const rows = await db
    .select({ id: documents.id, label: documents.label, extracted: documents.extracted })
    .from(documents)
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.type, 'job'), eq(documents.status, 'ready')))
    .orderBy(asc(documents.createdAt));
  return rows.flatMap((r) => (r.extracted ? [{ id: r.id, label: r.label, data: r.extracted as Job }] : []));
}

export interface ChunkHit {
  chunkId: string;
  documentId: string;
  label: string;
  type: DocumentType;
  section: string;
  content: string;
  score: number;
}

/**
 * Vector search inside one workspace, optionally limited to one document or
 * one document type. Score is cosine similarity (1 - cosine distance).
 */
export async function searchChunks(
  db: Db,
  workspaceId: string,
  queryVector: number[],
  options: { documentId?: string; type?: DocumentType; limit: number; minScore: number },
): Promise<ChunkHit[]> {
  const literal = `[${queryVector.join(',')}]`;
  const score = sql<number>`1 - (${chunks.embedding} <=> ${literal}::vector)`;
  const filters = [eq(chunks.workspaceId, workspaceId)];
  if (options.documentId) filters.push(eq(chunks.documentId, options.documentId));
  if (options.type) filters.push(eq(documents.type, options.type));

  const rows = await db
    .select({
      chunkId: chunks.id,
      documentId: chunks.documentId,
      label: documents.label,
      type: documents.type,
      section: chunks.section,
      content: chunks.content,
      score,
    })
    .from(chunks)
    .innerJoin(documents, eq(documents.id, chunks.documentId))
    .where(and(...filters))
    .orderBy(sql`${chunks.embedding} <=> ${literal}::vector`)
    .limit(options.limit);

  return rows.map((r) => ({ ...r, score: Number(r.score) })).filter((r) => r.score >= options.minScore);
}

/**
 * Stores a question and its answer in one statement, after the answer is
 * complete. A failed or stopped turn stores nothing, so history never holds a
 * question without an answer (and asking again does not duplicate it).
 * Timestamps are explicit: one statement shares a single now(), and the order
 * of the two rows must not depend on it.
 */
export async function insertExchange(
  db: Db,
  workspaceId: string,
  exchange: { question: string; askedAt: Date; answer: string; meta: Record<string, unknown> },
): Promise<string> {
  const answeredAt = new Date(Math.max(Date.now(), exchange.askedAt.getTime() + 1));
  const rows = await db
    .insert(messages)
    .values([
      { workspaceId, role: 'user', content: exchange.question, createdAt: exchange.askedAt },
      { workspaceId, role: 'assistant', content: exchange.answer, meta: exchange.meta, createdAt: answeredAt },
    ])
    .returning({ id: messages.id, role: messages.role });
  const answer = rows.find((r) => r.role === 'assistant');
  if (!answer) throw new Error('insert returned no answer row');
  return answer.id;
}
