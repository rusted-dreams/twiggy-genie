import { z } from 'zod';
import type { DB } from '../db/connection.js';
import { ENRICH_VERSION, getConfig } from './config.js';
import type { Enrichment } from './documentText.js';

export const VOCAB = [
  'light', 'heavy', 'comfort', 'festive', 'dessert', 'snack', 'street-food', 'healthy', 'high-protein', 'fried',
  'grilled', 'rich', 'spicy-forward', 'mild', 'breakfast', 'lunch', 'dinner', 'shareable', 'sweet', 'beverage',
] as const;
const VOCAB_SET = new Set<string>(VOCAB);

export interface NameItem { name: string; cuisine: string }
export type EnrichSource = 'llm' | 'keyword' | 'cache';
export type LlmTagger = (items: NameItem[]) => Promise<Record<string, Enrichment>>;
export interface EnrichResult { map: Map<string, Enrichment>; sources: Record<EnrichSource, number> }

const KEYWORDS: [RegExp, string[]][] = [
  [/dessert|halwa|gulab|jamun|kheer|rasmalai|cake|ice cream|brownie|jalebi|ladoo|payasam|pudding|kulfi|sweet/i, ['dessert', 'sweet']],
  [/lassi|juice|tea|coffee|shake|soda|chai|buttermilk|cola/i, ['beverage']],
  [/biryani|pulao|curry|butter|korma|masala|makhani|tikka|kebab/i, ['rich']],
  [/biryani|thali|combo|platter|family/i, ['shareable', 'heavy']],
  [/salad|soup|steamed|idli|upma|poha|grilled|sprout|khichdi|dalia/i, ['light', 'healthy']],
  [/fry|fried|pakora|pakoda|samosa|vada|bhaji|fries|crispy|manchurian|65/i, ['fried', 'snack']],
  [/tandoori|tikka|kebab|grill|seekh/i, ['grilled', 'high-protein']],
  [/chaat|pav|puri|roll|frankie|bhel|tikki|momo/i, ['street-food', 'snack']],
  [/dosa|idli|upma|poha|paratha|omelette|uttapam/i, ['breakfast']],
  [/paneer|chicken|egg|fish|prawn|mutton|dal|rajma|chole/i, ['high-protein']],
  [/chilli|chettinad|vindaloo|schezwan|spicy|kolhapuri|andhra/i, ['spicy-forward']],
  [/dal|khichdi|curd|rice|rajma|kadhi/i, ['comfort']],
];

export function keywordTag(item: NameItem): Enrichment {
  const tags = new Set<string>();
  for (const [re, ts] of KEYWORDS) if (re.test(item.name)) ts.forEach((t) => tags.add(t));
  if (/dessert/i.test(item.cuisine)) { tags.add('dessert'); tags.add('sweet'); }
  if (/healthy/i.test(item.cuisine)) tags.add('healthy');
  if (/street/i.test(item.cuisine)) tags.add('street-food');
  if (!tags.size) tags.add('lunch');
  return { tags: [...tags].sort(), description: `${item.name}, ${item.cuisine} dish` };
}

const respSchema = z.object({
  items: z.array(z.object({
    name: z.string(),
    tags: z.array(z.string()),
    description: z.string(),
  })),
});

export function parseLlmOutput(text: string): Record<string, Enrichment> {
  const json = text.replace(/^```(?:json)?\s*|\s*```$/g, '').trim();
  const parsed = respSchema.parse(JSON.parse(json));
  const out: Record<string, Enrichment> = {};
  for (const it of parsed.items) {
    const tags = [...new Set(it.tags.map((t) => t.toLowerCase().trim()).filter((t) => VOCAB_SET.has(t)))].sort();
    if (!tags.length) continue;
    out[it.name] = { tags, description: it.description.trim().split(/\s+/).slice(0, 15).join(' ') };
  }
  return out;
}

export function openRouterTagger(): LlmTagger | null {
  const cfg = getConfig();
  if (!cfg.openrouterKey) return null;
  return async (items) => {
    const prompt =
      `You tag restaurant dishes. For each dish below choose 1-5 tags ONLY from: ${VOCAB.join(', ')}. ` +
      `Also write a description of at most 15 words. Respond with JSON only: {"items":[{"name":"<exact dish name>","tags":[...],"description":"..."}]}.\n` +
      `Dishes (name | cuisine):\n` + items.map((i) => `${i.name} | ${i.cuisine}`).join('\n');
    const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${cfg.openrouterKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: cfg.enrichModel, temperature: 0, response_format: { type: 'json_object' },
        messages: [{ role: 'user', content: prompt }],
      }),
      signal: AbortSignal.timeout(60_000),
    });
    if (!res.ok) throw new Error(`enrich HTTP ${res.status}`);
    const body = (await res.json()) as { choices?: { message?: { content?: string } }[] };
    return parseLlmOutput(body.choices?.[0]?.message?.content ?? '');
  };
}

const CHUNK = 40;

/** Tag distinct base names; cached in enrich_cache. LLM failures fall back to the keyword tagger. */
export async function enrichNames(db: DB, items: NameItem[], tagger: LlmTagger | null = openRouterTagger(), persist = true): Promise<EnrichResult> {
  const sources: Record<EnrichSource, number> = { llm: 0, keyword: 0, cache: 0 };
  const map = new Map<string, Enrichment>();
  const distinct = [...new Map(items.map((i) => [i.name, i])).values()];
  const get = db.prepare('SELECT tags, description FROM enrich_cache WHERE base_name = ? AND enrich_version = ?');
  const put = db.prepare('INSERT OR REPLACE INTO enrich_cache (base_name, enrich_version, tags, description, source, created_at) VALUES (?,?,?,?,?,?)');
  const missing: NameItem[] = [];
  for (const it of distinct) {
    const row = get.get(it.name, ENRICH_VERSION) as { tags: string; description: string } | undefined;
    if (row) { map.set(it.name, { tags: JSON.parse(row.tags), description: row.description }); sources.cache++; }
    else missing.push(it);
  }
  for (let i = 0; i < missing.length; i += CHUNK) {
    const chunk = missing.slice(i, i + CHUNK);
    let got: Record<string, Enrichment> = {};
    if (tagger) {
      for (let attempt = 0; attempt < 2; attempt++) {
        try { got = await tagger(chunk); break; } catch { got = {}; }
      }
    }
    for (const it of chunk) {
      const llm = got[it.name];
      const e = llm ?? keywordTag(it);
      const src: EnrichSource = llm ? 'llm' : 'keyword';
      sources[src]++;
      map.set(it.name, e);
      if (persist) put.run(it.name, ENRICH_VERSION, JSON.stringify(e.tags), e.description, src, Date.now());
    }
  }
  return { map, sources };
}
