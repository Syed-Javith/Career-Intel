import type { DocumentType } from '@ci/core';

/**
 * Section-aware chunking.
 *
 * Resumes and job postings are short and strongly structured. Fixed-size
 * windows would cut a role in half or glue "Requirements" onto "Benefits".
 * Instead: find the section headings, keep each section together, and only
 * split a section when it is long, at paragraph and then line boundaries.
 * Every chunk keeps its section name, which becomes its citation label.
 */

export interface Chunk {
  section: string;
  position: number;
  content: string;
}

export const MAX_CHUNK_CHARS = 1200;

const RESUME_HEADINGS = [
  'summary', 'profile', 'professional summary', 'about me', 'objective',
  'experience', 'work experience', 'professional experience', 'employment', 'employment history', 'work history',
  'skills', 'technical skills', 'core skills', 'key skills', 'core competencies', 'tools', 'technologies',
  'projects', 'personal projects', 'selected projects',
  'education', 'certifications', 'certificates', 'awards', 'achievements', 'publications',
  'languages', 'volunteering', 'volunteer experience', 'interests', 'leadership',
];

const JOB_HEADINGS = [
  'about', 'about us', 'about the company', 'about the role', 'the role', 'role overview', 'overview',
  'job description', 'description', 'summary',
  'responsibilities', 'key responsibilities', 'what you will do', "what you'll do", 'what you will be doing',
  'in this role you will', 'your role', 'day to day',
  'requirements', 'qualifications', 'minimum qualifications', 'basic qualifications', 'required qualifications',
  'required skills', 'must have', 'must haves', 'what you bring', "what you'll bring", 'who you are',
  'about you', 'what we are looking for', "what we're looking for",
  'preferred qualifications', 'nice to have', 'nice to haves', 'bonus points', 'bonus', 'preferred skills',
  'tech stack', 'our stack', 'technologies',
  'benefits', 'what we offer', 'perks', 'compensation', 'salary', 'location',
];

const KNOWN = { resume: new Set(RESUME_HEADINGS), job: new Set(JOB_HEADINGS) };

function normaliseHeading(line: string): string {
  return line
    .toLowerCase()
    .replace(/^#+\s*/, '')
    .replace(/[:*_|•–—-]+/g, ' ')
    .replace(/’/g, "'")
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(s: string): string {
  // Capitalise word starts, but not the letter after an apostrophe ("you'll").
  return s.replace(/(^|[^a-z'])([a-z])/g, (_m, before: string, c: string) => before + c.toUpperCase());
}

/** Returns the section label if the line is a heading, else null. */
export function headingOf(line: string, type: DocumentType): string | null {
  const trimmed = line.trim();
  if (trimmed.length === 0 || trimmed.length > 48) return null;
  const norm = normaliseHeading(trimmed);
  if (KNOWN[type].has(norm)) return titleCase(norm);
  // Markdown heading, or a short ALL-CAPS line ("WORK HISTORY").
  if (/^#{1,4}\s+\S/.test(trimmed)) return titleCase(norm);
  const letters = trimmed.replace(/[^A-Za-z]/g, '');
  const isAllCaps = letters.length >= 4 && letters === letters.toUpperCase();
  if (isAllCaps && !/[.!?]$/.test(trimmed) && trimmed.split(/\s+/).length <= 5) return titleCase(norm);
  return null;
}

/** Splits long text at paragraph, then line, then hard boundaries. */
export function splitLong(text: string, max = MAX_CHUNK_CHARS): string[] {
  if (text.length <= max) return [text];
  const parts: string[] = [];
  let current = '';
  const units = text.split(/\n\s*\n/).flatMap((p) => (p.length > max ? p.split('\n') : [p]));
  for (const unit of units) {
    const pieces = unit.length > max ? unit.match(new RegExp(`[\\s\\S]{1,${max}}`, 'g')) ?? [] : [unit];
    for (const piece of pieces) {
      const joined = current ? `${current}\n\n${piece}` : piece;
      if (joined.length > max && current) {
        parts.push(current);
        current = piece;
      } else {
        current = joined;
      }
    }
  }
  if (current) parts.push(current);
  return parts;
}

/**
 * The text that gets embedded for a chunk. The document label and section go
 * in front, so a query like "Job #2 requirements" lands on Job #2.
 */
export function embeddingInput(documentLabel: string, chunk: Pick<Chunk, 'section' | 'content'>): string {
  return `${documentLabel} · ${chunk.section}\n${chunk.content}`;
}

export function chunkDocument(text: string, type: DocumentType): Chunk[] {
  const sections: { section: string; lines: string[] }[] = [
    { section: type === 'resume' ? 'Header' : 'Overview', lines: [] },
  ];

  for (const line of text.replace(/\r\n/g, '\n').split('\n')) {
    const heading = headingOf(line, type);
    if (heading) {
      sections.push({ section: heading, lines: [] });
    } else {
      sections.at(-1)?.lines.push(line);
    }
  }

  const chunks: Chunk[] = [];
  for (const { section, lines } of sections) {
    const body = lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
    if (body.length === 0) continue;
    const pieces = splitLong(body);
    pieces.forEach((content, i) => {
      chunks.push({
        section: pieces.length > 1 ? `${section} (${i + 1}/${pieces.length})` : section,
        position: chunks.length,
        content,
      });
    });
  }
  return chunks;
}
