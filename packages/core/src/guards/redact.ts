/**
 * PII redaction, run by the ai service's ingestion before any text reaches the LLM, the
 * embedding model or the database. It is regex-based on purpose: predictable,
 * fast, testable, and good enough for the contact block of a resume. It is not
 * a general PII scrubber; the README lists what it misses.
 */

export interface RedactionResult {
  text: string;
  counts: Record<'email' | 'phone' | 'url' | 'address' | 'name', number>;
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
const URL = /\b(?:https?:\/\/|www\.)\S+|\b(?:linkedin\.com|github\.com|gitlab\.com)\/\S+/gi;
// Candidate phone numbers; a match only counts if it holds 9 to 15 digits,
// which keeps date ranges like "2019-2021" and version numbers out.
const PHONE = /(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?|\d{2,5}[\s.-])?\d{3,5}[\s.-]?\d{3,5}\b/g;
const ADDRESS =
  /\b\d{1,5}\s+(?:[A-Z][a-z]+\s){1,3}(?:Street|St|Avenue|Ave|Road|Rd|Lane|Ln|Drive|Dr|Boulevard|Blvd|Way|Court|Ct)\b\.?/g;

/**
 * Resumes almost always open with the candidate's name on its own line. Treat
 * the first non-empty line as the name if it looks like one: 2-4 capitalised
 * words, letters only.
 */
export function detectName(text: string): string | null {
  const first = text
    .split(/\r?\n/)
    .map((l) => l.trim())
    .find((l) => l.length > 0);
  if (!first || first.length > 50) return null;
  const words = first.split(/\s+/);
  if (words.length < 2 || words.length > 4) return null;
  const looksLikeName = words.every((w) => /^[A-Z][A-Za-z'’-]*\.?$/.test(w) || /^[A-Z]+$/.test(w));
  return looksLikeName ? first : null;
}

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

export function redactPII(input: string, options: { detectName?: boolean } = {}): RedactionResult {
  const counts: RedactionResult['counts'] = { email: 0, phone: 0, url: 0, address: 0, name: 0 };
  let text = input;

  if (options.detectName) {
    const name = detectName(text);
    if (name) {
      const re = new RegExp(escapeRegExp(name).replace(/\s+/g, '\\s+'), 'gi');
      text = text.replace(re, () => {
        counts.name++;
        return '[CANDIDATE]';
      });
    }
  }

  text = text.replace(EMAIL, () => {
    counts.email++;
    return '[EMAIL]';
  });
  text = text.replace(URL, () => {
    counts.url++;
    return '[URL]';
  });
  text = text.replace(PHONE, (match) => {
    const digits = match.replace(/\D/g, '').length;
    if (digits < 9 || digits > 15) return match;
    counts.phone++;
    return '[PHONE]';
  });
  text = text.replace(ADDRESS, () => {
    counts.address++;
    return '[ADDRESS]';
  });

  return { text, counts };
}
