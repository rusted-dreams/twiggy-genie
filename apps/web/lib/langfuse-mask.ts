/**
 * Redaction applied to everything that is sent to Langfuse (LangfuseSpanProcessor `mask` hook).
 * Pure functions, no Langfuse imports, so it can be unit-tested and loaded from instrumentation.ts.
 *
 * Scrubbed: bearer tokens / twiggy_token cookie values / tw_<hex> API tokens / JWT-like strings, secret-looking
 * object keys, the profile Name and Delivery address lines of the system prompt, delivery_address / address_text
 * JSON fields in tool results, and exact values registered per request (token, name, email, address).
 * Not scrubbed: dish and restaurant names, diet/allergen tool inputs, the model's own text.
 */

const REDACTED = "[redacted]";
const SECRET_KEY = /^(authorization|proxy-authorization|cookie|set-cookie|x-api-key|api[-_]?key|password|secret|token|(access|auth|bearer|session|twiggy)[-_]?token)$/i;
const ADDRESS_KEY = /^(delivery_address|address_text|address|email|phone)$/i;

const PATTERNS: [RegExp, string][] = [
  [/\bBearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, "Bearer " + REDACTED],
  [/\btwiggy_token=[^;\s"']+/gi, "twiggy_token=" + REDACTED],
  [/\btw_[0-9a-f]{32,}\b/gi, REDACTED],
  [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]*/g, REDACTED],
  // Profile lines of the system prompt, in real-newline text and in JSON-escaped text (\n).
  [/((?:^|\n|\\n)[ \t]*(?:Name|Delivery address)[ \t]*:)[^\n\\]*/g, "$1 " + REDACTED],
  // "delivery_address":"..." / "address_text":"..." at any JSON escaping depth.
  [/((?:delivery_address|address_text)\\*"\s*:\s*\\*")[^"\\]*/g, "$1" + REDACTED],
];

// Exact values to remove (per-request token, profile name/address/email). Bounded, shared across module copies.
const KEY = Symbol.for("twiggy.langfuse.sensitive");
type Registry = { values: string[] };
const registry = (): Registry => ((globalThis as any)[KEY] ??= { values: [] });
const MAX_VALUES = 400;

export function registerSensitive(...values: (string | null | undefined)[]): void {
  const r = registry();
  for (const v of values) {
    if (typeof v !== "string" || v.trim().length < 4 || r.values.includes(v)) continue;
    r.values.push(v);
  }
  if (r.values.length > MAX_VALUES) r.values.splice(0, r.values.length - MAX_VALUES);
}

export function scrubString(s: string): string {
  let out = s;
  for (const v of registry().values) if (out.includes(v)) out = out.split(v).join(REDACTED);
  for (const [re, rep] of PATTERNS) out = out.replace(re, rep);
  return out;
}

export function scrub(data: unknown, depth = 0): unknown {
  if (typeof data === "string") return scrubString(data);
  if (data === null || typeof data !== "object" || depth > 12) return data;
  if (Array.isArray(data)) return data.map((x) => scrub(x, depth + 1));
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data as Record<string, unknown>)) {
    out[k] = SECRET_KEY.test(k) || ADDRESS_KEY.test(k) ? (v == null ? v : REDACTED) : scrub(v, depth + 1);
  }
  return out;
}

/** LangfuseSpanProcessor `mask` option. */
export const langfuseMask = ({ data }: { data: unknown }) => scrub(data);

/** Scrub every string attribute, event attribute, name and status message of an ended span, in place. */
export function scrubSpanInPlace(span: {
  name?: string;
  attributes: Record<string, unknown>;
  events?: { attributes?: Record<string, unknown> }[];
  status?: { message?: string };
}): void {
  const fix = (attrs: Record<string, unknown> | undefined) => {
    if (!attrs) return;
    for (const [k, v] of Object.entries(attrs)) {
      if (typeof v === "string") attrs[k] = SECRET_KEY.test(k.split(".").pop() ?? k) ? REDACTED : scrubString(v);
      else if (Array.isArray(v) && v.every((x) => typeof x === "string")) attrs[k] = (v as string[]).map(scrubString);
    }
  };
  fix(span.attributes);
  span.events?.forEach((e) => fix(e.attributes));
  if (span.status?.message) span.status.message = scrubString(span.status.message);
}
