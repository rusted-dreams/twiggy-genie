"use client";
import { useEffect, useRef, useState } from "react";
import { ArrowUp, Mic, MicOff, Minus, Square, Volume2, VolumeX, X } from "lucide-react";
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
  const [listening, setListening] = useState(false);
  const [voiceSupported, setVoiceSupported] = useState(false);
  const [speakReplies, setSpeakReplies] = useState(false);
  const [ttsSupported, setTtsSupported] = useState(false);
  const recRef = useRef<{ stop: () => void } | null>(null);
  const spokenIdRef = useRef<string | null>(null);
  const bottom = useRef<HTMLDivElement>(null);
  const composer = useRef<HTMLTextAreaElement>(null);
  const wasBusy = useRef(false);
  const collapsed = !docked && minimized;

  useEffect(() => {
    const w = window as unknown as { SpeechRecognition?: unknown; webkitSpeechRecognition?: unknown };
    setVoiceSupported(Boolean(w.SpeechRecognition || w.webkitSpeechRecognition));
    setTtsSupported(typeof window.speechSynthesis !== "undefined");
    return () => { recRef.current?.stop(); if (typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel(); };
  }, []);

  // Optional speech-out (TTS): reads the newest completed assistant message aloud when the user toggled voice output on.
  useEffect(() => {
    if (!speakReplies || !ttsSupported || busy) return;
    const lastMsg = messages[messages.length - 1];
    if (!lastMsg || lastMsg.role !== "assistant" || spokenIdRef.current === lastMsg.id) return;
    const text = (lastMsg.parts ?? []).map((p) => (p.type === "text" ? (p as { text: string }).text : "")).join(" ").replace(/\s+/g, " ").trim();
    if (!text) return;
    spokenIdRef.current = lastMsg.id;
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(text);
    u.lang = "en-IN";
    window.speechSynthesis.speak(u);
  }, [busy, messages, speakReplies, ttsSupported]);

  function toggleVoice() {
    if (listening) {
      recRef.current?.stop();
      setListening(false);
      return;
    }
    const w = window as unknown as { SpeechRecognition?: new () => { lang: string; interimResults: boolean; continuous: boolean; onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void }; webkitSpeechRecognition?: new () => { lang: string; interimResults: boolean; continuous: boolean; onresult: (e: { results: ArrayLike<{ 0: { transcript: string } }> }) => void; onend: () => void; onerror: () => void; start: () => void; stop: () => void } };
    const Ctor = w.SpeechRecognition ?? w.webkitSpeechRecognition;
    if (!Ctor) return;
    const rec = new Ctor();
    rec.lang = "en-IN";
    rec.interimResults = true;
    rec.continuous = false;
    rec.onresult = (e) => {
      const parts: string[] = [];
      for (let i = 0; i < e.results.length; i++) parts.push(e.results[i][0].transcript);
      setInput(parts.join(" ").trim());
    };
    rec.onend = () => { setListening(false); recRef.current = null; };
    rec.onerror = () => { setListening(false); recRef.current = null; };
    recRef.current = rec;
    setListening(true);
    rec.start();
  }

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
          {ttsSupported && (
            <Button variant="ghost" size="icon-sm" className="rounded-full text-muted-foreground hover:text-foreground"
              aria-label={speakReplies ? "Mute voice replies" : "Read replies aloud"}
              aria-pressed={speakReplies}
              onClick={() => {
                setSpeakReplies((v) => {
                  if (v && typeof window.speechSynthesis !== "undefined") window.speechSynthesis.cancel();
                  return !v;
                });
              }}>
              {speakReplies ? <Volume2 className="size-4 text-primary" /> : <VolumeX className="size-4" />}
            </Button>
          )}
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
                placeholder={listening ? "Listening…" : busy ? "Genie is working…" : "Ask Genie (English or Hinglish)…"} aria-label="Message Genie"
                className="max-h-32 min-h-9 resize-none border-0 bg-transparent px-0 py-2 text-[15px] shadow-none [field-sizing:content] focus-visible:ring-0 disabled:bg-transparent dark:bg-transparent dark:disabled:bg-transparent" />
              {voiceSupported && !busy && (
                <Button type="button" size="icon-lg" variant={listening ? "destructive" : "ghost"} className="size-10 shrink-0 rounded-full"
                  onClick={toggleVoice} aria-label={listening ? "Stop voice input" : "Start voice input"} aria-pressed={listening}>
                  {listening ? <MicOff className="size-4" /> : <Mic className="size-4" />}
                </Button>
              )}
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
