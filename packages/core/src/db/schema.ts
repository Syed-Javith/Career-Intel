import {
  customType,
  index,
  integer,
  jsonb,
  pgTable,
  text,
  timestamp,
  uuid,
  vector,
} from 'drizzle-orm/pg-core';
import type { DocumentStatus, DocumentType, Job, Profile } from '../schemas.ts';
import { EMBEDDING_DIMENSIONS } from '../embedder.ts';

const bytea = customType<{ data: Buffer }>({ dataType: () => 'bytea' });

// Typed view of migrations/*.sql. The SQL is the source of truth; keep these in step.
export const workspaces = pgTable('workspaces', {
  id: uuid('id').primaryKey(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
});

export const documents = pgTable(
  'documents',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    type: text('type').$type<DocumentType>().notNull(),
    label: text('label').notNull(),
    status: text('status').$type<DocumentStatus>().notNull().default('queued'),
    error: text('error'),
    sourceKind: text('source_kind').$type<'pdf' | 'text'>(),
    source: bytea('source'),
    extracted: jsonb('extracted').$type<Profile | Job>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('documents_workspace_idx').on(t.workspaceId)],
);

export const chunks = pgTable(
  'chunks',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    documentId: uuid('document_id')
      .notNull()
      .references(() => documents.id, { onDelete: 'cascade' }),
    workspaceId: uuid('workspace_id').notNull(),
    section: text('section').notNull(),
    position: integer('position').notNull(),
    content: text('content').notNull(),
    embedding: vector('embedding', { dimensions: EMBEDDING_DIMENSIONS }).notNull(),
  },
  (t) => [index('chunks_workspace_idx').on(t.workspaceId)],
);

export const messages = pgTable(
  'messages',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    workspaceId: uuid('workspace_id')
      .notNull()
      .references(() => workspaces.id, { onDelete: 'cascade' }),
    role: text('role').$type<'user' | 'assistant'>().notNull(),
    content: text('content').notNull(),
    meta: jsonb('meta').$type<Record<string, unknown>>(),
    createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index('messages_workspace_idx').on(t.workspaceId, t.createdAt)],
);
