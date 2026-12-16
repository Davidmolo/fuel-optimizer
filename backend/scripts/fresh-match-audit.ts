import { connectDatabase } from "../src/config/database";
import { getTripByAlkTripId, normalizeTripStatus } from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { stopsFromTripResponse, tripMatchesLoad } from "../src/modules/tms/services/tablet-trip-match";
import { syncTmsActiveLoads, syncTmsAssignments } from "../src/modules/tms/services/tms-sync.service";
import { haversineDistanceMiles } from "../src/utils/geo";

const FOCUS_UNITS = ["243", "250", "260", "262", "237", "238", "192"] as const;

/** Same seven trucks/load ids from the earlier root-cause set; loads may be isActive false after a fresh OpenRoad sync. */
const ROOT_CAUSE_LOADS: Array<{ unit: string; asset: string; openroadLoadId: number }> = [
  { unit: "243", asset: "1000", openroadLoadId: 2359696 },
  { unit: "250", asset: "1024", openroadLoadId: 2361421 },
  { unit: "260", asset: "939", openroadLoadId: 2361093 },
  { unit: "262", asset: "1001", openroadLoadId: 2356417 },
  { unit: "237", asset: "1010", openroadLoadId: 2363877 },
  { unit: "238", asset: "712", openroadLoadId: 2364826 },
  { unit: "192", asset: "1016", openroadLoadId: 2364374 },
];
const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);

function minDist(point: { lat: number; lng: number }, stops: Array<{ lat: number; lon: number }>) {
  let best = Number.POSITIVE_INFINITY;
  for (const stop of stops) {
    const miles = haversineDistanceMiles(point, { lat: stop.lat, lng: stop.lon });
    if (best > miles) best = miles;
  }
  return best;
}

function loadEnds(destinations: Array<{ lat?: number; lng?: number; position?: number; city?: string; stateCode?: string }>) {
  const sorted = [...destinations]
    .filter((d) => typeof d.lat === "number" && typeof d.lng === "number")
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (sorted.length < 2) return null;
  return { pickup: sorted[0], delivery: sorted[sorted.length - 1] };
}

async function searchTripsFresh(tspDriverId: string) {
  const startedAt = new Date().toISOString();
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const trips: TripManagementTripResponse[] = [];
  for (let pageNumber = 1; pageNumber <= 8; pageNumber += 1) {
    const query = new URLSearchParams({ tspDriverId, pageNumber: String(pageNumber), pageSize: "25" });
    const response = await fetch(`${baseUrl}/trips/search?${query.toString()}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    const body = (await response.json()) as TripManagementTripSearchResponse | TripManagementTripResponse[];
    if (!response.ok) throw new Error(`Trimble search HTTP ${response.status} for ${tspDriverId}`);
    const page = Array.isArray(body) ? body : (body.data ?? []);
    trips.push(...page);
    if (page.length < 25) break;
  }
  const finishedAt = new Date().toISOString();
  return { startedAt, finishedAt, trips };
}

async function main() {
  const reportStartedAt = new Date().toISOString();
  await connectDatabase();

  const assignmentSyncStartedAt = new Date().toISOString();
  const assignmentSync = await syncTmsAssignments();
  const assignmentSyncFinishedAt = new Date().toISOString();

  const loadSyncStartedAt = new Date().toISOString();
  const loadSync = await syncTmsActiveLoads();
  const loadSyncFinishedAt = new Date().toISOString();

  const activeLoads = await TmsLoadModel.find({ isActive: true })
    .select("openroadLoadId syncedAt truckUnit status")
    .lean();
  const syncedAts = activeLoads.map((l) => l.syncedAt?.toISOString()).filter(Boolean);

  const trimbleAuditStartedAt = new Date().toISOString();
  const truckResults: unknown[] = [];

  for (const unit of FOCUS_UNITS) {
    const vehicle = await FleetVehicleModel.findOne({ unitNumber: unit, isActive: true }).lean();
    const loads = await TmsLoadModel.find({ isActive: true, truckUnit: unit })
      .select("openroadLoadId status truckUnit destinations syncedAt")
      .lean();

    if (!vehicle?.trimbleAssetId?.trim()) {
      truckResults.push({ unit, error: "missing_trimbleAssetId", loads: loads.map((l) => l.openroadLoadId) });
      continue;
    }

    const asset = vehicle.trimbleAssetId.trim();
    const search = await searchTripsFresh(asset);
    const live = search.trips.filter((t) => LIVE.has(normalizeTripStatus(t.tripStatus)));

    const unitRow: Record<string, unknown> = {
      unit,
      trimbleAssetId: asset,
      trimbleSearchStartedAt: search.startedAt,
      trimbleSearchFinishedAt: search.finishedAt,
      liveTripCount: live.length,
      activeLoadsOnUnit: loads.length,
    };

    if (loads.length === 0) {
      unitRow.note = live.length === 0 ? "no_active_load_and_no_live_trip" : "no_active_load_on_unit";
      unitRow.liveTrips = live.map((t) => ({
        alkTripId: t.alkTripId != null ? String(t.alkTripId) : null,
        status: normalizeTripStatus(t.tripStatus),
      }));
      truckResults.push(unitRow);
      continue;
    }

    if (live.length === 0) {
      unitRow.loads = loads.map((l) => ({
        openroadLoadId: l.openroadLoadId,
        status: l.status,
        syncedAt: l.syncedAt?.toISOString() ?? null,
      }));
      unitRow.note = "active_load_but_no_live_trip";
      truckResults.push(unitRow);
      continue;
    }

    const pairResults: unknown[] = [];

    for (const trip of live) {
      const getTripStartedAt = new Date().toISOString();
      let full = trip;
      let stops = stopsFromTripResponse(trip.stops);
      if (stops.length < 2) {
        full = await getTripByAlkTripId(String(trip.alkTripId));
        stops = stopsFromTripResponse(full.stops);
      }
      const getTripFinishedAt = new Date().toISOString();

      for (const load of loads) {
        const ends = loadEnds(load.destinations);
        if (!ends) {
          truckResults.push({ unit, loadId: load.openroadLoadId, error: "load_missing_coords" });
          continue;
        }
        const pickup = { lat: ends.pickup.lat as number, lng: ends.pickup.lng as number };
        const delivery = { lat: ends.delivery.lat as number, lng: ends.delivery.lng as number };
        const match = tripMatchesLoad(
          load.destinations.map((d) => ({ lat: d.lat, lng: d.lng })),
          stops,
        );
        pairResults.push({
          load: {
            openroadLoadId: load.openroadLoadId,
            status: load.status,
            syncedAt: load.syncedAt?.toISOString() ?? null,
            pickup: { lat: pickup.lat, lng: pickup.lng, city: ends.pickup.city, state: ends.pickup.stateCode },
            delivery: { lat: delivery.lat, lng: delivery.lng, city: ends.delivery.city, state: ends.delivery.stateCode },
          },
          trip: {
            alkTripId: String(full.alkTripId ?? trip.alkTripId),
            status: normalizeTripStatus(full.tripStatus ?? trip.tripStatus),
            stopCount: stops.length,
            stops: stops.map((s) => ({ lat: s.lat, lon: s.lon, label: s.label })),
          },
          getTripStartedAt,
          getTripFinishedAt,
          matcher: {
            tripMatchesLoad: match,
            pickupNearestMiles: Number(minDist(pickup, stops).toFixed(2)),
            deliveryNearestMiles: Number(minDist(delivery, stops).toFixed(2)),
            thresholdMiles: 2,
          },
        });
      }
    }

    unitRow.trimbleSearchStartedAt = search.startedAt;
    unitRow.trimbleSearchFinishedAt = search.finishedAt;
    unitRow.pairs = pairResults;
    truckResults.push(unitRow);
  }

  const trimbleAuditFinishedAt = new Date().toISOString();
  const matches: unknown[] = [];
  for (const row of truckResults) {
    const pairs = (row as { pairs?: Array<{ matcher?: { tripMatchesLoad?: boolean } }> }).pairs ?? [];
    for (const pair of pairs) {
      if (pair.matcher?.tripMatchesLoad) matches.push(pair);
    }
  }

  const matcherRerunStartedAt = new Date().toISOString();
  const matcherRerun: unknown[] = [];

  for (const item of ROOT_CAUSE_LOADS) {
    const load = await TmsLoadModel.findOne({ openroadLoadId: item.openroadLoadId }).lean();
    if (!load) {
      matcherRerun.push({ ...item, error: "load_not_found" });
      continue;
    }

    const search = await searchTripsFresh(item.asset);
    const live = search.trips.filter((t) => LIVE.has(normalizeTripStatus(t.tripStatus)));
    const trip = live[0];
    if (!trip?.alkTripId) {
      matcherRerun.push({
        ...item,
        loadSyncedAt: load.syncedAt?.toISOString() ?? null,
        isActive: load.isActive,
        trimbleSearchStartedAt: search.startedAt,
        trimbleSearchFinishedAt: search.finishedAt,
        error: "no_live_trip",
      });
      continue;
    }

    const getTripStartedAt = new Date().toISOString();
    let full = trip;
    let stops = stopsFromTripResponse(trip.stops);
    if (stops.length < 2) {
      full = await getTripByAlkTripId(String(trip.alkTripId));
      stops = stopsFromTripResponse(full.stops);
    }
    const getTripFinishedAt = new Date().toISOString();
    const ends = loadEnds(load.destinations);
    if (!ends) {
      matcherRerun.push({ ...item, error: "load_missing_geocoded_ends" });
      continue;
    }

    const pickup = { lat: ends.pickup.lat as number, lng: ends.pickup.lng as number };
    const delivery = { lat: ends.delivery.lat as number, lng: ends.delivery.lng as number };
    const match = tripMatchesLoad(
      load.destinations.map((d) => ({ lat: d.lat, lng: d.lng })),
      stops,
    );

    matcherRerun.push({
      unit: item.unit,
      trimbleAssetId: item.asset,
      openroadLoadId: item.openroadLoadId,
      loadSyncedAt: load.syncedAt?.toISOString() ?? null,
      isActive: load.isActive,
      loadStatus: load.status,
      trip: {
        alkTripId: String(full.alkTripId ?? trip.alkTripId),
        stopCount: stops.length,
      },
      trimbleSearchStartedAt: search.startedAt,
      trimbleSearchFinishedAt: search.finishedAt,
      getTripStartedAt,
      getTripFinishedAt,
      matcher: {
        tripMatchesLoad: match,
        pickupNearestMiles: Number(minDist(pickup, stops).toFixed(2)),
        deliveryNearestMiles: Number(minDist(delivery, stops).toFixed(2)),
        thresholdMiles: 2,
      },
    });
  }

  const matcherRerunFinishedAt = new Date().toISOString();
  const matcherMatches = matcherRerun.filter(
    (row) => (row as { matcher?: { tripMatchesLoad?: boolean } }).matcher?.tripMatchesLoad === true,
  );

  console.log(
    JSON.stringify(
      {
        reportStartedAt,
        openRoadAssignmentSync: {
          startedAt: assignmentSyncStartedAt,
          finishedAt: assignmentSyncFinishedAt,
          assignmentCount: assignmentSync.assignmentCount,
        },
        openRoadLoadSync: {
          startedAt: loadSyncStartedAt,
          finishedAt: loadSyncFinishedAt,
          ...loadSync,
        },
        activeLoadsInMongo: {
          count: activeLoads.length,
          syncedAtMin: syncedAts.length ? syncedAts.sort()[0] : null,
          syncedAtMax: syncedAts.length ? syncedAts.sort().at(-1) : null,
        },
        trimbleAudit: {
          startedAt: trimbleAuditStartedAt,
          finishedAt: trimbleAuditFinishedAt,
        },
        matchCount: matches.length,
        truckResults,
        matcherOnRootCauseLoads: {
          startedAt: matcherRerunStartedAt,
          finishedAt: matcherRerunFinishedAt,
          note:
            "Fresh OpenRoad sync marked these loads isActive false, but Mongo rows and coordinates were updated at loadsSyncedAt. Trimble search and Get Trip in this block are live API calls.",
          matchCount: matcherMatches.length,
          results: matcherRerun,
        },
      },
      null,
      2,
    ),
  );
}

main()
  .then(() => process.exit(0))
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exit(1);
  });
