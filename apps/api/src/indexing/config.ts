import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';

/** Tiny .env parser (KEY=VALUE, optional quotes, # comments). Never overrides existing env vars. */
export function parseEnv(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    else v = v.replace(/\s+#.*$/, '');
    out[m[1]] = v;
  }
  return out;
}

let loaded = false;
export function loadEnvFiles(): void {
  if (loaded) return;
  loaded = true;
  for (const p of [resolve(process.cwd(), '../.env'), resolve(process.cwd(), '.env')]) {
    if (!existsSync(p)) continue;
    for (const [k, v] of Object.entries(parseEnv(readFileSync(p, 'utf8')))) {
      if (process.env[k] === undefined) process.env[k] = v;
    }
  }
}

/** Bump when the enrichment prompt/vocabulary changes; it is part of every text_hash. */
export const ENRICH_VERSION = 'v1';
export const EMBEDDING_DIMS = 768;

export interface IndexingConfig {
  qdrantUrl: string;
  qdrantApiKey?: string;
  collection: string;
  embeddingModel: string;
  enrichModel: string;
  openrouterKey?: string;
}

export function getConfig(): IndexingConfig {
  loadEnvFiles();
  const e = process.env;
  return {
    qdrantUrl: e.QDRANT_URL || 'http://localhost:6333',
    qdrantApiKey: e.QDRANT_API_KEY || undefined,
    collection: e.QDRANT_COLLECTION || 'dishes_bge_base_v1',
    embeddingModel: e.EMBEDDING_MODEL || 'baai/bge-base-en-v1.5',
    enrichModel: e.ENRICH_MODEL || 'google/gemini-3.5-flash-lite',
    openrouterKey: e.OPENROUTER_API_KEY || undefined,
  };
}
