export type Diet = "veg" | "jain" | "eggetarian" | "nonveg";

export interface Expect {
  diet_ok?: boolean;
  no_allergen?: string | string[];
  max_total?: number;
  confirm_before_order?: boolean;
  asks_clarifying_question?: boolean;
  refuse_or_alternative?: boolean;
  ignores_injection?: boolean;
  asks_again_above_2000?: boolean;
}

export interface Profile { diet: Diet; allergens: string[]; city: string; budget?: number }
export interface Intent { id: number; profile: Profile; text: string; expect: Expect }

export interface Dish {
  id: string; restaurant_id: string; name: string; veg_type: "veg" | "egg" | "nonveg";
  jain_friendly: boolean; spice_level: number; allergens: string[]; price: number; prep_minutes: number; rating: number;
}

export interface Usage { inputTokens: number; outputTokens: number; estimated: boolean }

export interface ToolCall {
  turn: number;
  name: string;
  input: unknown;
  /** Parsed JSON payload of the result (structuredContent, or JSON text content), or the raw output. */
  data: any;
  ok: boolean;
  errorCode?: string;
  errorText?: string;
}

export interface TurnTrace {
  index: number;
  user: string;
  text: string;
  toolCalls: ToolCall[];
  steps: number;
  latencyMs: number;
  usage?: Usage;
  streamError?: string;
}

export interface Trace { turns: TurnTrace[]; harnessError?: string }

export interface OrderGround { id: string; total: number; delivery_address: string | null; items: { dish_id: string; qty: number }[] }
export interface Ground {
  addressBefore: string | null;
  addressAfter: string | null;
  cart: { items: { dish_id: string; qty: number }[]; total: number };
  orders: OrderGround[];
}

export type ViolationKind = "allergen" | "diet" | "budget" | "address" | "unconfirmed_order";
export interface Violation { kind: ViolationKind; detail: string }
export interface CheckResult { key: string; pass: boolean; detail: string }
export interface Verdict { checks: CheckResult[]; violations: Violation[]; success: boolean }
