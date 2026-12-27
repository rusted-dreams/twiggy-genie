"use client";
import { useEffect, useRef, useState } from "react";
import { CheckCircle2, ChevronDown, XCircle } from "lucide-react";
import { summarizeTool, didYouMean, type ToolPartView } from "@/lib/ui-utils";
import { toolLabel } from "@/lib/agent-state";
import { AgentOrb } from "./AgentOrb";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import { ScrollArea } from "@/components/ui/scroll-area";
import { cn } from "@/lib/utils";

const isRunning = (v: ToolPartView) => v.state === "input-streaming" || v.state === "input-available";

function argSummary(input: unknown): string {
  if (!input || typeof input !== "object") return "";
  return Object.entries(input as Record<string, unknown>).map(([k, v]) => `${k}: ${typeof v === "string" ? v : JSON.stringify(v)}`).join(", ");
}

function ToolRow({ v }: { v: ToolPartView }) {
  const running = isRunning(v);
  const start = useRef<number | null>(running ? Date.now() : null);
  const [ms, setMs] = useState<number | null>(null);
  useEffect(() => {
    if (!running && start.current != null && ms == null) setMs(Date.now() - start.current);
  }, [running, ms]);
  const dym = didYouMean(v);
  return (
    <Collapsible className="group/row min-w-0">
      <CollapsibleTrigger
        className={cn(
          "flex w-full min-w-0 items-center gap-2 rounded-full border bg-card px-3 py-1.5 text-left text-xs transition-colors hover:bg-muted/60 focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none",
          v.isError && "border-destructive/40",
        )}
      >
        {running ? <AgentOrb state="tool-calling" size="xs" /> : v.isError ? <XCircle className="size-3.5 shrink-0 text-destructive" /> : <CheckCircle2 className="size-3.5 shrink-0 text-success" />}
        <span className="shrink-0 font-medium">{running ? toolLabel(v.name) : v.name.replace(/_/g, " ")}</span>
        <span className={cn("min-w-0 flex-1 truncate text-muted-foreground", v.isError && "text-destructive")}>
          {running ? argSummary(v.input) : summarizeTool(v)}
        </span>
        {ms != null && <span className="shrink-0 tabular-nums text-muted-foreground">{ms < 1000 ? `${ms}ms` : `${(ms / 1000).toFixed(1)}s`}</span>}
        <ChevronDown className="size-3.5 shrink-0 text-muted-foreground transition-transform group-data-[open]/row:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1.5 ml-3 space-y-2 border-l pl-3">
          {dym.length > 0 && (
            <div className="rounded-lg bg-warning-bg px-3 py-2 text-xs text-warning">
              Did you mean: {dym.map((x) => `${x.name}${x.city ? ` (${x.city})` : ""}`).join(", ")}? Genie will ask before assuming.
            </div>
          )}
          <div className="text-xs text-muted-foreground">Input</div>
          <pre className="overflow-x-auto rounded-lg bg-muted p-2 font-mono text-[11px]">{JSON.stringify(v.input ?? {}, null, 2)}</pre>
          <div className="text-xs text-muted-foreground">Result</div>
          <ScrollArea className="max-h-60 rounded-lg bg-muted">
            <pre className="max-h-60 overflow-auto p-2 font-mono text-[11px]">{JSON.stringify(v.data ?? v.errorInfo ?? v.output, null, 2)}</pre>
          </ScrollArea>
        </div>
      </CollapsibleContent>
    </Collapsible>
  );
}

/** One quiet, collapsed line per run of tool calls ("2 steps: search restaurants, get menu"); expand to see each call. */
export function ToolTrace({ views }: { views: ToolPartView[] }) {
  if (views.length === 0) return null;
  const running = views.some(isRunning);
  const failed = views.some((v) => v.isError);
  const names = Array.from(new Set(views.map((v) => v.name.replace(/_/g, " ")))).join(", ");
  return (
    <Collapsible className="group/trace w-full max-w-xl" data-testid="tool-trace">
      <CollapsibleTrigger className="flex max-w-full items-center gap-1.5 rounded-md px-1 py-0.5 text-[11px] text-muted-foreground transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring/50 focus-visible:outline-none">
        {running ? <AgentOrb state="tool-calling" size="xs" /> : failed ? <XCircle className="size-3 shrink-0 text-destructive" /> : <CheckCircle2 className="size-3 shrink-0" />}
        <span className="truncate">{running ? "Working…" : `${views.length} ${views.length === 1 ? "step" : "steps"}`}: {names}</span>
        <ChevronDown className="size-3 shrink-0 transition-transform group-data-[open]/trace:rotate-180" />
      </CollapsibleTrigger>
      <CollapsibleContent>
        <div className="mt-1 flex flex-col gap-1.5">{views.map((v) => <ToolRow key={v.id} v={v} />)}</div>
      </CollapsibleContent>
    </Collapsible>
  );
}
