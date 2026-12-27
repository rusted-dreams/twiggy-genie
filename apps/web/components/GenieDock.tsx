"use client";
import { usePathname } from "next/navigation";
import { STATE_LABELS } from "@/lib/agent-state";
import { cn } from "@/lib/utils";
import { Tooltip, TooltipContent, TooltipTrigger } from "@/components/ui/tooltip";
import { AgentOrb } from "./AgentOrb";
import { ChatPanel } from "./ChatPanel";
import { CartPanel } from "./CartPanel";
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from "@/components/ui/sheet";
import { REVIEW_ORDER_MESSAGE } from "@/lib/storefront";
import { useGenie } from "./GenieProvider";

/** Cart sheet (all sizes) + the floating orb and chat window (below 1024px only; on desktop the chat is the docked panel). */
export function GenieDock() {
  const pathname = usePathname();
  const g = useGenie();
  if (pathname === "/login" || pathname.startsWith("/group/")) return null;
  const label = g.attention === "confirm" ? "Ask Genie (waiting for your confirmation)" : g.attention === "unread" ? "Ask Genie (new reply)" : "Ask Genie";
  return (
    <>
      <Sheet open={g.cartOpen} onOpenChange={g.setCartOpen}>
        <SheetContent side="right" className="w-[92vw] max-w-sm gap-0 p-0">
          <SheetHeader className="sr-only"><SheetTitle>Your cart</SheetTitle><SheetDescription>Items in your cart</SheetDescription></SheetHeader>
          <CartPanel cart={g.cart} loading={g.cartLoading} pending={g.pending} onQty={g.setQty} onClear={g.clearCart}
            onReview={() => { g.setCartOpen(false); g.askGenie(REVIEW_ORDER_MESSAGE); }} />
        </SheetContent>
      </Sheet>
      {!g.isDesktop && g.open && <ChatWindow />}
      {!g.isDesktop && <div className={cn("fixed right-4 bottom-4 z-40 sm:right-6 sm:bottom-6", g.open && "max-sm:hidden")}>
        <Tooltip>
          <TooltipTrigger render={
            <button type="button" onClick={() => g.setOpen(!g.open)} aria-label={label} aria-expanded={g.open}
              className="relative grid size-16 place-items-center rounded-full border bg-card shadow-lg transition hover:scale-105 focus-visible:ring-3 focus-visible:ring-ring/60 focus-visible:outline-none" />
          }>
            <AgentOrb state={g.agent.state} size="lg" label={`Genie: ${STATE_LABELS[g.agent.state]}`} />
            {g.attention !== "none" && (
              <span data-testid="orb-attention" data-kind={g.attention} aria-hidden
                className={cn("absolute top-0.5 right-0.5 size-3.5 rounded-full border-2 border-card", g.attention === "confirm" ? "animate-pulse bg-warning" : "bg-primary")} />
            )}
          </TooltipTrigger>
          <TooltipContent side="left">Ask Genie</TooltipContent>
        </Tooltip>
      </div>}
    </>
  );
}

function ChatWindow() {
  const { minimized } = useGenie();
  return (
    <section role="dialog" aria-label="Genie chat" aria-modal="false"
      className={cn(
        "fixed inset-0 z-50 flex flex-col overflow-hidden border bg-background shadow-2xl",
        "animate-in duration-300 fade-in slide-in-from-bottom-10",
        "sm:inset-auto sm:right-6 sm:bottom-28 sm:w-[420px] sm:rounded-2xl",
        minimized ? "sm:h-auto" : "sm:h-[min(680px,calc(100dvh-9rem))]",
      )}>
      <ChatPanel docked={false} />
    </section>
  );
}
