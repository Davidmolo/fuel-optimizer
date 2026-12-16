import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { normalizeTripStatus } from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { isTripManagementConfigured } from "../src/integrations/trip-management";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { syncTmsActiveLoads } from "../src/modules/tms/services/tms-sync.service";

const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);
const AUDIT_MAX_PAGES = 4;
const AUDIT_PAGE_SIZE = 25;

async function searchLiveTripsOnVehicle(tspDriverId: string) {
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const live: TripManagementTripResponse[] = [];
  for (let pageNumber = 1; pageNumber <= AUDIT_MAX_PAGES; pageNumber += 1) {
    const query = new URLSearchParams({
      tspDriverId,
      pageNumber: String(pageNumber),
      pageSize: String(AUDIT_PAGE_SIZE),
    });
    const response = await fetch(`${baseUrl}/trips/search?${query.toString()}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    const body = (await response.json()) as TripManagementTripSearchResponse | TripManagementTripResponse[];
    if (!response.ok) {
      throw new Error(`HTTP ${response.status}`);
    }
    const page = Array.isArray(body) ? body : (body.data ?? []);
    for (const trip of page) {
      if (LIVE.has(normalizeTripStatus(trip.tripStatus))) {
        live.push(trip);
      }
    }
    if (page.length < AUDIT_PAGE_SIZE) {
      break;
    }
  }
  return live;
}

async function main() {
  await connectDatabase();
  await syncTmsActiveLoads();

  if (!isTripManagementConfigured()) {
    console.log(JSON.stringify({ error: "Trimble not configured" }));
    process.exit(1);
  }

  const vehicles = await FleetVehicleModel.find({
    isActive: true,
    trimbleAssetId: { $exists: true, $nin: [null, ""] },
  })
    .select("unitNumber trimbleAssetId")
    .lean();

  const liveTrips = new Map<string, { alkTripId: string; tripStatus: string; tspDriverId: string; unitNumber: string }>();

  const concurrency = 4;
  for (let i = 0; i < vehicles.length; i += concurrency) {
    const batch = vehicles.slice(i, i + concurrency);
    await Promise.all(
      batch.map(async (vehicle) => {
        const asset = vehicle.trimbleAssetId!.trim();
        try {
          const trips = await searchLiveTripsOnVehicle(asset);
          for (const trip of trips) {
            if (trip.alkTripId == null) continue;
            const status = normalizeTripStatus(trip.tripStatus);
            const alkTripId = String(trip.alkTripId);
            liveTrips.set(alkTripId, {
              alkTripId,
              tripStatus: status,
              tspDriverId: asset,
              unitNumber: vehicle.unitNumber,
            });
          }
        } catch (error) {
          console.warn(`search failed ${vehicle.unitNumber}/${asset}:`, error instanceof Error ? error.message : error);
        }
      }),
    );
  }

  const loads = await TmsLoadModel.find({ isActive: true })
    .select("openroadLoadId openroadAlkTripId")
    .lean();

  const openroadIds = new Map<string, number>();
  for (const load of loads) {
    const id = load.openroadAlkTripId?.trim();
    if (id) openroadIds.set(id, load.openroadLoadId);
  }

  let matched = 0;
  const matchedExamples: unknown[] = [];
  for (const alkTripId of liveTrips.keys()) {
    if (openroadIds.has(alkTripId)) {
      matched += 1;
      if (matchedExamples.length < 8) {
        matchedExamples.push({
          alkTripId,
          openroadLoadId: openroadIds.get(alkTripId),
          ...liveTrips.get(alkTripId),
        });
      }
    }
  }

  const trimbleOnly = liveTrips.size - matched;

  const openroadNotLive: unknown[] = [];
  for (const [alkTripId, loadId] of openroadIds) {
    if (!liveTrips.has(alkTripId) && openroadNotLive.length < 5) {
      openroadNotLive.push({ alkTripId, openroadLoadId: loadId });
    }
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        methodNote:
          "Per vehicle: up to 4 Trimble search pages (25 rows) keeping InProgress, Dispatched, ReceivedByClient only.",
        fleetVehiclesSearched: vehicles.length,
        liveTripCountInTrimble: liveTrips.size,
        liveTripsMatchedOpenroadAlkOnActiveLoad: matched,
        liveTripsWithNoOpenroadAlkLink: trimbleOnly,
        activeLoadsWithOpenroadAlkTripId: openroadIds.size,
        openroadAlkIdsNotLiveInTrimble: openroadIds.size - matched,
        matchedExamples,
        trimbleOnlyExamples: [...liveTrips.values()]
          .filter((t) => !openroadIds.has(t.alkTripId))
          .slice(0, 8),
        openroadNotLiveSample: openroadNotLive,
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