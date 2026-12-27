"use client";
import { useEffect, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";
import { ChatPanel } from "./ChatPanel";
import { DishDetailSheet } from "./chat/DishDetailSheet";
import { GenieDock } from "./GenieDock";
import { useGenie } from "./GenieProvider";
import { SearchProvider } from "./store/SearchContext";
import { StoreHeader } from "./store/StoreHeader";

const MIN_WIDTH = 360;
const STORAGE_KEY = "genie_panel_width";
const clampWidth = (w: number, vw: number) => Math.max(MIN_WIDTH, Math.min(Math.floor(vw * 0.5), Math.round(w)));

/**
 * Root layout shell. Desktop (>= 1024px): a full-width top bar over a split, storefront on the left (own scroll
 * area), draggable Genie docked on the right (360px up to 50% of viewport width). Below 1024px the page scrolls
 * normally and GenieDock provides the floating orb + bottom sheet. /login and /group/* have no assistant or top bar.
 */
export function AppShell({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const { isDesktop } = useGenie();
  const [panelWidth, setPanelWidth] = useState<number | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => {
    try {
      const saved = Number(localStorage.getItem(STORAGE_KEY));
      if (saved > 0) setPanelWidth(clampWidth(saved, window.innerWidth));
    } catch { /* ignore storage errors */ }
  }, []);

  useEffect(() => {
    const onResize = () => setPanelWidth((w) => (w == null ? null : clampWidth(w, window.innerWidth)));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  useEffect(() => {
    if (!dragging) return;
    const onMove = (e: PointerEvent) => {
      const next = clampWidth(window.innerWidth - e.clientX, window.innerWidth);
      setPanelWidth(next);
    };
    const onUp = () => {
      setDragging(false);
      setPanelWidth((w) => {
        if (w != null) { try { localStorage.setItem(STORAGE_KEY, String(w)); } catch { /* ignore */ } }
        return w;
      });
    };
    document.body.style.userSelect = "none";
    document.body.style.cursor = "col-resize";
    window.addEventListener("pointermove", onMove);
    window.addEventListener("pointerup", onUp);
    return () => {
      document.body.style.userSelect = "";
      document.body.style.cursor = "";
      window.removeEventListener("pointermove", onMove);
      window.removeEventListener("pointerup", onUp);
    };
  }, [dragging]);

  const withChat = pathname !== "/login" && !pathname.startsWith("/group/");
  if (!withChat) return <div>{children}<GenieDock /></div>;
  return (
    <SearchProvider>
      <div data-split className="lg:fixed lg:inset-0 lg:flex lg:flex-col lg:overflow-clip">
        <StoreHeader />
        <div className="lg:flex lg:min-h-0 lg:flex-1">
          <div id="app-main" className={cn("lg:min-w-0 lg:flex-1 lg:overflow-y-auto")}>{children}</div>
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label="Resize Genie chat panel"
            tabIndex={0}
            title="Drag to resize chat (double-click to reset)"
            onPointerDown={(e) => { e.preventDefault(); setDragging(true); }}
            onDoubleClick={() => {
              setPanelWidth(null);
              try { localStorage.removeItem(STORAGE_KEY); } catch { /* ignore */ }
            }}
            onKeyDown={(e) => {
              if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
              e.preventDefault();
              const cur = panelWidth ?? clampWidth(window.innerWidth * 0.3, window.innerWidth);
              const next = clampWidth(cur + (e.key === "ArrowLeft" ? 32 : -32), window.innerWidth);
              setPanelWidth(next);
              try { localStorage.setItem(STORAGE_KEY, String(next)); } catch { /* ignore */ }
            }}
            className={cn(
              "hidden w-1.5 shrink-0 cursor-col-resize items-center justify-center bg-border/60 transition-colors hover:bg-primary/50 focus-visible:bg-primary/60 focus-visible:outline-none lg:flex",
              dragging && "bg-primary/60",
            )}
          >
            <span className="h-8 w-0.5 rounded-full bg-muted-foreground/40" aria-hidden />
          </div>
          <aside aria-label="Genie assistant" data-testid="genie-panel"
            style={panelWidth != null ? { width: panelWidth } : undefined}
            className={cn(
              "hidden h-full shrink-0 flex-col bg-background lg:flex",
              panelWidth == null && "w-[30%] max-w-[520px] min-w-[380px]",
            )}>
            {isDesktop && <ChatPanel docked />}
          </aside>
        </div>
        <DishDetailSheet />
        <GenieDock />
      </div>
    </SearchProvider>
  );
}
