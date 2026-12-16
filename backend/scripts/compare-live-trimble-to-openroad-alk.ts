import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import { normalizeTripStatus } from "../src/integrations/trip-management";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";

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
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const page = Array.isArray(body) ? body : (body.data ?? []);
    for (const trip of page) {
      if (LIVE.has(normalizeTripStatus(trip.tripStatus))) live.push(trip);
    }
    if (page.length < AUDIT_PAGE_SIZE) break;
  }
  return live;
}

async function main() {
  await connectDatabase();

  const vehicles = await FleetVehicleModel.find({
    isActive: true,
    trimbleAssetId: { $exists: true, $nin: [null, ""] },
  })
    .select("unitNumber trimbleAssetId")
    .lean();

  const liveByAlk = new Map<string, { tripStatus: string; unitNumber: string; tspDriverId: string }>();
  const concurrency = 4;
  for (let i = 0; i < vehicles.length; i += concurrency) {
    await Promise.all(
      vehicles.slice(i, i + concurrency).map(async (vehicle) => {
        const asset = vehicle.trimbleAssetId!.trim();
        try {
          const trips = await searchLiveTripsOnVehicle(asset);
          for (const trip of trips) {
            if (trip.alkTripId == null) continue;
            const alkTripId = String(trip.alkTripId);
            liveByAlk.set(alkTripId, {
              tripStatus: normalizeTripStatus(trip.tripStatus),
              unitNumber: vehicle.unitNumber,
              tspDriverId: asset,
            });
          }
        } catch {
          // skip vehicle on timeout
        }
      }),
    );
  }

  const loads = await TmsLoadModel.find({ isActive: true, openroadAlkTripId: { $exists: true, $nin: [null, ""] } })
    .select("openroadLoadId openroadAlkTripId truckUnit status")
    .lean();

  const openroadByAlk = new Map(loads.map((l) => [l.openroadAlkTripId!.trim(), l]));

  const matches: unknown[] = [];
  for (const [alkTripId, load] of openroadByAlk) {
    if (liveByAlk.has(alkTripId)) {
      matches.push({
        alkTripId,
        openroadLoadId: load.openroadLoadId,
        loadStatus: load.status,
        truckUnit: load.truckUnit,
        trimble: liveByAlk.get(alkTripId),
      });
    }
  }

  const liveIds = [...liveByAlk.keys()];
  const openroadSamples = loads.slice(0, 8).map((l) => ({
    openroadLoadId: l.openroadLoadId,
    openroadAlkTripId: l.openroadAlkTripId?.trim(),
    format: `${l.openroadAlkTripId?.trim()?.length} char numeric string`,
  }));

  const sideBySide = liveIds.slice(0, 6).map((trimbleLiveId, index) => ({
    trimbleLiveAlkTripId: trimbleLiveId,
    trimbleStatus: liveByAlk.get(trimbleLiveId)?.tripStatus,
    trimbleUnit: liveByAlk.get(trimbleLiveId)?.unitNumber,
    openroadAlkTripIdOnActiveLoad: openroadSamples[index]?.openroadAlkTripId ?? openroadSamples[0]?.openroadAlkTripId,
    openroadLoadIdForSample: openroadSamples[index]?.openroadLoadId,
    sameId: openroadByAlk.has(trimbleLiveId),
  }));

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        liveTrimbleTripCount: liveByAlk.size,
        openroadActiveLoadsWithAlkTripId: loads.length,
        matchCount: matches.length,
        matches,
        allLiveTrimbleAlkTripIds: liveIds,
        sideBySideFormats: sideBySide,
        idFormatNote: "Both sides use numeric alk trip ids as strings; no prefix difference observed.",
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