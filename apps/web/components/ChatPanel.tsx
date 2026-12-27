"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Minus, Square, X } from "lucide-react";
import { REVIEW_ORDER_MESSAGE } from "@/lib/storefront";
import { cn } from "@/lib/utils";
import { STATE_LABELS, toolLabel } from "@/lib/agent-state";
import { Alert, AlertDescription, AlertTitle } from "@/components/ui/alert";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import { AgentOrb } from "./AgentOrb";
import { ChatEmptyState } from "./ChatEmptyState";
import { MessageView } from "./ChatMessages";
import { useGenie } from "./GenieProvider";

/**
 * The Genie chat: header, message list, empty state and composer. `docked` is the permanent desktop side panel
 * (clear-conversation button); otherwise it is the content of the mobile bottom sheet (minimise / close).
 */
export function ChatPanel({ docked }: { docked: boolean }) {
  const g = useGenie();
  const { messages, busy, agent, error, send, stop, minimized } = g;
  const [input, setInput] = useState("");
  const bottom = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const wasBusy = useRef(false);
  const collapsed = !docked && minimized;

  useEffect(() => {
    if (docked) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape" && !e.defaultPrevented && !document.querySelector("[role=alertdialog],[data-slot=sheet-content]")) g.setOpen(false); };
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [g, docked]);
  useEffect(() => { if (!collapsed && !docked) composer.current?.focus(); }, [collapsed, docked]);
  useEffect(() => { bottom.current?.scrollIntoView({ behavior: "smooth", block: "end" }); }, [messages, g.status, collapsed]);
  useEffect(() => { if (wasBusy.current && !busy) composer.current?.focus(); wasBusy.current = busy; }, [busy]);

  const submit = () => { if (!input.trim() || busy) return; send(input); setInput(""); };
  const last = messages[messages.length - 1];
  const statusText = agent.state === "tool-calling" && agent.tool ? toolLabel(agent.tool) : STATE_LABELS[agent.state];
  const cartCount: number = g.cart?.item_count ?? (g.cart?.items?.length ?? 0);
  const userName = (g.user?.name as string) || "there";

  return (
    <>
      <header className="flex h-16 shrink-0 items-center gap-3 border-b bg-background px-5">
        <AgentOrb state={agent.state} size="md" className="scale-110" />
        <div className="min-w-0 leading-tight">
          <div className="text-lg font-semibold tracking-tight">Genie</div>
          <div className="flex items-center gap-1.5 truncate text-sm text-muted-foreground" aria-live="polite">
            <span aria-hidden className={cn("size-2 shrink-0 rounded-full", agent.state === "idle" ? "bg-success" : agent.state === "error" ? "bg-destructive" : "animate-pulse bg-primary motion-reduce:animate-none")} />
            {statusText}
          </div>
        </div>
        <div className="ml-auto flex items-center gap-1">
          <Button variant="outline" size="sm" className="h-9 rounded-full border-transparent bg-muted/60 px-4 text-sm text-muted-foreground hover:text-foreground" aria-label="New chat" disabled={busy || messages.length === 0} onClick={g.clearChat}>New chat</Button>
          {!docked && (
            <>
              <Button variant="ghost" size="icon-sm" className="max-sm:hidden" aria-label={minimized ? "Expand chat" : "Minimise chat"} onClick={() => g.setMinimized(!minimized)}><Minus /></Button>
              <Button variant="ghost" size="icon-sm" aria-label="Close chat" onClick={() => g.setOpen(false)}><X /></Button>
            </>
          )}
        </div>
      </header>
      {!collapsed && (
        <>
          <div className="min-h-0 flex-1 overflow-y-auto" data-testid="chat-scroll">
            <div className="flex min-h-full flex-col gap-4 px-5 py-5">
              {messages.length === 0 && <ChatEmptyState name={userName} onSend={(t) => send(t)} />}
              {messages.map((m, idx) => (
                <MessageView key={m.id} m={m} activePreviewId={g.activePreviewId}
                  orb={busy && idx === messages.length - 1 && m.role === "assistant" ? agent.state : null}
                  onConfirm={(id, ack) => send("Yes, confirm the order.", { confirmation_id: id, acknowledge_high_value: ack })}
                  onCancel={() => send("No, cancel that. Don't place the order.")} />
              ))}
              {busy && (
                <div className="orb-wave flex items-center gap-2.5 text-sm text-muted-foreground" role="status">
                  {last?.role !== "assistant" && <AgentOrb state={agent.state} size="sm" />}
                  <span>{agent.state === "tool-calling" && agent.tool ? toolLabel(agent.tool) : agent.state === "streaming" ? "Genie is writing…" : "Genie is thinking…"}</span>
                </div>
              )}
              {error && (
                <Alert variant="destructive"><AlertTitle>Something went wrong</AlertTitle><AlertDescription>{error.message}</AlertDescription></Alert>
              )}
              <div ref={bottom} />
            </div>
          </div>
          {cartCount > 0 && (
            <div className="flex shrink-0 items-center gap-3 border-t bg-card/40 px-5 py-3" data-testid="cart-bar">
              <div className="min-w-0 flex-1 leading-snug">
                <div className="text-[15px] font-semibold">{cartCount} item{cartCount === 1 ? "" : "s"} in cart</div>
                <div className="truncate text-sm text-muted-foreground">{g.cart?.total != null ? `Rs ${g.cart.total} · ` : ""}Ready to checkout</div>
              </div>
              <Button className="h-11 rounded-full px-5 text-[15px] font-semibold" disabled={busy} onClick={() => send(REVIEW_ORDER_MESSAGE)}>Review &amp; Order</Button>
            </div>
          )}
          <div className="shrink-0 border-t bg-background px-5 pt-3.5 pb-[max(0.75rem,env(safe-area-inset-bottom))]">
            <form className="flex items-center gap-2 rounded-full border bg-card/60 py-1.5 pr-1.5 pl-5 focus-within:border-ring focus-within:ring-3 focus-within:ring-ring/30"
              onSubmit={(e) => { e.preventDefault(); submit(); }}>
              <Textarea ref={composer} value={input} rows={1} disabled={busy}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => { if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
                placeholder={busy ? "Genie is working…" : "Ask Genie to order something…"} aria-label="Message Genie"
                className="max-h-32 min-h-9 resize-none border-0 bg-transparent px-0 py-2 text-[15px] shadow-none [field-sizing:content] focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent" />
              {busy ? (
                <Button type="button" size="icon-lg" variant="outline" className="size-11 rounded-full" onClick={() => stop()} aria-label="Stop"><Square className="fill-current" /></Button>
              ) : (
                <Button type="submit" size="icon-lg" className="size-11 rounded-full" disabled={!input.trim()} aria-label="Send"><ArrowUp /></Button>
              )}
            </form>
            <div className="mt-2.5 flex items-center justify-between px-1 text-xs text-muted-foreground">
              <span>Press <kbd className="rounded border bg-muted/60 px-1.5 py-0.5 font-mono text-[11px]">Enter</kbd> to send</span>
              <span>Always asks before ordering</span>
            </div>
          </div>
        </>
      )}
    </>
  );
}
