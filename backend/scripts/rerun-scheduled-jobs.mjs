/**
 * Manually run each scheduled background job (same ids as Settings → Data sync).
 * Uses admin header auth against a running API (default localhost:5000).
 *
 * Usage: node scripts/rerun-scheduled-jobs.mjs
 * Env: API_BASE, ADMIN_EMAIL, ONLY (comma job ids, e.g. relay.transactions)
 */

import http from "node:http";
import https from "node:https";

const API_BASE = (process.env.API_BASE || "http://localhost:5000/api/v1").replace(/\/$/, "");
const HTTP_TIMEOUT_MS = 15 * 60 * 1000;
const ADMIN_EMAIL = (process.env.ADMIN_EMAIL || "maaz@azfsllc.com").trim().toLowerCase();
const ONLY = process.env.ONLY
  ? new Set(process.env.ONLY.split(",").map((id) => id.trim()))
  : null;

/** @type {{ id: string; name: string; priority: number; method: string; path: string; admin: boolean }[]} */
const MANUAL_TRIGGERS = [
  { id: "samsara.telemetry", name: "Samsara GPS & fuel", priority: 100, method: "POST", path: "/fleet/sync/telemetry", admin: true },
  { id: "openroad.loads", name: "Open Road active loads", priority: 90, method: "POST", path: "/tms/sync/loads", admin: false },
  { id: "openroad.assignments", name: "Open Road assignments", priority: 80, method: "POST", path: "/tms/sync/fleet", admin: false },
  { id: "openroad.fleet", name: "Open Road trucks & drivers", priority: 50, method: "POST", path: "/tms/sync/fleet", admin: false },
  { id: "samsara.registry", name: "Samsara vehicle registry", priority: 40, method: "POST", path: "/fleet/sync/registry", admin: true },
  { id: "relay.transactions", name: "Relay fuel transactions", priority: 30, method: "POST", path: "/stations/sync/transactions", admin: true },
  { id: "relay.drivers", name: "Relay drivers", priority: 20, method: "POST", path: "/stations/sync/drivers", admin: true },
  {
    id: "trimble.trip-status",
    name: "Trimble fuel-stop arrival",
    priority: 75,
    method: "POST",
    path: "/tms/sync/trimble-trip-status",
    admin: true,
  },
];

function headers(admin) {
  const h = { Accept: "application/json", "Content-Type": "application/json" };
  if (admin) {
    h["X-User-Email"] = ADMIN_EMAIL;
  }
  return h;
}

function httpRequest(url, options) {
  return new Promise((resolve, reject) => {
    const parsed = new URL(url);
    const lib = parsed.protocol === "https:" ? https : http;
    const body = options.body ?? "";
    const req = lib.request(
      {
        protocol: parsed.protocol,
        hostname: parsed.hostname,
        port: parsed.port || (parsed.protocol === "https:" ? 443 : 80),
        path: `${parsed.pathname}${parsed.search}`,
        method: options.method,
        headers: { ...options.headers, "Content-Length": Buffer.byteLength(body) },
      },
      (res) => {
        let text = "";
        res.on("data", (chunk) => {
          text += chunk;
        });
        res.on("end", () => resolve({ status: res.statusCode ?? 0, text }));
      },
    );
    req.setTimeout(HTTP_TIMEOUT_MS, () => req.destroy(new Error("HTTP request timed out")));
    req.on("error", reject);
    req.end(body);
  });
}

async function runJob(trigger) {
  const url = `${API_BASE}${trigger.path}`;
  const started = Date.now();
  process.stdout.write(`▶ ${trigger.id} (${trigger.name})… `);
  const response = await httpRequest(url, {
    method: trigger.method,
    headers: headers(trigger.admin),
    body: "{}",
  });
  const text = response.text;
  let json;
  try {
    json = JSON.parse(text);
  } catch {
    json = { success: false, message: text.slice(0, 200) };
  }
  const elapsed = ((Date.now() - started) / 1000).toFixed(1);
  if (response.status < 200 || response.status >= 300 || !json.success) {
    console.log(`FAIL (${elapsed}s) ${response.status} ${json.message || text.slice(0, 120)}`);
    return false;
  }
  console.log(`OK (${elapsed}s)`);
  return true;
}

async function main() {
  let jobs = [...MANUAL_TRIGGERS].sort((a, b) => b.priority - a.priority);
  if (ONLY) {
    jobs = jobs.filter((j) => ONLY.has(j.id));
  }

  const seenPaths = new Set();
  const unique = jobs.filter((j) => {
    if (j.path === "/tms/sync/fleet") {
      if (seenPaths.has("openroad.fleet-bundle")) {
        return false;
      }
      seenPaths.add("openroad.fleet-bundle");
      if (ONLY) {
        return ONLY.has("openroad.assignments") || ONLY.has("openroad.fleet");
      }
      return true;
    }
    return true;
  });

  console.log(`API ${API_BASE} as ${ADMIN_EMAIL} — ${unique.length} job(s)`);

  let ok = 0;
  for (const trigger of unique) {
    if (await runJob(trigger)) {
      ok += 1;
    }
  }

  console.log(`Done: ${ok}/${unique.length} succeeded`);
  if (ok < unique.length) {
    process.exitCode = 1;
  }
}

void main().catch((error) => {
  console.error(error);
  process.exitCode = 1;
});
