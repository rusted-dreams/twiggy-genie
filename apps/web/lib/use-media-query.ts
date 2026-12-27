"use client";
import { useSyncExternalStore } from "react";

/** SSR and the first client render report `false` (mobile layout); the real value is applied right after hydration. */
export function useMediaQuery(query: string): boolean {
  return useSyncExternalStore(
    (cb) => { const m = window.matchMedia(query); m.addEventListener("change", cb); return () => m.removeEventListener("change", cb); },
    () => window.matchMedia(query).matches,
    () => false,
  );
}
export const DESKTOP_QUERY = "(min-width: 1024px)";
