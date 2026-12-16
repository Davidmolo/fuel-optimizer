/**
 * Live-only case study collector — no Mongo.
 */
import { readFileSync, writeFileSync } from "node:fs";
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

const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);

function unwrapTripResponse<T extends { data?: T }>(body: T): T {
  const wrapped = body as T & { alkTripId?: string | number | null };
  if (wrapped.data && wrapped.alkTripId == null && !Array.isArray(wrapped.data)) return wrapped.data;
  return body;
}

function fleetCsv() {
  const csvPath = path.resolve(__dirname, "../../Docs/Assets-v2.csv");
  const lines = readFileSync(csvPath, "utf8").trim().split(/\r?\n/);
  const byUnit = new Map<string, string>();
  const byAsset = new Map<string, string>();
  for (let i = 1; i < lines.length; i += 1) {
    const cols = lines[i].split(",");
    const assetId = cols[0]?.trim();
    const externalName = cols[14]?.trim();
    if (!assetId || !externalName || isTestCopilotAssetId(assetId)) continue;
    if (cols[7]?.trim().toLowerCase() !== "activated") continue;
    if (!(cols[15]?.trim().toLowerCase() ?? "").includes("tripmanagement")) continue;
    const unit = extractUnitNumberFromExternalName(externalName);
    if (!unit) continue;
    byUnit.set(normalizeUnitNumber(unit), assetId);
    byAsset.set(assetId, normalizeUnitNumber(unit));
  }
  return { byUnit, byAsset };
}

function loadDestinations(load: OpenRoadLoad) {
  return (load.destinations ?? []).map((d) => ({
    lat: parseOpenRoadCoordinate(d.lat),
    lng: parseOpenRoadCoordinate(d.lng),
  }));
}

async function tryAlkMatch(freshOpenroadAlkTripId: string | null) {
  const id = freshOpenroadAlkTripId?.trim();
  if (!id) return { kind: "alk_no_id" as const };
  try {
    const full = unwrapTripResponse(await getTripByAlkTripId(id));
    const candidate = toTabletTripCandidate(full);
    if (!candidate) return { kind: "alk_trimble_error" as const, alkTripId: id, detail: "not_a_trip" };
    if (!openRoadAlkTripIsLive(candidate.tripStatus)) {
      return { kind: "alk_not_live" as const, alkTripId: id, tripStatus: candidate.tripStatus };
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

async function tryGpsMatch(tspDriverId: string, destinations: Array<{ lat?: number; lng?: number }>) {
  const trips = await searchTripsByDriverId(tspDriverId);
  const candidates = [];
  for (const trip of trips) {
    let candidate = toTabletTripCandidate(trip);
    if (!candidate || !isActiveTabletTripStatus(candidate.tripStatus)) continue;
    if (candidate.stops.length < 2) {
      const full = unwrapTripResponse(await getTripByAlkTripId(candidate.alkTripId));
      candidate = toTabletTripCandidate(full) ?? candidate;
      if (!isActiveTabletTripStatus(candidate.tripStatus)) continue;
    }
    candidates.push(candidate);
  }
  const picked = pickActiveTabletTrip(candidates, destinations);
  if (!picked) return { kind: "no_match" as const };
  return { kind: "gps_match" as const, alkTripId: picked.alkTripId, tripStatus: picked.tripStatus };
}

async function searchLiveOnFleet(byUnit: Map<string, string>, byAsset: Map<string, string>) {
  const liveByAlk = new Map<string, { trip: TripManagementTripResponse; unit: string | undefined }>();
  const assets = [...new Set(byUnit.values())];
  for (let i = 0; i < assets.length; i += 4) {
    await Promise.all(
      assets.slice(i, i + 4).map(async (asset) => {
        const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
        try {
          for (let pageNumber = 1; pageNumber <= 4; pageNumber += 1) {
            const query = new URLSearchParams({ tspDriverId: asset, pageNumber: String(pageNumber), pageSize: "25" });
            const response = await fetch(`${baseUrl}/trips/search?${query.toString()}`, {
              headers: { Authorization: apiKey, Accept: "application/json" },
              signal: AbortSignal.timeout(25_000),
            });
            const body = (await response.json()) as TripManagementTripSearchResponse | TripManagementTripResponse[];
            const page = Array.isArray(body) ? body : (body.data ?? []);
            for (const trip of page) {
              if (!LIVE.has(normalizeTripStatus(trip.tripStatus)) || trip.alkTripId == null) continue;
              liveByAlk.set(String(trip.alkTripId), { trip, unit: byAsset.get(asset) });
            }
            if (page.length < 25) break;
          }
        } catch {
          // skip
        }
      }),
    );
  }
  return liveByAlk;
}

function tripSnapshot(raw: TripManagementTripResponse, unit: string | null | undefined, byAsset: Map<string, string>) {
  const c = toTabletTripCandidate(raw);
  const tsp = raw.tspDriverId != null ? String(raw.tspDriverId).trim() : null;
  return {
    alkTripId: c?.alkTripId ?? (raw.alkTripId != null ? String(raw.alkTripId) : null),
    tripStatus: c?.tripStatus ?? normalizeTripStatus(raw.tripStatus),
    tspDriverId: tsp,
    truckUnit: unit ?? (tsp ? byAsset.get(tsp) ?? null : null),
    tmsTripId: raw.tmsTripId ?? null,
    name: raw.name ?? null,
    tripDurationMinutes: raw.tripDuration ?? raw.tripDriveDuration ?? null,
    stopCount: c?.stops.length ?? raw.stops?.length ?? 0,
    isLivePerMatcher: c ? openRoadAlkTripIsLive(c.tripStatus) : false,
  };
}

async function fetchTripDetail(alkId: string, unit: string | null | undefined, byAsset: Map<string, string>) {
  try {
    const raw = unwrapTripResponse(await getTripByAlkTripId(alkId));
    return { ok: true as const, ...tripSnapshot(raw, unit, byAsset) };
  } catch (e) {
    return { ok: false as const, alkTripId: alkId, error: e instanceof Error ? e.message : String(e) };
  }
}

async function main() {
  const checkedAt = new Date().toISOString();
  const { byUnit, byAsset } = fleetCsv();

  const loads = await listOpenRoadExtActiveLoads();
  const [trucks, assignments, driverRoutes] = await Promise.all([
    listOpenRoadExtTrucks("active"),
    listOpenRoadExtAssignments({ assignmentType: "Truck" }),
    listOpenRoadExtDriverRoutes(loads.map((l) => l.id)),
  ]);

  const truckUnitById = new Map(trucks.map((t) => [t.id, normalizeUnitNumber(t.unit)]));
  const assignmentByDriver = new Map(
    assignments
      .filter((a) => !a.end_date)
      .map((a) => [a.driver_id, truckUnitById.get(a.assignment_id) ?? normalizeUnitNumber(a.assignment_unit)]),
  );

  const legsByLoad = new Map<number, typeof driverRoutes>();
  for (const leg of driverRoutes) {
    const list = legsByLoad.get(leg.load_id) ?? [];
    list.push(leg);
    legsByLoad.set(leg.load_id, list);
  }

  const allLegAlks = new Set<string>();
  const primaryAlkByLoad = new Map<number, string | null>();

  for (const load of loads) {
    const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
    const legs = legsByLoad.get(load.id) ?? [];
    const primaryAlk = pickOpenRoadAlkTripId(
      legs.map((l) => ({ driverId: l.driver_id, alkTripId: l.alk_trip_id })),
      primaryDriverId,
    );
    primaryAlkByLoad.set(load.id, primaryAlk);
    for (const leg of legs) {
      if (leg.alk_trip_id != null) allLegAlks.add(String(leg.alk_trip_id));
    }
  }

  const liveByAlk = await searchLiveOnFleet(byUnit, byAsset);
  const liveIds = [...liveByAlk.keys()];
  const intersectionWithAnyLeg = liveIds.filter((id) => allLegAlks.has(id));
  const primaryAlkValues = [...primaryAlkByLoad.values()].filter((v): v is string => Boolean(v));

  const liveTripDetails = [];
  for (const id of liveIds) {
    const row = liveByAlk.get(id)!;
    liveTripDetails.push(await fetchTripDetail(id, row.unit, byAsset));
  }

  const openroadAlkList = [...allLegAlks];
  const openroadTripDetails = [];
  for (let i = 0; i < openroadAlkList.length; i += 6) {
    const chunk = openroadAlkList.slice(i, i + 6);
    openroadTripDetails.push(...(await Promise.all(chunk.map((id) => fetchTripDetail(id, null, byAsset)))));
  }

  const statusBreakdown: Record<string, number> = {};
  for (const row of openroadTripDetails) {
    if (!row.ok) {
      statusBreakdown.Error = (statusBreakdown.Error ?? 0) + 1;
      continue;
    }
    statusBreakdown[row.tripStatus] = (statusBreakdown[row.tripStatus] ?? 0) + 1;
  }

  const openroadStatusByAlk = new Map<string, { tripStatus: string; isLive: boolean }>();
  for (const row of openroadTripDetails) {
    if (row.ok && row.alkTripId) {
      openroadStatusByAlk.set(row.alkTripId, { tripStatus: row.tripStatus, isLive: row.isLivePerMatcher });
    }
  }

  let matchedAlk = 0;
  let matchedGps = 0;
  let noMatch = 0;
  const matchExamples: unknown[] = [];

  for (const load of loads) {
    const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
    const freshAlk = primaryAlkByLoad.get(load.id) ?? null;
    const truckUnit = primaryDriverId ? assignmentByDriver.get(primaryDriverId) ?? null : null;
    const tsp = truckUnit ? byUnit.get(normalizeUnitNumber(truckUnit)) ?? null : null;

    if (!freshAlk) {
      noMatch += 1;
      continue;
    }
    const status = openroadStatusByAlk.get(freshAlk);
    if (status?.isLive) {
      matchedAlk += 1;
      if (matchExamples.length < 5) {
        matchExamples.push({ loadId: load.id, via: "alk", alkTripId: freshAlk, tripStatus: status.tripStatus });
      }
      continue;
    }

    if (!tsp || !isTripManagementConfigured()) {
      noMatch += 1;
      continue;
    }
    const gps = await tryGpsMatch(tsp, loadDestinations(load));
    if (gps.kind === "gps_match") {
      matchedGps += 1;
      if (matchExamples.length < 8) {
        matchExamples.push({ loadId: load.id, via: "gps", openroadAlk: freshAlk, matchedAlk: gps.alkTripId, truckUnit });
      }
    } else noMatch += 1;
  }

  const unitExamples = [];
  for (const id of liveIds.slice(0, 8)) {
    const live = liveTripDetails.find((r) => r.ok && r.alkTripId === id);
    const unit = live?.ok ? live.truckUnit : liveByAlk.get(id)?.unit;
    const loadsOnUnit = loads.filter((l) => {
      const d = getPrimaryDriverIdFromDestinations(l.destinations);
      return d && assignmentByDriver.get(d) === unit;
    });
    unitExamples.push({
      liveAlkTripId: id,
      liveStatus: live?.ok ? live.tripStatus : null,
      tspDriverId: live?.ok ? live.tspDriverId : null,
      tmsTripId: live?.ok ? live.tmsTripId : null,
      truckUnit: unit,
      activeLoadsOnUnit: loadsOnUnit.map((l) => ({
        loadId: l.id,
        loadStatus: l.status,
        openroadPrimaryAlk: primaryAlkByLoad.get(l.id),
        idsMatch: primaryAlkByLoad.get(l.id) === id,
      })),
    });
  }

  const payload = {
    checkedAt,
    methodology: {
      openroad: ["GET /loads (active)", "GET /driver_routes", "GET /assignments", "GET /trucks"],
      trimble: ["GET /trips/search (per tablet)", "GET /trip/{alkTripId}"],
      excluded: ["MongoDB", "synced fields", "cached trip snapshots"],
      tabletListSource: "Docs/Assets-v2.csv — routing only",
      timestampNote: "Trimble GET /trip does not expose plannedAt in our typed response; duration/stop count captured.",
    },
    counts: {
      activeLoads: loads.length,
      driverRouteLegsWithAlk: openroadAlkList.length,
      uniqueOpenroadAlkIdsAllLegs: openroadAlkList.length,
      loadsWithPrimaryAlk: primaryAlkValues.length,
      loadsWithoutPrimaryAlk: loads.length - primaryAlkValues.length,
      liveTrimbleTrips: liveIds.length,
      intersectionLiveWithAnyOpenroadLeg: intersectionWithAnyLeg.length,
      intersectionLiveWithPrimaryOnly: liveIds.filter((id) => primaryAlkValues.includes(id)).length,
      e2eMatchedViaAlk: matchedAlk,
      e2eMatchedViaGps: matchedGps,
      e2eNoMatch: noMatch,
      openroadAlkTrimbleStatusBreakdown: statusBreakdown,
    },
    liveTrimbleAlkTripIds: liveIds,
    liveTripDetails,
    openroadTripDetailsSample: openroadTripDetails.slice(0, 15),
    unitExamples,
    matchExamples,
    rootCauseReproduced:
      intersectionWithAnyLeg.length === 0 &&
      (statusBreakdown.Planned ?? 0) > 0 &&
      liveIds.length > 0,
  };

  const outPath = path.resolve(__dirname, "e2e-zero-match-case-study-output.json");
  writeFileSync(outPath, JSON.stringify(payload, null, 2), "utf8");
  console.log(JSON.stringify({ checkedAt, outPath, ...payload.counts, rootCauseReproduced: payload.rootCauseReproduced }, null, 2));
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});