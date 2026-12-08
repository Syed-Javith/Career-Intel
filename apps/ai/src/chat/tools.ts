import { tool, type ToolSet } from 'ai';
import { z } from 'zod';
import { wrapUntrusted, type Db, type Embedder, type Job, type SourceRegistry } from '@ci/core';
import type { FitService } from '../fit/fitService.ts';
import { getReadyJobs, getReadyResume, searchChunks, type ReadyDocument } from '../repo.ts';

/**
 * The chat tools. They are built per request and close over the workspace id,
 * so the model can only ever reach this workspace's data: no tool takes a
 * workspace id as input. All tools are read-only.
 *
 * Each tool registers what it returns in the turn's SourceRegistry and hands
 * the model short source ids to cite. Document-derived text is wrapped with
 * wrapUntrusted() so the model treats it as data.
 */

/** Below this cosine similarity a chunk is noise, not evidence (see README for calibration). */
export const SEARCH_MIN_SCORE = 0.5;
export const SEARCH_LIMIT = 6;

export interface ToolTraceEntry {
  tool: string;
  input: unknown;
  ms: number;
  sources: string[];
  /** Retrieval scores, for the trace panel and the logs. */
  hits?: { chunkId: string; score: number }[];
  error?: string;
}

export interface ToolContext {
  db: Db;
  embedder: Embedder;
  fit: FitService;
  workspaceId: string;
  sources: SourceRegistry;
  trace: ToolTraceEntry[];
}

const JobRef = z
  .string()
  .min(1)
  .max(120)
  .describe('The job label, e.g. "Job #2". A title or company name also works.');

/** Resolves "Job #2", "2", a title or a company to one of this workspace's jobs. */
export function resolveJob(ref: string, jobs: ReadyDocument<Job>[]): ReadyDocument<Job> | undefined {
  const number = /#?\s*(\d+)\s*$/.exec(ref.trim())?.[1];
  if (number) {
    const byLabel = jobs.find((j) => j.label === `Job #${number}`);
    if (byLabel) return byLabel;
  }
  const needle = ref.toLowerCase();
  return jobs.find(
    (j) =>
      j.id === ref ||
      j.data.title.toLowerCase().includes(needle) ||
      (j.data.company?.toLowerCase().includes(needle) ?? false),
  );
}

async function traced<T>(
  ctx: ToolContext,
  name: string,
  input: unknown,
  run: (entry: ToolTraceEntry) => Promise<T>,
): Promise<T> {
  const entry: ToolTraceEntry = { tool: name, input, ms: 0, sources: [] };
  const started = performance.now();
  try {
    return await run(entry);
  } catch (err) {
    entry.error = err instanceof Error ? err.message : String(err);
    throw err;
  } finally {
    entry.ms = Math.round(performance.now() - started);
    ctx.trace.push(entry);
  }
}

function notFound(ref: string, jobs: ReadyDocument<Job>[]): string {
  const labels = jobs.map((j) => `${j.label} (${j.data.title})`).join(', ') || 'none';
  return `No ready job matches "${ref}". Ready jobs: ${labels}.`;
}

export function createTools(ctx: ToolContext): ToolSet {
  return {
    getProfile: tool({
      description:
        "The candidate's extracted resume profile: headline, years of experience, skills with evidence, roles, education.",
      inputSchema: z.object({}),
      execute: (input) =>
        traced(ctx, 'getProfile', input, async (entry) => {
          const resume = await getReadyResume(ctx.db, ctx.workspaceId);
          if (!resume) return 'No processed resume yet. Ask the user to upload one.';
          const p = resume.data;
          const id = ctx.sources.add(`profile:${resume.id}`, {
            kind: 'profile',
            label: 'Resume · Profile',
            snippet: `${p.headline}\nSkills: ${p.skills.map((s) => s.name).join(', ')}`,
            documentId: resume.id,
          });
          entry.sources.push(id);
          return wrapUntrusted(JSON.stringify(p, null, 1), { id, source: 'Resume · Profile' });
        }),
    }),

    getJob: tool({
      description: 'One job posting as extracted: title, seniority, years required, requirements, responsibilities.',
      inputSchema: z.object({ job: JobRef }),
      execute: (input) =>
        traced(ctx, 'getJob', input, async (entry) => {
          const jobs = await getReadyJobs(ctx.db, ctx.workspaceId);
          const job = resolveJob(input.job, jobs);
          if (!job) return notFound(input.job, jobs);
          const id = ctx.sources.add(`job:${job.id}`, {
            kind: 'job',
            label: `${job.label} · Posting`,
            snippet: `${job.data.title}${job.data.company ? ` at ${job.data.company}` : ''}\n` +
              job.data.requirements.map((r) => `${r.importance === 'required' ? '•' : '○'} ${r.detail}`).join('\n'),
            documentId: job.id,
          });
          entry.sources.push(id);
          return wrapUntrusted(JSON.stringify({ label: job.label, ...job.data }, null, 1), {
            id,
            source: `${job.label} · Posting`,
          });
        }),
    }),

    compareFit: tool({
      description:
        'Deterministic skill-gap analysis for one job: each requirement marked matched, partial or missing with resume evidence, a 0-100 fit score, and years of experience vs required.',
      inputSchema: z.object({ job: JobRef }),
      execute: (input) =>
        traced(ctx, 'compareFit', input, async (entry) => {
          const jobs = await getReadyJobs(ctx.db, ctx.workspaceId);
          const job = resolveJob(input.job, jobs);
          if (!job) return notFound(input.job, jobs);
          const [result] = (await ctx.fit.forWorkspace(ctx.workspaceId, job.id)) ?? [];
          if (!result) return 'No processed resume yet. Ask the user to upload one.';
          const { fit } = result;
          const id = ctx.sources.add(`fit:${job.id}`, {
            kind: 'fit',
            label: `${job.label} · Fit analysis`,
            snippet:
              `Fit ${fit.score}/100: ${fit.counts.matched} matched, ${fit.counts.partial} partial, ${fit.counts.missing} missing\n` +
              fit.requirements.map((r) => `${r.status.padEnd(7)} ${r.skill}`).join('\n'),
            documentId: job.id,
          });
          entry.sources.push(id);
          return wrapUntrusted(JSON.stringify({ label: job.label, title: job.data.title, ...fit }, null, 1), {
            id,
            source: `${job.label} · Fit analysis`,
          });
        }),
    }),

    searchChunks: tool({
      description:
        'Semantic search over the original resume and job posting text. Returns the most relevant passages with their section. Use it for specifics, wording, and to double-check a skill compareFit marked missing.',
      inputSchema: z.object({
        query: z.string().min(2).max(300).describe('What to look for, in plain words'),
        job: JobRef.optional().describe('Limit the search to one job posting'),
        scope: z.enum(['resume', 'jobs', 'all']).default('all').describe('Which documents to search'),
      }),
      execute: (input) =>
        traced(ctx, 'searchChunks', input, async (entry) => {
          let documentId: string | undefined;
          if (input.job) {
            const jobs = await getReadyJobs(ctx.db, ctx.workspaceId);
            const job = resolveJob(input.job, jobs);
            if (!job) return notFound(input.job, jobs);
            documentId = job.id;
          }
          const vector = await ctx.embedder.embedQuery(input.query);
          const hits = await searchChunks(ctx.db, ctx.workspaceId, vector, {
            documentId,
            type: documentId ? undefined : input.scope === 'resume' ? 'resume' : input.scope === 'jobs' ? 'job' : undefined,
            limit: SEARCH_LIMIT,
            minScore: SEARCH_MIN_SCORE,
          });
          entry.hits = hits.map((h) => ({ chunkId: h.chunkId, score: Number(h.score.toFixed(3)) }));
          if (hits.length === 0) return 'No relevant passages found in the documents.';
          return hits
            .map((h) => {
              const label = `${h.type === 'resume' ? 'Resume' : h.label} · ${h.section}`;
              const id = ctx.sources.add(`chunk:${h.chunkId}`, {
                kind: 'chunk',
                label,
                snippet: h.content,
                documentId: h.documentId,
                chunkId: h.chunkId,
                score: Number(h.score.toFixed(3)),
              });
              entry.sources.push(id);
              return wrapUntrusted(h.content, { id, source: label, relevance: h.score.toFixed(2) });
            })
            .join('\n\n');
        }),
    }),
  };
}
