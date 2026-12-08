import { describe, expect, it } from 'vitest';
import { canonicalSkill, impliedSkills, mentionedSkills } from '../src/skills.ts';

describe('impliedSkills', () => {
  it('lets a specific SQL database imply SQL', () => {
    for (const db of ['PostgreSQL', 'Postgres', 'MySQL', 'SQL Server', 'SQLite', 'Snowflake', 'BigQuery']) {
      expect(impliedSkills(canonicalSkill(db)), db).toContain('sql');
    }
  });

  it('implies the language under a superset or framework', () => {
    expect(impliedSkills('typescript')).toContain('javascript');
    expect(impliedSkills(canonicalSkill('Next.js'))).toContain('react');
  });

  it('never implies the specific from the general', () => {
    expect(impliedSkills('sql')).toEqual([]);
    expect(impliedSkills('javascript')).toEqual([]);
  });

  it('does not treat non-SQL stores as SQL', () => {
    expect(impliedSkills('mongodb')).not.toContain('sql');
    expect(impliedSkills('redis')).not.toContain('sql');
  });
});

describe('canonicalSkill: REST', () => {
  it('treats the common ways of writing REST APIs as one skill', () => {
    for (const name of ['REST API design', 'RESTful APIs', 'REST APIs', 'RESTful API design', 'REST services']) {
      expect(canonicalSkill(name), name).toBe(canonicalSkill('REST API'));
    }
  });
});

describe('mentionedSkills', () => {
  it('finds skills named in passing, such as in a project line', () => {
    const found = mentionedSkills('Queue visualiser: React frontend, Node.js backend, data in Postgres.');
    expect(found).toEqual(expect.arrayContaining(['React', 'Node.js', 'PostgreSQL']));
  });

  it('matches whole names only', () => {
    expect(mentionedSkills('JavaScript and PostgreSQL, deployed with GitHub Actions')).toEqual(
      expect.not.arrayContaining(['Java', 'SQL', 'Git']),
    );
  });

  it('is case-sensitive, so ordinary words are not skills', () => {
    expect(mentionedSkills('Teams that react quickly to incidents')).not.toContain('React');
  });

  it('handles names with symbols and alternate spellings', () => {
    const found = mentionedSkills('Services in C# and C++, on k8s, with REST APIs and CI/CD.');
    expect(found).toEqual(expect.arrayContaining(['C#', 'C++', 'Kubernetes', 'REST API', 'CI/CD']));
  });

  it('never guesses at names that are also common words', () => {
    expect(mentionedSkills('Go live next week; we will Express interest in Spring.')).toEqual([]);
  });

  it('lists each skill once', () => {
    expect(mentionedSkills('React here, React there, ReactJS everywhere').filter((s) => s === 'React')).toHaveLength(1);
  });
});
