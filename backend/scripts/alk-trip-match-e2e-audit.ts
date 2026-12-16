import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { listOpenRoadExtDriverRoutes } from "../src/integrations/openroad";
import {
  getTripByAlkTripId,
  isTripManagementConfigured,
  searchTripsByDriverId,
} from "../src/integrations/trip-management";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { openRoadAlkTripIsLive } from "../src/modules/tms/services/openroad-alk-trip";
import {
  isActiveTabletTripStatus,
  pickActiveTabletTrip,
  toTabletTripCandidate,
} from "../src/modules/tms/services/tablet-trip-match";
import { syncTmsActiveLoads, syncTmsAssignments } from "../src/modules/tms/services/tms-sync.service";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

function unwrapTripResponse<T extends { data?: T }>(body: T): T {
  const wrapped = body as T & { alkTripId?: string | number | null };
  if (wrapped.data && wrapped.alkTripId == null && !Array.isArray(wrapped.data)) {
    return wrapped.data;
  }
  return body;
}

async function resolveTspDriverId(truckUnit: string | undefined, fleetByUnit: Map<string, string>) {
  const unit = truckUnit?.trim();
  if (!unit) return null;
  return fleetByUnit.get(normalizeUnitNumber(unit)) ?? null;
}

async function tryAlkMatch(openroadAlkTripId: string | undefined) {
  const id = openroadAlkTripId?.trim();
  if (!id) {
    return { kind: "alk_no_id" as const };
  }
  try {
    const full = unwrapTripResponse(await getTripByAlkTripId(id));
    const candidate = toTabletTripCandidate(full);
    if (!candidate) {
      return { kind: "alk_trimble_error" as const, alkTripId: id, detail: "not_a_trip" };
    }
    if (!openRoadAlkTripIsLive(candidate.tripStatus)) {
      return {
        kind: "alk_not_live" as const,
        alkTripId: id,
        tripStatus: candidate.tripStatus,
      };
    }
    return { kind: "alk_match" as const, alkTripId: id, tripStatus: candidate.tripStatus };
  } catch (error) {
    return {
      kind: "alk_trimble_error" as const,
      alkTripId: id,
      detail: error instanceof Error ? error.message : String(error),
    };
  }
}

async function tryGpsMatch(
  tspDriverId: string,
  destinations: Array<{ lat?: number | null; lng?: number | null }>,
) {
  const trips = await searchTripsByDriverId(tspDriverId);
  const candidates = [];
  for (const trip of trips) {
    let candidate = toTabletTripCandidate(trip);
    if (!candidate || !isActiveTabletTripStatus(candidate.tripStatus)) {
      continue;
    }
    if (candidate.stops.length < 2) {
      const full = unwrapTripResponse(await getTripByAlkTripId(candidate.alkTripId));
      candidate = toTabletTripCandidate(full) ?? candidate;
      if (!isActiveTabletTripStatus(candidate.tripStatus)) {
        continue;
      }
    }
    candidates.push(candidate);
  }
  const picked = pickActiveTabletTrip(candidates, destinations);
  if (!picked) {
    return { kind: "no_match" as const };
  }
  return { kind: "gps_match" as const, alkTripId: picked.alkTripId, tripStatus: picked.tripStatus };
}

async function main() {
  await connectDatabase();

  const assignmentSync = await syncTmsAssignments();
  const loadSync = await syncTmsActiveLoads();

  const fleet = await FleetVehicleModel.find({ isActive: true })
    .select("unitNumber trimbleAssetId")
    .lean();
  const fleetByUnit = new Map(
    fleet
      .filter((v) => v.trimbleAssetId?.trim())
      .map((v) => [normalizeUnitNumber(v.unitNumber), v.trimbleAssetId!.trim()]),
  );

  const loads = await TmsLoadModel.find({ isActive: true })
    .select("openroadLoadId primaryDriverId truckUnit openroadAlkTripId destinations status syncedAt")
    .lean();

  const loadIds = loads.map((l) => l.openroadLoadId);
  let driverRouteLegs: Awaited<ReturnType<typeof listOpenRoadExtDriverRoutes>> = [];
  try {
    driverRouteLegs = await listOpenRoadExtDriverRoutes(loadIds);
  } catch (error) {
    console.warn("driver_routes fetch failed:", error instanceof Error ? error.message : error);
  }

  const legsByLoad = new Map<number, typeof driverRouteLegs>();
  for (const leg of driverRouteLegs) {
    const rows = legsByLoad.get(leg.load_id) ?? [];
    rows.push(leg);
    legsByLoad.set(leg.load_id, rows);
  }

  const multiDriverLoads = [...legsByLoad.entries()].filter(([, legs]) => {
    const withId = legs.filter((l) => l.alk_trip_id != null);
    const drivers = new Set(withId.map((l) => l.driver_id).filter((d) => d != null));
    return withId.length > 1 || drivers.size > 1;
  });

  const counts = {
    activeLoads: loads.length,
    withOpenroadAlkTripIdOnRow: loads.filter((l) => l.openroadAlkTripId?.trim()).length,
    matchedViaAlk: 0,
    fellBackToGps: 0,
    matchedViaGps: 0,
    noMatch: 0,
    noTspForGps: 0,
    alkNoId: 0,
    alkNotLive: 0,
    alkTrimbleError: 0,
    trimbleNotConfigured: !isTripManagementConfigured(),
  };

  const problems: unknown[] = [];
  const examples: Record<string, unknown[]> = {
    alk_match: [],
    gps_match: [],
    no_match: [],
    alk_not_live: [],
    alk_trimble_error: [],
  };

  for (const load of loads) {
    const tspDriverId = await resolveTspDriverId(load.truckUnit, fleetByUnit);
    const alk = await tryAlkMatch(load.openroadAlkTripId);

    if (alk.kind === "alk_match") {
      counts.matchedViaAlk += 1;
      if (examples.alk_match.length < 8) {
        examples.alk_match.push({
          openroadLoadId: load.openroadLoadId,
          alkTripId: alk.alkTripId,
          tripStatus: alk.tripStatus,
          openroadAlkTripId: load.openroadAlkTripId,
        });
      }
      continue;
    }

    if (alk.kind === "alk_no_id") counts.alkNoId += 1;
    if (alk.kind === "alk_not_live") {
      counts.alkNotLive += 1;
      if (examples.alk_not_live.length < 8) {
        examples.alk_not_live.push({
          openroadLoadId: load.openroadLoadId,
          storedId: load.openroadAlkTripId,
          tripStatus: alk.tripStatus,
        });
        problems.push({
          type: "stale_or_canceled_alk_id",
          openroadLoadId: load.openroadLoadId,
          storedId: load.openroadAlkTripId,
          trimbleStatus: alk.tripStatus,
        });
      }
    }
    if (alk.kind === "alk_trimble_error") {
      counts.alkTrimbleError += 1;
      if (examples.alk_trimble_error.length < 5) {
        examples.alk_trimble_error.push({
          openroadLoadId: load.openroadLoadId,
          storedId: alk.alkTripId,
          detail: alk.detail,
        });
      }
    }

    if (!isTripManagementConfigured()) {
      counts.noMatch += 1;
      continue;
    }

    if (!tspDriverId) {
      counts.noTspForGps += 1;
      counts.noMatch += 1;
      if (examples.no_match.length < 8) {
        examples.no_match.push({
          openroadLoadId: load.openroadLoadId,
          reason: alk.kind === "alk_no_id" ? "no_alk_id_and_no_tsp" : `${alk.kind}_and_no_tsp`,
        });
      }
      continue;
    }

    counts.fellBackToGps += 1;
    const gps = await tryGpsMatch(tspDriverId, load.destinations ?? []);
    if (gps.kind === "gps_match") {
      counts.matchedViaGps += 1;
      const legs = legsByLoad.get(load.openroadLoadId) ?? [];
      const mismatch =
        load.openroadAlkTripId?.trim() &&
        gps.alkTripId !== load.openroadAlkTripId.trim();
      if (examples.gps_match.length < 8) {
        examples.gps_match.push({
          openroadLoadId: load.openroadLoadId,
          gpsAlkTripId: gps.alkTripId,
          storedOpenroadAlkTripId: load.openroadAlkTripId ?? null,
          alkPathFailedAs: alk.kind,
        });
      }
      if (mismatch) {
        problems.push({
          type: "replan_or_stale_openroad_id",
          openroadLoadId: load.openroadLoadId,
          storedOpenroadAlkTripId: load.openroadAlkTripId,
          gpsMatchedAlkTripId: gps.alkTripId,
          driverRouteLegs: legs.map((l) => ({
            driver_id: l.driver_id,
            alk_trip_id: l.alk_trip_id,
          })),
        });
      }
      continue;
    }

    counts.noMatch += 1;
    if (examples.no_match.length < 8) {
      examples.no_match.push({
        openroadLoadId: load.openroadLoadId,
        alkPath: alk.kind,
        tspDriverId,
        hadOpenroadAlkTripId: Boolean(load.openroadAlkTripId?.trim()),
      });
    }
  }

  for (const [loadId, legs] of multiDriverLoads.slice(0, 10)) {
    problems.push({
      type: "multiple_driver_legs_with_alk",
      openroadLoadId: loadId,
      legs: legs.map((l) => ({ driver_id: l.driver_id, alk_trip_id: l.alk_trip_id })),
      primaryDriverOnLoad: loads.find((l) => l.openroadLoadId === loadId)?.primaryDriverId,
    });
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        assignmentSync,
        loadSync,
        driverRouteLegCount: driverRouteLegs.length,
        counts,
        problemsFound: problems.length,
        problems: problems.slice(0, 25),
        examples,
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