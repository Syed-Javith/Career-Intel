import path from 'node:path';

/**
 * Everything that turns text into vectors goes through this interface, so the
 * local model can be swapped for a hosted one without touching callers.
 */
export interface Embedder {
  readonly model: string;
  readonly dimensions: number;
  /** Embed passages (chunks, skill names) for storage. */
  embedDocuments(texts: string[]): Promise<number[][]>;
  /** Embed a search query. Some models (bge) expect a different prefix for queries. */
  embedQuery(text: string): Promise<number[]>;
}

export const EMBEDDING_DIMENSIONS = 384;

/** bge models retrieve better when the query carries this instruction. */
const BGE_QUERY_PREFIX = 'Represent this sentence for searching relevant passages: ';

type Extractor = (
  texts: string[],
  options: { pooling: 'cls' | 'mean'; normalize: boolean },
) => Promise<{ tolist(): number[][] }>;

/**
 * bge-small-en-v1.5 running in-process through transformers.js (ONNX runtime).
 * Free, no API key, works offline after the first download (~35 MB quantized),
 * and deterministic, which keeps tests stable.
 */
export class LocalEmbedder implements Embedder {
  readonly dimensions = EMBEDDING_DIMENSIONS;
  private extractor: Promise<Extractor> | undefined;

  constructor(
    readonly model: string,
    private readonly cacheDir: string,
  ) {}

  private load(): Promise<Extractor> {
    this.extractor ??= (async () => {
      const { pipeline, env } = await import('@huggingface/transformers');
      env.cacheDir = path.resolve(this.cacheDir);
      const pipe = await pipeline('feature-extraction', this.model, { dtype: 'q8' });
      return pipe as unknown as Extractor;
    })();
    return this.extractor;
  }

  /** Load the model up front so the first request is not slow. */
  async warmUp(): Promise<void> {
    await this.embedDocuments(['warm up']);
  }

  async embedDocuments(texts: string[]): Promise<number[][]> {
    if (texts.length === 0) return [];
    const extractor = await this.load();
    const out: number[][] = [];
    // Small batches keep memory flat on long resumes.
    for (let i = 0; i < texts.length; i += 16) {
      const batch = texts.slice(i, i + 16);
      const result = await extractor(batch, { pooling: 'cls', normalize: true });
      out.push(...result.tolist());
    }
    return out;
  }

  async embedQuery(text: string): Promise<number[]> {
    const [vector] = await this.embedDocuments([BGE_QUERY_PREFIX + text]);
    if (!vector) throw new Error('Embedding model returned no vector');
    return vector;
  }
}

/** Cosine similarity. Vectors from LocalEmbedder are normalized, so this is a dot product. */
export function cosineSimilarity(a: number[], b: number[]): number {
  let dot = 0;
  let na = 0;
  let nb = 0;
  for (let i = 0; i < a.length; i++) {
    const x = a[i] ?? 0;
    const y = b[i] ?? 0;
    dot += x * y;
    na += x * x;
    nb += y * y;
  }
  return na === 0 || nb === 0 ? 0 : dot / Math.sqrt(na * nb);
}
