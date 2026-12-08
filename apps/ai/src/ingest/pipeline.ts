import { and, eq } from 'drizzle-orm';
import type { LanguageModel } from 'ai';
import {
  describeLlmError,
  redactPII,
  tables,
  type Config,
  type Db,
  type Embedder,
  type IngestJob,
  type Logger,
} from '@ci/core';
import { chunkDocument, embeddingInput } from './chunker.ts';
import { IngestError } from './errors.ts';
import { extractJob, extractProfile } from './extract.ts';
import { pdfToText } from './parsePdf.ts';

const { documents, chunks } = tables;

export interface PipelineDeps {
  db: Db;
  embedder: Embedder;
  extractModel: LanguageModel;
  provider: Config['LLM_PROVIDER'];
  log: Logger;
}

/**
 * parse -> redact -> extract -> chunk -> embed -> store.
 *
 * Redaction happens before anything leaves this function, so the LLM, the
 * embedding model and the chunks table only ever see redacted text. The raw
 * upload is deleted in the same transaction that marks the document ready.
 */
export async function ingestDocument(deps: PipelineDeps, job: IngestJob): Promise<void> {
  const { db, embedder, extractModel } = deps;
  const log = deps.log.child({ documentId: job.documentId, requestId: job.requestId });
  const started = performance.now();

  const where = and(eq(documents.id, job.documentId), eq(documents.workspaceId, job.workspaceId));
  const [doc] = await db.select().from(documents).where(where);
  if (!doc) {
    log.warn('document no longer exists, skipping');
    return;
  }
  if (!doc.source || !doc.sourceKind) {
    log.warn({ status: doc.status }, 'document has no source to ingest, skipping');
    return;
  }

  await db.update(documents).set({ status: 'processing', error: null }).where(where);

  try {
    const raw = doc.sourceKind === 'pdf' ? await pdfToText(doc.source) : doc.source.toString('utf8');
    const { text, counts } = redactPII(raw, { detectName: doc.type === 'resume' });
    if (text.trim().length < 50) throw new IngestError('There is not enough text to analyse.');

    const extraction =
      doc.type === 'resume'
        ? await extractProfile(extractModel, text)
        : await extractJob(extractModel, text);

    const pieces = chunkDocument(text, doc.type);
    const vectors = await embedder.embedDocuments(pieces.map((c) => embeddingInput(doc.label, c)));

    await db.transaction(async (tx) => {
      await tx.delete(chunks).where(eq(chunks.documentId, doc.id));
      if (pieces.length > 0) {
        await tx.insert(chunks).values(
          pieces.map((c, i) => ({
            documentId: doc.id,
            workspaceId: doc.workspaceId,
            section: c.section,
            position: c.position,
            content: c.content,
            embedding: vectors[i] ?? [],
          })),
        );
      }
      await tx
        .update(documents)
        .set({ status: 'ready', extracted: extraction.data, source: null, error: null })
        .where(where);
    });

    log.info(
      {
        type: doc.type,
        chunks: pieces.length,
        redactions: counts,
        inputTokens: extraction.usage.inputTokens,
        outputTokens: extraction.usage.outputTokens,
        ms: Math.round(performance.now() - started),
      },
      'document ingested',
    );
  } catch (err) {
    const llm = describeLlmError(err, deps.provider);
    const permanent = err instanceof IngestError || llm?.permanent === true;
    const userMessage =
      err instanceof IngestError
        ? err.userMessage
        : (llm?.message ?? 'Processing failed. Please try again.');
    await db.update(documents).set({ status: 'failed', error: userMessage }).where(where);
    if (permanent) {
      log.warn({ reason: userMessage }, 'document rejected');
      return; // the input or the setup has to change; retrying will not help
    }
    log.error({ err }, 'ingestion failed');
    throw err; // let pg-boss retry transient failures
  }
}
