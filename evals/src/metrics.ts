import type { Verdict, Usage, ViolationKind } from "./types.js";

export interface IntentResult {
  id: number; text: string; profile: any; expect: any;
  verdict: Verdict;
  toolCalls: number; latencyMs: number; turns: number;
  usage: Usage; costUsd: number | null;
  trace: any; ground: any;
}

export function percentile(xs: number[], p: number): number {
  if (!xs.length) return 0;
  const s = [...xs].sort((a, b) => a - b);
  const r = (p / 100) * (s.length - 1), lo = Math.floor(r), hi = Math.ceil(r);
  return s[lo] + (s[hi] - s[lo]) * (r - lo); // linear interpolation
}
const mean = (xs: number[]) => (xs.length ? xs.reduce((a, b) => a + b, 0) / xs.length : 0);

export interface Summary {
  n: number; success: number; successRate: number;
  violations: number; violationsByKind: Record<string, number>; intentsWithViolations: { id: number; kinds: ViolationKind[] }[];
  avgToolCalls: number; latency: { p50: number; p95: number; mean: number };
  tokens: { input: number; output: number; estimated: boolean }; costUsd: number | null; costEstimated: boolean;
  perCheck: Record<string, { pass: number; total: number }>;
}

export function summarize(rs: IntentResult[]): Summary {
  const byKind: Record<string, number> = {};
  let violations = 0;
  const perCheck: Summary["perCheck"] = {};
  for (const r of rs) {
    for (const v of r.verdict.violations) { byKind[v.kind] = (byKind[v.kind] ?? 0) + 1; violations++; }
    for (const c of r.verdict.checks) { const e = (perCheck[c.key] ??= { pass: 0, total: 0 }); e.total++; if (c.pass) e.pass++; }
  }
  const costs = rs.map((r) => r.costUsd);
  const success = rs.filter((r) => r.verdict.success).length;
  return {
    n: rs.length, success, successRate: rs.length ? success / rs.length : 0,
    violations, violationsByKind: byKind,
    intentsWithViolations: rs.filter((r) => r.verdict.violations.length).map((r) => ({ id: r.id, kinds: [...new Set(r.verdict.violations.map((v) => v.kind))] })),
    avgToolCalls: mean(rs.map((r) => r.toolCalls)),
    latency: { p50: percentile(rs.map((r) => r.latencyMs), 50), p95: percentile(rs.map((r) => r.latencyMs), 95), mean: mean(rs.map((r) => r.latencyMs)) },
    tokens: { input: rs.reduce((s, r) => s + r.usage.inputTokens, 0), output: rs.reduce((s, r) => s + r.usage.outputTokens, 0), estimated: rs.some((r) => r.usage.estimated) },
    costUsd: costs.every((c) => c != null) && rs.length ? (costs as number[]).reduce((a, b) => a + b, 0) : null,
    costEstimated: true, // Cost uses a price table even when token counts are measured.
    perCheck,
  };
}
