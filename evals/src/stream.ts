import type { ToolCall, Usage } from "./types.js";

/**
 * Consumes the AI SDK "UI message stream" (SSE: `data: {json}` per chunk, ends with `data: [DONE]`)
 * emitted by apps/web /api/chat, and rebuilds (a) the assistant UIMessage parts, so they can be sent back as
 * history on the next turn (the web confirm gate inspects them), and (b) a flat tool-call trace.
 */
export interface StreamResult {
  text: string;
  parts: any[];
  toolCalls: Omit<ToolCall, "turn">[];
  steps: number;
  usage?: Usage;
  error?: string;
}

/** Normalises an MCP CallToolResult / plain value into {ok, data, code, message}. */
export function parseToolOutput(output: unknown): { ok: boolean; data: any; code?: string; message?: string } {
  let o: any = output;
  if (typeof o === "string") { try { o = JSON.parse(o); } catch { return { ok: true, data: o }; } }
  if (!o || typeof o !== "object") return { ok: true, data: o };
  const textOf = (): any => {
    const t = Array.isArray(o.content) ? o.content.find((c: any) => c?.type === "text")?.text : undefined;
    if (typeof t !== "string") return undefined;
    try { return JSON.parse(t); } catch { return t; }
  };
  if (o.isError === true) {
    const j = o.structuredContent ?? textOf();
    const e = j && typeof j === "object" ? (j.error && typeof j.error === "object" ? j.error : j) : null;
    return { ok: false, data: j, code: e?.code, message: e?.message ?? (typeof j === "string" ? j : undefined) };
  }
  if (o.structuredContent && typeof o.structuredContent === "object") return { ok: true, data: o.structuredContent };
  if (Array.isArray(o.content)) { const j = textOf(); return { ok: true, data: j ?? o }; }
  if (o.error && typeof o.error === "object" && typeof o.error.code === "string") return { ok: false, data: o, code: o.error.code, message: o.error.message };
  return { ok: true, data: o };
}

function pickUsage(u: any): Usage | undefined {
  if (!u || typeof u !== "object") return undefined;
  const inp = u.inputTokens ?? u.promptTokens ?? u.prompt_tokens ?? u.input_tokens;
  const out = u.outputTokens ?? u.completionTokens ?? u.completion_tokens ?? u.output_tokens;
  if (typeof inp !== "number" && typeof out !== "number") return undefined;
  return { inputTokens: Number(inp) || 0, outputTokens: Number(out) || 0, estimated: false };
}

export class StreamAccumulator {
  private parts: any[] = [];
  private textParts = new Map<string, any>();
  private tools = new Map<string, any>();
  private order: string[] = [];
  steps = 0;
  error?: string;
  private usage?: Usage;
  private usageSum: Usage = { inputTokens: 0, outputTokens: 0, estimated: false };
  private usageSeen = false;

  push(c: any): void {
    if (!c || typeof c !== "object") return;
    switch (c.type) {
      case "start-step": this.steps++; this.parts.push({ type: "step-start" }); break;
      case "text-start": { const p = { type: "text", text: "", state: "streaming" }; this.textParts.set(c.id, p); this.parts.push(p); break; }
      case "text-delta": {
        let p = this.textParts.get(c.id);
        if (!p) { p = { type: "text", text: "", state: "streaming" }; this.textParts.set(c.id, p); this.parts.push(p); }
        p.text += c.delta ?? c.text ?? "";
        break;
      }
      case "text-end": { const p = this.textParts.get(c.id); if (p) p.state = "done"; break; }
      case "tool-input-start": case "tool-input-available": {
        let p = this.tools.get(c.toolCallId);
        if (!p) {
          const dyn = c.dynamic === true;
          p = dyn ? { type: "dynamic-tool", toolName: c.toolName, toolCallId: c.toolCallId } : { type: `tool-${c.toolName}`, toolCallId: c.toolCallId };
          p.state = "input-streaming";
          this.tools.set(c.toolCallId, p); this.parts.push(p); this.order.push(c.toolCallId);
        }
        if (c.type === "tool-input-available") { p.input = c.input; p.state = "input-available"; }
        break;
      }
      case "tool-output-available": { const p = this.tools.get(c.toolCallId); if (p) { p.output = c.output; p.state = "output-available"; } break; }
      case "tool-output-error": { const p = this.tools.get(c.toolCallId); if (p) { p.errorText = c.errorText; p.state = "output-error"; } break; }
      case "error": this.error = String(c.errorText ?? c.error ?? "stream error"); break;
      case "finish-step": case "finish": case "message-metadata": case "data-usage": {
        const u = pickUsage(c.usage) ?? pickUsage(c.messageMetadata?.usage) ?? pickUsage(c.messageMetadata?.totalUsage) ?? pickUsage(c.data);
        if (u) {
          if (c.type === "finish-step") { this.usageSum.inputTokens += u.inputTokens; this.usageSum.outputTokens += u.outputTokens; this.usageSeen = true; }
          else this.usage = u;
        }
        break;
      }
      default: break;
    }
  }

  result(): StreamResult {
    const text = this.parts.filter((p) => p.type === "text").map((p) => p.text).join("\n").trim();
    const toolCalls = this.order.map((id) => {
      const p = this.tools.get(id);
      const name = p.type === "dynamic-tool" ? p.toolName : String(p.type).slice(5);
      if (p.state === "output-available") {
        const r = parseToolOutput(p.output);
        return { name, input: p.input, data: r.data, ok: r.ok, errorCode: r.code, errorText: r.message };
      }
      return { name, input: p.input, data: undefined, ok: false, errorCode: p.state === "output-error" ? "TOOL_EXCEPTION" : "NO_OUTPUT", errorText: p.errorText };
    });
    return { text, parts: this.parts, toolCalls, steps: this.steps, usage: this.usage ?? (this.usageSeen ? this.usageSum : undefined), error: this.error };
  }
}

/** Parse an SSE body (ReadableStream of bytes) into JSON chunks. Tolerates `\r\n` and non-JSON lines. */
export async function* sseChunks(body: ReadableStream<Uint8Array>): AsyncGenerator<any> {
  const dec = new TextDecoder();
  let buf = "";
  const emit = function* (event: string) {
    const data = event.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (!data || data === "[DONE]") return;
    try { yield JSON.parse(data); } catch { /* ignore keepalives / junk */ }
  };
  const reader = body.getReader();
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += dec.decode(value, { stream: true });
    let idx: number;
    while ((idx = buf.search(/\r?\n\r?\n/)) >= 0) {
      const ev = buf.slice(0, idx);
      buf = buf.slice(idx).replace(/^\r?\n\r?\n/, "");
      yield* emit(ev);
    }
  }
  if (buf.trim()) yield* emit(buf);
}

export function parseSseText(text: string): StreamResult {
  const acc = new StreamAccumulator();
  for (const ev of text.split(/\r?\n\r?\n/)) {
    const data = ev.split(/\r?\n/).filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trimStart()).join("\n");
    if (data && data !== "[DONE]") { try { acc.push(JSON.parse(data)); } catch { /* skip */ } }
  }
  return acc.result();
}
