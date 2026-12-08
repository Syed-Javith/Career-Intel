import { describe, expect, it } from 'vitest';
import type { Job, Profile } from '@ci/core';
import { compareFit, skillNamesFor } from '../src/fit/compareFit.ts';

const profile: Profile = {
  headline: 'Backend engineer',
  totalYearsExperience: 4,
  skills: [
    { name: 'JS', evidence: 'built web apps at Acme' },
    { name: 'Postgres', evidence: 'ran the billing DB' },
    { name: 'Docker', evidence: 'containerised services' },
  ],
  roles: [],
  education: [],
  certifications: [],
};

const job: Job = {
  title: 'Platform Engineer',
  company: 'Initech',
  seniority: 'senior',
  minYearsExperience: 5,
  requirements: [
    { skill: 'JavaScript', importance: 'required', detail: 'Strong JavaScript' }, // exact via alias
    { skill: 'Container runtimes', importance: 'required', detail: 'Containers' }, // semantic, strong
    { skill: 'MySQL', importance: 'preferred', detail: 'MySQL a plus' }, // semantic, partial
    { skill: 'Kubernetes', importance: 'required', detail: 'Run k8s in prod' }, // missing
  ],
  responsibilities: [],
};

// Base direction = [1, 0]. Resume skills sit on the base; requirement vectors are placed at
// chosen similarities to the nearest resume skill.
const vectors = new Map<string, number[]>([
  ['javascript', [1, 0]],
  ['postgresql', [0, 1]],
  ['docker', [Math.SQRT1_2, Math.SQRT1_2]],
  ['container runtimes', rotate([Math.SQRT1_2, Math.SQRT1_2], 0.95)],
  ['mysql', rotate([0, 1], 0.87)],
  ['kubernetes', rotate([0, 1], 0.6)],
]);

/** A unit vector with the given cosine similarity to `base` (2-D). */
function rotate(base: number[], sim: number): number[] {
  const angle = Math.acos(sim);
  const [x = 0, y = 0] = base;
  return [x * Math.cos(angle) - y * Math.sin(angle), x * Math.sin(angle) + y * Math.cos(angle)];
}

describe('compareFit', () => {
  const result = compareFit(profile, job, vectors);
  const by = (skill: string) => result.requirements.find((r) => r.skill === skill);

  it('matches canonical names exactly, regardless of spelling', () => {
    expect(by('JavaScript')).toMatchObject({ status: 'matched', matchedBy: 'exact', resumeSkill: 'JS' });
  });

  it('matches semantically above the match threshold, with evidence', () => {
    expect(by('Container runtimes')).toMatchObject({
      status: 'matched',
      matchedBy: 'semantic',
      resumeSkill: 'Docker',
      evidence: 'containerised services',
    });
  });

  it('marks near-misses as partial', () => {
    expect(by('MySQL')).toMatchObject({ status: 'partial', resumeSkill: 'Postgres', similarity: 0.87 });
  });

  it('marks unrelated requirements as missing', () => {
    expect(by('Kubernetes')).toMatchObject({ status: 'missing', resumeSkill: null });
  });

  it('weights required skills double and partial matches half', () => {
    // earned = 2 (JS) + 2 (containers) + 0.5 (MySQL partial, weight 1) + 0 (k8s) = 4.5 of 7
    expect(result.score).toBe(Math.round((100 * 4.5) / 7));
    expect(result.counts).toEqual({ matched: 2, partial: 1, missing: 1 });
  });

  it('compares years of experience', () => {
    expect(result.experience).toEqual({ required: 5, candidate: 4, meets: false });
  });

  it('is deterministic', () => {
    expect(compareFit(profile, job, vectors)).toEqual(result);
  });

  it('treats a requirement with no vector as missing rather than guessing', () => {
    const r = compareFit(profile, { ...job, requirements: [{ skill: 'Rust', importance: 'required', detail: '' }] }, vectors);
    expect(r.requirements[0]?.status).toBe('missing');
    expect(r.score).toBe(0);
  });

  it('counts a specific skill as evidence of the broader one it implies', () => {
    const r = compareFit(profile, { ...job, requirements: [{ skill: 'SQL', importance: 'required', detail: 'Strong SQL' }] }, vectors);
    expect(r.requirements[0]).toMatchObject({
      status: 'matched',
      matchedBy: 'implied',
      resumeSkill: 'Postgres',
      evidence: 'ran the billing DB',
    });
  });

  it('does not imply the other way: SQL on a resume is not PostgreSQL', () => {
    const sqlOnly: Profile = { ...profile, skills: [{ name: 'SQL', evidence: 'reports' }] };
    const r = compareFit(sqlOnly, { ...job, requirements: [{ skill: 'PostgreSQL', importance: 'required', detail: '' }] }, new Map());
    expect(r.requirements[0]).toMatchObject({ status: 'missing', matchedBy: null });
  });

  it('prefers an exact match over an implied one', () => {
    const both: Profile = { ...profile, skills: [...profile.skills, { name: 'SQL', evidence: 'wrote reports' }] };
    const r = compareFit(both, { ...job, requirements: [{ skill: 'SQL', importance: 'required', detail: '' }] }, vectors);
    expect(r.requirements[0]).toMatchObject({ matchedBy: 'exact', resumeSkill: 'SQL' });
  });

  it('scores a job with no requirements as 0 instead of dividing by zero', () => {
    expect(compareFit(profile, { ...job, requirements: [] }, vectors).score).toBe(0);
  });
});

describe('skillNamesFor', () => {
  it('collects unique canonical names across resume and jobs', () => {
    expect(skillNamesFor(profile, [job]).sort()).toEqual(
      ['container runtimes', 'docker', 'javascript', 'kubernetes', 'mysql', 'postgresql'].sort(),
    );
  });
});
