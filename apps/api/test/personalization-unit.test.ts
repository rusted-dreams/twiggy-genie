import { describe, expect, it } from 'vitest';
import { categoryKey, dishFamily, normalizeBaseName } from '../src/personalization/category.js';
import { HALF_LIFE_DAYS, preferredMax } from '../src/personalization/profile.js';
import { priceInText } from '../src/search/searchDishes.js';

const DAY = 86_400_000;
const NOW = 1_800_000_000_000;

describe('category extraction', () => {
  it('strips size suffixes and takes the head noun', () => {
    expect(normalizeBaseName('Masala Dosa (Large)')).toBe('masala dosa');
    expect(dishFamily('Mysore Masala Dosa (Large)')).toBe('dosa');
    expect(dishFamily('Chicken Biryani (Regular)')).toBe('biryani');
    expect(dishFamily('Prawns')).toBe('prawn');
  });
  it('uses the matched dish family when the query lexically matches the top result', () => {
    expect(categoryKey({ terms: ['dosa'], topDishName: 'Masala Dosa (Combo)', cuisine: 'South Indian' })).toBe('dosa');
  });
  it('falls back to cuisine, then tag, then any', () => {
    expect(categoryKey({ terms: ['yummy'], topDishName: 'Masala Dosa', cuisine: 'South Indian' })).toBe('south-indian');
    expect(categoryKey({ terms: [], tags: ['dessert'], topDishName: 'Gulab Jamun' })).toBe('dessert');
    expect(categoryKey({})).toBe('any');
  });
  it('is deterministic across size variants', () => {
    expect(categoryKey({ terms: ['biryani'], topDishName: 'Veg Biryani (Large)' })).toBe(categoryKey({ terms: ['biryani'], topDishName: 'Chicken Biryani' }));
  });
});

describe('preferredMax', () => {
  const o = (price: number, weight = 1, ageDays = 0) => ({ price, weight, created_at: NOW - ageDays * DAY });
  it('needs at least 3 observations', () => {
    expect(preferredMax([o(100), o(120)], NOW)).toBeNull();
    expect(preferredMax([o(100), o(120), o(110)], NOW)).toBe(120);
  });
  it('is a weighted p75', () => {
    expect(preferredMax([o(100), o(100), o(100), o(200)], NOW)).toBe(100); // 3/4 of the weight is at 100
    expect(preferredMax([o(100), o(100), o(200), o(200)], NOW)).toBe(200);
  });
  it('weights: an added item counts 0.4, so it cannot outvote a stated limit', () => {
    expect(preferredMax([o(100, 1), o(100, 1), o(100, 1), o(300, 0.4)], NOW)).toBe(100);
    expect(preferredMax([o(100, 0.4), o(100, 0.4), o(100, 0.4), o(300, 1)], NOW)).toBe(300);
  });
  it('decays with a 30 day half-life', () => {
    expect(HALF_LIFE_DAYS).toBe(30);
    // old expensive history fades: three 60-day-old 300s (0.25 each) vs three fresh 100s
    expect(preferredMax([o(300, 1, 60), o(300, 1, 60), o(300, 1, 60), o(100), o(100), o(100)], NOW)).toBe(100);
    // without decay (all fresh) the p75 is 300
    expect(preferredMax([o(300), o(300), o(300), o(100), o(100), o(100)], NOW)).toBe(300);
  });
});

describe('price in free text', () => {
  it('detects stated limits but not minutes', () => {
    expect(priceInText('dosa under 120')).toBe(120);
    expect(priceInText('biryani below Rs 250')).toBe(250);
    expect(priceInText('dosa ₹150')).toBe(150);
    expect(priceInText('quick dosa under 30 minutes')).toBeUndefined();
    expect(priceInText('dosa')).toBeUndefined();
  });
});
