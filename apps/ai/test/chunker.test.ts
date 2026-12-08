import { describe, expect, it } from 'vitest';
import { chunkDocument, headingOf, MAX_CHUNK_CHARS, splitLong } from '../src/ingest/chunker.ts';

const JD = `Acme is hiring a Senior Platform Engineer.

Responsibilities:
- Own our Kubernetes platform
- Build CI/CD pipelines

Requirements
- 5+ years with Go or Rust
- Production Kubernetes experience

Nice to have
- Terraform

BENEFITS
Remote-first, learning budget.`;

describe('headingOf', () => {
  it.each([
    ['Requirements', 'job', 'Requirements'],
    ['Responsibilities:', 'job', 'Responsibilities'],
    ["What you'll do", 'job', "What You'll Do"],
    ['## Tech stack', 'job', 'Tech Stack'],
    ['WORK HISTORY', 'resume', 'Work History'],
    ['Experience', 'resume', 'Experience'],
  ] as const)('%s (%s) -> %s', (line, type, expected) => {
    expect(headingOf(line, type)).toBe(expected);
  });

  it.each([
    ['- 5+ years with Go or Rust', 'job'],
    ['Acme is hiring a Senior Platform Engineer.', 'job'],
    ['AWS', 'resume'], // too short to be an ALL-CAPS heading
    ['I LOVE BUILDING THINGS!', 'resume'], // sentence punctuation
  ] as const)('%s (%s) is not a heading', (line, type) => {
    expect(headingOf(line, type)).toBeNull();
  });
});

describe('chunkDocument', () => {
  it('keeps each job section together and labels it', () => {
    const chunks = chunkDocument(JD, 'job');
    expect(chunks.map((c) => c.section)).toEqual([
      'Overview',
      'Responsibilities',
      'Requirements',
      'Nice To Have',
      'Benefits',
    ]);
    const req = chunks.find((c) => c.section === 'Requirements');
    expect(req?.content).toContain('Production Kubernetes experience');
    expect(req?.content).not.toContain('Terraform');
  });

  it('numbers positions in order', () => {
    expect(chunkDocument(JD, 'job').map((c) => c.position)).toEqual([0, 1, 2, 3, 4]);
  });

  it('splits a long section into labelled parts under the size limit', () => {
    const roles = Array.from(
      { length: 12 },
      (_, i) => `Engineer at Company ${i}, 2010-2012\n${'Built and shipped services. '.repeat(10)}`,
    ).join('\n\n');
    const chunks = chunkDocument(`[CANDIDATE]\nEngineer\n\nExperience\n${roles}`, 'resume');
    const parts = chunks.filter((c) => c.section.startsWith('Experience'));
    expect(parts.length).toBeGreaterThan(1);
    expect(parts[0]?.section).toBe(`Experience (1/${parts.length})`);
    for (const p of parts) expect(p.content.length).toBeLessThanOrEqual(MAX_CHUNK_CHARS);
    // No role is split across chunks: every chunk starts at a role boundary.
    for (const p of parts) expect(p.content).toMatch(/^Engineer at Company \d+/);
  });

  it('drops empty sections', () => {
    expect(chunkDocument('Skills\n\nEducation\nBSc Computer Science', 'resume')).toEqual([
      { section: 'Education', position: 0, content: 'BSc Computer Science' },
    ]);
  });
});

describe('splitLong', () => {
  it('hard-splits a single paragraph longer than the limit', () => {
    const parts = splitLong('x'.repeat(2500), 1000);
    expect(parts.map((p) => p.length)).toEqual([1000, 1000, 500]);
  });
});
