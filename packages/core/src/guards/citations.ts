/**
 * Sources and citation checking for one chat turn.
 *
 * Every tool result the model may cite is registered here and gets a short id
 * (S1, S2...). Short ids are easy for the model to copy exactly, unlike UUIDs.
 * After the answer is complete, checkCitations() verifies that each cited id
 * was really handed to the model in this turn and strips the ones that were not.
 */

export type SourceKind = 'chunk' | 'fit' | 'profile' | 'job';

export interface Source {
  id: string;
  kind: SourceKind;
  /** Human label shown on the citation chip, e.g. "Job #2 · Requirements". */
  label: string;
  /** Redacted passage the chip opens. */
  snippet: string;
  documentId?: string;
  chunkId?: string;
  score?: number;
}

export class SourceRegistry {
  private readonly byKey = new Map<string, Source>();
  private readonly byId = new Map<string, Source>();

  /** Registers a source once per key and returns its id. */
  add(key: string, source: Omit<Source, 'id'>): string {
    const existing = this.byKey.get(key);
    if (existing) return existing.id;
    const id = `S${this.byId.size + 1}`;
    const full = { ...source, id };
    this.byKey.set(key, full);
    this.byId.set(id, full);
    return id;
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get(id: string): Source | undefined {
    return this.byId.get(id);
  }

  all(): Source[] {
    return [...this.byId.values()];
  }
}

export interface CitationCheck {
  /** Answer text with invalid citations removed. */
  text: string;
  /** Valid ids, in order of first use. */
  cited: string[];
  /** Ids the model invented or mistyped. */
  invalid: string[];
  /** False when the answer makes claims but cites nothing valid. */
  verified: boolean;
}

const CITATION = /\[(S\d+(?:\s*,\s*S\d+)*)\]/g;

export function checkCitations(answer: string, registry: Pick<SourceRegistry, 'has'>): CitationCheck {
  const cited: string[] = [];
  const invalid: string[] = [];

  const text = answer
    .replace(CITATION, (_match, group: string) => {
      const ids = group.split(',').map((s) => s.trim());
      const valid = ids.filter((id) => {
        if (registry.has(id)) {
          if (!cited.includes(id)) cited.push(id);
          return true;
        }
        if (!invalid.includes(id)) invalid.push(id);
        return false;
      });
      return valid.length > 0 ? `[${valid.join(', ')}]` : '';
    })
    .replace(/ +([.,;:])/g, '$1');

  // A short refusal or "not in your documents" needs no citation.
  const isNoAnswer = /not in your documents|can't find|cannot find|outside what i can help/i.test(text);
  return { text, cited, invalid, verified: cited.length > 0 || isNoAnswer };
}
