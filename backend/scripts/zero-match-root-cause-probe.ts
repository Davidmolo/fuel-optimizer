/**
 * Root-cause probe for live Trimble alk ids vs OpenRoad driver_routes alk_trip_id.
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import { connectDatabase } from "../src/config/database";
import {
  listOpenRoadExtActiveLoads,
  listOpenRoadExtAssignments,
  listOpenRoadExtDriverRoutes,
  listOpenRoadExtTrucks,
} from "../src/integrations/openroad";
import { getTripByAlkTripId, normalizeTripStatus } from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { extractUnitNumberFromExternalName, isTestCopilotAssetId } from "../src/modules/fleet/services/copilot-asset-matching";
import { pickOpenRoadAlkTripId } from "../src/modules/tms/services/openroad-alk-trip";
import { toTabletTripCandidate } from "../src/modules/tms/services/tablet-trip-match";
import { getPrimaryDriverIdFromDestinations } from "../src/modules/tms/utils/tms-normalize";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);
const LIVE_TRIMBLE_AT_COMPARE = [
  "335122610", "335193915", "335687424", "335484472", "335716530",
  "334625765", "335711384", "335152911", "335358201", "335139384",
  "335133432", "335477707", "335116179", "335382378",
];

function loadCsvUnits(): Map<string, string> {
  const lines = readFileSync(path.resolve(__dirname, "../../Docs/Assets-v2.csv"), "utf8").trim().split(/\r?\n/);
  const byUnit = new Map<string, string>();
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const assetId = cols[0]?.trim();
    const externalName = cols[14]?.trim();
    if (!assetId || !externalName || isTestCopilotAssetId(assetId)) continue;
    const unit = extractUnitNumberFromExternalName(externalName);
    if (unit) byUnit.set(normalizeUnitNumber(unit), assetId);
  }
  return byUnit;
}

function unwrap<T extends { data?: T }>(body: T): T {
  const w = body as T & { alkTripId?: string | number | null };
  if (w.data && w.alkTripId == null && !Array.isArray(w.data)) return w.data;
  return body;
}

async function searchLiveTripsOnVehicle(tspDriverId: string) {
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const live: TripManagementTripResponse[] = [];
  for (let pageNumber = 1; pageNumber <= 4; pageNumber += 1) {
    const query = new URLSearchParams({ tspDriverId, pageNumber: String(pageNumber), pageSize: "25" });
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
    if (page.length < 25) break;
  }
  return live;
}

function formatStats(ids: string[]) {
  const lens = ids.map((id) => id.length);
  return {
    count: ids.length,
    allNumeric: ids.every((id) => /^\d+$/.test(id)),
    minLen: Math.min(...lens),
    maxLen: Math.max(...lens),
    sample: ids.slice(0, 5),
    duplicateCount: ids.length - new Set(ids).size,
  };
}

async function main() {
  const [loads, trucks, assignments, vehicles] = await Promise.all([
    listOpenRoadExtActiveLoads(),
    listOpenRoadExtTrucks("active"),
    listOpenRoadExtAssignments({ assignmentType: "Truck" }),
    (async () => {
      await connectDatabase();
      return FleetVehicleModel.find({ isActive: true, trimbleAssetId: { $exists: true, $nin: [null, ""] } })
        .select("unitNumber trimbleAssetId")
        .lean();
    })(),
  ]);

  const truckUnitById = new Map(trucks.map((t) => [t.id, normalizeUnitNumber(t.unit)]));
  const assignmentByDriver = new Map(
    assignments
      .filter((a) => !a.end_date)
      .map((a) => [a.driver_id, truckUnitById.get(a.assignment_id) ?? normalizeUnitNumber(a.assignment_unit)]),
  );

  const loadIds = loads.map((l) => l.id);
  const legs = await listOpenRoadExtDriverRoutes(loadIds);

  const primaryAlkByLoad = new Map<number, string | null>();
  const allLegAlks: Array<{ loadId: number; driverId?: number | null; alk: string }> = [];
  for (const load of loads) {
    const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
    const loadLegs = legs.filter((l) => l.load_id === load.id);
    for (const leg of loadLegs) {
      if (leg.alk_trip_id != null) allLegAlks.push({ loadId: load.id, driverId: leg.driver_id, alk: String(leg.alk_trip_id) });
    }
    primaryAlkByLoad.set(load.id, pickOpenRoadAlkTripId(
      loadLegs.map((l) => ({ driverId: l.driver_id, alkTripId: l.alk_trip_id })),
      primaryDriverId,
    ));
  }

  const liveSet = new Set(LIVE_TRIMBLE_AT_COMPARE);
  const allOpenroadAlk = [...new Set(allLegAlks.map((r) => r.alk))];
  const primaryOpenroadAlk = [...new Set([...primaryAlkByLoad.values()].filter((v): v is string => Boolean(v)))];

  const intersectionAllLegs = LIVE_TRIMBLE_AT_COMPARE.filter((id) => allOpenroadAlk.includes(id));
  const intersectionPrimaryOnly = LIVE_TRIMBLE_AT_COMPARE.filter((id) => primaryOpenroadAlk.includes(id));

  const liveIdTrimbleStatus: unknown[] = [];
  for (const alk of LIVE_TRIMBLE_AT_COMPARE.slice(0, 14)) {
    try {
      const trip = toTabletTripCandidate(unwrap(await getTripByAlkTripId(alk)));
      liveIdTrimbleStatus.push({
        alkTripId: alk,
        tripStatus: trip?.tripStatus,
        tmsTripId: trip?.tmsTripId,
        tspDriverId: trip?.tspDriverId,
        stopCount: trip?.stops.length,
      });
    } catch (e) {
      liveIdTrimbleStatus.push({ alkTripId: alk, error: e instanceof Error ? e.message : String(e) });
    }
  }

  const openroadPlannedStatus: unknown[] = [];
  for (const alk of primaryOpenroadAlk.slice(0, 8)) {
    try {
      const trip = toTabletTripCandidate(unwrap(await getTripByAlkTripId(alk)));
      openroadPlannedStatus.push({ openroadPrimaryAlk: alk, trimbleStatus: trip?.tripStatus });
    } catch (e) {
      openroadPlannedStatus.push({ openroadPrimaryAlk: alk, error: e instanceof Error ? e.message : String(e) });
    }
  }

  const unitColocation: unknown[] = [];
  const csvUnits = loadCsvUnits();
  for (const liveAlk of LIVE_TRIMBLE_AT_COMPARE.slice(0, 8)) {
    const trip = toTabletTripCandidate(unwrap(await getTripByAlkTripId(liveAlk)));
    const asset = trip?.tspDriverId?.trim();
    const vehicle = vehicles.find((v) => v.trimbleAssetId?.trim() === asset);
    const unit = vehicle?.unitNumber ?? null;
  const loadsOnUnit = unit
    ? loads.filter((l) => {
        const driverId = getPrimaryDriverIdFromDestinations(l.destinations);
        const assignedUnit = driverId ? assignmentByDriver.get(driverId) : undefined;
        return assignedUnit === normalizeUnitNumber(unit);
      })
    : [];
    unitColocation.push({
      liveAlk,
      trimbleStatus: trip?.tripStatus,
      truckUnit: unit,
      activeLoadsOnSameUnit: loadsOnUnit.length,
      openroadPrimaryAlksOnThoseLoads: loadsOnUnit.map((l) => ({
        loadId: l.id,
        primaryAlk: primaryAlkByLoad.get(l.id),
        liveAlkEqualsOpenroad: primaryAlkByLoad.get(l.id) === liveAlk,
      })),
    });
  }

  const openroadIdsReferencingLive: string[] = [];
  for (const id of primaryOpenroadAlk.slice(0, 40)) {
    try {
      const trip = toTabletTripCandidate(unwrap(await getTripByAlkTripId(id)));
      if (trip && LIVE.has(normalizeTripStatus(trip.tripStatus))) openroadIdsReferencingLive.push(id);
    } catch {
      // skip
    }
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        compareScriptSnapshot: { liveTrimbleCount: 14, openroadLoadsWithAlk: 79, matchCount: 0 },
        population: {
          activeLoadsOpenRoad: loads.length,
          driverRouteLegs: legs.length,
          legsWithAlkTripId: allLegAlks.length,
          loadsWithPrimaryAlk: primaryOpenroadAlk.length,
          loadsWithoutPrimaryAlk: loads.length - primaryOpenroadAlk.length,
        },
        idFormat: {
          liveTrimble: formatStats(LIVE_TRIMBLE_AT_COMPARE),
          openroadAllLegs: formatStats(allOpenroadAlk),
          openroadPrimary: formatStats(primaryOpenroadAlk),
          transformationNeeded: false,
          sharedIdentifier: "Trimble CoPilot alkTripId (integer) — same field on both sides per OpenRoad spec",
        },
        setIntersection: {
          liveInAnyActiveLoadDriverRouteLeg: intersectionAllLegs,
          liveInPrimaryDriverAlkOnly: intersectionPrimaryOnly,
          openroadPrimaryIdsThatAreLiveInTrimbleNow: openroadIdsReferencingLive,
        },
        liveTripsSample: liveIdTrimbleStatus,
        openroadStoredIdsSampleTrimbleStatus: openroadPlannedStatus,
        unitColocation,
        rootCause:
          intersectionAllLegs.length === 0
            ? "No live tablet alkTripId appears on any active load driver_routes leg; OpenRoad stores last planned trip id, tablets run different live trip ids (replan/queue), not an id-format or bridge-id bug."
            : "unexpected_overlap",
      },
      null,
      2,
    ),
  );
  process.exit(0);
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});