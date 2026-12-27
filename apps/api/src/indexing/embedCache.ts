import type { DB } from '../db/connection.js';
import type { Embedder } from './embedder.js';
import { sha256 } from './documentText.js';

export const textHashFor = (text: string, model: string, enrichVersion: string): string =>
  sha256(`${text}\u0000${model}\u0000${enrichVersion}`);

const toBlob = (v: number[]) => Buffer.from(new Float32Array(v).buffer);
const fromBlob = (b: Buffer) => Array.from(new Float32Array(b.buffer, b.byteOffset, b.byteLength / 4));

export interface EmbedStats { embedCalls: number; embedded: number; tokens: number }

/**
 * Vectors for (hash -> text), served from embedding_cache where possible; only unseen hashes go to the embedder.
 * Newly computed vectors are cached immediately so a crash mid-run never re-pays for them.
 */
export async function vectorsFor(db: DB, embedder: Embedder, texts: Map<string, string>, stats: EmbedStats): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  const get = db.prepare('SELECT vector FROM embedding_cache WHERE text_hash = ? AND model = ?');
  const missing: string[] = [];
  for (const h of texts.keys()) {
    const row = get.get(h, embedder.model) as { vector: Buffer } | undefined;
    if (row) out.set(h, fromBlob(row.vector));
    else missing.push(h);
  }
  if (missing.length) {
    const vecs = await embedder.embed(missing.map((h) => texts.get(h)!));
    stats.embedCalls += Math.ceil(missing.length / 64);
    stats.embedded += missing.length;
    stats.tokens += missing.reduce((s, h) => s + Math.ceil(texts.get(h)!.length / 4), 0);
    const put = db.prepare('INSERT OR REPLACE INTO embedding_cache (text_hash, model, vector, created_at) VALUES (?,?,?,?)');
    db.transaction(() => missing.forEach((h, i) => { put.run(h, embedder.model, toBlob(vecs[i]), Date.now()); out.set(h, vecs[i]); }))();
  }
  return out;
}
