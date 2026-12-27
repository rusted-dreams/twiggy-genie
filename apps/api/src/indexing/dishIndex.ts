export interface IndexPoint {
  dishId: string;
  vector: number[];
  payload: Record<string, unknown>;
}

export interface DebugFilters {
  city?: string;
  is_open?: boolean;
  veg_type?: string[];
  jain_friendly?: boolean;
  restaurant_id?: string;
  max_price?: number;
}

export interface DebugHit {
  dishId: string;
  score: number;
  payload: Record<string, unknown>;
}

/** Hard (safety/eligibility) constraints. Implementations MUST apply every one inside the index query. */
export interface HardFilter {
  city?: string;
  is_open?: boolean;
  veg_types?: string[]; // veg_type any-of
  jain_friendly?: boolean;
  exclude_allergens?: string[]; // must_not on payload allergens
  max_price?: number;
  min_rating?: number;
  spice_min?: number;
  spice_max?: number;
  max_prep?: number;
  cuisine?: string;
  tags_any?: string[];
  restaurant_id?: string;
  exclude_ids?: string[];
}

export interface SearchRequest {
  filter: HardFilter;
  /** Dense query vector. With neither vector nor terms: filter-only listing, best rated first, returned in `dense`. */
  vector?: number[];
  /** Lexical terms matched against base_name / tags (OR). */
  terms?: string[];
  /** Candidates per branch. */
  limit: number;
}
export interface SearchResult {
  dense: DebugHit[];
  lexical: DebugHit[]; // unscored (score = 0); ranked by the caller
}

export interface DishIndex {
  /** Filtered dense + lexical candidate retrieval for search_dishes. */
  search(req: SearchRequest): Promise<SearchResult>;
  ensureCollection(): Promise<void>;
  upsert(points: IndexPoint[]): Promise<void>;
  setPayload(dishId: string, payload: Record<string, unknown>): Promise<void>;
  setPayloadBatch(updates: { dishId: string; payload: Record<string, unknown> }[]): Promise<void>;
  delete(dishIds: string[]): Promise<void>;
  count(): Promise<number>;
  listIds(restaurantId?: string): Promise<string[]>;
  queryDebug(vector: number[], filters: DebugFilters | undefined, limit: number): Promise<DebugHit[]>;
}

/** "D0001" -> 1. Qdrant needs unsigned ints or UUIDs; dish_id also stays in the payload. */
export function pointIdFor(dishId: string): number {
  const m = /^D0*(\d+)$/.exec(dishId);
  if (!m) throw new Error(`Cannot map dish id to a point id: ${dishId}`);
  return Number(m[1]);
}
export const dishIdFor = (pointId: number): string => `D${String(pointId).padStart(4, '0')}`;

export function matchesFilters(p: Record<string, unknown>, f?: DebugFilters): boolean {
  if (!f) return true;
  if (f.city !== undefined && p.city !== f.city) return false;
  if (f.is_open !== undefined && p.is_open !== f.is_open) return false;
  if (f.veg_type && !f.veg_type.includes(p.veg_type as string)) return false;
  if (f.jain_friendly !== undefined && p.jain_friendly !== f.jain_friendly) return false;
  if (f.restaurant_id !== undefined && p.restaurant_id !== f.restaurant_id) return false;
  if (f.max_price !== undefined && (p.price as number) > f.max_price) return false;
  return true;
}

export function matchesHard(p: Record<string, unknown>, f: HardFilter, id: string): boolean {
  if (f.city !== undefined && p.city !== f.city) return false;
  if (f.is_open !== undefined && p.is_open !== f.is_open) return false;
  if (f.veg_types && !f.veg_types.includes(p.veg_type as string)) return false;
  if (f.jain_friendly !== undefined && p.jain_friendly !== f.jain_friendly) return false;
  if (f.exclude_allergens?.some((a) => ((p.allergens as string[]) ?? []).includes(a))) return false;
  if (f.max_price !== undefined && !((p.price as number) <= f.max_price)) return false;
  if (f.min_rating !== undefined && !((p.rating as number) >= f.min_rating)) return false;
  if (f.spice_min !== undefined && !((p.spice_level as number) >= f.spice_min)) return false;
  if (f.spice_max !== undefined && !((p.spice_level as number) <= f.spice_max)) return false;
  if (f.max_prep !== undefined && !((p.prep_minutes as number) <= f.max_prep)) return false;
  if (f.cuisine !== undefined && String(p.cuisine).toLowerCase() !== f.cuisine.toLowerCase()) return false;
  if (f.tags_any?.length && !f.tags_any.some((t) => ((p.tags as string[]) ?? []).includes(t))) return false;
  if (f.restaurant_id !== undefined && p.restaurant_id !== f.restaurant_id) return false;
  if (f.exclude_ids?.includes(id)) return false;
  return true;
}

/** In-memory fake for tests. Also records write counts so tests can assert on them. */
export class InMemoryDishIndex implements DishIndex {
  points = new Map<string, { vector: number[]; payload: Record<string, unknown> }>();
  upserts = 0;
  payloadUpdates = 0;
  deletes = 0;
  async ensureCollection(): Promise<void> {}
  async upsert(points: IndexPoint[]): Promise<void> {
    for (const p of points) {
      this.upserts++;
      this.points.set(p.dishId, { vector: p.vector, payload: { ...p.payload } });
    }
  }
  async setPayload(dishId: string, payload: Record<string, unknown>): Promise<void> {
    await this.setPayloadBatch([{ dishId, payload }]);
  }
  async setPayloadBatch(updates: { dishId: string; payload: Record<string, unknown> }[]): Promise<void> {
    for (const u of updates) {
      const p = this.points.get(u.dishId);
      if (!p) continue;
      this.payloadUpdates++;
      p.payload = { ...p.payload, ...u.payload };
    }
  }
  async delete(dishIds: string[]): Promise<void> {
    for (const id of dishIds) if (this.points.delete(id)) this.deletes++;
  }
  async count(): Promise<number> { return this.points.size; }
  async listIds(restaurantId?: string): Promise<string[]> {
    return [...this.points].filter(([, p]) => !restaurantId || p.payload.restaurant_id === restaurantId).map(([id]) => id);
  }
  async search(req: SearchRequest): Promise<SearchResult> {
    const ok = [...this.points].filter(([id, p]) => matchesHard(p.payload, req.filter, id));
    const dense = req.vector
      ? ok.map(([dishId, p]) => ({ dishId, payload: p.payload, score: p.vector.reduce((s, x, i) => s + x * req.vector![i], 0) }))
        .sort((a, b) => b.score - a.score).slice(0, req.limit)
      : [];
    const terms = (req.terms ?? []).map((t) => t.toLowerCase());
    if (!req.vector && !terms.length) {
      return { dense: ok.map(([dishId, p]) => ({ dishId, payload: p.payload, score: 0 })).sort((a, b) => (b.payload.rating as number) - (a.payload.rating as number)).slice(0, req.limit), lexical: [] };
    }
    const lexical = terms.length
      ? ok.filter(([, p]) => {
        const hay = `${String(p.payload.base_name).toLowerCase()} ${((p.payload.tags as string[]) ?? []).join(' ')}`;
        return terms.some((t) => hay.includes(t));
      }).slice(0, req.limit).map(([dishId, p]) => ({ dishId, payload: p.payload, score: 0 }))
      : [];
    return { dense, lexical };
  }
  async queryDebug(vector: number[], filters: DebugFilters | undefined, limit: number): Promise<DebugHit[]> {
    return [...this.points]
      .filter(([, p]) => matchesFilters(p.payload, filters))
      .map(([dishId, p]) => ({ dishId, payload: p.payload, score: p.vector.reduce((s, x, i) => s + x * vector[i], 0) }))
      .sort((a, b) => b.score - a.score)
      .slice(0, limit);
  }
}
