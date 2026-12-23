/**
 * Root-cause: stale GPS/fuel on issue loads vs sync timestamps and thresholds.
 * APP_ENV=local|prod npx tsx scripts/root-cause-samsara-stale.ts
 */
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { getSamsaraTelemetryStaleMs, getSamsaraFuelHoldMs, getSamsaraGpsHoldMs } from "../src/integrations/samsara";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { listTripContexts } from "../src/modules/tms/services/tms-query.service";

function ageMs(iso?: string | Date) {
  if (!iso) return null;
  const t = typeof iso === "string" ? Date.parse(iso) : iso.getTime();
  if (Number.isNaN(t)) return null;
  return Date.now() - t;
}

function fmtMin(ms: number | null) {
  if (ms == null) return null;
  return Math.round(ms / 60_000);
}

async function main() {
  await connectDatabase();

  const staleMs = getSamsaraTelemetryStaleMs();
  const fuelHoldMs = getSamsaraFuelHoldMs();
  const gpsHoldMs = getSamsaraGpsHoldMs();

  const { items } = await listTripContexts(null);
  const withVehicle = items.filter((t) => t.vehicle?.samsaraId);

  const staleGpsLoads: unknown[] = [];
  const staleFuelLoads: unknown[] = [];
  let gpsStaleCount = 0;
  let fuelStaleCount = 0;
  let gpsMissingCount = 0;
  let fuelMissingCount = 0;
  let engineOffGpsHeld = 0;
  let engineOffFuelHeld = 0;

  for (const trip of withVehicle) {
    const v = trip.vehicle!;
    const gpsFresh = v.gps?.freshness;
    const fuelFresh = v.fuel?.freshness;

    if (!v.gps) gpsMissingCount++;
    else if (gpsFresh === "stale") {
      gpsStaleCount++;
      if (staleGpsLoads.length < 6) {
        staleGpsLoads.push({
          loadId: trip.load.openroadLoadId,
          unit: v.unitNumber,
          gpsAgeMin: fmtMin(ageMs(v.gps?.recordedAt)),
          engine: v.engine?.state,
          telemetrySyncedAt: undefined,
        });
      }
    } else if (gpsFresh === "held" && v.engine?.state === "Off") engineOffGpsHeld++;

    if (!v.fuel) fuelMissingCount++;
    else if (fuelFresh === "stale") {
      fuelStaleCount++;
      if (staleFuelLoads.length < 6) {
        staleFuelLoads.push({
          loadId: trip.load.openroadLoadId,
          unit: v.unitNumber,
          fuelAgeMin: fmtMin(ageMs(v.fuel?.recordedAt)),
          engine: v.engine?.state,
        });
      }
    } else if (fuelFresh === "held" && v.engine?.state === "Off") engineOffFuelHeld++;
  }

  const fleetSample = await FleetVehicleModel.find({
    samsaraId: { $exists: true, $nin: [null, ""] },
    isActive: true,
  })
    .select("unitNumber gps fuel engine telemetrySyncedAt registrySyncedAt")
    .lean();

  let fleetGpsOlderThanThreshold = 0;
  let fleetFuelOlderThanThreshold = 0;
  let neverTelemetrySynced = 0;
  const now = Date.now();

  for (const v of fleetSample) {
    if (!v.telemetrySyncedAt) neverTelemetrySynced++;
    const gpsAge = ageMs(v.gps?.recordedAt);
    const fuelAge = ageMs(v.fuel?.recordedAt);
    const engineOff = v.engine?.state === "Off";
    const gpsLimit = engineOff ? gpsHoldMs : staleMs;
    const fuelLimit = engineOff ? fuelHoldMs : staleMs;
    if (gpsAge != null && gpsAge > gpsLimit) fleetGpsOlderThanThreshold++;
    if (fuelAge != null && fuelAge > fuelLimit) fleetFuelOlderThanThreshold++;
  }

  const newestTelemetrySync = fleetSample
    .map((v) => v.telemetrySyncedAt)
    .filter(Boolean)
    .sort((a, b) => (b!.getTime() > a!.getTime() ? 1 : -1))[0];
  const oldestGpsOnFleet = fleetSample
    .filter((v) => v.gps?.recordedAt)
    .map((v) => ({ unit: v.unitNumber, ageMin: fmtMin(ageMs(v.gps!.recordedAt)) }))
    .sort((a, b) => (b.ageMin ?? 0) - (a.ageMin ?? 0))
    .slice(0, 8);

  console.log(
    JSON.stringify(
      {
        thresholds: {
          liveStaleMinutes: staleMs / 60_000,
          gpsHoldHours: gpsHoldMs / 3_600_000,
          fuelHoldHours: fuelHoldMs / 3_600_000,
        },
        activeLoadsWithSamsaraVehicle: withVehicle.length,
        tripContext: {
          gpsStaleOnLoads: gpsStaleCount,
          fuelStaleOnLoads: fuelStaleCount,
          gpsMissingOnLoads: gpsMissingCount,
          fuelMissingOnLoads: fuelMissingCount,
          engineOffGpsHeld,
          engineOffFuelHeld,
          sampleStaleGpsLoads: staleGpsLoads,
          sampleStaleFuelLoads: staleFuelLoads,
        },
        fleetVehiclesWithSamsaraId: fleetSample.length,
        fleetNeverHadTelemetrySyncedAt: neverTelemetrySynced,
        fleetStoredGpsOlderThanThreshold: fleetGpsOlderThanThreshold,
        fleetStoredFuelOlderThanThreshold: fleetFuelOlderThanThreshold,
        newestFleetTelemetrySyncAt: newestTelemetrySync?.toISOString() ?? null,
        ageMinutesSinceNewestTelemetrySync: newestTelemetrySync
          ? fmtMin(now - newestTelemetrySync.getTime())
          : null,
        oldestGpsReadingsOnFleet: oldestGpsOnFleet,
        interpretation: {
          codeVsData:
            "If newestFleetTelemetrySyncAt is recent but fleetStoredGpsOlderThanThreshold is high, Samsara/API returned old positions (data/device). If telemetry sync is old or null, worker/sync issue (ops/code path).",
        },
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