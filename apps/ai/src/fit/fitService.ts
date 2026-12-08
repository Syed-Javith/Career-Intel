import type { Db, Embedder, Job } from '@ci/core';
import { getReadyJobs, getReadyResume, type ReadyDocument } from '../repo.ts';
import { compareFit, skillNamesFor, type FitResult } from './compareFit.ts';

export interface JobFit {
  documentId: string;
  label: string;
  title: string;
  company: string | null;
  fit: FitResult;
}

/**
 * Loads the extracted resume and jobs, makes sure every skill name has a
 * vector, and runs the pure compareFit for each job. Skill-name vectors are
 * cached in memory: the same few hundred names come up again and again.
 */
export class FitService {
  private readonly cache = new Map<string, number[]>();
  private static readonly MAX_CACHE = 5000;

  constructor(
    private readonly db: Db,
    private readonly embedder: Embedder,
  ) {}

  async forWorkspace(workspaceId: string, onlyJobId?: string): Promise<JobFit[] | null> {
    const resume = await getReadyResume(this.db, workspaceId);
    if (!resume) return null;
    const jobs = (await getReadyJobs(this.db, workspaceId)).filter((j) => !onlyJobId || j.id === onlyJobId);
    await this.ensureVectors(skillNamesFor(resume.data, jobs.map((j) => j.data)));
    return jobs.map((job) => this.toJobFit(job, compareFit(resume.data, job.data, this.cache)));
  }

  private toJobFit(job: ReadyDocument<Job>, fit: FitResult): JobFit {
    return { documentId: job.id, label: job.label, title: job.data.title, company: job.data.company, fit };
  }

  private async ensureVectors(names: string[]): Promise<void> {
    const missing = names.filter((n) => !this.cache.has(n));
    if (missing.length === 0) return;
    const vectors = await this.embedder.embedDocuments(missing);
    if (this.cache.size + missing.length > FitService.MAX_CACHE) this.cache.clear();
    missing.forEach((name, i) => {
      const v = vectors[i];
      if (v) this.cache.set(name, v);
    });
  }
}
