import { asc, desc, eq } from 'drizzle-orm';
import type { Job, Profile } from '../schemas.ts';
import type { DocumentType } from '../schemas.ts';
import type { Db } from './client.ts';
import { documents, messages } from './schema.ts';

/**
 * Read queries both services need (the api lists them for the UI, the ai
 * service builds the chat context from them). Workspace id first, always.
 */
export interface DocumentSummary {
  id: string;
  type: DocumentType;
  label: string;
  status: 'queued' | 'processing' | 'ready' | 'failed';
  error: string | null;
  extracted: Profile | Job | null;
  createdAt: Date;
}

const summaryColumns = {
  id: documents.id,
  type: documents.type,
  label: documents.label,
  status: documents.status,
  error: documents.error,
  extracted: documents.extracted,
  createdAt: documents.createdAt,
};

export async function listDocuments(db: Db, workspaceId: string): Promise<DocumentSummary[]> {
  return db
    .select(summaryColumns)
    .from(documents)
    .where(eq(documents.workspaceId, workspaceId))
    .orderBy(asc(documents.type), asc(documents.createdAt));
}

export interface StoredMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta: Record<string, unknown> | null;
  createdAt: Date;
}

export async function listMessages(db: Db, workspaceId: string, limit = 50): Promise<StoredMessage[]> {
  const rows = await db
    .select({
      id: messages.id,
      role: messages.role,
      content: messages.content,
      meta: messages.meta,
      createdAt: messages.createdAt,
    })
    .from(messages)
    .where(eq(messages.workspaceId, workspaceId))
    .orderBy(desc(messages.createdAt))
    .limit(limit);
  return rows.reverse();
}

