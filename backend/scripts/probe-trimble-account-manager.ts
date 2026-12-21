/**
 * Read-only spike: Account Manager auth + list assets. No DB writes.
 * Usage: APP_ENV=local npx tsx scripts/probe-trimble-account-manager.ts
 */
import dotenv from "dotenv";
import path from "node:path";
import { readFileSync } from "node:fs";

const envFile = process.env.APP_ENV === "prod" ? ".env.prod" : ".env.local";
dotenv.config({ path: path.resolve(__dirname, "..", envFile) });

const AMS_BASE = "https://accounts-api.trimblemaps.com/api/v1";

async function amsFetch(
  token: string,
  method: string,
  pathSuffix: string,
  body?: unknown,
): Promise<{ status: number; body: unknown }> {
  const response = await fetch(`${AMS_BASE}${pathSuffix}`, {
    method,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      ...(body != null ? { "Content-Type": "application/json" } : {}),
    },
    body: body != null ? JSON.stringify(body) : undefined,
  });
  const text = await response.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    // keep text
  }
  return { status: response.status, body: parsed };
}

function redactSample(record: Record<string, unknown>) {
  const keys = Object.keys(record).sort();
  const sample: Record<string, unknown> = {};
  for (const k of keys.slice(0, 20)) {
    const v = record[k];
    if (typeof v === "string" && v.includes("@")) {
      sample[k] = "[email]";
    } else {
      sample[k] = v;
    }
  }
  if (keys.length > 20) sample["…"] = `${keys.length - 20} more keys`;
  return sample;
}

async function main() {
  const apiKey = process.env.TRIMBLE_API_KEY?.trim();
  if (!apiKey) {
    console.error("TRIMBLE_API_KEY not set");
    process.exit(1);
  }

  const companyId = process.env.TRIMBLE_AMS_ACCOUNT_ID?.trim() || "BXTQPL";

  const authAttempts: Array<{ label: string; url: string; body: Record<string, unknown> }> = [
    { label: "ams accounts/authenticate", url: `${AMS_BASE}/accounts/authenticate`, body: { apiKey } },
    { label: "ams authenticate", url: `${AMS_BASE}/authenticate`, body: { apiKey } },
    {
      label: "fleet authenticate apiKey only",
      url: "https://fleets.trimblemaps.com/api/assets/v1/accounts/authenticate",
      body: { apiKey },
    },
    {
      label: "fleet authenticate with accountId",
      url: "https://fleets.trimblemaps.com/api/assets/v1/accounts/authenticate",
      body: { apiKey, accountId: companyId },
    },
    {
      label: "fleet authenticate AccountId key",
      url: "https://fleets.trimblemaps.com/api/assets/v1/accounts/authenticate",
      body: { apiKey, AccountId: companyId },
    },
    {
      label: "ams authenticate alias companyId",
      url: `${AMS_BASE}/authenticate`,
      body: { apiKey, alias: companyId },
    },
    {
      label: "ams authenticate alias XXII",
      url: `${AMS_BASE}/authenticate`,
      body: { apiKey, alias: "XXII Century" },
    },
  ];

  let token: string | undefined;
  for (const attempt of authAttempts) {
    const authRes = await fetch(attempt.url, {
      method: "POST",
      headers: { "Content-Type": "application/json", Accept: "application/json" },
      body: JSON.stringify(attempt.body),
    });
    const authText = await authRes.text();
    let authBody: unknown = authText;
    try {
      authBody = authText ? JSON.parse(authText) : null;
    } catch {
      // text
    }
    console.log(
      attempt.label,
      authRes.status,
      authBody && typeof authBody === "object"
        ? Object.keys(authBody as object).join(",")
        : String(authText).slice(0, 120),
    );
    if (authRes.status === 400 && authBody && typeof authBody === "object") {
      const m = authBody as Record<string, unknown>;
      console.log("  message:", m.message ?? m.errors ?? m);
    }
    if (authRes.ok && authBody && typeof authBody === "object") {
      const maybe = authBody as { token?: string; accessToken?: string };
      token = maybe.token?.trim() || maybe.accessToken?.trim();
      if (token) break;
    }
  }

  if (!token) {
    const tmRes = await fetch("https://tripmanagement.trimblemaps.com/api/trips/search?pageNumber=1&pageSize=1", {
      headers: { Authorization: apiKey, Accept: "application/json" },
    });
    console.log("\nTrip Management sanity (same key):", tmRes.status);

    console.log("\nTrying raw API key on GET /users (Trip Management style)...");
    const rawRes = await fetch(`${AMS_BASE}/users`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
    });
    const rawText = await rawRes.text();
    console.log("raw key GET /users:", rawRes.status, rawText.slice(0, 200));
    console.error("Could not obtain JWT from any auth endpoint");
    process.exit(1);
  }

  const probes: Array<{ label: string; method: string; path: string; body?: unknown }> = [
    { label: "summary", method: "GET", path: "/summary" },
    { label: "users-get", method: "GET", path: "/users" },
    { label: "users-post-empty", method: "POST", path: "/users", body: {} },
    { label: "assets-get", method: "GET", path: "/assets" },
  ];

  for (const probe of probes) {
    const result = await amsFetch(token, probe.method, probe.path, probe.body);
    console.log(`\n${probe.label} ${probe.method} ${probe.path}: HTTP ${result.status}`);

    if (Array.isArray(result.body)) {
      console.log("  array length:", result.body.length);
      const first = result.body[0];
      if (first && typeof first === "object") {
        console.log("  first keys:", Object.keys(first as object).sort().join(", "));
        console.log("  first sample:", JSON.stringify(redactSample(first as Record<string, unknown>), null, 2));
      }
    } else if (result.body && typeof result.body === "object") {
      const obj = result.body as Record<string, unknown>;
      console.log("  top keys:", Object.keys(obj).sort().join(", "));
      for (const listKey of ["users", "assets", "data", "items", "results"]) {
        const arr = obj[listKey];
        if (Array.isArray(arr)) {
          console.log(`  ${listKey} length:`, arr.length);
          const first = arr[0];
          if (first && typeof first === "object") {
            console.log("  first keys:", Object.keys(first as object).sort().join(", "));
            console.log("  first sample:", JSON.stringify(redactSample(first as Record<string, unknown>), null, 2));
          }
        }
      }
      if (result.status >= 400) {
        console.log("  body:", JSON.stringify(result.body).slice(0, 400));
      }
    } else {
      console.log("  body:", String(result.body).slice(0, 200));
    }
  }

  const allUsers: Record<string, unknown>[] = [];
  const limit = 100;
  for (let offset = 0; offset < 500; offset += limit) {
    const page = await amsFetch(token, "GET", `/users?limit=${limit}&offset=${offset}`);
    const obj = page.body as { data?: Record<string, unknown>[]; unfilteredSize?: number } | null;
  const chunk = obj?.data ?? [];
    if (offset === 0 && obj?.unfilteredSize != null) {
      console.log("\n/users unfilteredSize:", obj.unfilteredSize);
    }
    allUsers.push(...chunk);
    if (chunk.length < limit) break;
  }

  const apiAssetIds = allUsers
    .map((u) => String(u.externalId ?? "").trim())
    .filter(Boolean);

  if (apiAssetIds.length > 0) {
    const csvPath = path.resolve(__dirname, "../../Docs/Assets-v3.csv");
    const csvLines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/).slice(1);
    const csvIds = csvLines.map((line) => line.split(",")[0]?.trim()).filter(Boolean);
    const apiSet = new Set(apiAssetIds);
    const csvSet = new Set(csvIds);
    const onlyCsv = csvIds.filter((id) => !apiSet.has(id));
    const onlyApi = apiAssetIds.filter((id) => !csvSet.has(id));
    console.log("\n=== Compare to Docs/Assets-v3.csv ===");
    console.log("csv count:", csvIds.length, "api count:", apiAssetIds.length);
    console.log("only in csv (first 10):", onlyCsv.slice(0, 10));
    console.log("only in api (first 10):", onlyApi.slice(0, 10));
  }
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});