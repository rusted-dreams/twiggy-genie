"use client";
import { createContext, useContext, useMemo, useState, type ReactNode } from "react";

type Ctx = { search: string; setSearch: (v: string) => void };
const SearchCtx = createContext<Ctx>({ search: "", setSearch: () => {} });
/** Header search text, shared between the top bar (in the app shell) and the home page results. */
export function SearchProvider({ children }: { children: ReactNode }) {
  const [search, setSearch] = useState("");
  const v = useMemo(() => ({ search, setSearch }), [search]);
  return <SearchCtx.Provider value={v}>{children}</SearchCtx.Provider>;
}
export const useSearch = () => useContext(SearchCtx);
