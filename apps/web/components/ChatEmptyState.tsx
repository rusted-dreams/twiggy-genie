"use client";
import { History } from "lucide-react";
import { buildReorderMessage, DISCOVERY_SEEDS, firstName, itemsText, lastOrder } from "@/lib/storefront";
import { Skeleton } from "@/components/ui/skeleton";
import { AgentOrb } from "./AgentOrb";
import { useGenie } from "./GenieProvider";

/** What the chat shows before the first message: welcome card, quick reorder (last order), and the seed prompts. Cart lives in the pinned bar. */
export function ChatEmptyState({ name, onSend }: { name: string; onSend: (t: string) => void }) {
  const { orders, ordersLoaded, agent, busy } = useGenie();
  const last = lastOrder(orders);
  return (
    <div className="flex flex-col gap-6">
      <div className="flex items-center gap-4 rounded-2xl border bg-card/50 p-5">
        <AgentOrb state={agent.state} size="lg" className="shrink-0" />
        <div className="min-w-0">
          <h2 className="text-lg leading-snug font-semibold tracking-tight">What are you craving{firstName(name) && name !== "there" ? `, ${firstName(name)}` : ""}?</h2>
          <p className="mt-1 text-sm leading-snug text-muted-foreground">I search live menus, match your diet &amp; budget, and ask before ordering.</p>
        </div>
      </div>

      {!ordersLoaded ? (
        <div aria-busy="true" aria-label="Loading suggestions"><Skeleton className="h-20 w-full rounded-2xl" /></div>
      ) : last ? (
        <section aria-label="Quick reorder" className="space-y-2.5">
          <h3 className="flex items-center gap-2 text-sm font-medium text-muted-foreground"><History className="size-4" /> Quick reorder</h3>
          <div className="flex items-center gap-3 rounded-2xl border bg-card/50 p-4">
            <div className="min-w-0 flex-1">
              <div className="truncate font-semibold">{last.restaurant?.name ?? "Your last order"}</div>
              <div className="mt-0.5 line-clamp-2 text-sm text-muted-foreground">{itemsText(last.items ?? [])}{last.total != null ? ` · Rs ${last.total}` : ""}</div>
            </div>
            <button type="button" disabled={busy} onClick={() => onSend(buildReorderMessage(last))}
              className="h-10 shrink-0 rounded-full border border-primary/60 px-5 text-sm font-semibold text-primary transition hover:bg-primary/10 focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-50">Reorder</button>
          </div>
        </section>
      ) : null}

      <section aria-label="Try asking Genie" className="space-y-2.5">
        <h3 className="text-sm font-medium text-muted-foreground">Try asking Genie</h3>
        <div className="flex flex-col gap-2.5">
          {DISCOVERY_SEEDS.map((s) => (
            <button key={s.label} type="button" disabled={busy} onClick={() => onSend(s.message)}
              className="flex items-center gap-3 rounded-2xl border bg-card/50 px-4 py-3 text-left text-[15px] transition hover:border-primary/50 hover:bg-accent focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none disabled:opacity-60">
              <span aria-hidden className="text-lg leading-none">{s.emoji}</span>{s.label}
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}
