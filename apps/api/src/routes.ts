import { randomUUID } from 'node:crypto';
import { Router } from 'express';
import { z } from 'zod';
import { INGEST_QUEUE, type IngestJob } from '@ci/core';
import type { AppDeps } from './app.ts';
import { relayChat } from './aiClient.ts';
import { HttpError, parse, route, validateBody, workspaceOf } from './http.ts';
import { limitPerWorkspace, pdfUpload, requireWorkspace } from './middleware.ts';
import * as repo from './repo.ts';

const ResumeText = z.object({ text: z.string().trim().min(200, 'Paste the whole resume (at least 200 characters)').max(50_000) });
const IdParam = z.object({ id: z.string().uuid() });
const ChatBody = z.object({ message: z.string().trim().min(1).max(2000) });

export function createRouter(deps: AppDeps): Router {
  const { db, boss, config } = deps;
  const router = Router();
  const JobBody = z.object({ text: z.string().trim().min(100, 'Paste the whole job posting (at least 100 characters)').max(config.MAX_JOB_TEXT_CHARS) });

  async function enqueue(job: IngestJob): Promise<void> {
    await boss.send(INGEST_QUEUE, job, { singletonKey: job.documentId });
  }

  // --- workspace (the only route that does not need an existing workspace) ---
  router.post('/workspaces', route(async (_req, res) => {
    const id = randomUUID();
    await repo.createWorkspace(db, id);
    res.status(201).json({ id });
  }));

  router.use(requireWorkspace(db));

  router.delete('/workspace', route(async (req, res) => {
    await repo.deleteWorkspace(db, workspaceOf(req));
    res.status(204).end();
  }));

  // --- documents ---
  router.get('/documents', route(async (req, res) => {
    res.json({ documents: await repo.listDocuments(db, workspaceOf(req)) });
  }));

  router.post(
    '/documents/resume',
    limitPerWorkspace(10, 10),
    pdfUpload(config.MAX_UPLOAD_BYTES),
    route(async (req, res) => {
      const workspaceId = workspaceOf(req);
      let source: Buffer;
      let sourceKind: 'pdf' | 'text';
      if (req.file) {
        const isPdf = req.file.buffer.subarray(0, 5).toString('latin1') === '%PDF-';
        if (!isPdf) throw new HttpError(415, 'unsupported_file', 'Only PDF files are supported. You can also paste the text.');
        source = req.file.buffer;
        sourceKind = 'pdf';
      } else {
        source = Buffer.from(parse(ResumeText, req.body).text, 'utf8');
        sourceKind = 'text';
      }
      const id = await repo.insertDocument(db, workspaceId, { type: 'resume', label: 'Resume', sourceKind, source });
      await enqueue({ documentId: id, workspaceId, requestId: String(req.id) });
      res.status(202).json({ id, status: 'queued' });
    }),
  );

  router.post(
    '/documents/jobs',
    limitPerWorkspace(30, 10),
    validateBody(JobBody),
    route(async (req, res) => {
      const workspaceId = workspaceOf(req);
      const { text } = req.body as z.infer<typeof JobBody>;
      if ((await repo.countJobs(db, workspaceId)) >= config.MAX_JOBS_PER_WORKSPACE) {
        throw new HttpError(409, 'too_many_jobs', `You can compare up to ${config.MAX_JOBS_PER_WORKSPACE} jobs. Remove one first.`);
      }
      const label = await repo.nextJobLabel(db, workspaceId);
      const id = await repo.insertDocument(db, workspaceId, {
        type: 'job',
        label,
        sourceKind: 'text',
        source: Buffer.from(text, 'utf8'),
      });
      await enqueue({ documentId: id, workspaceId, requestId: String(req.id) });
      res.status(202).json({ id, label, status: 'queued' });
    }),
  );

  router.delete('/documents/:id', route(async (req, res) => {
    const { id } = parse(IdParam, req.params);
    const deleted = await repo.deleteDocument(db, workspaceOf(req), id);
    if (!deleted) throw new HttpError(404, 'not_found', 'Document not found');
    res.status(204).end();
  }));

  // --- fit dashboard ---
  router.get('/fit', route(async (req, res) => {
    let response: Response;
    try {
      response = await deps.ai.fit({ workspaceId: workspaceOf(req), requestId: String(req.id) });
    } catch {
      throw new HttpError(503, 'ai_unavailable', 'Fit scores are unavailable right now. Please try again in a minute.');
    }
    if (!response.ok) {
      req.log.error({ status: response.status }, 'ai fit call failed');
      throw new HttpError(503, 'ai_unavailable', 'Fit scores are unavailable right now. Please try again in a minute.');
    }
    res.json(await response.json());
  }));

  // --- chat ---
  router.get('/messages', route(async (req, res) => {
    res.json({ messages: await repo.listMessages(db, workspaceOf(req)) });
  }));

  router.post(
    '/chat',
    limitPerWorkspace(20, 1),
    validateBody(ChatBody),
    route(async (req, res) => {
      const { message } = req.body as z.infer<typeof ChatBody>;
      const controller = new AbortController();
      // Stop paying for tokens if the user closes the tab mid-answer.
      res.on('close', () => {
        if (!res.writableEnded) controller.abort();
      });

      res.writeHead(200, {
        'Content-Type': 'text/event-stream; charset=utf-8',
        'Cache-Control': 'no-cache, no-transform',
        Connection: 'keep-alive',
        'X-Accel-Buffering': 'no',
      });
      // The ai service runs the turn; the api relays its events. Closing the tab
      // aborts the relay, which closes the ai connection and stops the turn there.
      const outcome = await relayChat(
        deps.ai,
        { workspaceId: workspaceOf(req), requestId: String(req.id), message, signal: controller.signal },
        { write: (chunk) => res.write(chunk) },
      );
      if (typeof outcome === 'object') req.log.error({ reason: outcome.failed }, 'ai chat relay failed');
      res.end();
    }),
  );

  return router;
}
