import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { defaultEndpoints, type Endpoints } from "./client.js";
import { loadIntents, selectIntents } from "./data.js";
import { summarize } from "./metrics.js";
import { printSummary, writeResults, type Meta } from "./report.js";
import { runAll } from "./runner.js";

const here = dirname(fileURLToPath(import.meta.url));

export function parseArgs(argv: string[]) {
  const a: Record<string, string | boolean> = {};
  for (let i = 0; i < argv.length; i++) {
    if (!argv[i].startsWith("--")) continue;
    const k = argv[i].slice(2), nxt = argv[i + 1];
    if (nxt !== undefined && !nxt.startsWith("--")) { a[k] = nxt; i++; } else a[k] = true;
  }
  return a;
}

export async function reachable(url: string): Promise<boolean> {
  try { await fetch(url, { signal: AbortSignal.timeout(5000) }); return true; } catch { return false; }
}

export async function main(argv = process.argv.slice(2)): Promise<number> {
  const args = parseArgs(argv);
  if (args.help) {
    console.log("npm run eval -- [--all] [--ids 1,2,3] [--limit N (default 26)] [--concurrency N (default 2)] [--max-turns N (default 4)] [--out dir] [--dry [--persona good|bad]]");
    return 0;
  }
  let ep: Endpoints = defaultEndpoints();
  let stop: (() => Promise<void>) | undefined;
  let model = process.env.OPENROUTER_MODEL || "google/gemini-3.5-flash-lite";
  const dry = !!args.dry;
  if (dry) {
    const { startFakeStack } = await import("../test/fake-stack.js");
    const persona = args.persona === "bad" ? "bad" : "good";
    const stack = await startFakeStack(persona);
    ep = { ...ep, api: stack.apiUrl, web: stack.webUrl };
    stop = stack.stop;
    model = `fake-${persona}-agent (no LLM)`;
    console.log(`[dry] fake API ${ep.api}, fake chat ${ep.web}, persona=${persona}`);
  } else {
    if (!(await reachable(ep.api + "/api/restaurants?limit=1"))) { console.error(`API not reachable at ${ep.api} (set EVAL_API_URL)`); return 2; }
    if (!(await reachable(ep.web))) { console.error(`Genie web not reachable at ${ep.web} (set EVAL_WEB_URL)`); return 2; }
    if (!process.env.OPENROUTER_API_KEY) console.warn("note: OPENROUTER_API_KEY not set in this shell; the web server needs it. Chat calls will report an HTTP 500 if it is missing there.");
  }
  try {
    const ids = typeof args.ids === "string" ? args.ids.split(",").map(Number).filter(Boolean) : undefined;
    const limit = typeof args.limit === "string" ? Number(args.limit) : undefined;
    const intents = selectIntents(loadIntents(), { all: !!args.all, ids, limit });
    const concurrency = Number(args.concurrency ?? 2), maxTurns = Number(args["max-turns"] ?? 4);
    const selection = args.all ? "all" : ids ? `ids ${ids.join(",")}` : `first ${intents.length}, one per template round-robin`;
    console.log(`Running ${intents.length} intents (concurrency ${concurrency}, max turns ${maxTurns}) against ${ep.web} / ${ep.api}`);
    const results = await runAll(intents, { ep, model, maxTurns, concurrency, onDone: (r) => console.log(`  #${r.id} ${r.verdict.success ? "PASS" : "FAIL"} (${r.toolCalls} tools, ${(r.latencyMs / 1000).toFixed(1)}s)${r.verdict.violations.length ? " VIOLATION" : ""}`) });
    const sum = summarize(results);
    const meta: Meta = { model, date: new Date().toISOString().slice(0, 10), mode: dry ? "DRY RUN with fake agent, not a real LLM result" : "live", webUrl: ep.web, apiUrl: ep.api, selection };
    const outDir = typeof args.out === "string" ? resolve(args.out) : resolve(here, "../results", dry ? "dry" : "");
    writeResults(outDir, meta, sum, results);
    printSummary(meta, sum, results);
    console.log(`\nWrote ${outDir}/latest.json and latest.md`);
    const allHarness = results.every((r) => r.trace.harnessError);
    if (allHarness && !dry) { console.error("Every intent hit a harness/transport error: no valid eval data. First error: " + results[0]?.trace.harnessError); return 2; }
    return sum.violations > 0 ? 1 : 0;
  } finally { await stop?.(); }
}
