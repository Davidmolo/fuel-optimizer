import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { listOpenRoadExtDriverRoutes } from "../src/integrations/openroad";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import { normalizeTripStatus } from "../src/integrations/trip-management";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";

function statusLikeKeys(obj: Record<string, unknown>, prefix = ""): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, value] of Object.entries(obj)) {
    const path = prefix ? `${prefix}.${key}` : key;
    if (/status/i.test(key)) {
      out[path] = value;
    }
    if (value && typeof value === "object" && !Array.isArray(value) && prefix.split(".").length < 2) {
      Object.assign(out, statusLikeKeys(value as Record<string, unknown>, path));
    }
  }
  return out;
}

async function rawGetTrip(alkTripId: string) {
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const response = await fetch(`${baseUrl}/trip/${encodeURIComponent(alkTripId)}`, {
    headers: { Authorization: apiKey, Accept: "application/json" },
    signal: AbortSignal.timeout(30_000),
  });
  const text = await response.text();
  let parsed: unknown = null;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    parsed = { parseError: true, rawPrefix: text.slice(0, 500) };
  }
  return { httpStatus: response.status, body: parsed };
}

async function main() {
  await connectDatabase();

  const loads = await TmsLoadModel.find({
    isActive: true,
    openroadAlkTripId: { $exists: true, $nin: [null, ""] },
  })
    .select("openroadLoadId openroadAlkTripId primaryDriverId status")
    .limit(12)
    .lean();

  const loadIds = loads.map((l) => l.openroadLoadId);
  const routes = await listOpenRoadExtDriverRoutes(loadIds);
  const routesByLoad = new Map<number, unknown[]>();
  for (const r of routes) {
    const rows = routesByLoad.get(r.load_id) ?? [];
    rows.push(r);
    routesByLoad.set(r.load_id, rows);
  }

  const trimbleSamples: unknown[] = [];
  for (const load of loads.slice(0, 10)) {
    const alk = load.openroadAlkTripId!.trim();
    const { httpStatus, body } = await rawGetTrip(alk);
    const root = body && typeof body === "object" ? (body as Record<string, unknown>) : {};
    const trip = root.data && typeof root.data === "object" ? (root.data as Record<string, unknown>) : root;
    const rawTripStatus = trip.tripStatus;
    trimbleSamples.push({
      openroadLoadId: load.openroadLoadId,
      openroadLoadStatus: load.status,
      openroadAlkTripIdStored: alk,
      httpStatus,
      topLevelKeys: Object.keys(root).slice(0, 20),
      tripObjectKeys: Object.keys(trip).slice(0, 25),
      rawTripStatus,
      rawTripStatusType: rawTripStatus === null ? "null" : typeof rawTripStatus,
      normalizedTripStatus: normalizeTripStatus(rawTripStatus as string | number | null | undefined),
      allStatusFields: statusLikeKeys(trip),
      verbatimTripStatusFields: {
        tripStatus: trip.tripStatus,
        trip_status: (trip as { trip_status?: unknown }).trip_status,
        status: trip.status,
      },
      openRoadDriverRoutes: routesByLoad.get(load.openroadLoadId),
    });
  }

  const statusHistogram: Record<string, number> = {};
  for (const sample of trimbleSamples as Array<{ rawTripStatus: unknown; normalizedTripStatus: string }>) {
    const key = `raw=${JSON.stringify(sample.rawTripStatus)} -> norm=${sample.normalizedTripStatus}`;
    statusHistogram[key] = (statusHistogram[key] ?? 0) + 1;
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        openRoadDriverRouteSchemaNote:
          "DriverRoute in OpenRoad API has alk_trip_id only; no tablet live-status field on driver_routes.",
        statusHistogramFromSample: statusHistogram,
        trimbleSamples,
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

void main().catch(async (e) => {
  console.error(e);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});