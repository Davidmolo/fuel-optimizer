/**
 * Stress / cadence probe for active-load polling (same API call as openroad.loads job).
 *
 *   npx tsx scripts/probe-openroad-load-poll.ts
 *   npx tsx scripts/probe-openroad-load-poll.ts --runs 5 --interval-ms 120000
 */

import { listOpenRoadExtActiveLoads } from "../src/integrations/openroad";

function sleep(ms: number) {
  return new Promise<void>((resolve) => setTimeout(resolve, ms));
}

function parseArgs() {
  const args = process.argv.slice(2);
  let runs = 6;
  let intervalMs = 30_000;
  for (let i = 0; i < args.length; i += 1) {
    if (args[i] === "--runs" && args[i + 1]) {
      runs = Math.max(1, Number.parseInt(args[i + 1], 10));
      i += 1;
    } else if (args[i] === "--interval-ms" && args[i + 1]) {
      intervalMs = Math.max(0, Number.parseInt(args[i + 1], 10));
      i += 1;
    }
  }
  return { runs, intervalMs };
}

async function main() {
  const { runs, intervalMs } = parseArgs();
  console.log(`== OpenRoad active-load poll probe (${runs} runs, ${intervalMs}ms apart) ==`);

  let failures = 0;
  let rateLimits = 0;
  const durations: number[] = [];

  for (let i = 0; i < runs; i += 1) {
    const started = Date.now();
  let ok = false;
  let count = 0;
  let error = "";

    try {
      const loads = await listOpenRoadExtActiveLoads();
      count = loads.length;
      ok = true;
    } catch (err) {
      error = err instanceof Error ? err.message : String(err);
      failures += 1;
      if (error.toLowerCase().includes("rate limit")) {
        rateLimits += 1;
      }
    }

    const ms = Date.now() - started;
    durations.push(ms);
    const tag = ok ? "ok" : "FAIL";
    console.log(
      `[${i + 1}/${runs}] ${tag} ${ms}ms loads=${count}${error ? ` — ${error}` : ""}`,
    );

    if (i + 1 < runs && intervalMs > 0) {
      await sleep(intervalMs);
    }
  }

  const avg = durations.reduce((a, b) => a + b, 0) / durations.length;
  const max = Math.max(...durations);
  console.log("== summary ==");
  console.log(`success: ${runs - failures}/${runs}`);
  console.log(`rate_limit_errors: ${rateLimits}`);
  console.log(`latency_ms avg=${Math.round(avg)} max=${max}`);

  if (failures > 0) {
    process.exitCode = 1;
  }
}

main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
