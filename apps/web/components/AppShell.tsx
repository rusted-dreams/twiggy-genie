"use client";
import type { ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { ChatPanel } from "./ChatPanel";
import { DishDetailSheet } from "./chat/DishDetailSheet";
import { GenieDock } from "./GenieDock";
import { useGenie } from "./GenieProvider";
import { SearchProvider } from "./store/SearchContext";
import { StoreHeader } from "./store/StoreHeader";

/**
 * Root layout shell. Desktop (>= 1024px): a full-width top bar over a permanent 70/30 split, storefront on the left (own scroll
 * area), Genie docked on the right (30%, 380-520px). It lives above the routes so the conversation survives navigation. Below
 * 1024px the page scrolls normally and GenieDock provides the floating orb + bottom sheet. /login has no assistant or top bar.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isDesktop } = useGenie();
  const withChat = pathname !== "/login" && !pathname.startsWith("/group/");
  if (!withChat) return <div>{children}<GenieDock /></div>;
  return (
    <SearchProvider>
      <div data-split className="lg:fixed lg:inset-0 lg:flex lg:flex-col lg:overflow-clip">
        <StoreHeader />
        <div className="lg:flex lg:min-h-0 lg:flex-1">
          <div id="app-main" className={cn("lg:min-w-0 lg:flex-1 lg:overflow-y-auto")}>{children}</div>
          <aside aria-label="Genie assistant" data-testid="genie-panel"
            className="hidden h-full w-[30%] max-w-[520px] min-w-[380px] shrink-0 flex-col border-l bg-background lg:flex">
            {isDesktop && <ChatPanel docked />}
          </aside>
        </div>
        <DishDetailSheet />
        <GenieDock />
      </div>
    </SearchProvider>
  );
}
