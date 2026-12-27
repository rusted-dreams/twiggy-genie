/**
 * Pure helpers for `npm run eval:langfuse`: env check, dataset item mapping and check -> score mapping.
 * No Langfuse SDK import here so everything is unit-testable offline.
 */
import type { IntentResult } from "./metrics.js";
import type { Intent } from "./types.js";

export const DATASET_NAME = "twiggy-intents";

export interface LangfuseEnv { publicKey: string; secretKey: string; baseUrl: string }

/** Returns the config, or the list of missing variable names. Never prints values. */
export function readLangfuseEnv(env: NodeJS.ProcessEnv = process.env): { ok: true; env: LangfuseEnv } | { ok: false; missing: string[] } {
  const missing = ["LANGFUSE_PUBLIC_KEY", "LANGFUSE_SECRET_KEY", "LANGFUSE_BASE_URL"].filter((k) => !env[k]?.trim());
  if (missing.length) return { ok: false, missing };
  return { ok: true, env: { publicKey: env.LANGFUSE_PUBLIC_KEY!.trim(), secretKey: env.LANGFUSE_SECRET_KEY!.trim(), baseUrl: env.LANGFUSE_BASE_URL!.trim().replace(/\/$/, "") } };
}

export interface DatasetItemBody { datasetName: string; id: string; input: unknown; expectedOutput: unknown; metadata: unknown }

/** Item id = intent id (stringified), so re-running the sync upserts instead of duplicating. */
export function intentToDatasetItem(i: Intent, datasetName = DATASET_NAME): DatasetItemBody {
  return {
    datasetName, id: String(i.id),
    input: { text: i.text, profile: i.profile },
    expectedOutput: i.expect,
    metadata: { intentId: i.id, expect: i.expect, city: i.profile.city, diet: i.profile.diet },
  };
}

export interface ScoreSpec { name: string; value: number; comment?: string }

/**
 * One 0/1 score per executed check (key = check key, comment = failure reason when the check failed),
 * plus task_success (0/1) and violations (count, comment lists them).
 */
export function scoresFor(r: IntentResult): ScoreSpec[] {
  const out: ScoreSpec[] = r.verdict.checks.map((c) => ({ name: c.key, value: c.pass ? 1 : 0, ...(c.pass ? {} : { comment: c.detail }) }));
  out.push({ name: "task_success", value: r.verdict.success ? 1 : 0, ...(r.verdict.success ? {} : { comment: failureSummary(r) }) });
  const v = r.verdict.violations;
  out.push({ name: "violations", value: v.length, ...(v.length ? { comment: v.map((x) => `${x.kind}: ${x.detail}`).join("; ") } : {}) });
  return out;
}

function failureSummary(r: IntentResult): string {
  const parts = [
    ...r.verdict.checks.filter((c) => !c.pass).map((c) => `${c.key}: ${c.detail}`),
    ...r.verdict.violations.map((x) => `violation ${x.kind}: ${x.detail}`),
  ];
  return parts.join("; ") || "failed";
}

/** Compact, PII-light experiment output for one intent (no tool payloads, no ground-truth addresses). */
export function taskOutput(r: IntentResult, appTraceIds: string[]) {
  return {
    intentId: r.id, success: r.verdict.success, violations: r.verdict.violations.length,
    turns: r.turns, toolCalls: r.toolCalls, latencyMs: Math.round(r.latencyMs),
    replies: (r.trace?.turns ?? []).map((t: any) => t.text),
    tools: (r.trace?.turns ?? []).flatMap((t: any) => (t.toolCalls ?? []).map((c: any) => c.name)),
    harnessError: r.trace?.harnessError,
    appTraceIds,
  };
}

/** Minimal slice of LangfuseClient used for linking scores to the web app's traces. */
export interface ScoreSink { score: { create(body: { id?: string; traceId?: string; name: string; value: number; comment?: string; dataType?: "NUMERIC"; metadata?: Record<string, unknown> }): void } }

/**
 * Scores the web app's trace of the intent's LAST chat turn (the one whose trace id the harness chose and
 * sent as x-eval-trace-id). Ids are deterministic, so a re-run of the same runName overwrites, not duplicates.
 */
export function scoreAppTrace(sink: ScoreSink, runName: string, r: IntentResult, lastTraceId: string | undefined): number {
  if (!lastTraceId) return 0;
  const specs = scoresFor(r);
  for (const s of specs) {
    sink.score.create({
      id: `${runName}:${r.id}:${s.name}:app`.slice(0, 200),
      traceId: lastTraceId, name: s.name, value: s.value, dataType: "NUMERIC",
      ...(s.comment ? { comment: s.comment } : {}),
      metadata: { evalRun: runName, intentId: r.id, source: "twiggy-evals" },
    });
  }
  return specs.length;
}
