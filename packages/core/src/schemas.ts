import { z } from 'zod';
import { canonicalSkill, mentionedSkills } from './skills.ts';

/**
 * Shapes the LLM must return when it reads a document. The field descriptions
 * are part of the prompt: they tell the model what goes where.
 *
 * Array lengths are not bounded in the schema: Gemini's constrained decoding
 * rejects nested maxItems as "too many states". The limits are stated in the
 * descriptions and enforced after parsing by capProfile / capJob.
 */
export const EXTRACTION_LIMITS = {
  skills: 60,
  roles: 15,
  highlights: 6,
  education: 6,
  certifications: 10,
  requirements: 40,
  responsibilities: 15,
} as const;
const L = EXTRACTION_LIMITS;

export const SkillSchema = z.object({
  name: z
    .string()
    .describe('Canonical skill name, e.g. "JavaScript" not "JS", "Kubernetes" not "k8s"'),
  evidence: z
    .string()
    .describe('Where the resume shows it, in a few words, e.g. "3 yrs at Acme, built APIs"'),
});

export const RoleSchema = z.object({
  title: z.string(),
  company: z.string(),
  start: z.string().describe('As written, e.g. "Jan 2021"'),
  end: z.string().describe('As written, or "Present"'),
  highlights: z.array(z.string()).describe(`At most ${L.highlights}`),
});

export const ProfileSchema = z.object({
  headline: z.string().describe('One line: current role and focus. No name or contact details.'),
  totalYearsExperience: z.number().nullable().describe('Best estimate from the dates, or null'),
  skills: z.array(SkillSchema).describe(`At most ${L.skills}, most relevant first`),
  roles: z.array(RoleSchema).describe(`At most ${L.roles}, most recent first`),
  education: z.array(z.string()).describe(`At most ${L.education}`),
  certifications: z.array(z.string()).describe(`At most ${L.certifications}`),
});
export type Profile = z.infer<typeof ProfileSchema>;

/** Enforces EXTRACTION_LIMITS on a parsed profile. Pure. */
export function capProfile(p: Profile): Profile {
  return {
    ...p,
    skills: p.skills.slice(0, L.skills),
    roles: p.roles.slice(0, L.roles).map((r) => ({ ...r, highlights: r.highlights.slice(0, L.highlights) })),
    education: p.education.slice(0, L.education),
    certifications: p.certifications.slice(0, L.certifications),
  };
}

/**
 * Adds the skills the resume text names that the extraction left out (see
 * mentionedSkills), after the extracted ones and within the skills limit.
 * Extraction is not fully repeatable: a skill named only in a project line is
 * kept on some runs and dropped on others. Pure.
 */
export function withMentionedSkills(p: Profile, text: string): Profile {
  const have = new Set(p.skills.map((s) => canonicalSkill(s.name)));
  const added = mentionedSkills(text)
    .filter((name) => !have.has(canonicalSkill(name)))
    .map((name) => ({ name, evidence: 'Named in the resume text' }));
  return { ...p, skills: [...p.skills, ...added].slice(0, L.skills) };
}

export const RequirementSchema = z.object({
  skill: z.string().describe('Canonical skill name, same naming rules as resume skills'),
  importance: z.enum(['required', 'preferred']),
  detail: z.string().describe('The requirement as the posting states it, shortened'),
});
export type Requirement = z.infer<typeof RequirementSchema>;

export const JobSchema = z.object({
  title: z.string(),
  company: z.string().nullable(),
  seniority: z.enum(['intern', 'junior', 'mid', 'senior', 'lead', 'principal', 'unknown']),
  minYearsExperience: z.number().nullable(),
  requirements: z.array(RequirementSchema).describe(`At most ${L.requirements}`),
  responsibilities: z.array(z.string()).describe(`At most ${L.responsibilities}`),
});
export type Job = z.infer<typeof JobSchema>;

/** Enforces EXTRACTION_LIMITS on a parsed job. Pure. */
export function capJob(j: Job): Job {
  return {
    ...j,
    requirements: j.requirements.slice(0, L.requirements),
    responsibilities: j.responsibilities.slice(0, L.responsibilities),
  };
}

export type DocumentType = 'resume' | 'job';
export type DocumentStatus = 'queued' | 'processing' | 'ready' | 'failed';

/** Payload on the ingestion queue. Validated by the ai ingestion role before use. */
export const IngestJobSchema = z.object({
  documentId: z.string().uuid(),
  workspaceId: z.string().uuid(),
  requestId: z.string().optional(),
});
export type IngestJob = z.infer<typeof IngestJobSchema>;

export const INGEST_QUEUE = 'ingest-document';
