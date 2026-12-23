/**
 * Purges all Trip Management rows assigned to CoPilot tablet 999, then dispatches
 * one fresh Fuel Optimizer trip for an OpenRoad load (same freight, fuel stops included).
 *
 * Usage (local Trimble key):
 *   cross-env APP_ENV=local npx tsx scripts/tablet-999-purge-and-dispatch.ts 2513749
 */
import { connectDatabase } from "../src/config/database";
import {
  deleteTrip,
  getTripByAlkTripId,
  modifyTrip,
  normalizeTripStatus,
  planTrip,
  searchTripsByDriverId,
} from "../src/integrations/trip-management";
import { buildFuelOptimizerTmsTripId } from "../src/integrations/trip-management/build-plan-trip-body";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { buildTripStopsWithFuelStops } from "../src/modules/tms/services/fuel-stop-builder";
import { mapLoadDestinationsToTripStops } from "../src/modules/tms/services/map-load-to-trip-stops";
import type { GeoPoint } from "../src/utils/geo";

const TABLET_ID = "999";
const TERMINAL = new Set(["Completed", "Canceled", "Deleted"]);
const RECEIVED = new Set(["Dispatched", "ReceivedByClient", "InProgress"]);

const FUEL_STATIONS = [
  {
    latitude: 35.0844,
    longitude: -106.6504,
    name: "Love's Travel Stop",
    city: "Albuquerque",
    state: "NM",
    suggestedGallons: 75,
  },
  {
    latitude: 35.2119,
    longitude: -101.8313,
    name: "Pilot Travel Center",
    city: "Amarillo",
    state: "TX",
    suggestedGallons: 70,
  },
  {
    latitude: 39.0997,
    longitude: -94.5786,
    name: "Pilot Travel Center",
    city: "Kansas City",
    state: "MO",
    suggestedGallons: 65,
  },
  {
    latitude: 41.5868,
    longitude: -93.625,
    name: "Love's Travel Stop",
    city: "Des Moines",
    state: "IA",
    suggestedGallons: 60,
  },
] as const;

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stopsSummary(alkTripId: string, trip: Awaited<ReturnType<typeof getTripByAlkTripId>>) {
  const stops = (trip.stops ?? []).map((stop) => ({
    type: stop.stopType,
    label: stop.location?.label?.slice(0, 72),
  }));
  return {
    alkTripId,
    name: trip.name,
    tmsTripId: trip.tmsTripId,
    status: normalizeTripStatus(trip.tripStatus),
    tspDriverId: trip.tspDriverId,
    fuelCount: stops.filter((s) => s.type === "FuelStop").length,
    stopCount: stops.length,
    stops,
  };
}

async function listTabletTrips() {
  const rows = await searchTripsByDriverId(TABLET_ID);
  return rows
    .filter((trip) => trip.alkTripId != null)
    .map((trip) => ({
      alkTripId: String(trip.alkTripId),
      status: normalizeTripStatus(trip.tripStatus),
      name: trip.name ?? "",
      tmsTripId: trip.tmsTripId ?? "",
    }));
}

async function purgeTabletQueue() {
  const attempts: Array<{ alkTripId: string; ok: boolean; detail: string }> = [];

  for (let round = 1; round <= 3; round += 1) {
    const trips = await listTabletTrips();
    const pending = trips.filter((trip) => !TERMINAL.has(trip.status));
    if (pending.length === 0) {
      break;
    }

    console.log(`Purge round ${round}: ${pending.length} non-terminal trip(s) on tablet ${TABLET_ID}`);
    for (const trip of pending) {
      try {
        await deleteTrip(trip.alkTripId);
        attempts.push({ alkTripId: trip.alkTripId, ok: true, detail: "deleted" });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        attempts.push({ alkTripId: trip.alkTripId, ok: false, detail });
      }
    }
    await sleep(2500);
  }

  const remaining = await listTabletTrips();
  const blocking = remaining.filter((trip) => !TERMINAL.has(trip.status));

  return { attempts, remaining, blocking };
}

async function waitForDispatch(alkTripId: string, maxWaitMs: number) {
  const deadline = Date.now() + maxWaitMs;
  while (Date.now() < deadline) {
    const trip = await getTripByAlkTripId(alkTripId);
    const status = normalizeTripStatus(trip.tripStatus);
    if (RECEIVED.has(status)) {
      return { trip, status };
    }
    await sleep(5000);
  }
  const trip = await getTripByAlkTripId(alkTripId);
  return { trip, status: normalizeTripStatus(trip.tripStatus) };
}

async function main() {
  const loadArg = process.argv[2]?.trim();
  if (!loadArg) {
    throw new Error("Usage: npx tsx scripts/tablet-999-purge-and-dispatch.ts <openroadLoadId>");
  }

  await connectDatabase();

  const numericId = Number(loadArg);
  const load = await TmsLoadModel.findOne(
    Number.isFinite(numericId) ? { openroadLoadId: numericId } : { loadNumber: loadArg },
  );
  if (!load) {
    throw new Error(`Load ${loadArg} not found in Fuel Optimizer.`);
  }

  console.log("=== Tablet 999 queue purge ===");
  const purge = await purgeTabletQueue();
  console.log(JSON.stringify({ deleteAttempts: purge.attempts, blockingRemaining: purge.blocking }, null, 2));

  if (purge.blocking.length > 0) {
    console.warn(
      `Warning: ${purge.blocking.length} trip(s) could not be removed via DELETE. ` +
        "Mantas must end any active route on the device before the new trip can arrive.",
    );
  } else {
    console.log(`Confirmed: no non-terminal Trip Management rows remain for tablet ${TABLET_ID}.`);
  }

  load.set("trimbleTrip", undefined);
  await load.save();

  const destinations = load.destinations.map((stop) => ({
    position: stop.position,
    stopType: stop.stopType,
    companyName: stop.companyName,
    city: stop.city,
    stateCode: stop.stateCode,
    lat: stop.lat,
    lng: stop.lng,
  }));

  const freight = mapLoadDestinationsToTripStops(destinations);
  if (freight.length < 2) {
    throw new Error("Load needs at least two geocoded stops.");
  }

  const polyline: GeoPoint[] = freight.map((stop) => ({ lat: stop.lat, lng: stop.lon }));
  const { stops, fuelStopIndexes } = buildTripStopsWithFuelStops(
    destinations,
    [...FUEL_STATIONS],
    polyline,
  );

  if (fuelStopIndexes.length !== FUEL_STATIONS.length) {
    throw new Error(`Expected ${FUEL_STATIONS.length} fuel stops; built ${fuelStopIndexes.length}.`);
  }

  const tmsTripId = `${buildFuelOptimizerTmsTripId(load.openroadLoadId)}-${Date.now()}`;

  console.log("\n=== Plan + dispatch fresh trip ===");
  console.log(
    `Load ${load.openroadLoadId}: ${freight[0]?.label ?? "origin"} → ${freight[freight.length - 1]?.label ?? "destination"}`,
  );
  console.log(`Stops: ${stops.length} (${fuelStopIndexes.length} fuel)`);

  const planned = await planTrip({
    storeTrip: true,
    tmsTripId,
    name: String(load.openroadLoadId),
    stops,
    routingType: 0,
    assignTablet: true,
    tspDriverId: TABLET_ID,
  });

  const alkTripId = planned.alkTripId;
  if (alkTripId == null || String(alkTripId).trim() === "") {
    throw new Error("Plan Trip did not return alkTripId.");
  }

  let snapshot = await getTripByAlkTripId(String(alkTripId));
  let status = normalizeTripStatus(snapshot.tripStatus);

  if (!RECEIVED.has(status)) {
    console.log(`Status after Plan Trip is ${status}; sending modify dispatch to tablet ${TABLET_ID}…`);
    const stopPayload = (snapshot.stops ?? [])
      .map((stop) => {
        const lat = Number(stop.location?.coords?.lat);
        const lon = Number(stop.location?.coords?.lon);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
          return null;
        }
        return {
          stopType: stop.stopType,
          lat,
          lon,
          label: stop.location?.label,
        };
      })
      .filter((stop): stop is NonNullable<typeof stop> => stop != null);

    await modifyTrip({
      alkTripId: String(alkTripId),
      tspDriverId: TABLET_ID,
      stops: stopPayload,
      routingType: 0,
    });
  }

  const waited = await waitForDispatch(String(alkTripId), 90_000);
  snapshot = waited.trip;
  status = waited.status;

  const summary = stopsSummary(String(alkTripId), snapshot);
  console.log("\n=== Result ===");
  console.log(JSON.stringify(summary, null, 2));

  load.set("trimbleTrip", {
    alkTripId: String(alkTripId),
    tmsTripId,
    tripStatus: status,
    tspDriverId: TABLET_ID,
    plannedAt: new Date(),
    refreshedAt: new Date(),
    stops: stops.map((stop) => ({
      stopType: stop.stopType,
      lat: stop.lat,
      lon: stop.lon,
      label: stop.label,
    })),
  });
  await load.save();

  if (!RECEIVED.has(status)) {
    console.error(
      `Trip ${alkTripId} is still ${status} after dispatch attempts. ` +
        `Tablet ${TABLET_ID} must be online, logged in as Vehicle ${TABLET_ID}, with Trip Management enabled.`,
    );
    process.exit(1);
  }

  console.log(
    `\nTablet ${TABLET_ID} should show load ${load.openroadLoadId} with ${summary.fuelCount} fuel stop(s) ` +
      `(${summary.stopCount} stops total). Ask Mantas to accept if prompted.`,
  );
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});