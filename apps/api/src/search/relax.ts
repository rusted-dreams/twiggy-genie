import type { Relaxable } from './input.js';

export interface RelaxationStep { filter: 'max_eta' | 'min_rating' | 'max_price' | 'tags'; from: unknown; to: unknown }

export const MIN_RESULTS = 3;

/**
 * The relaxation ladder, in order: max_eta (x1.5), min_rating (-0.5), max_price (+20% at most), tags (dropped).
 * Diet, allergens, is_open and city are not part of `Relaxable`, so they cannot be relaxed by construction.
 * Each rung is cumulative and applies at most once; rungs for filters the user did not set are skipped.
 */
export function ladder(start: Relaxable): { knobs: Relaxable; steps: RelaxationStep[] }[] {
  const rungs: { knobs: Relaxable; steps: RelaxationStep[] }[] = [];
  let k: Relaxable = { ...start };
  const steps: RelaxationStep[] = [];
  const push = (step: RelaxationStep) => { steps.push(step); rungs.push({ knobs: { ...k }, steps: [...steps] }); };
  if (k.max_eta != null) {
    const to = Math.ceil(k.max_eta * 1.5);
    const from = k.max_eta; k = { ...k, max_eta: to }; push({ filter: 'max_eta', from, to });
  }
  if (k.min_rating != null) {
    const from = k.min_rating;
    const to = Math.max(0, +(from - 0.5).toFixed(1));
    k = { ...k, min_rating: to > 0 ? to : undefined }; push({ filter: 'min_rating', from, to: to > 0 ? to : null });
  }
  if (k.max_price != null) {
    const from = k.max_price; const to = Math.round(from * 1.2);
    k = { ...k, max_price: to }; push({ filter: 'max_price', from, to });
  }
  if (k.tags?.length) {
    const from = k.tags; k = { ...k, tags: undefined }; push({ filter: 'tags', from, to: null });
  }
  return rungs;
}
