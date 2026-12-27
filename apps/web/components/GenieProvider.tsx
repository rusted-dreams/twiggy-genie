"use client";
/* eslint-disable @typescript-eslint/no-explicit-any */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { usePathname } from "next/navigation";
import { useChat } from "@ai-sdk/react";
import { DefaultChatTransport, type UIMessage } from "ai";
import { toast } from "sonner";
import { CART_TOOLS, toolView } from "@/lib/ui-utils";
import { useMediaQuery, DESKTOP_QUERY } from "@/lib/use-media-query";
import type { CardDish } from "@/lib/cards";
import { deriveAgentState, type AgentState } from "@/lib/agent-state";
import type { OrderLike } from "@/lib/storefront";
import { AlertDialog, AlertDialogAction, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle } from "@/components/ui/alert-dialog";

export type ConfirmPayload = { confirmation_id: string; acknowledge_high_value?: boolean };
export type Attention = "none" | "unread" | "confirm";
export type DishRef = { id: string; name: string };

type Ctx = {
  user: any | null;
  cart: any | null; cartLoading: boolean; refetchCart: () => Promise<void>;
  orders: OrderLike[] | null; ordersLoaded: boolean;
  pending: ReadonlySet<string>;
  addDish: (d: DishRef, qty?: number) => Promise<boolean>;
  setQty: (dishId: string, qty: number) => Promise<boolean>;
  clearCart: () => Promise<boolean>;
  messages: UIMessage[]; status: string; error: Error | undefined; busy: boolean;
  send: (text: string, confirm?: ConfirmPayload) => void; stop: () => void;
  agent: { state: AgentState; tool: string | null }; activePreviewId: string | null;
  open: boolean; setOpen: (v: boolean) => void; minimized: boolean; setMinimized: (v: boolean) => void;
  attention: Attention;
  cartOpen: boolean; setCartOpen: (v: boolean) => void;
  /** Open the chat window and send a natural-language request to the agent. */
  askGenie: (text: string) => void;
  /** Desktop (>= 1024px): the chat is a permanent docked panel; below that it is the floating orb + sheet. */
  isDesktop: boolean;
  clearChat: () => void;
  /** Dish detail sheet (opened from chat cards). */
  detail: CardDish | null; openDish: (d: CardDish) => void; closeDish: () => void;
};
const GenieContext = createContext<Ctx | null>(null);
export function useGenie(): Ctx {
  const c = useContext(GenieContext);
  if (!c) throw new Error("useGenie must be used inside <GenieProvider>");
  return c;
}

const errOf = async (r: Response) => {
  const j: any = await r.json().catch(() => ({}));
  const e = j?.error;
  return { code: typeof e === "object" ? e?.code : undefined, message: (typeof e === "object" ? e?.message : e) || `Request failed (${r.status})` } as { code?: string; message: string };
};

/**
 * Lives in the root layout so the conversation, cart, orders and window state survive page navigation and a closed window.
 * Everything that changes the cart goes through the real API (guardrails there are the authority); ordering only ever happens
 * through the chat's preview card + Confirm button (lib/gate.ts + /api/chat).
 */
export function GenieProvider({ children }: { children: ReactNode }) {
  const pathname = usePathname();
  const transport = useMemo(() => new DefaultChatTransport({ api: "/api/chat" }), []);
  const { messages, sendMessage, status, error, stop, setMessages } = useChat({ transport });
  const isDesktop = useMediaQuery(DESKTOP_QUERY);
  const [detail, setDetail] = useState<CardDish | null>(null);
  const [user, setUser] = useState<any | null>(null);
  const [cart, setCart] = useState<any | null>(null);
  const [cartLoading, setCartLoading] = useState(false);
  const [orders, setOrders] = useState<OrderLike[] | null>(null);
  const [ordersLoaded, setOrdersLoaded] = useState(false);
  const [pending, setPending] = useState<ReadonlySet<string>>(new Set());
  const [openRaw, setOpenRaw] = useState(false);
  const open = openRaw || isDesktop; // the docked panel is always open
  const [minimized, setMinimized] = useState(false);
  const [unread, setUnread] = useState(false);
  const [cartOpen, setCartOpen] = useState(false);
  const [conflict, setConflict] = useState<{ dish: DishRef; qty: number; message: string } | null>(null);
  const authed = pathname !== "/login" && !pathname.startsWith("/group/");

  const unauth = () => {
    if (window.location.pathname === "/login" || window.location.pathname.startsWith("/group/")) return;
    window.location.assign("/login");
  };
  const refetchCart = useCallback(async () => {
    setCartLoading(true);
    try {
      const r = await fetch("/api/cart", { cache: "no-store" });
      if (r.status === 401) return unauth();
      if (r.ok) setCart(await r.json());
    } finally { setCartLoading(false); }
  }, []);
  const refetchOrders = useCallback(async () => {
    try {
      const r = await fetch("/api/orders", { cache: "no-store" });
      if (r.ok) setOrders(((await r.json()).orders ?? []) as OrderLike[]);
    } finally { setOrdersLoaded(true); }
  }, []);

  // Profile (city, address) refreshes on navigation; the cart and orders load once the user is logged in.
  useEffect(() => {
    if (!authed) return;
    fetch("/api/me", { cache: "no-store" }).then((r) => (r.ok ? r.json() : null)).then((j) => j && setUser(j.user ?? j)).catch(() => {});
  }, [authed, pathname]);
  useEffect(() => { if (authed) { refetchCart(); refetchOrders(); } }, [authed, refetchCart, refetchOrders]);

  // Cart/orders refresh whenever a cart-affecting agent tool call completes.
  const cartSig = useMemo(() => {
    let n = 0;
    for (const m of messages) for (const p of m.parts as any[]) {
      const v = toolView(p);
      if (v && CART_TOOLS.has(v.name) && (p.state === "output-available" || p.state === "output-error")) n++;
    }
    return n;
  }, [messages]);
  const prevCartSig = useRef(cartSig);
  useEffect(() => {
    if (prevCartSig.current === cartSig) return;
    prevCartSig.current = cartSig;
    if (authed) { refetchCart(); refetchOrders(); }
  }, [authed, cartSig, refetchCart, refetchOrders]);

  const busy = status === "submitted" || status === "streaming";
  const send = useCallback((text: string, confirm?: ConfirmPayload) => {
    if (!text.trim() || busy) return;
    sendMessage({ text }, confirm ? { body: { confirm } } : undefined);
  }, [busy, sendMessage]);

  const last = messages[messages.length - 1];
  let activePreviewId: string | null = null;
  if (last?.role === "assistant" && !busy) {
    for (const p of last.parts as any[]) {
      const v = toolView(p);
      if (v?.name === "preview_order" && v.data?.confirmation_id) activePreviewId = String(v.data.confirmation_id);
    }
  }
  const agent = deriveAgentState(status, messages, activePreviewId !== null);

  const setOpen = useCallback((v: boolean) => { setOpenRaw(v); if (v) { setUnread(false); setMinimized(false); } }, []);
  const wasBusy = useRef(false);
  useEffect(() => { if (wasBusy.current && !busy && !open) setUnread(true); wasBusy.current = busy; }, [busy, open]);
  const attention: Attention = open ? "none" : agent.state === "awaiting-confirmation" ? "confirm" : unread ? "unread" : "none";

  const clearChat = useCallback(() => { if (!busy) setMessages([]); }, [busy, setMessages]);
  const openDish = useCallback((d: CardDish) => setDetail(d), []);
  const closeDish = useCallback(() => setDetail(null), []);
  const askGenie = useCallback((text: string) => {
    setOpen(true);
    if (busy) toast.info("Genie is still working on your last request.");
    else send(text);
  }, [busy, send, setOpen]);

  const mutate = useCallback(async (key: string, url: string, init: RequestInit, onConflict?: (message: string) => void): Promise<boolean> => {
    setPending((s) => new Set(s).add(key));
    try {
      const r = await fetch(url, { ...init, headers: { "content-type": "application/json" } });
      if (r.status === 401) { unauth(); return false; }
      if (!r.ok) {
        const e = await errOf(r);
        if (e.code === "CART_CONFLICT" && onConflict) onConflict(e.message);
        else toast.error(e.message); // the server-side guardrail message, verbatim
        return false;
      }
      setCart(await r.json());
      return true;
    } catch { toast.error("Could not reach the server. Try again."); return false; }
    finally { setPending((s) => { const n = new Set(s); n.delete(key); return n; }); }
  }, []);

  const addDish = useCallback((d: DishRef, qty = 1) =>
    mutate(d.id, "/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: d.id, qty }) }, (message) => setConflict({ dish: d, qty, message })), [mutate]);
  const setQty = useCallback((dishId: string, qty: number) =>
    mutate(dishId, `/api/cart/items/${encodeURIComponent(dishId)}`, { method: "PATCH", body: JSON.stringify({ qty }) }), [mutate]);
  const clearCart = useCallback(() => mutate("__cart", "/api/cart", { method: "DELETE" }), [mutate]);

  const value: Ctx = {
    user, cart, cartLoading, refetchCart, orders, ordersLoaded, pending, addDish, setQty, clearCart,
    messages, status, error, busy, send, stop, agent, activePreviewId,
    open, setOpen, minimized, setMinimized, attention, cartOpen, setCartOpen, askGenie,
    isDesktop, clearChat, detail, openDish, closeDish,
  };
  return (
    <GenieContext.Provider value={value}>
      {children}
      <AlertDialog open={!!conflict} onOpenChange={(o) => { if (!o) setConflict(null); }}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Replace your cart?</AlertDialogTitle>
            <AlertDialogDescription>Your cart already has items from another restaurant. Start a new cart with {conflict?.dish.name}? Your current items will be removed.</AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep my cart</AlertDialogCancel>
            <AlertDialogAction onClick={() => {
              const c = conflict; setConflict(null);
              if (c) mutate(c.dish.id, "/api/cart/items", { method: "POST", body: JSON.stringify({ dish_id: c.dish.id, qty: c.qty, replace_existing: true }) });
            }}>Start new cart</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </GenieContext.Provider>
  );
}
