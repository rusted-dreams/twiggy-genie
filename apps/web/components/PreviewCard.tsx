"use client";
import { AlertTriangle, Check, X } from "lucide-react";
import { HIGH_VALUE_LIMIT } from "@/lib/config";
import type { ToolPartView } from "@/lib/ui-utils";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import { Separator } from "@/components/ui/separator";

/* eslint-disable @typescript-eslint/no-explicit-any */
export function PreviewCard({ view, active, onConfirm, onCancel }: {
  view: ToolPartView; active: boolean; onConfirm: (id: string, ack: boolean) => void; onCancel: () => void;
}) {
  const d: any = view.data;
  if (!d?.confirmation_id) return null;
  const s = d; // real preview_order output is flat
  const total = Number(s.total ?? 0);
  const hi = d.requires_high_value_ack === true || total > (d.high_value_threshold ?? HIGH_VALUE_LIMIT);
  return (
    <div className={`w-full max-w-sm rounded-2xl border bg-card text-card-foreground shadow-sm ${active ? "border-primary/60 ring-4 ring-primary/10" : "opacity-70"}`}>
      <div className="px-5 pt-4 pb-3 text-center">
        <div className="text-[11px] font-medium tracking-[0.18em] text-muted-foreground uppercase">Order preview</div>
        <div className="mt-1 font-semibold">{s.restaurant?.name ?? "Your order"}</div>
      </div>
      <Separator className="border-t border-dashed bg-transparent" />
      <ul className="space-y-1.5 px-5 py-3 text-sm">
        {(s.items ?? []).map((i: any, k: number) => (
          <li key={k} className="flex justify-between gap-3">
            <span className="min-w-0">{i.qty ?? i.quantity} × {i.name}</span>
            <span className="shrink-0 font-mono tabular-nums">Rs {i.line_total ?? (i.unit_price ?? i.price) * (i.qty ?? i.quantity)}</span>
          </li>
        ))}
      </ul>
      <Separator className="border-t border-dashed bg-transparent" />
      <div className="flex items-baseline justify-between px-5 py-3">
        <span className="font-medium">Total</span>
        <span className="font-mono text-xl font-semibold tabular-nums">Rs {total}</span>
      </div>
      <div className="space-y-1.5 px-5 pb-3 text-xs text-muted-foreground">
        {s.eta_minutes ? <div>Estimated delivery ~{s.eta_minutes} min</div> : null}
        {d.delivery_address ? <div>Deliver to: {d.delivery_address}</div> : null}
        {d.expires_in_seconds != null && active && <div>Valid for {Math.round(d.expires_in_seconds / 60)} min</div>}
      </div>
      <div className="flex flex-wrap gap-1.5 px-5 pb-3">
        {d.over_budget && d.budget != null && <Badge variant="destructive">Over your budget of Rs {d.budget}</Badge>}
        {hi && <Badge className="bg-warning-bg text-warning"><AlertTriangle /> Above Rs {HIGH_VALUE_LIMIT}: double-check</Badge>}
      </div>
      {active ? (
        <div className="flex gap-2 border-t border-dashed p-4">
          <Button size="lg" className="h-10 flex-1" onClick={() => onConfirm(d.confirmation_id, hi)}><Check />{hi ? "I understand, place order" : "Confirm order"}</Button>
          <Button size="lg" variant="outline" className="h-10" onClick={onCancel}><X />Cancel</Button>
        </div>
      ) : <div className="border-t border-dashed px-5 py-3 text-center text-xs text-muted-foreground">(superseded)</div>}
    </div>
  );
}
