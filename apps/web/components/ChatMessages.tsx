"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { orderOf, toolView, type ToolPartView } from "@/lib/ui-utils";
import type { AgentState } from "@/lib/agent-state";
import { AgentOrb } from "./AgentOrb";
import { RichText } from "./RichText";
import { ToolTrace } from "./ToolTrace";
import { PreviewCard } from "./PreviewCard";
import { OrderTracker } from "./OrderTracker";
import { CardsBlock } from "./chat/ChatCards";
import { extractCards } from "@/lib/cards";

export function MessageView({ m, activePreviewId, orb, onConfirm, onCancel }: {
  m: any; activePreviewId: string | null; orb: AgentState | null; onConfirm: (id: string, ack: boolean) => void; onCancel: () => void;
}) {
  if (m.role === "user") {
    const text = m.parts.filter((p: any) => p.type === "text").map((p: any) => p.text).join("");
    return <div className="ml-auto max-w-[88%] rounded-2xl rounded-br-md bg-primary px-3.5 py-2 text-sm whitespace-pre-wrap break-words text-primary-foreground">{text}</div>;
  }
  // Walk parts in order: runs of tool calls become one trace; text becomes bubbles; previews/orders become cards.
  const blocks: any[] = [];
  let run: ToolPartView[] = [];
  const seen = { dishes: new Set<string>(), restaurants: new Set<string>() };
  // A finished run of tool calls becomes: the collapsed trace, then product cards built from the STRUCTURED results (never from model text).
  const flush = () => {
    if (!run.length) return;
    blocks.push({ kind: "trace", views: run });
    const cards = extractCards(run.filter((x) => x.state === "output-available"), seen);
    if (cards.dishes.length || cards.restaurants.length) blocks.push({ kind: "cards", cards });
    run = [];
  };
  for (const p of m.parts as any[]) {
    if (p.type === "text") { flush(); if (p.text.trim()) blocks.push({ kind: "text", text: p.text }); continue; }
    const v = toolView(p);
    if (!v) continue;
    run.push(v);
    if (v.name === "preview_order" && v.data?.confirmation_id) { flush(); blocks.push({ kind: "preview", v }); }
    if (v.name === "place_order" && !v.isError && v.data) { flush(); blocks.push({ kind: "order", id: String(orderOf(v.data)?.id ?? "") }); }
  }
  flush();
  return (
    <div className="flex items-start gap-2.5">
      <div className="mt-0.5 w-8 shrink-0">{orb && <AgentOrb state={orb} size="md" />}</div>
      <div className="flex min-w-0 flex-1 flex-col items-start gap-2.5">
        {blocks.map((b, i) => {
          if (b.kind === "text") return <div key={i} className="max-w-full rounded-2xl rounded-tl-md border bg-card px-3.5 py-2.5 text-sm leading-relaxed shadow-xs"><RichText text={b.text} /></div>;
          if (b.kind === "cards") return <CardsBlock key={i} cards={b.cards} />;
          if (b.kind === "trace") return <ToolTrace key={i} views={b.views} />;
          if (b.kind === "preview") return <PreviewCard key={i} view={b.v} active={b.v.data.confirmation_id === activePreviewId} onConfirm={onConfirm} onCancel={onCancel} />;
          if (b.kind === "order" && b.id) return <OrderTracker key={i} orderId={b.id} />;
          return null;
        })}
      </div>
    </div>
  );
}
