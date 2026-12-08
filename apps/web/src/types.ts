/**
 * Response shapes from the API. Kept by hand in step with apps/api for now;
 * a shared contract package or generated OpenAPI types would remove the
 * duplication (listed in the README as a next step).
 */

export type DocStatus = 'queued' | 'processing' | 'ready' | 'failed';

export interface Skill {
  name: string;
  evidence: string;
}

export interface Profile {
  headline: string;
  totalYearsExperience: number | null;
  skills: Skill[];
}

export interface JobExtract {
  title: string;
  company: string | null;
  seniority: string;
  minYearsExperience: number | null;
}

export interface DocumentSummary {
  id: string;
  type: 'resume' | 'job';
  label: string;
  status: DocStatus;
  error: string | null;
  extracted: Profile | JobExtract | null;
  createdAt: string;
}

export type MatchStatus = 'matched' | 'partial' | 'missing';

export interface RequirementMatch {
  skill: string;
  importance: 'required' | 'preferred';
  detail: string;
  status: MatchStatus;
  matchedBy: 'exact' | 'implied' | 'semantic' | null;
  resumeSkill: string | null;
  evidence: string | null;
  similarity: number | null;
}

export interface JobFit {
  documentId: string;
  label: string;
  title: string;
  company: string | null;
  fit: {
    score: number;
    counts: Record<MatchStatus, number>;
    experience: { required: number | null; candidate: number | null; meets: boolean | null };
    requirements: RequirementMatch[];
  };
}

export interface Source {
  id: string;
  kind: 'chunk' | 'fit' | 'profile' | 'job';
  label: string;
  snippet: string;
  score?: number;
}

export interface ToolTraceEntry {
  tool: string;
  input: unknown;
  ms: number;
  sources: string[];
  hits?: { chunkId: string; score: number }[];
  error?: string;
}

export interface TurnMeta {
  verified: boolean;
  refused: boolean;
  sources: Source[];
  trace: ToolTraceEntry[];
  usage: { inputTokens: number; outputTokens: number; costUsd: number | null };
  ms: number;
}

export interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: TurnMeta;
  /** Client-only: true while the answer is streaming. */
  pending?: boolean;
  /** Client-only: tool currently running, for the activity line. */
  activity?: string;
  error?: string;
  /** Client-only: the user stopped this answer before it finished. */
  stopped?: boolean;
}
