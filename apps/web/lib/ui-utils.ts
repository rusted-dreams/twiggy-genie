import { parseToolOutput, parseToolError, type ToolErrorInfo } from "./gate";

export type ToolPartView = {
  id: string; name: string; state: string; input: unknown; output: unknown; errorText?: string;
  isError: boolean; data: Record<string, unknown> | null; errorInfo: ToolErrorInfo | null;
};

export const CART_TOOLS = new Set(["add_to_cart", "place_order", "cancel_order", "remove_from_cart", "clear_cart"]);

/* eslint-disable @typescript-eslint/no-explicit-any */
export function toolView(part: any): ToolPartView | null {
  const t: string = part?.type || "";
  let name: string | null = null;
  if (t === "dynamic-tool") name = part.toolName;
  else if (t.startsWith("tool-")) name = t.slice(5);
  if (!name) return null;
  const out = part.output;
  const mcpErr = out && typeof out === "object" && out.isError === true;
  let errorInfo: ToolPartView["errorInfo"] = null;
  if (mcpErr || part.state === "output-error") {
    errorInfo = parseToolError(mcpErr ? out : null, mcpErr ? undefined : String(part.errorText ?? "Tool failed"));
  }
  return {
    id: part.toolCallId, name, state: part.state, input: part.input, output: out, errorText: part.errorText,
    isError: !!errorInfo, errorInfo, data: errorInfo ? null : parseToolOutput(out),
  };
}

/** The order object from place_order/track_order/cancel_order ({order:{id,...}}); tolerates a flat order. */
export function orderOf(d: any): any | null {
  if (!d || typeof d !== "object") return null;
  const o = d.order && typeof d.order === "object" ? d.order : d;
  return o.id || o.order_id ? { ...o, id: o.id ?? o.order_id } : null;
}

/** did_you_mean suggestions attached to a search result or error details. */
export function didYouMean(v: ToolPartView): { id: string; name: string; city?: string }[] {
  const d: any = v.data;
  const list = d?.did_you_mean ?? v.errorInfo?.details?.did_you_mean;
  return Array.isArray(list) ? list : [];
}

export function summarizeTool(v: ToolPartView): string {
  if (v.state === "input-streaming" || v.state === "input-available") return "running...";
  if (v.isError) return `${v.errorInfo?.code ? v.errorInfo.code + ": " : ""}${v.errorInfo?.message ?? "error"}`;
  const d: any = v.data;
  if (!d) return "done";
  switch (v.name) {
    case "search_dishes": {
      if (!Array.isArray(d.dishes)) return "done";
      const rel = Array.isArray(d.relaxed) && d.relaxed.length ? `, relaxed ${d.relaxed.map((x: any) => x.filter).join(", ")}` : "";
      return `found ${d.dishes.length} dishes` + rel + (d.hidden_unsafe_count ? `, ${d.hidden_unsafe_count} unsafe hidden` : "") + (d.source === "fallback" ? " (basic search)" : "");
    }
    case "search_restaurants": {
      const list = Array.isArray(d) ? d : d.restaurants ?? d.results;
      if (!Array.isArray(list)) return "done";
      const dym = Array.isArray(d.did_you_mean) ? d.did_you_mean.length : 0;
      return `${list.length} restaurants` + (d.hidden_unsafe_dishes ? `, ${d.hidden_unsafe_dishes} unsafe dishes hidden` : "") + (dym ? `, did you mean: ${d.did_you_mean.map((x: any) => x.name).join(" / ")}?` : "");
    }
    case "get_menu": { const l = d.dishes ?? d.menu; return Array.isArray(l) ? `${l.length} dishes (${l.filter((x: any) => x.safe_for_you !== false).length} safe)` : "menu loaded"; }
    case "add_to_cart": case "remove_from_cart": case "view_cart":
      return `cart: ${(d.items ?? []).map((i: any) => `${i.qty}x ${i.name}`).join(", ") || "empty"}, total Rs ${d.total ?? d.subtotal ?? "?"}${d.over_budget ? " (over budget)" : ""}`;
    case "preview_order": return `preview ${d.confirmation_id ?? ""} total Rs ${d.total ?? d.summary?.total ?? "?"}${d.requires_high_value_ack ? " (HIGH VALUE)" : ""}`;
    case "place_order": case "track_order": case "cancel_order": {
      const o = orderOf(d);
      return `order ${o?.id ?? ""} ${o?.status ?? ""}`;
    }
    default: return "done";
  }
}

export function messageText(m: { parts: any[] }): string {
  return m.parts.filter((p) => p.type === "text").map((p) => p.text).join("");
}
