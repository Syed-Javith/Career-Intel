import { and, eq, sql } from 'drizzle-orm';
import { tables, type Db, type DocumentType } from '@ci/core';

// Read queries shared with the ai service live in @ci/core.
export { listDocuments, listMessages, type DocumentSummary, type StoredMessage } from '@ci/core';

/**
 * Database access for the api: workspaces and document writes. Every function takes the workspace id first
 * and filters by it: there is no way to read another workspace's rows from here.
 */
const { workspaces, documents } = tables;

export async function createWorkspace(db: Db, id: string): Promise<void> {
  await db.insert(workspaces).values({ id }).onConflictDoNothing();
}

export async function workspaceExists(db: Db, id: string): Promise<boolean> {
  const rows = await db.select({ id: workspaces.id }).from(workspaces).where(eq(workspaces.id, id));
  return rows.length > 0;
}

/** Deletes the workspace and, by cascade, every document, chunk and message in it. */
export async function deleteWorkspace(db: Db, id: string): Promise<void> {
  await db.delete(workspaces).where(eq(workspaces.id, id));
}

export async function countJobs(db: Db, workspaceId: string): Promise<number> {
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(documents)
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.type, 'job')));
  return row?.n ?? 0;
}

/** "Job #N" labels never get reused within a workspace, so "Job #2" always means one posting. */
export async function nextJobLabel(db: Db, workspaceId: string): Promise<string> {
  const [row] = await db
    .select({ n: sql<number>`coalesce(max(substring(${documents.label} from '#(\\d+)')::int), 0)` })
    .from(documents)
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.type, 'job')));
  return `Job #${(row?.n ?? 0) + 1}`;
}

export async function insertDocument(
  db: Db,
  workspaceId: string,
  doc: { type: DocumentType; label: string; sourceKind: 'pdf' | 'text'; source: Buffer },
): Promise<string> {
  return db.transaction(async (tx) => {
    // One resume per workspace: a new upload replaces the old one.
    if (doc.type === 'resume') {
      await tx.delete(documents).where(and(eq(documents.workspaceId, workspaceId), eq(documents.type, 'resume')));
    }
    const [row] = await tx
      .insert(documents)
      .values({ workspaceId, ...doc })
      .returning({ id: documents.id });
    if (!row) throw new Error('insert returned no row');
    return row.id;
  });
}

export async function deleteDocument(db: Db, workspaceId: string, id: string): Promise<boolean> {
  const rows = await db
    .delete(documents)
    .where(and(eq(documents.workspaceId, workspaceId), eq(documents.id, id)))
    .returning({ id: documents.id });
  return rows.length > 0;
}

