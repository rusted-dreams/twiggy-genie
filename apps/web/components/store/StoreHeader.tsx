"use client";
import { useEffect, useRef } from "react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { ChevronDown, LogOut, MapPin, Search, ShoppingBag, User as UserIcon, X } from "lucide-react";
import { initials } from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from "@/components/ui/dropdown-menu";
import { AgentOrb } from "@/components/AgentOrb";
import { ThemeToggle } from "@/components/ThemeToggle";
import { useGenie } from "@/components/GenieProvider";
import { useSearch } from "./SearchContext";

const ROUND = "grid size-9 shrink-0 place-items-center rounded-full border bg-card/60 text-foreground transition hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none";

/** Top bar (all pages except /login): brand, delivery location, search, cart, theme, user menu. */
export function StoreHeader() {
  const { user, cart, setCartOpen, agent } = useGenie();
  const { search, setSearch } = useSearch();
  const pathname = usePathname();
  const router = useRouter();
  const input = useRef<HTMLInputElement>(null);
  const count: number = cart?.item_count ?? 0;
  const name: string = user?.name || "";
  const place = [user?.address_text, user?.city].filter(Boolean).join(", ");

  // "/" or Cmd/Ctrl+K focuses search.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement | null;
      const typing = t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.isContentEditable);
      if ((e.key === "/" && !typing && !e.metaKey && !e.ctrlKey) || ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k")) { e.preventDefault(); input.current?.focus(); }
    };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, []);

  async function logout() {
    await fetch("/api/auth/logout", { method: "POST" });
    window.location.assign("/login"); // full reload drops the conversation, cart and orders held in memory
  }
  return (
    <header className="z-30 shrink-0 border-b bg-background/90 backdrop-blur max-lg:sticky max-lg:top-0">
      <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3 sm:px-6 lg:h-16 lg:flex-nowrap lg:py-0">
        <Link href="/" className="flex items-center gap-2.5 rounded-md focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none" aria-label="Twiggy home">
          <AgentOrb state={agent.state} size="md" label="Twiggy" />
          <span className="text-[22px] font-bold tracking-tight">Twiggy</span>
        </Link>
        <Link href="/profile" title={place || "Set your delivery address"} aria-label={`Delivering to ${place || "your city"}. Edit address`}
          className="hidden h-9 min-w-0 max-w-[16rem] items-center gap-2 rounded-full border bg-card/60 px-3.5 text-sm hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none md:inline-flex">
          <MapPin className="size-4 shrink-0 text-primary" aria-hidden />
          <span className="truncate font-medium">{place || "Set location"}</span>
          <ChevronDown className="size-4 shrink-0 text-muted-foreground" aria-hidden />
        </Link>
        <div className="relative order-last w-full lg:order-none lg:mx-auto lg:w-auto lg:max-w-[46rem] lg:min-w-[16rem] lg:flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-4 size-[18px] -translate-y-1/2 text-muted-foreground" aria-hidden />
          <input ref={input} type="text" role="searchbox" autoComplete="off" value={search}
            onChange={(e) => { setSearch(e.target.value); if (pathname !== "/" && e.target.value) router.push("/"); }}
            onKeyDown={(e) => { if (e.key === "Escape") { setSearch(""); input.current?.blur(); } }}
            placeholder="Search restaurants, dishes, or press /" aria-label="Search restaurants or dishes"
            className="h-10 w-full rounded-full border bg-card/60 pr-12 pl-11 text-sm outline-none placeholder:text-muted-foreground focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/40" />
          {search ? (
            <button type="button" aria-label="Clear search" onClick={() => { setSearch(""); input.current?.focus(); }}
              className="absolute top-1/2 right-2.5 grid size-7 -translate-y-1/2 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none"><X className="size-4" /></button>
          ) : (
            <kbd aria-hidden className="pointer-events-none absolute top-1/2 right-3 hidden -translate-y-1/2 rounded-md border bg-muted/60 px-2 py-0.5 font-mono text-xs text-muted-foreground sm:block">/</kbd>
          )}
        </div>
        <div className="ml-auto flex items-center gap-2.5 lg:ml-0">
          <button type="button" className={cn(ROUND, "relative")} aria-label={`Open cart, ${count} item${count === 1 ? "" : "s"}`} onClick={() => setCartOpen(true)}>
            <ShoppingBag className="size-[18px]" />
            {count > 0 && <span data-testid="cart-badge" className="absolute -top-1 -right-1 grid h-5 min-w-5 place-items-center rounded-full bg-primary px-1 text-[11px] font-bold text-primary-foreground">{count}</span>}
          </button>
          <ThemeToggle className={ROUND} />
          <DropdownMenu>
            <DropdownMenuTrigger className={cn(ROUND, "text-sm font-semibold")} aria-label={`User menu${name ? `, ${name}` : ""}`}>{initials(name)}</DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="w-48">
              <DropdownMenuGroup><DropdownMenuLabel className="truncate">{name || "Guest"}</DropdownMenuLabel></DropdownMenuGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem render={<Link href="/profile" />}><UserIcon /> Profile</DropdownMenuItem>
              <DropdownMenuItem onClick={logout}><LogOut /> Sign out</DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      </div>
    </header>
  );
}
