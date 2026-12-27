"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { useEffect, useState } from "react";
import { Check } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

const STEPS = ["PLACED", "ACCEPTED", "PREPARING", "OUT_FOR_DELIVERY", "DELIVERED"];

/** Live order status pushed from /api/orders/:id/stream (SSE). */
export function OrderTracker({ orderId, onStatus }: { orderId: string; onStatus?: () => void }) {
  const [status, setStatus] = useState<string>("PLACED");
  const [log, setLog] = useState<{ status: string; at?: string }[]>([]);
  const [live, setLive] = useState(false);
  const [eta, setEta] = useState<number | null>(null);

  useEffect(() => {
    // Real API: `event: snapshot` {order} first, then `event: status` {order_id,status,at,order}; the server
    // closes the stream after DELIVERED/CANCELLED. EventSource would auto-reconnect on that close, so we
    // close it ourselves as soon as a terminal status is seen (and on any error after that).
    let finished = false;
    const es = new EventSource(`/api/orders/${encodeURIComponent(orderId)}/stream`);
    const finish = () => { finished = true; es.close(); setLive(false); };
    const apply = (d: any, kind: "snapshot" | "status") => {
      const order = d?.order;
      const s: string | undefined = d?.status ?? order?.status;
      if (!s) return;
      setStatus(s);
      if (kind === "snapshot" && Array.isArray(order?.timeline) && order.timeline.length) {
        setLog(order.timeline.map((t: any) => ({ status: t.status, at: t.at })));
      } else {
        setLog((l) => (l.some((x) => x.status === s) ? l : [...l, { status: s, at: d?.at ?? d?.timestamp }]));
      }
      if (order?.eta_minutes != null) setEta(order.eta_minutes);
      if (kind === "status") onStatus?.();
      if (s === "DELIVERED" || s === "CANCELLED") finish();
    };
    const parse = (kind: "snapshot" | "status") => (e: MessageEvent) => {
      try { apply(JSON.parse(e.data), kind); } catch { /* ignore keepalives */ }
    };
    es.onopen = () => setLive(true);
    es.addEventListener("snapshot", parse("snapshot") as EventListener);
    es.addEventListener("status", parse("status") as EventListener);
    es.onmessage = parse("status");
    es.onerror = () => { if (finished) es.close(); else setLive(false); };
    return () => { finished = true; es.close(); };
  }, [orderId, onStatus]);

  const idx = STEPS.indexOf(status);
  const terminal = status === "DELIVERED" || status === "CANCELLED";
  const label = (s: string) => s.replace(/_/g, " ").toLowerCase();
  return (
    <div className="w-full max-w-xl rounded-2xl border bg-card p-4 text-card-foreground shadow-sm">
      <div className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1">
        <span className="text-sm font-semibold">Order {orderId}</span>
        <Badge variant={status === "CANCELLED" ? "destructive" : "secondary"} className="gap-1.5">
          {live && !terminal && <span className="relative flex size-2"><span className="absolute inline-flex size-full animate-ping rounded-full bg-success opacity-75 motion-reduce:animate-none" /><span className="relative inline-flex size-2 rounded-full bg-success" /></span>}
          {label(status)}
        </Badge>
        {eta != null && !terminal && <span className="ml-auto text-xs text-muted-foreground">ETA ~{eta} min</span>}
      </div>
      {status === "CANCELLED" ? <div className="rounded-lg bg-destructive/10 px-3 py-2 text-sm text-destructive">This order was cancelled.</div> : (
        <ol className="flex items-start">
          {STEPS.map((s, i) => {
            const done = i < idx || status === "DELIVERED", current = i === idx && status !== "DELIVERED";
            return (
              <li key={s} className="relative flex min-w-0 flex-1 flex-col items-center gap-1.5 text-center">
                {i > 0 && <span className={cn("absolute top-3 right-1/2 h-0.5 w-full -translate-y-1/2", i <= idx ? "bg-primary" : "bg-border")} />}
                <span className={cn("relative z-10 grid size-6 place-items-center rounded-full border-2 bg-card text-[10px] font-semibold",
                  done && "border-primary bg-primary text-primary-foreground", current && "border-primary text-primary", !done && !current && "text-muted-foreground")}>
                  {current && <span className="absolute inset-0 animate-ping rounded-full bg-primary/40 motion-reduce:animate-none" />}
                  {done ? <Check className="size-3.5" /> : <span className="relative">{i + 1}</span>}
                </span>
                <span className={cn("w-full px-0.5 text-[10px] leading-tight break-words sm:text-xs", i <= idx ? "font-medium text-foreground" : "text-muted-foreground")}>{label(s)}</span>
              </li>
            );
          })}
        </ol>
      )}
      {log.length > 0 && <div className="mt-3 border-t pt-2 text-[11px] text-muted-foreground">{log.map((l) => `${label(l.status)}${l.at ? " " + new Date(l.at).toLocaleTimeString() : ""}`).join("  ›  ")}</div>}
    </div>
  );
}
