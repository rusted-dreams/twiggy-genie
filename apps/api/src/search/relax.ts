import type { Relaxable } from './input.js';

export interface RelaxationStep { filter: 'tags'; from: string[]; to: null }
export const MIN_RESULTS = 3;

/** Only inferred occasion tags may be dropped. Numeric constraints remain binding. */
export function ladder(start: Relaxable): { knobs: Relaxable; steps: RelaxationStep[] }[] {
  if (!start.tags?.length) return [];
  return [{ knobs: { ...start, tags: undefined }, steps: [{ filter: 'tags', from: start.tags, to: null }] }];
}
