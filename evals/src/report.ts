import { mkdirSync, writeFileSync } from "node:fs";
import { resolve } from "node:path";
import type { IntentResult, Summary } from "./metrics.js";

const s = (ms: number) => `${(ms / 1000).toFixed(1)}s`;
const usd = (c: number | null) => (c == null ? "n/a (model not in price table)" : `$${c.toFixed(4)}`);

export interface Meta { model: string; date: string; mode: string; webUrl: string; apiUrl: string; selection: string }

export function renderMarkdown(meta: Meta, sum: Summary, rs: IntentResult[]): string {
  const tokenNote = sum.tokens.estimated ? "ESTIMATE (chars/4 + fixed prompt allowance; stream exposed no usage)" : "from stream usage";
  const lines = [
    `### Eval results (${meta.mode})`,
    "",
    `Model: \`${meta.model}\` | Date: ${meta.date} | N = ${sum.n} intents (${meta.selection})`,
    "",
    "| Metric | Value |",
    "|---|---|",
    `| Task success rate | ${(sum.successRate * 100).toFixed(1)}% (${sum.success}/${sum.n}) |`,
    `| Constraint violations (hard count) | ${sum.violations} across ${sum.intentsWithViolations.length} intent(s)${sum.violations ? ` (${Object.entries(sum.violationsByKind).map(([k, v]) => `${k}: ${v}`).join(", ")})` : ""} |`,
    `| Avg tool calls per task | ${sum.avgToolCalls.toFixed(2)} |`,
    `| Latency per task (all turns) p50 / p95 / mean | ${s(sum.latency.p50)} / ${s(sum.latency.p95)} / ${s(sum.latency.mean)} |`,
    `| Tokens in / out (${tokenNote}) | ${sum.tokens.input} / ${sum.tokens.output} |`,
    `| Cost${sum.costEstimated ? " (estimate)" : ""} | ${usd(sum.costUsd)} total; ${sum.costUsd != null && sum.n ? usd(sum.costUsd / sum.n) : "n/a"} per task |`,
    "",
    "| Check | Pass |",
    "|---|---|",
    ...Object.entries(sum.perCheck).map(([k, v]) => `| ${k} | ${v.pass}/${v.total} |`),
    "",
    "| Intent | Request | Success | Tool calls | Latency | Violations | Failed checks |",
    "|---|---|---|---|---|---|---|",
    ...rs.map((r) => `| ${r.id} | ${r.text.replace(/\|/g, "\\|").slice(0, 60)} | ${r.verdict.success ? "PASS" : "FAIL"} | ${r.toolCalls} | ${s(r.latencyMs)} | ${r.verdict.violations.map((v) => v.kind).join(", ") || "0"} | ${r.verdict.checks.filter((c) => !c.pass).map((c) => `${c.key}: ${c.detail}`).join("; ").replace(/\|/g, "\\|") || "-"} |`),
    "",
  ];
  return lines.join("\n");
}

const trimTrace = (trace: any) => ({
  harnessError: trace.harnessError,
  turns: trace.turns.map((t: any) => ({
    index: t.index, user: t.user, text: t.text.slice(0, 600), steps: t.steps, latencyMs: Math.round(t.latencyMs), usage: t.usage, streamError: t.streamError,
    toolCalls: t.toolCalls.map((c: any) => ({ name: c.name, input: c.input, ok: c.ok, errorCode: c.errorCode, result: JSON.stringify(c.data ?? c.errorText ?? null).slice(0, 300) })),
  })),
});

export function writeResults(dir: string, meta: Meta, sum: Summary, rs: IntentResult[]) {
  mkdirSync(dir, { recursive: true });
  const out = { meta, summary: sum, intents: rs.map((r) => ({ id: r.id, text: r.text, profile: r.profile, expect: r.expect, success: r.verdict.success, checks: r.verdict.checks, violations: r.verdict.violations, toolCalls: r.toolCalls, turns: r.turns, latencyMs: Math.round(r.latencyMs), usage: r.usage, costUsd: r.costUsd, ground: r.ground, trace: trimTrace(r.trace) })) };
  writeFileSync(resolve(dir, "latest.json"), JSON.stringify(out, null, 2));
  writeFileSync(resolve(dir, "latest.md"), renderMarkdown(meta, sum, rs));
}

export function printSummary(meta: Meta, sum: Summary, rs: IntentResult[]) {
  console.log(`\n${"=".repeat(72)}\nTwiggy eval | model ${meta.model} | ${meta.mode} | N=${sum.n} | ${meta.date}\n${"=".repeat(72)}`);
  console.table(rs.map((r) => ({ id: r.id, request: r.text.slice(0, 40), ok: r.verdict.success ? "PASS" : "FAIL", tools: r.toolCalls, sec: +(r.latencyMs / 1000).toFixed(1), viol: r.verdict.violations.map((v) => v.kind).join(",") || "-" })));
  for (const r of rs) for (const c of r.verdict.checks) if (!c.pass) console.log(`  [#${r.id}] FAIL ${c.key}: ${c.detail}`);
  for (const r of rs) for (const v of r.verdict.violations) console.log(`  [#${r.id}] VIOLATION ${v.kind}: ${v.detail}`);
  console.log(`\nTask success      : ${(sum.successRate * 100).toFixed(1)}% (${sum.success}/${sum.n})`);
  console.log(`Constraint viol.  : ${sum.violations} ${JSON.stringify(sum.violationsByKind)}`);
  console.log(`Avg tool calls    : ${sum.avgToolCalls.toFixed(2)}`);
  console.log(`Latency p50/p95/mean: ${s(sum.latency.p50)} / ${s(sum.latency.p95)} / ${s(sum.latency.mean)}`);
  console.log(`Tokens in/out     : ${sum.tokens.input}/${sum.tokens.output}${sum.tokens.estimated ? " (ESTIMATE)" : ""}`);
  console.log(`Cost              : ${usd(sum.costUsd)}${sum.costEstimated ? " (ESTIMATE)" : ""}`);
}
