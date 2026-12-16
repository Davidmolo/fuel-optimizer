/**
 * Read-only OpenRoad Mongo verification + live Trimble matcher audit (no sync API calls).
 */
import { connectDatabase } from "../src/config/database";
import { getTripByAlkTripId, normalizeTripStatus } from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { JobRunModel } from "../src/modules/jobs/models/job-run.model";
import { TmsAssignmentModel } from "../src/modules/tms/models/tms-assignment.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { stopsFromTripResponse, tripMatchesLoad } from "../src/modules/tms/services/tablet-trip-match";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";
import { haversineDistanceMiles } from "../src/utils/geo";

const FOCUS_UNITS = ["243", "250", "260", "262", "237", "238", "192"] as const;
const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);

const PREVIOUS_PULL = {
  loadsSyncedAtActiveMax: "2026-11-12T17:48:55.071Z",
  activeLoadCount: 81,
  assignmentCountApprox: 74,
  matcherRootCause: {
    "243": { pickup: 1168.35, delivery: 318.7, trip: "334628832" },
    "250": { pickup: 63.62, delivery: 1133.51, trip: "334547393" },
    "260": { pickup: 1030.64, delivery: 1105.63, trip: "333637737" },
    "262": { pickup: 1405.17, delivery: 1936.32, trip: "332690891" },
    "237": { pickup: 219.97, delivery: 600.03, trip: "334665550" },
    "238": { pickup: 1160.16, delivery: 657.88, trip: "334698681" },
    "192": { pickup: 606.78, delivery: 527.34, trip: "334447601" },
  },
} as const;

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

function unitMatchesFocus(truckUnit: string | undefined | null, focusUnit: string) {
  const norm = normalizeUnitNumber(truckUnit);
  const focus = normalizeUnitNumber(focusUnit);
  if (norm === focus) return { match: true, reason: "exact_normalized" };
  if (norm.endsWith(focus) || norm.includes(focus)) return { match: true, reason: "substring" };
  return { match: false, reason: null };
}

async function searchTripsFresh(tspDriverId: string) {
  const startedAt = new Date().toISOString();
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const trips: TripManagementTripResponse[] = [];
  for (let pageNumber = 1; pageNumber <= 8; pageNumber += 1) {
    const query = new URLSearchParams({ tspDriverId, pageNumber: String(pageNumber), pageSize: "25" });
    const response = await fetch(`${baseUrl}/trips/search?${query.toString()}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      cache: "no-store",
      signal: AbortSignal.timeout(25_000),
    });
    const body = (await response.json()) as TripManagementTripSearchResponse | TripManagementTripResponse[];
    if (!response.ok) throw new Error(`Trimble search HTTP ${response.status} for ${tspDriverId}`);
    const page = Array.isArray(body) ? body : (body.data ?? []);
    trips.push(...page);
    if (page.length < 25) break;
  }
  return { startedAt, finishedAt: new Date().toISOString(), trips };
}

async function latestJobRuns(jobId: string, limit = 5) {
  const runs = await JobRunModel.find({ jobId })
    .sort({ queuedAt: -1 })
    .limit(limit)
  .lean();
  return runs.map((r) => ({
    id: String(r._id),
    status: r.status,
    trigger: r.trigger,
    queuedAt: r.queuedAt?.toISOString?.() ?? null,
    startedAt: r.startedAt?.toISOString?.() ?? null,
    finishedAt: r.finishedAt?.toISOString?.() ?? null,
    durationMs: r.durationMs ?? null,
    error: r.error ?? null,
    skipReason: r.skipReason ?? null,
  }));
}

async function main() {
  const reportStartedAt = new Date().toISOString();
  await connectDatabase();

  const [loadSyncAgg, assignmentSyncAgg, activeCount, assignmentCount] = await Promise.all([
    TmsLoadModel.aggregate<{ min: Date; max: Date }>([
      { $match: { isActive: true } },
      { $group: { _id: null, min: { $min: "$syncedAt" }, max: { $max: "$syncedAt" } } },
    ]),
    TmsAssignmentModel.aggregate<{ min: Date; max: Date }>([
      { $match: { isCurrent: true } },
      { $group: { _id: null, min: { $min: "$syncedAt" }, max: { $max: "$syncedAt" } } },
    ]),
    TmsLoadModel.countDocuments({ isActive: true }),
    TmsAssignmentModel.countDocuments({ isCurrent: true }),
  ]);

  const activeLoadsSyncedMin = loadSyncAgg[0]?.min?.toISOString() ?? null;
  const activeLoadsSyncedMax = loadSyncAgg[0]?.max?.toISOString() ?? null;
  const assignmentSyncedMin = assignmentSyncAgg[0]?.min?.toISOString() ?? null;
  const assignmentSyncedMax = assignmentSyncAgg[0]?.max?.toISOString() ?? null;

  const [loadsJobRuns, assignmentsJobRuns] = await Promise.all([
    latestJobRuns("openroad.loads"),
    latestJobRuns("openroad.assignments"),
  ]);

  const newerThanPrevious =
    activeLoadsSyncedMax != null && activeLoadsSyncedMax > PREVIOUS_PULL.loadsSyncedAtActiveMax;

  const allActiveLoads = await TmsLoadModel.find({ isActive: true })
    .select("openroadLoadId truckUnit status syncedAt destinations")
    .lean();

  const trimbleStartedAt = new Date().toISOString();
  const truckResults: unknown[] = [];
  let productionMatchCount = 0;

  for (const unit of FOCUS_UNITS) {
    const vehicle = await FleetVehicleModel.findOne({ unitNumber: unit, isActive: true }).lean();
    const loadsExact = allActiveLoads.filter((l) => normalizeUnitNumber(l.truckUnit) === normalizeUnitNumber(unit));
    const loadsFuzzy = allActiveLoads.filter((l) => unitMatchesFocus(l.truckUnit, unit).match);
    const loadsForMatcher = loadsFuzzy;

    const row: Record<string, unknown> = {
      unit,
      crossCheck: {
        activeLoadsExactUnit: loadsExact.length,
        activeLoadsUnitVariationMatch: loadsFuzzy.length,
        matchedTruckUnits: [...new Set(loadsFuzzy.map((l) => l.truckUnit).filter(Boolean))],
        loads: loadsFuzzy.map((l) => ({
          openroadLoadId: l.openroadLoadId,
          truckUnit: l.truckUnit,
          status: l.status,
          syncedAt: l.syncedAt?.toISOString() ?? null,
        })),
      },
    };

    if (!vehicle?.trimbleAssetId?.trim()) {
      row.error = "missing_trimbleAssetId";
      truckResults.push(row);
      continue;
    }

    const asset = vehicle.trimbleAssetId.trim();
    row.trimbleAssetId = asset;

    const search = await searchTripsFresh(asset);
    row.trimbleSearchStartedAt = search.startedAt;
    row.trimbleSearchFinishedAt = search.finishedAt;

    const live = search.trips.filter((t) => LIVE.has(normalizeTripStatus(t.tripStatus)));
    row.liveTripCount = live.length;
    row.liveTrips = live.map((t) => ({
      alkTripId: t.alkTripId != null ? String(t.alkTripId) : null,
      status: normalizeTripStatus(t.tripStatus),
    }));

    const pairs: unknown[] = [];

    if (loadsForMatcher.length === 0 || live.length === 0) {
      row.note =
        loadsForMatcher.length === 0 && live.length === 0
          ? "no_active_load_and_no_live_trip"
          : loadsForMatcher.length === 0
            ? "no_active_load_on_unit"
            : "active_load_but_no_live_trip";

      if (loadsForMatcher.length === 0 && live.length > 0) {
        const latestInactive = await TmsLoadModel.findOne({
          $or: [
            { truckUnit: unit },
            { truckUnit: new RegExp(unit, "i") },
          ],
        })
          .sort({ syncedAt: -1 })
          .lean();
        const trip = live[0];
        if (latestInactive && trip?.alkTripId != null) {
          const getTripStartedAt = new Date().toISOString();
          let full = trip;
          let stops = stopsFromTripResponse(trip.stops);
          if (stops.length < 2) {
            full = await getTripByAlkTripId(String(trip.alkTripId));
            stops = stopsFromTripResponse(full.stops);
          }
          const getTripFinishedAt = new Date().toISOString();
          const ends = loadEnds(latestInactive.destinations);
          if (ends) {
            const pickup = { lat: ends.pickup.lat as number, lng: ends.pickup.lng as number };
            const delivery = { lat: ends.delivery.lat as number, lng: ends.delivery.lng as number };
            const match = tripMatchesLoad(
              latestInactive.destinations.map((d) => ({ lat: d.lat, lng: d.lng })),
              stops,
            );
            const pickupMi = Number(minDist(pickup, stops).toFixed(2));
            const deliveryMi = Number(minDist(delivery, stops).toFixed(2));
            const prev = PREVIOUS_PULL.matcherRootCause[unit as keyof typeof PREVIOUS_PULL.matcherRootCause];
            row.inactiveLoadMatcherProbe = {
              note: "No active load on unit; distances vs latest Mongo load row for unit (not production matcher input).",
              load: {
                openroadLoadId: latestInactive.openroadLoadId,
                isActive: latestInactive.isActive,
                status: latestInactive.status,
                truckUnit: latestInactive.truckUnit,
                syncedAt: latestInactive.syncedAt?.toISOString() ?? null,
              },
              trip: { alkTripId: String(full.alkTripId ?? trip.alkTripId), stopCount: stops.length },
              getTripStartedAt,
              getTripFinishedAt,
              matcher: {
                tripMatchesLoad: match,
                pickupNearestMiles: pickupMi,
                deliveryNearestMiles: deliveryMi,
                thresholdMiles: 2,
              },
              vsPreviousPull: prev
                ? {
                    sameTripId: String(full.alkTripId ?? trip.alkTripId) === prev.trip,
                    pickupDeltaMiles: Number((pickupMi - prev.pickup).toFixed(2)),
                    deliveryDeltaMiles: Number((deliveryMi - prev.delivery).toFixed(2)),
                  }
                : null,
            };
          }
        }
      }

      row.matcherPairs = pairs;
      truckResults.push(row);
      continue;
    }

    for (const trip of live) {
      const getTripStartedAt = new Date().toISOString();
      let full = trip;
      let stops = stopsFromTripResponse(trip.stops);
      if (stops.length < 2 && trip.alkTripId != null) {
        full = await getTripByAlkTripId(String(trip.alkTripId));
        stops = stopsFromTripResponse(full.stops);
      }
      const getTripFinishedAt = new Date().toISOString();

      for (const load of loadsForMatcher) {
        const ends = loadEnds(load.destinations);
        if (!ends) {
          pairs.push({ openroadLoadId: load.openroadLoadId, error: "load_missing_coords" });
          continue;
        }
        const pickup = { lat: ends.pickup.lat as number, lng: ends.pickup.lng as number };
        const delivery = { lat: ends.delivery.lat as number, lng: ends.delivery.lng as number };
        const match = tripMatchesLoad(
          load.destinations.map((d) => ({ lat: d.lat, lng: d.lng })),
          stops,
        );
        if (match) productionMatchCount += 1;
        const prev = PREVIOUS_PULL.matcherRootCause[unit as keyof typeof PREVIOUS_PULL.matcherRootCause];
        const pickupMi = Number(minDist(pickup, stops).toFixed(2));
        const deliveryMi = Number(minDist(delivery, stops).toFixed(2));
        pairs.push({
          load: {
            openroadLoadId: load.openroadLoadId,
            truckUnit: load.truckUnit,
            status: load.status,
            syncedAt: load.syncedAt?.toISOString() ?? null,
          },
          trip: {
            alkTripId: String(full.alkTripId ?? trip.alkTripId),
            stopCount: stops.length,
          },
          getTripStartedAt,
          getTripFinishedAt,
          matcher: {
            tripMatchesLoad: match,
            pickupNearestMiles: pickupMi,
            deliveryNearestMiles: deliveryMi,
            thresholdMiles: 2,
          },
          vsPreviousPull: prev
            ? {
                sameTripId: String(full.alkTripId ?? trip.alkTripId) === prev.trip,
                pickupDeltaMiles: Number((pickupMi - prev.pickup).toFixed(2)),
                deliveryDeltaMiles: Number((deliveryMi - prev.delivery).toFixed(2)),
              }
            : null,
        });
      }
    }

    row.matcherPairs = pairs;
    truckResults.push(row);
  }

  const trimbleFinishedAt = new Date().toISOString();

  console.log(
    JSON.stringify(
      {
        reportStartedAt,
        mode: "read_only_no_openroad_sync",
        previousPullBaseline: PREVIOUS_PULL,
        mongoOpenRoad: {
          activeLoadCount: activeCount,
          activeLoadsSyncedAtMin: activeLoadsSyncedMin,
          activeLoadsSyncedAtMax: activeLoadsSyncedMax,
          newerThanPreviousPull: newerThanPrevious,
          previousPullActiveLoadsSyncedAtMax: PREVIOUS_PULL.loadsSyncedAtActiveMax,
          currentAssignmentCount: assignmentCount,
          assignmentSyncedAtMin: assignmentSyncedMin,
          assignmentSyncedAtMax: assignmentSyncedMax,
          assignmentCountDeltaVsPrevious: assignmentCount - PREVIOUS_PULL.assignmentCountApprox,
          activeLoadCountDeltaVsPrevious: activeCount - PREVIOUS_PULL.activeLoadCount,
        },
        cronJobRuns: {
          openroadLoads: loadsJobRuns,
          openroadAssignments: assignmentsJobRuns,
        },
        trimbleAudit: {
          startedAt: trimbleStartedAt,
          finishedAt: trimbleFinishedAt,
        },
        productionMatcher: {
          matchCount: productionMatchCount,
          focusTrucksWithActiveLoadAndLiveTrip: truckResults.filter(
            (r) =>
              ((r as { crossCheck?: { activeLoadsUnitVariationMatch?: number } }).crossCheck?.activeLoadsUnitVariationMatch ??
                0) > 0 && ((r as { liveTripCount?: number }).liveTripCount ?? 0) > 0,
          ).length,
        },
        truckResults,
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
