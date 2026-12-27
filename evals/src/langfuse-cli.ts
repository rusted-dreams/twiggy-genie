/**
 * `npm run eval:langfuse -- [same flags as eval]`: opt-in Langfuse path. Reuses runIntent (runner.ts) as the
 * experiment task and evaluate() results (checker.ts) for scores; reports in results/ are written as usual.
 */
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultEndpoints, type Endpoints } from "./client.js";
import { loadDishes, loadIntents, selectIntents } from "./data.js";
import { parseArgs, reachable } from "./cli.js";
import { summarize, type IntentResult } from "./metrics.js";
import { printSummary, writeResults, type Meta } from "./report.js";
import { runIntent } from "./runner.js";
import { DATASET_NAME, intentToDatasetItem, readLangfuseEnv, scoreAppTrace, scoresFor, taskOutput } from "./langfuse.js";

const here = dirname(fileURLToPath(import.meta.url));

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    console.log("npm run eval:langfuse -- [--all] [--ids 1,2,3] [--limit N (default 26)] [--concurrency N (default 2)] [--max-turns N (default 4)] [--out dir] [--run-name name] [--dry [--persona good|bad]]\nNeeds LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY, LANGFUSE_BASE_URL.");
    return 0;
  }
  const cfg = readLangfuseEnv();
  if (!cfg.ok) {
    console.error(`eval:langfuse needs ${cfg.missing.join(", ")} (set LANGFUSE_PUBLIC_KEY, LANGFUSE_SECRET_KEY and LANGFUSE_BASE_URL, e.g. export them from apps/web/.env.local). Nothing was run. Use "npm run eval" for the plain harness.`);
    return 2;
  }
  const lf = cfg.env;
  // Make sure the SDK picks up exactly what we validated.
  process.env.LANGFUSE_BASE_URL = lf.baseUrl;

  let ep: Endpoints = defaultEndpoints();
  let stop: (() => Promise<void>) | undefined;
  let model = process.env.OPENROUTER_MODEL || "google/gemini-3.5-flash-lite";
  const dry = !!args.dry;

  // Preflight everything BEFORE spending anything: Langfuse reachable + keys valid, then the app endpoints.
  const [{ LangfuseClient }, { createTraceId }, { LangfuseSpanProcessor }, { NodeSDK }] = await Promise.all([
    import("@langfuse/client"), import("@langfuse/tracing"), import("@langfuse/otel"), import("@opentelemetry/sdk-node"),
  ]);
  const langfuse = new LangfuseClient({ publicKey: lf.publicKey, secretKey: lf.secretKey, baseUrl: lf.baseUrl });
  try {
    await langfuse.api.projects.get();
  } catch (e) {
    console.error(`Langfuse at ${lf.baseUrl} is not usable (${(e as Error).message}). Check LANGFUSE_* and that the server is running. Nothing was run.`);
    return 2;
  }
  if (dry) {
    const { startFakeStack } = await import("../test/fake-stack.js");
    const persona = args.persona === "bad" ? "bad" : "good";
    const stack = await startFakeStack(persona);
    ep = { ...ep, api: stack.apiUrl, web: stack.webUrl };
    stop = stack.stop;
    model = `fake-${persona}-agent (no LLM)`;
    console.log(`[dry] fake API ${ep.api}, fake chat ${ep.web}, persona=${persona}`);
  } else {
    if (!(await reachable(ep.api + "/api/restaurants?limit=1"))) { console.error(`API not reachable at ${ep.api} (set EVAL_API_URL). Nothing was run.`); return 2; }
    if (!(await reachable(ep.web))) { console.error(`Genie web not reachable at ${ep.web} (set EVAL_WEB_URL). Nothing was run.`); return 2; }
  }

  const otel = new NodeSDK({ spanProcessors: [new LangfuseSpanProcessor({ publicKey: lf.publicKey, secretKey: lf.secretKey, baseUrl: lf.baseUrl, exportMode: "immediate" })], resourceDetectors: [] });
  otel.start();
  try {
    const all = loadIntents();
    const ids = typeof args.ids === "string" ? args.ids.split(",").map(Number).filter(Boolean) : undefined;
    const limit = typeof args.limit === "string" ? Number(args.limit) : undefined;
    const intents = selectIntents(all, { all: !!args.all, ids, limit });
    const concurrency = Number(args.concurrency ?? 2), maxTurns = Number(args["max-turns"] ?? 4);
    const selection = args.all ? "all" : ids ? `ids ${ids.join(",")}` : `first ${intents.length}, one per template round-robin`;
    const stamp = new Date().toISOString().replace(/[-:]/g, "").replace(/\..*/, "Z");
    const runName = typeof args["run-name"] === "string" ? args["run-name"] : `twiggy-eval-${dry ? "dry-" : ""}${stamp}`;

    // (a) idempotent dataset sync for the WHOLE intent file (item id = intent id)
    await langfuse.api.datasets.create({ name: DATASET_NAME, description: "Twiggy Genie eval intents (data/intents.json). Item id = intent id; expectedOutput = the expect block.", metadata: { source: "data/intents.json" } });
    for (const i of all) await langfuse.api.datasetItems.create(intentToDatasetItem(i));
    const dataset = await langfuse.dataset.get(DATASET_NAME);
    const wanted = new Set(intents.map((i) => String(i.id)));
    const items = dataset.items.filter((it) => wanted.has(it.id));
    console.log(`Langfuse dataset ${DATASET_NAME}: ${all.length} items synced, running ${items.length} (${selection}) as run ${runName}`);

    // (b) the existing runner is the experiment task; headers tag + link the web app's trace of every turn
    const byId = new Map(intents.map((i) => [String(i.id), i]));
    const results = new Map<string, IntentResult>();
    const lastTrace = new Map<string, string>();
    const appTraceIds = new Map<string, string[]>();
    const dishes = loadDishes();
    const headersFor = async (intent: { id: number }, turn: number) => {
      const traceId = await createTraceId(`${runName}:intent-${intent.id}:turn-${turn}`);
      lastTrace.set(String(intent.id), traceId);
      const list = appTraceIds.get(String(intent.id)) ?? [];
      list[turn] = traceId; appTraceIds.set(String(intent.id), list);
      return { "x-eval-run": runName, "x-eval-intent": String(intent.id), "x-eval-trace-id": traceId };
    };
    console.log(`Running ${intents.length} intents (concurrency ${concurrency}, max turns ${maxTurns}) against ${ep.web} / ${ep.api}`);
    const result = await langfuse.experiment.run({
      name: "Twiggy Genie intents", runName, description: `model ${model}; ${selection}`,
      metadata: { model, selection, mode: dry ? "dry" : "live" },
      data: items, maxConcurrency: concurrency,
      task: async (item) => {
        const intent = byId.get(String((item as { id?: string }).id))!;
        const r = await runIntent(intent, { ep, model, maxTurns, concurrency: 1, headersFor }, dishes);
        results.set(String(intent.id), r);
        console.log(`  #${r.id} ${r.verdict.success ? "PASS" : "FAIL"} (${r.toolCalls} tools, ${(r.latencyMs / 1000).toFixed(1)}s)${r.verdict.violations.length ? " VIOLATION" : ""}`);
        return taskOutput(r, (appTraceIds.get(String(intent.id)) ?? []).filter(Boolean));
      },
      // (c) one score per check key + task_success + violations, on the experiment item
      evaluators: [async ({ output }: { output: any }) => {
        const r = results.get(String(output?.intentId));
        return r ? scoresFor(r) : [];
      }],
      runEvaluators: [async ({ itemResults }) => {
        const rs = itemResults.map((x) => results.get(String(x.output?.intentId))).filter(Boolean) as IntentResult[];
        return [{ name: "task_success_rate", value: rs.length ? rs.filter((r) => r.verdict.success).length / rs.length : 0 }];
      }],
    });

    // (c, cont.) the same scores on the web app's trace of each intent's last chat turn
    let linked = 0;
    // (the dry-run fake chat server emits no traces, so there is nothing to link to)
    if (!dry) for (const [k, r] of results) linked += scoreAppTrace(langfuse, runName, r, lastTrace.get(k));
    await langfuse.flush();

    // (d) usual summary + reports + run URL
    const ordered = intents.map((i) => results.get(String(i.id))).filter(Boolean) as IntentResult[];
    const sum = summarize(ordered);
    const meta: Meta = { model, date: new Date().toISOString().slice(0, 10), mode: dry ? "DRY RUN with fake agent, not a real LLM result" : "live", webUrl: ep.web, apiUrl: ep.api, selection };
    const outDir = typeof args.out === "string" ? resolve(args.out) : resolve(here, "../results", dry ? "dry" : "langfuse");
    writeResults(outDir, meta, sum, ordered);
    printSummary(meta, sum, ordered);
    console.log(`\nWrote ${outDir}/latest.json and latest.md`);
    console.log(`Langfuse: dataset ${DATASET_NAME}, run ${result.runName}, ${ordered.length} items scored on the experiment trace, ${linked} scores on web app traces${dry ? " (dry run: not linked)" : ""}`);
    console.log(`Langfuse run URL: ${result.experimentUrl ?? `${lf.baseUrl} (project URL unavailable; open Datasets > ${DATASET_NAME} > ${result.runName})`}`);
    const allHarness = ordered.length > 0 && ordered.every((r) => r.trace.harnessError);
    if (allHarness && !dry) { console.error("Every intent hit a harness/transport error: no valid eval data. First error: " + ordered[0]?.trace.harnessError); return 2; }
    return sum.violations > 0 ? 1 : 0;
  } finally {
    await langfuse.flush().catch(() => {});
    await otel.shutdown().catch(() => {});
    await stop?.();
  }
}
