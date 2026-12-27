import { createHash } from 'node:crypto';
import { AppError } from '../services/errors.js';
import { EMBEDDING_DIMS, getConfig } from './config.js';

export interface Embedder {
  model: string;
  dims: number;
  embed(texts: string[]): Promise<number[][]>;
}

const BATCH = 64;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

export class OpenRouterEmbedder implements Embedder {
  dims = EMBEDDING_DIMS;
  model: string;
  private key: string;
  constructor(opts: { model?: string; apiKey?: string; retries?: number; baseDelayMs?: number } = {}) {
    const c = getConfig();
    this.model = opts.model ?? c.embeddingModel;
    this.key = opts.apiKey ?? c.openrouterKey ?? '';
    this.retries = opts.retries ?? 4;
    this.baseDelay = opts.baseDelayMs ?? 500;
  }
  private retries: number;
  private baseDelay: number;

  async embed(texts: string[]): Promise<number[][]> {
    if (!this.key) throw new Error('OPENROUTER_API_KEY is not set');
    const out: number[][] = [];
    for (let i = 0; i < texts.length; i += BATCH) out.push(...(await this.batch(texts.slice(i, i + BATCH))));
    return out;
  }

  private async batch(input: string[]): Promise<number[][]> {
    for (let attempt = 0; ; attempt++) {
      try {
        const res = await fetch('https://openrouter.ai/api/v1/embeddings', {
          method: 'POST',
          headers: { Authorization: `Bearer ${this.key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ model: this.model, input }),
          signal: AbortSignal.timeout(30_000),
        });
        if (res.status === 429 || res.status >= 500) throw Object.assign(new Error(`embeddings HTTP ${res.status}`), { retry: true });
        if (!res.ok) throw new Error(`embeddings HTTP ${res.status}`);
        const body = (await res.json()) as { data?: { index: number; embedding: number[] }[] };
        const data = [...(body.data ?? [])].sort((a, b) => a.index - b.index);
        if (data.length !== input.length) throw new Error(`embeddings returned ${data.length} vectors for ${input.length} inputs`);
        for (const d of data) {
          if (d.embedding.length !== this.dims) throw new Error(`embedding dims ${d.embedding.length} != ${this.dims}`);
        }
        return data.map((d) => d.embedding);
      } catch (e) {
        const transient = (e as { retry?: boolean }).retry || (e as Error).name === 'TimeoutError' || (e as Error).name === 'TypeError';
        if (!transient || attempt >= this.retries) throw e;
        await sleep(this.baseDelay * 2 ** attempt + Math.random() * 200);
      }
    }
  }
}

/** Deterministic hash-based unit vector; same text => same vector. For tests only. */
export class FakeEmbedder implements Embedder {
  model = 'fake-embedder';
  dims = EMBEDDING_DIMS;
  calls = 0;
  textsEmbedded = 0;
  async embed(texts: string[]): Promise<number[][]> {
    this.calls++;
    this.textsEmbedded += texts.length;
    return texts.map((t) => {
      const v: number[] = [];
      for (let i = 0; v.length < this.dims; i++) {
        const h = createHash('sha256').update(`${i}:${t}`).digest();
        for (let j = 0; j + 1 < h.length && v.length < this.dims; j += 2) v.push(h.readUInt16BE(j) / 32768 - 1);
      }
      const n = Math.sqrt(v.reduce((s, x) => s + x * x, 0)) || 1;
      return v.map((x) => x / n);
    });
  }
}

export function requireIndexingEmbedder(): Embedder {
  if (!getConfig().openrouterKey) throw new AppError('INDEX_UNAVAILABLE', 'OPENROUTER_API_KEY is required for embeddings');
  return new OpenRouterEmbedder();
}
