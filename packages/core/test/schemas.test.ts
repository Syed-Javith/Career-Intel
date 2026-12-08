import { describe, expect, it } from 'vitest';
import { capJob, capProfile, EXTRACTION_LIMITS, ProfileSchema, withMentionedSkills, type Job, type Profile } from '../src/schemas.ts';

const many = <T>(n: number, make: (i: number) => T): T[] => Array.from({ length: n }, (_, i) => make(i));

describe('capProfile', () => {
  it('trims every list to its limit, keeping the first entries', () => {
    const profile: Profile = {
      headline: 'Engineer',
      totalYearsExperience: 5,
      skills: many(80, (i) => ({ name: `S${i}`, evidence: 'x' })),
      roles: many(20, (i) => ({ title: `R${i}`, company: 'C', start: '2020', end: 'Present', highlights: many(9, String) })),
      education: many(8, String),
      certifications: many(12, String),
    };
    const capped = capProfile(profile);
    expect(capped.skills).toHaveLength(EXTRACTION_LIMITS.skills);
    expect(capped.skills[0]?.name).toBe('S0');
    expect(capped.roles).toHaveLength(EXTRACTION_LIMITS.roles);
    expect(capped.roles.every((r) => r.highlights.length === EXTRACTION_LIMITS.highlights)).toBe(true);
    expect(capped.education).toHaveLength(EXTRACTION_LIMITS.education);
    expect(capped.certifications).toHaveLength(EXTRACTION_LIMITS.certifications);
  });

  it('leaves short lists alone', () => {
    const profile = ProfileSchema.parse({ headline: 'h', totalYearsExperience: null, skills: [], roles: [], education: ['BSc'], certifications: [] });
    expect(capProfile(profile)).toEqual(profile);
  });
});

describe('capJob', () => {
  it('trims requirements and responsibilities', () => {
    const job: Job = {
      title: 't',
      company: null,
      seniority: 'mid',
      minYearsExperience: null,
      requirements: many(50, (i) => ({ skill: `S${i}`, importance: 'required', detail: 'd' })),
      responsibilities: many(20, String),
    };
    const capped = capJob(job);
    expect(capped.requirements).toHaveLength(EXTRACTION_LIMITS.requirements);
    expect(capped.responsibilities).toHaveLength(EXTRACTION_LIMITS.responsibilities);
  });
});

describe('withMentionedSkills', () => {
  const profile = (skills: string[]): Profile => ({
    headline: 'Engineer',
    totalYearsExperience: 5,
    skills: skills.map((name) => ({ name, evidence: 'Skills section' })),
    roles: [],
    education: [],
    certifications: [],
  });
  const text = ['SKILLS', 'TypeScript, Node.js', 'PROJECTS', 'Queue visualiser: React frontend, Node.js backend.'].join('\n');

  it('adds a skill the resume names but the extraction left out, after the extracted ones', () => {
    const result = withMentionedSkills(profile(['TypeScript', 'Node.js']), text);
    expect(result.skills.map((s) => s.name)).toEqual(['TypeScript', 'Node.js', 'React']);
    expect(result.skills.at(-1)?.evidence).toMatch(/resume/i);
  });

  it('does not duplicate a skill the extraction already has under another spelling', () => {
    const result = withMentionedSkills(profile(['TypeScript', 'NodeJS', 'React.js']), text);
    expect(result.skills.map((s) => s.name)).toEqual(['TypeScript', 'NodeJS', 'React.js']);
  });

  it('stays within the skills limit', () => {
    const full = profile(many(EXTRACTION_LIMITS.skills, (i) => `S${i}`));
    expect(withMentionedSkills(full, text).skills).toHaveLength(EXTRACTION_LIMITS.skills);
  });
});
