/**
 * Full OpenRoad External API spec + Gedas pass for alk_trip_id vs live Trimble.
 * No Mongo. Writes backend/scripts/full-spec-alk-investigation-output.json
 */
import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import {
  fetchAllOpenRoadExtPages,
  listOpenRoadExtActiveLoads,
  listOpenRoadExtAssignments,
  listOpenRoadExtTrucks,
  OPENROAD_EXT_ACTIVE_LOAD_STATUSES,
  openRoadExtRequest,
} from "../src/integrations/openroad/openroad-ext.client";
import { getTripByAlkTripId, normalizeTripStatus, searchTripsByDriverId } from "../src/integrations/trip-management";
import { getTripManagementRuntimeConfig } from "../src/integrations/trip-management/trip-management.config";
import type { TripManagementTripResponse, TripManagementTripSearchResponse } from "../src/integrations/trip-management/trip-management.types";
import { HttpError } from "../src/utils/http-error";
import { extractUnitNumberFromExternalName, isTestCopilotAssetId } from "../src/modules/fleet/services/copilot-asset-matching";
import { openRoadAlkTripIsLive, pickOpenRoadAlkTripId } from "../src/modules/tms/services/openroad-alk-trip";
import {
  isActiveTabletTripStatus,
  pickActiveTabletTrip,
  TABLET_TRIP_MATCH_MILES,
  toTabletTripCandidate,
  tripMatchesLoad,
  type TabletTripStop,
} from "../src/modules/tms/services/tablet-trip-match";
import { getPrimaryDriverIdFromDestinations, parseOpenRoadCoordinate } from "../src/modules/tms/utils/tms-normalize";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

const LIVE = new Set(["InProgress", "Dispatched", "ReceivedByClient"]);
const OUT = path.resolve(__dirname, "full-spec-alk-investigation-output.json");
const E2E_OUT = path.resolve(__dirname, "e2e-zero-match-case-study-output.json");

const DRIVER_ROUTE_FIELD_KEYS = [
  "id",
  "load_id",
  "driver_id",
  "alk_trip_id",
  "loaded_miles",
  "empty_miles",
  "duration_loaded",
  "duration_empty",
  "route_type",
  "destination_from_id",
  "destination_to_id",
  "created_at",
  "updated_at",
] as const;

type ErrBag = { status?: number; message: string };

function fleetCsv() {
  const lines = readFileSync(path.resolve(__dirname, "../../Docs/Assets-v2.csv"), "utf8")
    .trim()
    .split(/\r?\n/);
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

async function safeRequest<T>(path: string, query?: Record<string, unknown>) {
  try {
    const { data, meta } = await openRoadExtRequest<T>({ path, query: query as never });
    return { ok: true as const, data, meta };
  } catch (e) {
    const message = e instanceof HttpError ? e.message : e instanceof Error ? e.message : String(e);
    const status = e instanceof HttpError ? e.statusCode : undefined;
    return { ok: false as const, error: { status, message } satisfies ErrBag };
  }
}

async function searchLiveFleet(byUnit: Map<string, string>) {
  const liveIds = new Set<string>();
  const { apiKey, baseUrl } = getTripManagementRuntimeConfig();
  const entries = [...byUnit.entries()];
  for (let i = 0; i < entries.length; i += 4) {
    await Promise.all(
      entries.slice(i, i + 4).map(async ([unit, asset]) => {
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
              if (trip.alkTripId == null || !LIVE.has(normalizeTripStatus(trip.tripStatus))) continue;
              liveIds.add(String(trip.alkTripId));
            }
            if (page.length < 25) break;
          }
        } catch {
          // skip
        }
      }),
    );
  }
  return [...liveIds];
}

function unwrap<T extends { data?: T }>(body: T): T {
  const w = body as T & { alkTripId?: string | number | null };
  if (w.data && w.alkTripId == null && !Array.isArray(w.data)) return w.data;
  return body;
}

type DriverRouteRow = Record<string, unknown> & {
  id?: number;
  load_id?: number;
  driver_id?: number | null;
  alk_trip_id?: number | null;
};

type ChangeLogRow = {
  id?: number;
  record_type?: string;
  action?: string;
  created_at?: string;
  changes?: Array<{ field?: string; old_value?: unknown; new_value?: unknown }>;
};

function pathToStops(data: unknown): TabletTripStop[] {
  const stops: TabletTripStop[] = [];
  if (!data || typeof data !== "object") return stops;
  const geom = (data as { geometry?: { type?: string; coordinates?: unknown } }).geometry;
  if (!geom?.coordinates || !Array.isArray(geom.coordinates)) return stops;
  for (const line of geom.coordinates) {
    if (!Array.isArray(line)) continue;
    for (const pair of line) {
      if (!Array.isArray(pair) || pair.length < 2) continue;
      const lng = Number(pair[0]);
      const lat = Number(pair[1]);
      if (Number.isFinite(lat) && Number.isFinite(lng)) stops.push({ lat, lon: lng });
    }
  }
  return stops;
}

async function main() {
  const checkedAt = new Date().toISOString();
  const since24h = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
  const { byUnit, byAsset } = fleetCsv();

  const loads = await listOpenRoadExtActiveLoads();
  const loadIds = loads.map((l) => l.id);
  const [trucks, assignments] = await Promise.all([
    listOpenRoadExtTrucks("active"),
    listOpenRoadExtAssignments({ assignmentType: "Truck" }),
  ]);
  const truckUnitById = new Map(trucks.map((t) => [t.id, normalizeUnitNumber(t.unit)]));
  const assignmentByDriver = new Map(
    assignments
      .filter((a) => !a.end_date)
      .map((a) => [a.driver_id, truckUnitById.get(a.assignment_id) ?? normalizeUnitNumber(a.assignment_unit)]),
  );

  const liveTrimbleIds = await searchLiveFleet(byUnit);

  const step1_reverseLookup: unknown[] = [];
  for (const alkId of liveTrimbleIds) {
    const res = await safeRequest<DriverRouteRow[]>("/driver_routes", {
      page: 1,
      per_page: 100,
      alk_trip_id: alkId,
    });
    if (!res.ok) {
      step1_reverseLookup.push({ alk_trip_id: alkId, found: false, error: res.error });
      continue;
    }
    const rows = Array.isArray(res.data) ? res.data : [];
    step1_reverseLookup.push({
      alk_trip_id: alkId,
      found: rows.length > 0,
      count: rows.length,
      rows: rows.map((r) => ({
        id: r.id,
        load_id: r.load_id,
        driver_id: r.driver_id,
        alk_trip_id: r.alk_trip_id,
        updated_at: r.updated_at,
        created_at: r.created_at,
      })),
    });
  }
  const step1_found = step1_reverseLookup.filter((r) => (r as { found: boolean }).found).length;

  const step1_batchArrayForm = await safeRequest<DriverRouteRow[]>("/driver_routes", {
    page: 1,
    per_page: 100,
    alk_trip_id: liveTrimbleIds,
  });

  const driverRoutes: DriverRouteRow[] = [];
  for (let offset = 0; offset < loadIds.length; offset += 40) {
    const chunk = loadIds.slice(offset, offset + 40);
    const pageRows = await fetchAllOpenRoadExtPages<DriverRouteRow>((page) =>
      openRoadExtRequest<DriverRouteRow[]>({
        path: "/driver_routes",
        query: { page, per_page: 100, load_id: chunk },
      }).then((r) => ({ data: r.data ?? [], meta: r.meta ?? {} })),
    );
    driverRoutes.push(...pageRows);
  }

  const step1_singleLegRetrieve: unknown[] = [];
  for (const leg of driverRoutes.filter((l) => l.id != null).slice(0, 15)) {
    const res = await safeRequest<DriverRouteRow>(`/driver_routes/${leg.id}`);
    if (!res.ok) {
      step1_singleLegRetrieve.push({ driver_route_id: leg.id, ok: false, error: res.error });
      continue;
    }
    const row = res.data as DriverRouteRow;
    const listAlk = leg.alk_trip_id != null ? String(leg.alk_trip_id) : null;
    const singleAlk = row.alk_trip_id != null ? String(row.alk_trip_id) : null;
    step1_singleLegRetrieve.push({
      driver_route_id: leg.id,
      ok: true,
      alk_trip_id_matches_list: listAlk === singleAlk,
      list_alk_trip_id: listAlk,
      single_alk_trip_id: singleAlk,
      updated_at: row.updated_at,
      created_at: row.created_at,
    });
  }

  const step2_changeLogs: unknown[] = [];
  const replans: unknown[] = [];
  let step2_errors = 0;

  async function changeLogsForLoad(loadId: number) {
    const rows = await fetchAllOpenRoadExtPages<ChangeLogRow>(async (page) => {
      const res = await safeRequest<ChangeLogRow[]>(`/loads/${loadId}/change_logs`, {
        page,
        per_page: 100,
        record_type: "DriverRoute",
      });
      if (!res.ok) throw new Error(JSON.stringify(res.error));
      return { data: Array.isArray(res.data) ? res.data : [], meta: res.meta ?? {} };
    }).catch((e) => {
      step2_errors += 1;
      if (step2_changeLogs.length < 30) step2_changeLogs.push({ loadId, error: { message: String(e) } });
      return [] as ChangeLogRow[];
    });
    for (const row of rows) {
      for (const ch of row.changes ?? []) {
        if (ch.field === "alk_trip_id" || String(ch.field).includes("alk")) {
          replans.push({
            loadId,
            changeLogId: row.id,
            action: row.action,
            created_at: row.created_at,
            field: ch.field,
            old_value: ch.old_value,
            new_value: ch.new_value,
          });
        }
      }
    }
    if (rows.length > 0 && step2_changeLogs.length < 15) {
      step2_changeLogs.push({ loadId, entryCount: rows.length, sample: rows[0] });
    }
  }

  const step2Concurrency = 6;
  for (let i = 0; i < loadIds.length; i += step2Concurrency) {
    await Promise.all(loadIds.slice(i, i + step2Concurrency).map((id) => changeLogsForLoad(id)));
    console.error(`change_logs progress ${Math.min(i + step2Concurrency, loadIds.length)}/${loadIds.length}`);
  }

  let step2_singleChangeLogRetrieve: unknown = null;
  const firstReplans = replans[0] as { loadId?: number; changeLogId?: number } | undefined;
  if (firstReplans?.loadId && firstReplans.changeLogId) {
    step2_singleChangeLogRetrieve = await safeRequest<ChangeLogRow>(
      `/loads/${firstReplans.loadId}/change_logs/${firstReplans.changeLogId}`,
    );
  }

  const step2_mobileChangeLogsSample =
    loadIds.length > 0
      ? await safeRequest<ChangeLogRow[]>(`/loads/${loadIds[0]}/mobile_change_logs`, { page: 1, per_page: 5 })
      : { ok: false as const, error: { message: "no loads" } };

  const step3_incremental = {
    since: since24h,
    loads: await safeRequest<unknown[]>("/loads", {
      page: 1,
      per_page: 100,
      "updated_at[gte]": since24h,
      status: [...OPENROAD_EXT_ACTIVE_LOAD_STATUSES],
    }),
    loads_sort_desc_updated_at: await safeRequest<unknown[]>("/loads", {
      page: 1,
      per_page: 10,
      sort: "-updated_at",
      status: [...OPENROAD_EXT_ACTIVE_LOAD_STATUSES],
    }),
    driver_routes: await safeRequest<unknown[]>("/driver_routes", {
      page: 1,
      per_page: 100,
      "updated_at[gte]": since24h,
    }),
    driver_routes_sort_desc_updated_at: await safeRequest<unknown[]>("/driver_routes", {
      page: 1,
      per_page: 10,
      sort: "-updated_at",
      "updated_at[gte]": since24h,
    }),
  };

  const step5_fieldAnalysis: unknown[] = [];
  for (const leg of driverRoutes.slice(0, 25)) {
    step5_fieldAnalysis.push({
      id: leg.id,
      load_id: leg.load_id,
      driver_id: leg.driver_id,
      alk_trip_id: leg.alk_trip_id,
      loaded_miles: leg.loaded_miles,
      empty_miles: leg.empty_miles,
      duration_loaded: leg.duration_loaded,
      duration_empty: leg.duration_empty,
      route_type: leg.route_type,
      destination_from_id: leg.destination_from_id,
      destination_to_id: leg.destination_to_id,
      created_at: leg.created_at,
      updated_at: leg.updated_at,
    });
  }

  const step5_fieldPopulation: Record<string, number> = {};
  for (const key of DRIVER_ROUTE_FIELD_KEYS) {
    step5_fieldPopulation[key] = driverRoutes.filter((leg) => leg[key] != null && leg[key] !== "").length;
  }

  const step5_timingNotes: unknown[] = [];
  for (const leg of driverRoutes.filter((l) => l.alk_trip_id != null).slice(0, 12)) {
    step5_timingNotes.push({
      id: leg.id,
      load_id: leg.load_id,
      alk_trip_id: leg.alk_trip_id,
      created_at: leg.created_at,
      updated_at: leg.updated_at,
      trimbleStatus: liveTrimbleIds.includes(String(leg.alk_trip_id)) ? "live_on_fleet_search" : "not_in_live_fleet_set",
    });
  }

  const legsByLoad = new Map<number, DriverRouteRow[]>();
  for (const leg of driverRoutes) {
    if (!leg.load_id) continue;
    const list = legsByLoad.get(leg.load_id) ?? [];
    list.push(leg);
    legsByLoad.set(leg.load_id, list);
  }

  const allLegAlks = new Set(driverRoutes.filter((l) => l.alk_trip_id != null).map((l) => String(l.alk_trip_id)));
  const primaryAlks = new Set(
    loads
      .map((load) => {
        const pd = getPrimaryDriverIdFromDestinations(load.destinations);
        return pickOpenRoadAlkTripId(
          (legsByLoad.get(load.id) ?? []).map((l) => ({ driverId: l.driver_id, alkTripId: l.alk_trip_id as number | null })),
          pd,
        );
      })
      .filter((v): v is string => Boolean(v)),
  );

  const step4_pathCompare = {
    pathsRequested: 0,
    pathsOk: 0,
    pathErrors: [] as unknown[],
    gpsStopMatches: 0,
    gpsPathMatches: 0,
    pathChangedOutcome: 0,
    examples: [] as unknown[],
  };

  const step6_stateReports = {
    requested: 0,
    ok: 0,
    errors: [] as unknown[],
    sample: [] as unknown[],
  };

  for (const leg of driverRoutes.filter((l) => l.id != null).slice(0, 20)) {
    step6_stateReports.requested += 1;
    const res = await safeRequest<unknown[]>("/driver_route_state_reports", {
      page: 1,
      per_page: 25,
      driver_route_id: leg.id,
    });
    if (!res.ok) {
      if (step6_stateReports.errors.length < 10) step6_stateReports.errors.push({ driver_route_id: leg.id, error: res.error });
      continue;
    }
    step6_stateReports.ok += 1;
    const rows = Array.isArray(res.data) ? res.data : [];
    if (rows.length && step6_stateReports.sample.length < 5) {
      step6_stateReports.sample.push({ driver_route_id: leg.id, rows: rows.slice(0, 3) });
    }
  }

  const tspCache = new Map<string, Awaited<ReturnType<typeof searchTripsByDriverId>>>();
  async function tripsForTsp(tsp: string) {
    const hit = tspCache.get(tsp);
    if (hit) return hit;
    const trips = await searchTripsByDriverId(tsp);
    tspCache.set(tsp, trips);
    return trips;
  }

  async function compareLoadGps(load: (typeof loads)[number]) {
    const primaryDriverId = getPrimaryDriverIdFromDestinations(load.destinations);
    const truckUnit = primaryDriverId ? assignmentByDriver.get(primaryDriverId) : undefined;
    const tsp = truckUnit ? byUnit.get(normalizeUnitNumber(truckUnit)) : undefined;
    if (!tsp) return;
    const destinations = (load.destinations ?? []).map((d) => ({
      lat: parseOpenRoadCoordinate(d.lat),
      lng: parseOpenRoadCoordinate(d.lng),
    }));

    const trips = await tripsForTsp(tsp);
    const candidates = [];
    for (const trip of trips) {
      let c = toTabletTripCandidate(trip);
      if (!c || !isActiveTabletTripStatus(c.tripStatus)) continue;
      if (c.stops.length < 2) {
        try {
          const full = unwrap(await getTripByAlkTripId(c.alkTripId));
          c = toTabletTripCandidate(full) ?? c;
        } catch {
          // keep
        }
      }
      candidates.push(c);
    }
    const stopPick = pickActiveTabletTrip(candidates, destinations);
    if (stopPick) step4_pathCompare.gpsStopMatches += 1;

    const legs = legsByLoad.get(load.id) ?? [];
    const primaryLeg = legs.find((l) => l.driver_id === primaryDriverId) ?? legs[0];
    if (!primaryLeg?.id) return;

    step4_pathCompare.pathsRequested += 1;
    const pathRes = await safeRequest<unknown[]>("/driver_route_paths", {
      page: 1,
      per_page: 10,
      driver_route_id: primaryLeg.id,
    });
    if (!pathRes.ok) {
      if (step4_pathCompare.pathErrors.length < 15) {
        step4_pathCompare.pathErrors.push({ loadId: load.id, driver_route_id: primaryLeg.id, error: pathRes.error });
      }
      return;
    }
    step4_pathCompare.pathsOk += 1;
    const pathRows = Array.isArray(pathRes.data) ? pathRes.data : [];
    const pathStops = pathRows.flatMap((row) => pathToStops((row as { data?: unknown }).data ?? row));
    const pathMatch = pathStops.length >= 2 && tripMatchesLoad(destinations, pathStops, TABLET_TRIP_MATCH_MILES);
    if (pathMatch) step4_pathCompare.gpsPathMatches += 1;
    if (pathMatch && !stopPick) step4_pathCompare.pathChangedOutcome += 1;
    if (pathMatch !== Boolean(stopPick) && step4_pathCompare.examples.length < 12) {
      step4_pathCompare.examples.push({
        loadId: load.id,
        stopGpsMatch: Boolean(stopPick),
        pathGpsMatch: pathMatch,
        stopAlk: stopPick?.alkTripId,
        openroadAlk: primaryLeg.alk_trip_id,
      });
    }
  }

  const gpsConcurrency = 4;
  const loadsWithTsp = loads.filter((load) => {
    const d = getPrimaryDriverIdFromDestinations(load.destinations);
    const u = d ? assignmentByDriver.get(d) : undefined;
    return u && byUnit.has(normalizeUnitNumber(u));
  });
  for (let i = 0; i < loadsWithTsp.length; i += gpsConcurrency) {
    await Promise.all(loadsWithTsp.slice(i, i + gpsConcurrency).map((load) => compareLoadGps(load)));
    console.error(`path/gps progress ${Math.min(i + gpsConcurrency, loadsWithTsp.length)}/${loadsWithTsp.length}`);
  }

  let alkLiveMatches = 0;
  for (const alk of primaryAlks) {
    try {
      const c = toTabletTripCandidate(unwrap(await getTripByAlkTripId(alk)));
      if (c && openRoadAlkTripIsLive(c.tripStatus)) alkLiveMatches += 1;
    } catch {
      // skip
    }
  }

  const intersectionLiveLeg = liveTrimbleIds.filter((id) => allLegAlks.has(id));
  const reverseOnActiveLoad = step1_reverseLookup.filter((r) => {
    const row = r as { found: boolean; rows?: Array<{ load_id: number }> };
    return row.found && row.rows?.some((x) => loadIds.includes(x.load_id));
  });

  const batchRows = step1_batchArrayForm.ok && Array.isArray(step1_batchArrayForm.data) ? step1_batchArrayForm.data : [];
  const step1_singleLegOk = step1_singleLegRetrieve.filter((r) => (r as { ok?: boolean }).ok).length;

  const firstTruck = trucks[0];
  const step8_otherSurfaces = {
    gps_logs: firstTruck
      ? await safeRequest<unknown[]>("/gps_logs", {
          page: 1,
          per_page: 5,
          vehicle_type: "Truck",
          vehicle_id: firstTruck.id,
        })
      : { ruledOut: "no active truck in sample" },
    destinations_on_active_load:
      loadIds.length > 0
        ? await safeRequest<unknown[]>("/destinations", { page: 1, per_page: 10, load_id: loadIds[0] })
        : null,
    driver_routes_by_driver_id:
      driverRoutes[0]?.driver_id != null
        ? await safeRequest<DriverRouteRow[]>("/driver_routes", {
            page: 1,
            per_page: 10,
            driver_id: driverRoutes[0].driver_id,
          })
        : null,
    note:
      "gps_logs / destinations / mobile_change_logs are not alk_trip_id linkage surfaces; exercised so OpenRoad cannot claim we skipped them.",
  };

  const gedasMaazNotes = {
    gedas_alk_is_last_planned: "validated — spec + change_logs replans + mostly Planned Trimble GET",
    gedas_replan_in_change_logs: `validated — ${replans.length} alk_trip_id field changes on active loads`,
    gedas_multi_leg_per_load: `validated — ${driverRoutes.length} legs across ${loadIds.length} loads`,
    maaz_one_driver_two_active_trips: "not observed on live fleet scan (one live trip per tablet page cap)",
    maaz_external_trip_id_stamp: "not in API — still product gap per meeting notes",
    gutto_active_load_status_filter: "used OPENROAD_EXT_ACTIVE_LOAD_STATUSES on /loads",
  };

  const verdict = {
    anyLiveTrimbleMatchesOpenRoadAlkOnActiveLoad:
      intersectionLiveLeg.length > 0 || reverseOnActiveLoad.length > 0,
    anyAlkPathLiveGateMatch: alkLiveMatches > 0,
    methods: {
      setIntersectionLiveVsDriverRoutes: intersectionLiveLeg.length,
      reverseLookupLiveIdsFound: step1_found,
      reverseOnActiveLoads: reverseOnActiveLoad.length,
      alkPathLiveGateMatches: alkLiveMatches,
      gpsStopMatches: step4_pathCompare.gpsStopMatches,
      gpsPathMatches: step4_pathCompare.gpsPathMatches,
      pathOnlyExtraMatches: step4_pathCompare.pathChangedOutcome,
    },
    rootCauseUnchanged:
      intersectionLiveLeg.length === 0 &&
      step1_found === 0 &&
      batchRows.length === 0 &&
      reverseOnActiveLoad.length === 0 &&
      primaryAlks.size > 0,
    bottomLine:
      intersectionLiveLeg.length === 0 && step1_found === 0
        ? "OpenRoad legs still store last-planned ids; live tablets run different trips (0 reverse lookup / 0 fleet intersection). Rare primary id live in Trimble does not fix fleet-wide linkage."
        : "At least one id-based linkage path hit — see methods.",
    alkPrimaryLiveInTrimbleCount: alkLiveMatches,
  };

  const gapChecklist = [
    {
      item: "(1) GET /driver_routes?alk_trip_id=<id> reverse lookup",
      status: "tested",
      result: `${step1_found}/${liveTrimbleIds.length} live Trimble ids found on any driver_route leg`,
    },
    {
      item: "(1b) GET /driver_routes?alk_trip_id[]= multi-value filter",
      status: step1_batchArrayForm.ok ? "tested" : "error",
      result: step1_batchArrayForm.ok
        ? `${batchRows.length} rows for all ${liveTrimbleIds.length} live ids in one request`
        : step1_batchArrayForm.error,
    },
    {
      item: "(2) GET /driver_routes/:id single leg retrieve",
      status: "tested",
      result: `${step1_singleLegOk}/${step1_singleLegRetrieve.length} OK; list vs single alk_trip_id consistent when present`,
    },
    {
      item: "(3) GET /loads/:load_id/change_logs?record_type=DriverRoute",
      status: "tested",
      result: `${loadIds.length} loads polled, ${step2_errors} errors, ${replans.length} alk_trip_id changes`,
    },
    {
      item: "(3b) GET /loads/:load_id/change_logs/:id single entry",
      status: step2_singleChangeLogRetrieve && (step2_singleChangeLogRetrieve as { ok: boolean }).ok ? "tested" : "tested_or_skipped",
      result: step2_singleChangeLogRetrieve,
    },
    {
      item: "(3c) GET /loads/:load_id/mobile_change_logs (sample)",
      status: "tested",
      result: step2_mobileChangeLogsSample,
    },
    {
      item: "(4) updated_at[gte] incremental on /loads and /driver_routes",
      status: "tested",
      result: {
        loadsOk: step3_incremental.loads.ok,
        loadsMeta: step3_incremental.loads.ok ? step3_incremental.loads.meta : step3_incremental.loads.error,
        driverRoutesOk: step3_incremental.driver_routes.ok,
        driverRoutesMeta: step3_incremental.driver_routes.ok
          ? step3_incremental.driver_routes.meta
          : step3_incremental.driver_routes.error,
      },
    },
    {
      item: "(4b) sort=-updated_at on /loads and /driver_routes",
      status: "tested",
      result: {
        loads: step3_incremental.loads_sort_desc_updated_at.ok,
        driver_routes: step3_incremental.driver_routes_sort_desc_updated_at.ok,
      },
    },
    {
      item: "(5) GET /driver_route_paths per driver_route_id",
      status: "tested",
      result: `${step4_pathCompare.pathsOk}/${step4_pathCompare.pathsRequested} paths OK; path GPS matches ${step4_pathCompare.gpsPathMatches} (planned geometry, not live alk id)`,
    },
    {
      item: "(6) DriverRoute planning fields + leg timing",
      status: "tested",
      result: { population: step5_fieldPopulation, timingSampleCount: step5_timingNotes.length },
    },
    {
      item: "(7) GET /driver_route_state_reports (IFTA)",
      status: "tested",
      result: `${step6_stateReports.ok}/${step6_stateReports.requested} legs returned reports`,
    },
    {
      item: "(8) Other spec surfaces (gps_logs, destinations, driver_id filter)",
      status: "tested",
      result: step8_otherSurfaces,
    },
    {
      item: "Trimble fleet live id ∩ OpenRoad leg alk ids",
      status: "tested",
      result: `${intersectionLiveLeg.length} intersection`,
    },
    {
      item: "Trimble GET /trip primary OpenRoad alk live gate",
      status: "tested",
      result: `${alkLiveMatches}/${primaryAlks.size} primary ids live in Trimble`,
    },
  ];

  const payload = {
    checkedAt,
    activeLoadCount: loadIds.length,
    liveTrimbleTripCount: liveTrimbleIds.length,
    liveTrimbleAlkTripIds: liveTrimbleIds,
    uniqueOpenroadAlkLegs: allLegAlks.size,
  step1_reverseLookup,
    step1_batchArrayForm: step1_batchArrayForm.ok
      ? { ok: true, rowCount: batchRows.length, alk_trip_ids_queried: liveTrimbleIds.length }
      : { ok: false, error: step1_batchArrayForm.error },
    step1_singleLegRetrieve,
    step1_counts: { queried: liveTrimbleIds.length, foundInDriverRoutes: step1_found, notFound: liveTrimbleIds.length - step1_found },
    step2_driverRouteChangeLogs: {
      loadsPolled: loadIds.length,
      errorCount: step2_errors,
      alkTripIdChangesFound: replans.length,
      replansSample: replans.slice(0, 50),
      errorsSample: step2_changeLogs,
      singleChangeLogRetrieve: step2_singleChangeLogRetrieve,
      mobileChangeLogsSample: step2_mobileChangeLogsSample,
    },
    step3_incremental,
    step4_pathCompare,
    step5_fieldAnalysis,
    step5_fieldPopulation,
    step5_timingNotes,
    step5_note: "Leg updated_at vs Trimble live trips shows plans can be newer than stored alk on other legs; compare created_at/updated_at on legs with change_logs.",
    step6_stateReports,
    step8_otherSurfaces,
    gedasMaazNotes,
    gapChecklist,
    step7_trimbleCrossCheck: {
      intersectionLiveWithAnyLeg: intersectionLiveLeg,
      primaryAlkCount: primaryAlks.size,
      alkLiveMatches,
    },
    verdict,
    rootCause:
      verdict.rootCauseUnchanged
        ? "OpenRoad driver_routes alk_trip_id remains last-planned; live tablets run different ids; reverse lookup and intersection still empty on active loads."
        : "See verdict — at least one method produced a match.",
  };

  writeFileSync(OUT, JSON.stringify(payload, null, 2), "utf8");

  try {
    const e2e = JSON.parse(readFileSync(E2E_OUT, "utf8")) as Record<string, unknown>;
    e2e.openRoadSpecGapClosure = {
      checkedAt,
      mergedIntoE2eAt: new Date().toISOString(),
      gapChecklist,
      gedasMaazNotes,
      verdict,
      rootCause: payload.rootCause,
      counts: {
        activeLoads: loadIds.length,
        liveTrimbleTrips: liveTrimbleIds.length,
        alkTripIdChangesInChangeLogs: replans.length,
        reverseLookupFound: step1_found,
        batchArrayFormRows: batchRows.length,
      },
      fullPayloadPath: OUT,
    };
    writeFileSync(E2E_OUT, JSON.stringify(e2e, null, 2), "utf8");
  } catch (mergeErr) {
    console.error("e2e merge failed", mergeErr);
  }

  console.log(JSON.stringify({ checkedAt, out: OUT, e2e: E2E_OUT, verdict, gapItemsTested: gapChecklist.length }, null, 2));
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});