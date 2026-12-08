import { Writable } from 'node:stream';
import { describe, expect, it } from 'vitest';
import { detectName, redactPII } from '../src/guards/redact.ts';
import { createLogger } from '../src/logger.ts';

const RESUME = `Priya Raman
Senior Backend Engineer
priya.raman@example.com | +1 (415) 555-0134 | linkedin.com/in/priya-raman
221 Baker Street, San Francisco

EXPERIENCE
Acme Corp, 2019-2023: built Node.js services on AWS. Priya Raman led the payments team.
Version 2.10.3 of the SDK shipped in 2021.`;

describe('redactPII', () => {
  const { text, counts } = redactPII(RESUME, { detectName: true });

  it('removes email, phone, profile URL, address and the candidate name', () => {
    expect(text).not.toContain('priya.raman@example.com');
    expect(text).not.toContain('555-0134');
    expect(text).not.toContain('linkedin.com/in/priya-raman');
    expect(text).not.toContain('221 Baker Street');
    expect(text).not.toMatch(/Priya Raman/i);
    expect(counts).toMatchObject({ email: 1, phone: 1, url: 1, address: 1, name: 2 });
  });

  it('keeps the content that matters for matching', () => {
    expect(text).toContain('Senior Backend Engineer');
    expect(text).toContain('2019-2023');
    expect(text).toContain('Version 2.10.3');
    expect(text).toContain('Node.js services on AWS');
  });

  it('does not touch names when name detection is off (job descriptions)', () => {
    const jd = 'Jane Doe Hiring\nWe need a TypeScript engineer.';
    expect(redactPII(jd).text).toContain('Jane Doe');
  });
});

describe('detectName', () => {
  it.each([
    ['Priya Raman\nEngineer', 'Priya Raman'],
    ['  \nJOHN O’NEIL SMITH\n', 'JOHN O’NEIL SMITH'],
    ['Summary of qualifications for this role\n', null],
    ['Résumé 2024\n', null],
  ])('%j -> %j', (input, expected) => {
    expect(detectName(input)).toBe(expected);
  });
});

describe('logger', () => {
  it('drops document text and contact fields from log lines', () => {
    const lines: string[] = [];
    const sink = new Writable({
      write(chunk: Buffer, _enc, done) {
        lines.push(chunk.toString());
        done();
      },
    });
    const log = createLogger('test', sink);
    log.info(
      { documentId: 'd1', text: RESUME, chunk: { content: 'priya.raman@example.com' }, email: 'x@y.z' },
      'ingested',
    );
    const line = lines.join('');
    expect(line).toContain('"documentId":"d1"');
    expect(line).not.toContain('priya');
    expect(line).not.toContain('x@y.z');
  });
});
