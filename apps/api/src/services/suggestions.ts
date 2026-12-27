import { getDb } from '../db/connection.js';
import type { User } from './auth.js';
import { annotate, distanceKm, restaurantView, type RestaurantRow } from './catalog.js';
import { parseDish, type DishRow } from './guardrails.js';

export type MealPeriod = 'breakfast' | 'lunch' | 'evening_snack' | 'dinner' | 'late_night';
export type WeatherMood = 'rainy' | 'hot' | 'cold' | 'pleasant';

const VALID_WEATHER: readonly WeatherMood[] = ['rainy', 'hot', 'cold', 'pleasant'];

export function resolveMealPeriod(hourIst: number): MealPeriod {
  if (hourIst >= 5 && hourIst < 11) return 'breakfast';
  if (hourIst >= 11 && hourIst < 16) return 'lunch';
  if (hourIst >= 16 && hourIst < 19) return 'evening_snack';
  if (hourIst >= 19 && hourIst < 23) return 'dinner';
  return 'late_night';
}

export function currentIstHour(now = new Date()): number {
  const istMs = now.getTime() + 5.5 * 3600_000;
  return new Date(istMs).getUTCHours();
}

export function normalizeWeather(input: unknown): WeatherMood | null {
  if (typeof input !== 'string') return null;
  const w = input.trim().toLowerCase();
  return (VALID_WEATHER as readonly string[]).includes(w) ? (w as WeatherMood) : null;
}

const MEAL_META: Record<MealPeriod, { label: string; prompt: string; keywords: string[] }> = {
  breakfast: {
    label: 'Morning breakfast picks',
    prompt: 'Get me a light breakfast under 200',
    keywords: ['dosa', 'idli', 'paratha', 'poha', 'upma', 'uttapam', 'omelette', 'egg', 'chai', 'coffee', 'vada'],
  },
  lunch: {
    label: 'Fresh lunch picks',
    prompt: 'Find me a filling lunch under 300',
    keywords: ['biryani', 'thali', 'rice', 'dal', 'paneer', 'curry', 'roti', 'naan', 'noodles', 'bowl', 'pulao'],
  },
  evening_snack: {
    label: 'Evening chai-time snacks',
    prompt: 'Something crispy and light for evening snacks',
    keywords: ['chaat', 'samosa', 'pakora', 'roll', 'tikka', 'momos', 'dosa', 'fries', 'burger', 'sandwich', 'manchurian'],
  },
  dinner: {
    label: 'Tonight’s dinner picks',
    prompt: 'Order a comforting dinner for tonight',
    keywords: ['biryani', 'curry', 'masala', 'paneer', 'korma', 'butter', 'fried rice', 'noodles', 'dal', 'tikka'],
  },
  late_night: {
    label: 'Late-night cravings',
    prompt: 'Quick late-night comfort food',
    keywords: ['biryani', 'noodles', 'fried rice', 'roll', 'burger', 'pizza', 'dessert', 'jamun', 'brownie', 'ice cream'],
  },
};

const WEATHER_COPY: Record<WeatherMood, string> = {
  rainy: 'warm, spicy comfort for rainy weather',
  hot: 'lighter, milder picks to beat the heat',
  cold: 'rich, piping-hot favourites for chilly weather',
  pleasant: 'top-rated picks for a pleasant day',
};

function scoreDish(name: string, spice: number, price: number, rating: number, eta: number, meal: MealPeriod, weather: WeatherMood | null, budget: number | null): { score: number; reason: string } {
  const lower = name.toLowerCase();
  let score = rating * 2 - eta * 0.04;
  const reasons: string[] = [];

  if (MEAL_META[meal].keywords.some((k) => lower.includes(k))) {
    score += 3;
    reasons.push(meal.replace('_', ' '));
  }
  if (weather === 'rainy') {
    if (spice >= 3) { score += 2.5; reasons.push('spicy comfort'); }
    if (/pakora|samosa|chaat|momos|soup|masala|tikka|curry|biryani|chai/.test(lower)) score += 2;
  } else if (weather === 'hot') {
    if (spice <= 2) { score += 2.5; reasons.push('mild & light'); }
    if (/ice cream|kulfi|lassi|salad|curd|raita|idli|dosa|sweet|dessert|juice/.test(lower)) score += 2;
  } else if (weather === 'cold') {
    if (spice >= 3) score += 1.5;
    if (/soup|dal|butter|korma|biryani|curry|naan|paratha|masala|noodles/.test(lower)) { score += 2.5; reasons.push('warm & hearty'); }
  }
  if (budget != null) {
    if (price <= budget) score += 1.2;
    else score -= 1.5;
  }
  return {
    score,
    reason: reasons.length ? reasons.slice(0, 2).join(' · ') : `popular for ${meal.replace('_', ' ')}`,
  };
}

/** Contextual time-of-day + optional weather suggestions. Always passes through the standard diet/allergen/open guardrails. */
export function contextualSuggestions(user: User, opts: { weather?: unknown; hour?: number; limit?: number } = {}) {
  const hour = opts.hour !== undefined && Number.isInteger(opts.hour) && opts.hour >= 0 && opts.hour <= 23 ? opts.hour : currentIstHour();
  const meal = resolveMealPeriod(hour);
  const weather = normalizeWeather(opts.weather ?? process.env.DEFAULT_WEATHER);
  const limit = Math.min(12, Math.max(1, opts.limit ?? 6));

  const db = getDb();
  const rows = db.prepare('SELECT * FROM restaurants WHERE city = ? AND is_open = 1').all(user.city) as RestaurantRow[];
  const dishStmt = db.prepare('SELECT * FROM dishes WHERE restaurant_id = ?');

  type Candidate = { score: number; restaurant_id: string; item: Record<string, unknown> };
  const candidates: Candidate[] = [];
  for (const r of rows) {
    const km = distanceKm(user, r);
    const rv = restaurantView(r, user);
    for (const raw of dishStmt.all(r.id) as DishRow[]) {
      const a = annotate(parseDish(raw), user, km);
      if (!a.safe_for_you) continue; // never suggest unsafe dishes
      const { score, reason } = scoreDish(a.name, a.spice_level, a.price, a.rating, a.eta_minutes, meal, weather, user.budget);
      candidates.push({
        score,
        restaurant_id: r.id,
        item: {
          ...a,
          restaurant_name: rv.name,
          restaurant_cuisine: rv.cuisine,
          restaurant_open: rv.is_open,
          reason,
        },
      });
    }
  }
  candidates.sort((a, b) => b.score - a.score);

  const perRest = new Map<string, number>();
  const picked: Record<string, unknown>[] = [];
  for (const c of candidates) {
    const count = perRest.get(c.restaurant_id) ?? 0;
    if (count >= 2) continue;
    perRest.set(c.restaurant_id, count + 1);
    picked.push(c.item);
    if (picked.length >= limit) break;
  }

  return {
    city: user.city,
    hour_ist: hour,
    meal_period: meal,
    weather,
    title: MEAL_META[meal].label,
    subtitle: weather ? `Picked for ${WEATHER_COPY[weather]}` : `Safe for your ${user.diet} profile in ${user.city}`,
    suggested_prompt: weather ? `${MEAL_META[meal].prompt} (${weather} weather)` : MEAL_META[meal].prompt,
    dishes: picked,
  };
}
