/**
 * End-to-end match audit using live OpenRoad + Trimble API payloads only.
 * No Mongo reads/writes; unit→tablet routing uses Docs/Assets-v2.csv (not load/trip cache).
 */
import { readFileSync } from "node:fs";
import path from "node:path";
import {
  listOpenRoadExtActiveLoads,
  listOpenRoadExtAssignments,
  listOpenRoadExtDriverRoutes,
  listOpenRoadExtTrucks,
} from "../src/integrations/openroad";
import type { OpenRoadLoad } from "../src/integrations/openroad/openroad.types";
import {
  getTripByAlkTripId,
  isTripManagementConfigured,
  normalizeTripStatus,
  searchTripsByDriverId,
} from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { extractUnitNumberFromExternalName, isTestCopilotAssetId } from "../src/modules/fleet/services/copilot-asset-matching";
import { openRoadAlkTripIsLive, pickOpenRoadAlkTripId } from "../src/modules/tms/services/openroad-alk-trip";
import {
  isActiveTabletTripStatus,
  pickActiveTabletTrip,
  toTabletTripCandidate,
} from "../src/modules/tms/services/tablet-trip-match";
import { getPrimaryDriverIdFromDestinations, parseOpenRoadCoordinate } from "../src/modules/tms/utils/tms-normalize";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

const LIVE_TABLET = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);
const TRIMBLE_SEARCH_PAGES = 4;
const TRIMBLE_PAGE_SIZE = 25;
const LOAD_CONCURRENCY = 3;

function unwrapTripResponse<T extends { data?: T }>(body: T): T {
  const wrapped = body as T & { alkTripId?: string | number | null };
  if (wrapped.data && wrapped.alkTripId == null && !Array.isArray(wrapped.data)) {
    return wrapped.data;
  }
  return body;
}

function loadDispatchableAssetsFromCsv(): Map<string, string> {
  const csvPath = path.resolve(__dirname, "../../Docs/Assets-v2.csv");
  const lines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
  const byUnit = new Map<string, string>();
  for (let i = 1; i < lines.length; i += 1) {
    const line = lines[i];
    if (!line.trim()) continue;
    const cols = line.split(",");
    const assetId = cols[0]?.trim();
    const externalName = cols[14]?.trim();
    if (!assetId || !externalName) continue;
    if (isTestCopilotAssetId(assetId)) continue;
    const status = cols[7]?.trim();
    if (status?.toLowerCase() !== "activated") continue;
    const addons = cols[15]?.trim().toLowerCase() ?? "";
    if (!addons.includes("tripmanagement")) continue;
    const unit = extractUnitNumberFromExternalName(externalName);
    if (!unit) continue;
    byUnit.set(normalizeUnitNumber(unit), assetId);
  }
  return byUnit;
}

function loadDestinations(load: OpenRoadLoad) {
  return (load.destinations ?? []).map((d) => ({
    lat: parseOpenRoadCoordinate(d.lat),
    lng: parseOpenRoadCoordinate(d.lng),
  }));
}

async function tryAlkMatch(freshOpenroadAlkTripId: string | null) {
  const id = freshOpenroadAlkTripId?.trim();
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
  destinations: Array<{ lat?: number; lng?: number }>,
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
    return { kind: "no_match" as const, liveCandidates: candidates.length };
  }
  return { kind: "gps_match" as const, alkTripId: picked.alkTripId, tripStatus: picked.tripStatus };
}

async function searchLiveTripsOnVehicle(tspDriverId: string) {
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const live: TripManagementTripResponse[] = [];
  for (let pageNumber = 1; pageNumber <= TRIMBLE_SEARCH_PAGES; pageNumber += 1) {
    const query = new URLSearchParams({
      tspDriverId,
      pageNumber: String(pageNumber),
      pageSize: String(TRIMBLE_PAGE_SIZE),
    });
    const response = await fetch(`${baseUrl}/trips/search?${query.toString()}`, {
      headers: { Authorization: apiKey, Accept: "application/json" },
      signal: AbortSignal.timeout(25_000),
    });
    const body = (await response.json()) as TripManagementTripSearchResponse | TripManagementTripResponse[];
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const page = Array.isArray(body) ? body : (body.data ?? []);
    for (const trip of page) {
      if (LIVE_TABLET.has(normalizeTripStatus(trip.tripStatus))) live.push(trip);
    }
    if (page.length < TRIMBLE_PAGE_SIZE) break;
  }
  return live;
}

async function mapConcurrent<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const out: R[] = [];
  let i = 0;
  async function worker() {
    while (i < items.length) {
      const idx = i;
      i += 1;
      out[idx] = await fn(items[idx]);
    }
  }
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, () => worker()));
  return out;
}

async function main() {
  const checkedAt = new Date().toISOString();
  const fleetByUnit = loadDispatchableAssetsFromCsv();

  const [loads, assignments, trucks] = await Promise.all([
    listOpenRoadExtActiveLoads(),
    listOpenRoadExtAssignments({ assignmentType: "Truck" }),
    listOpenRoadExtTrucks("active"),
  ]);

  const truckUnitByOpenRoadId = new Map(trucks.map((t) => [t.id, normalizeUnitNumber(t.unit)]));

  const assignmentByDriver = new Map(
    assignments
      .filter((a) => !a.end_date)
      .map((a) => {
        const unit =
          truckUnitByOpenRoadId.get(a.assignment_id) ??
          normalizeUnitNumber(a.assignment_unit);
        return [a.driver_id, unit] as const;
      }),
  );

  const loadIds = loads.map((l) => l.id);
  const driverRouteLegs = await listOpenRoadExtDriverRoutes(loadIds);

  const legsByLoad = new Map<number, typeof driverRouteLegs>();
  for (const leg of driverRouteLegs) {
    const rows = legsByLoad.get(leg.load_id) ?? [];
    rows.push(leg);
    legsByLoad.set(leg.load_id, rows);
  }

  type RowResult = {
    openroadLoadId: number;
    status: string;
    truckUnit: string | null;
    primaryDriverId?: number;
    freshOpenroadAlkTripId: string | null;
    outcome: string;
    matchedAlkTripId?: string;
    tripStatus?: string;
    reason?: string;
  };

  const counts = {
    activeLoads: loads.length,
    withFreshOpenroadAlkTripId: 0,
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

  const perLoad = await mapConcurrent(loads, LOAD_CONCURRENCY, async (load) => {
    const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
    const legs = legsByLoad.get(load.id) ?? [];
    const freshOpenroadAlkTripId = pickOpenRoadAlkTripId(
      legs.map((l) => ({ driverId: l.driver_id, alkTripId: l.alk_trip_id })),
      primaryDriverId,
    );
    const truckUnitRaw = primaryDriverId ? assignmentByDriver.get(primaryDriverId) : undefined;
    const truckUnit = truckUnitRaw?.trim() ?? null;
    const tspDriverId = truckUnit ? fleetByUnit.get(normalizeUnitNumber(truckUnit)) ?? null : null;

    const destinations = loadDestinations(load);
    const alk = await tryAlkMatch(freshOpenroadAlkTripId);

    const base: RowResult = {
      openroadLoadId: load.id,
      status: load.status,
      truckUnit,
      primaryDriverId,
      freshOpenroadAlkTripId,
      outcome: alk.kind,
    };

    if (alk.kind === "alk_match") {
      const row: RowResult = {
        ...base,
        outcome: "matched_alk",
        matchedAlkTripId: alk.alkTripId,
        tripStatus: alk.tripStatus,
      };
      return {
        bucket: "matched_alk" as const,
        row,
        alkKind: alk.kind,
        freshOpenroadAlkTripId,
        side:
          freshOpenroadAlkTripId != null
            ? {
                openroadLoadId: load.id,
                freshOpenroadAlkTripId,
                trimbleAlkTripId: alk.alkTripId,
                trimbleTripStatus: alk.tripStatus,
                note: "alk_id_match",
              }
            : null,
      };
    }

    if (!isTripManagementConfigured()) {
      return {
        bucket: "no_match" as const,
        row: { ...base, reason: "trimble_not_configured" },
        alkKind: alk.kind,
        freshOpenroadAlkTripId,
        side: null,
      };
    }

    if (!tspDriverId) {
      const side =
        freshOpenroadAlkTripId != null
          ? {
              openroadLoadId: load.id,
              freshOpenroadAlkTripId,
              trimbleLookupForSameId: alk.kind,
              trimbleTripStatus: alk.kind === "alk_not_live" ? alk.tripStatus : undefined,
              truckUnit,
              note: "openroad_id_not_live_on_trimble",
            }
          : null;
      return {
        bucket: "no_tsp" as const,
        row: {
          ...base,
          reason: alk.kind === "alk_no_id" ? "no_alk_id_and_no_tsp" : `${alk.kind}_and_no_tsp`,
        },
        alkKind: alk.kind,
        freshOpenroadAlkTripId,
        side,
      };
    }

    const gps = await tryGpsMatch(tspDriverId, destinations);
    if (gps.kind === "gps_match") {
      return {
        bucket: "matched_gps" as const,
        row: {
          ...base,
          outcome: "matched_gps",
          matchedAlkTripId: gps.alkTripId,
          tripStatus: gps.tripStatus,
          reason: `alk_path_was_${alk.kind}`,
        },
        alkKind: alk.kind,
        side: {
          openroadLoadId: load.id,
          freshOpenroadAlkTripId,
          gpsMatchedTrimbleAlkTripId: gps.alkTripId,
          trimbleTripStatus: gps.tripStatus,
          alkPathFailedAs: alk.kind,
        },
      };
    }

    let side: unknown = null;
    if (freshOpenroadAlkTripId) {
      let liveOnTablet: string | null = null;
      try {
        const liveTrips = await searchLiveTripsOnVehicle(tspDriverId);
        liveOnTablet = liveTrips[0]?.alkTripId != null ? String(liveTrips[0].alkTripId) : null;
      } catch {
        liveOnTablet = null;
      }
      side = {
        openroadLoadId: load.id,
        freshOpenroadAlkTripId,
        openroadIdTrimbleStatus: alk.kind === "alk_not_live" ? alk.tripStatus : undefined,
        sampleLiveTrimbleAlkOnTablet: liveOnTablet,
        truckUnit,
        tspDriverId,
      };
    }
    return {
      bucket: "no_match" as const,
      row: {
        ...base,
        reason: `${alk.kind}_then_gps_no_match`,
        ...(alk.kind === "alk_not_live" ? { tripStatus: alk.tripStatus } : {}),
      },
      alkKind: alk.kind,
      freshOpenroadAlkTripId,
      fellBackGps: true,
      side,
    };
  });

  const matchedLoads: RowResult[] = [];
  const unmatchedExamples: RowResult[] = [];
  const sideBySideExamples: unknown[] = [];

  for (const item of perLoad) {
    if (!item) continue;
    if (item.freshOpenroadAlkTripId) counts.withFreshOpenroadAlkTripId += 1;

    if (item.bucket === "matched_alk") {
      counts.matchedViaAlk += 1;
      matchedLoads.push(item.row);
    } else if (item.bucket === "matched_gps") {
      if (item.alkKind === "alk_no_id") counts.alkNoId += 1;
      if (item.alkKind === "alk_not_live") counts.alkNotLive += 1;
      if (item.alkKind === "alk_trimble_error") counts.alkTrimbleError += 1;
      counts.fellBackToGps += 1;
      counts.matchedViaGps += 1;
      matchedLoads.push(item.row);
    } else if (item.bucket === "no_tsp") {
      if (item.alkKind === "alk_no_id") counts.alkNoId += 1;
      if (item.alkKind === "alk_not_live") counts.alkNotLive += 1;
      if (item.alkKind === "alk_trimble_error") counts.alkTrimbleError += 1;
      counts.noTspForGps += 1;
      counts.noMatch += 1;
      unmatchedExamples.push(item.row);
    } else {
      if (item.alkKind === "alk_no_id") counts.alkNoId += 1;
      if (item.alkKind === "alk_not_live") counts.alkNotLive += 1;
      if (item.alkKind === "alk_trimble_error") counts.alkTrimbleError += 1;
      if (item.fellBackGps) counts.fellBackToGps += 1;
      counts.noMatch += 1;
      unmatchedExamples.push(item.row);
    }

    if (item.side && sideBySideExamples.length < 10) sideBySideExamples.push(item.side);
  }

  const tabletsSearched = [...new Set(fleetByUnit.values())];
  const liveTrimbleByAlk = new Map<string, { unit: string; tripStatus: string }>();
  const concurrency = 4;
  for (let i = 0; i < tabletsSearched.length; i += concurrency) {
    await Promise.all(
      tabletsSearched.slice(i, i + concurrency).map(async (assetId) => {
        const unit = [...fleetByUnit.entries()].find(([, id]) => id === assetId)?.[0] ?? assetId;
        try {
          const trips = await searchLiveTripsOnVehicle(assetId);
          for (const trip of trips) {
            if (trip.alkTripId == null) continue;
            liveTrimbleByAlk.set(String(trip.alkTripId), {
              unit,
              tripStatus: normalizeTripStatus(trip.tripStatus),
            });
          }
        } catch {
          // skip timeout
        }
      }),
    );
  }

  const freshOpenroadAlkSet = new Set(
    loads
      .map((load) => {
        const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
        const legs = legsByLoad.get(load.id) ?? [];
        return pickOpenRoadAlkTripId(
          legs.map((l) => ({ driverId: l.driver_id, alkTripId: l.alk_trip_id })),
          primaryDriverId,
        );
      })
      .filter((id): id is string => Boolean(id?.trim())),
  );

  let liveIntersectOpenroad = 0;
  for (const alk of freshOpenroadAlkSet) {
    if (liveTrimbleByAlk.has(alk)) liveIntersectOpenroad += 1;
  }

  console.log(
    JSON.stringify(
      {
        checkedAt,
        dataSource: {
          openroad: "GET /loads (active) + GET /driver_routes + GET /assignments",
          trimble: "GET /trip/{alkTripId} + per-tablet trip search (live statuses only)",
          mongoUsed: false,
          tspRouting: "Docs/Assets-v2.csv activated TripManagement rows (tablet API routing only)",
        },
        driverRouteLegCount: driverRouteLegs.length,
        dispatchableTabletsFromCsv: tabletsSearched.length,
        liveTrimbleTripCount: liveTrimbleByAlk.size,
        freshOpenroadAlkTripIdCount: freshOpenroadAlkSet.size,
        liveTrimbleIdsMatchingFreshOpenroadAlkId: liveIntersectOpenroad,
        counts,
        matchedLoads,
        unmatchedSample: unmatchedExamples.slice(0, 20),
        sideBySideExamples,
        liveVsOpenroadSamples: [...liveTrimbleByAlk.entries()].slice(0, 4).map(([trimbleAlk, meta]) => {
          const openroadSample = [...freshOpenroadAlkSet][0];
          return { trimbleLiveAlkTripId: trimbleAlk, trimbleUnit: meta.unit, trimbleStatus: meta.tripStatus, exampleFreshOpenroadAlkId: openroadSample };
        }),
      },
      null,
      2,
    ),
  );
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});