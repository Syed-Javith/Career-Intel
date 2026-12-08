import { canonicalSkill, cosineSimilarity, impliedSkills, type Job, type Profile } from '@ci/core';

/**
 * Deterministic fit analysis: which job requirements the resume covers.
 *
 * 1. Exact match on canonical skill names ("JS" == "JavaScript").
 * 2. A resume skill that implies it (PostgreSQL implies SQL, see skills.ts).
 * 3. Otherwise, the closest resume skill by embedding similarity.
 *
 * Thresholds come from scripts/calibrate-skills.ts. On bare skill names,
 * bge-small scores Java~JavaScript at 0.83 and PostgreSQL~MySQL at 0.84, so
 * anything below 0.90 is not trusted as a match. 0.85-0.90 is "partial":
 * related, worth checking. A missed match costs less than a false one: the
 * chat can still find nuance in the resume text, but a wrong "you have this"
 * hides a real gap.
 */
export const SKILL_MATCH = 0.9;
export const SKILL_PARTIAL = 0.85;

const WEIGHT = { required: 2, preferred: 1 } as const;
const CREDIT = { matched: 1, partial: 0.5, missing: 0 } as const;

export type MatchStatus = keyof typeof CREDIT;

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

export interface FitResult {
  /** 0-100, weighted: required counts double, partial counts half. */
  score: number;
  counts: Record<MatchStatus, number>;
  experience: { required: number | null; candidate: number | null; meets: boolean | null };
  requirements: RequirementMatch[];
}

/** Vectors for canonical skill names, keyed by canonicalSkill(name). */
export type SkillVectors = ReadonlyMap<string, number[]>;

export function compareFit(profile: Profile, job: Job, vectors: SkillVectors): FitResult {
  const resume = profile.skills.map((s) => ({ ...s, canonical: canonicalSkill(s.name) }));
  const counts: FitResult['counts'] = { matched: 0, partial: 0, missing: 0 };
  let earned = 0;
  let total = 0;

  const requirements = job.requirements.map((req): RequirementMatch => {
    const canonical = canonicalSkill(req.skill);
    const exact = resume.find((s) => s.canonical === canonical);
    const implied = exact ? undefined : resume.find((s) => impliedSkills(s.canonical).includes(canonical));

    let match: Pick<RequirementMatch, 'status' | 'matchedBy' | 'resumeSkill' | 'evidence' | 'similarity'>;
    if (exact) {
      match = { status: 'matched', matchedBy: 'exact', resumeSkill: exact.name, evidence: exact.evidence, similarity: 1 };
    } else if (implied) {
      match = { status: 'matched', matchedBy: 'implied', resumeSkill: implied.name, evidence: implied.evidence, similarity: null };
    } else {
      const target = vectors.get(canonical);
      let best: { skill: (typeof resume)[number]; sim: number } | null = null;
      for (const skill of resume) {
        const v = vectors.get(skill.canonical);
        if (!target || !v) continue;
        const sim = cosineSimilarity(target, v);
        if (!best || sim > best.sim) best = { skill, sim };
      }
      const sim = best ? Number(best.sim.toFixed(3)) : null;
      const status: MatchStatus =
        sim !== null && sim >= SKILL_MATCH ? 'matched' : sim !== null && sim >= SKILL_PARTIAL ? 'partial' : 'missing';
      match =
        status === 'missing' || !best
          ? { status, matchedBy: null, resumeSkill: null, evidence: null, similarity: sim }
          : { status, matchedBy: 'semantic', resumeSkill: best.skill.name, evidence: best.skill.evidence, similarity: sim };
    }

    counts[match.status]++;
    total += WEIGHT[req.importance];
    earned += WEIGHT[req.importance] * CREDIT[match.status];
    return { skill: req.skill, importance: req.importance, detail: req.detail, ...match };
  });

  const requiredYears = job.minYearsExperience;
  const candidateYears = profile.totalYearsExperience;
  return {
    score: total === 0 ? 0 : Math.round((100 * earned) / total),
    counts,
    experience: {
      required: requiredYears,
      candidate: candidateYears,
      meets: requiredYears === null || candidateYears === null ? null : candidateYears >= requiredYears,
    },
    requirements,
  };
}

/** Every canonical skill name compareFit will need a vector for. */
export function skillNamesFor(profile: Profile, jobs: Job[]): string[] {
  const names = new Set<string>();
  for (const s of profile.skills) names.add(canonicalSkill(s.name));
  for (const job of jobs) for (const r of job.requirements) names.add(canonicalSkill(r.skill));
  return [...names];
}
