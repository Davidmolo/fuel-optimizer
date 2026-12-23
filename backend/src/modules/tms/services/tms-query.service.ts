import { HttpError } from "../../../utils/http-error";
import { isValidObjectId } from "mongoose";
import { FleetVehicleModel } from "../../fleet/models/fleet-vehicle.model";
import {
  isUsableFuelFreshness,
  isUsableGpsFreshness,
  toFleetVehicleView,
} from "../../fleet/mappers/fleet-vehicle.mapper";
import {
  deriveDriverAcceptLabel,
  evaluateCopilotSendReadiness,
  resolveDispatcherFleetScope,
  truckUnitInScope,
  type FleetScopeActor,
} from "../../fleet/services/dispatcher-fleet-scope";
import { getSamsaraTelemetryStaleMs } from "../../../integrations/samsara";
import { isTripManagementConfigured, searchTripsByName } from "../../../integrations/trip-management";
import { pickTripByLoadId, toTabletTripCandidate, type TabletTripCandidate } from "./tablet-trip-match";
import { TmsAssignmentModel } from "../models/tms-assignment.model";
import { TmsDriverModel } from "../models/tms-driver.model";
import { TmsLoadModel } from "../models/tms-load.model";
import {
  buildTmsSummary,
  toTmsLoadView,
  type TripContextView,
  type TmsDriverView,
} from "../mappers/trip-context.mapper";
import { isDemoDriver, normalizeVin } from "../utils/tms-normalize";
import { listActiveIssueIgnoresForLoadIds } from "./tms-load-issue-ignore.service";
import { latestFuelingEventForTruck } from "./fueling-event.service";
import { FuelingEventModel, type FuelingEventDocument } from "../models/fueling-event.model";

type ListActiveLoadsOptions = {
  truckUnit?: string;
  actor?: FleetScopeActor | null;
};

const NAME_MATCH_CACHE_MS = 60_000;
const nameMatchCache = new Map<number, { at: number; matched: boolean }>();

export function invalidateCopilotNameMatch(loadId: number) {
  nameMatchCache.delete(loadId);
}

function toFuelingEventView(event: FuelingEventDocument | null) {
  if (!event) {
    return undefined;
  }

  return {
    status: event.status,
    planStationId: event.planStationId,
    stationName: event.stationName,
    gallons: event.gallons,
    amountPaid: event.amountPaid,
    occurredAt: event.occurredAt?.toISOString(),
    mappingError: event.mappingError,
    majorDetour: event.majorDetour,
    detourMiles: event.detourMiles,
  };
}

/** Load ids whose one live CoPilot trip is named with that OpenRoad load id. */
async function loadIdsWithCopilotNameMatch(loadIds: number[]) {
  const matched = new Set<number>();
  if (!isTripManagementConfigured()) {
    return matched;
  }

  const pending: number[] = [];
  for (const loadId of new Set(loadIds)) {
    const cached = nameMatchCache.get(loadId);
    if (cached && Date.now() - cached.at < NAME_MATCH_CACHE_MS) {
      if (cached.matched) {
        matched.add(loadId);
      }
      continue;
    }
    pending.push(loadId);
  }

  for (let index = 0; index < pending.length; index += 6) {
    await Promise.all(
      pending.slice(index, index + 6).map(async (loadId) => {
        try {
          const trips = await searchTripsByName(String(loadId));
          const candidates: TabletTripCandidate[] = [];
          const seen = new Set<string>();
          for (const trip of trips) {
            const candidate = toTabletTripCandidate(trip);
            if (!candidate || seen.has(candidate.alkTripId)) {
              continue;
            }
            seen.add(candidate.alkTripId);
            candidates.push(candidate);
          }
          const isMatch = pickTripByLoadId(candidates, loadId).ok;
          nameMatchCache.set(loadId, { at: Date.now(), matched: isMatch });
          if (isMatch) {
            matched.add(loadId);
          }
        } catch {
          // A failed name search is not a confirmed match.
        }
      }),
    );
  }

  return matched;
}

function buildActiveLoadLookupFilter(identifier: string) {
  const numericId = Number(identifier);

  if (Number.isFinite(numericId)) {
    return { openroadLoadId: numericId, isActive: true };
  }

  if (isValidObjectId(identifier)) {
    return { _id: identifier, isActive: true };
  }

  return null;
}

export async function findActiveLoadByIdentifier(identifier: string) {
  const filter = buildActiveLoadLookupFilter(identifier);
  if (!filter) {
    return null;
  }

  return TmsLoadModel.findOne(filter).lean();
}

export async function listActiveLoads(options: ListActiveLoadsOptions = {}) {
  const filter: Record<string, unknown> = { isActive: true };
  const scope = await resolveDispatcherFleetScope(options.actor);

  if (scope.mode === "none") {
    return {
      summary: buildTmsSummary([]),
      items: [],
      fleetScope: { mode: scope.mode, reason: scope.reason },
    };
  }

  if (scope.mode === "dispatcher") {
    if (scope.unitNumbers.length === 0 && scope.openroadDriverIds.length === 0) {
      return {
        summary: buildTmsSummary([]),
        items: [],
        fleetScope: { mode: scope.mode, dispatcherName: scope.dispatcherName },
      };
    }
    if (options.truckUnit) {
      if (!scope.unitNumbers.includes(options.truckUnit)) {
        return {
          summary: buildTmsSummary([]),
          items: [],
          fleetScope: { mode: scope.mode, dispatcherName: scope.dispatcherName },
        };
      }
      filter.truckUnit = options.truckUnit;
    } else {
      const scopeClauses: Record<string, unknown>[] = [];
      if (scope.unitNumbers.length > 0) {
        scopeClauses.push({ truckUnit: { $in: scope.unitNumbers } });
      }
      if (scope.openroadDriverIds.length > 0) {
        scopeClauses.push({ primaryDriverId: { $in: scope.openroadDriverIds } });
      }
      filter.$or = scopeClauses;
    }
  } else if (options.truckUnit) {
    filter.truckUnit = options.truckUnit;
  }

  const loads = await TmsLoadModel.find(filter).sort({ updatedAt: -1 }).lean();
  const items = loads.map(toTmsLoadView);

  return {
    summary: buildTmsSummary(items),
    items,
    fleetScope:
      scope.mode === "dispatcher"
        ? { mode: scope.mode, dispatcherName: scope.dispatcherName }
        : { mode: "all" as const },
  };
}

export async function getActiveLoad(loadId: string) {
  const load = await findActiveLoadByIdentifier(loadId);

  if (!load) {
    throw new HttpError("Active load not found", 404);
  }

  return toTmsLoadView(load);
}

async function findFleetVehicle(identifier: string) {
  const numericId = Number(identifier);
  const normalizedVin = normalizeVin(identifier);

  return FleetVehicleModel.findOne({
    $or: [
      { unitNumber: identifier },
      { samsaraId: identifier },
      ...(normalizedVin ? [{ vin: normalizedVin }] : []),
      ...(Number.isFinite(numericId) ? [{ openroadTruckId: numericId }] : []),
    ],
  }).lean();
}

async function buildVinConflictUnitsByVin(): Promise<Map<string, string[]>> {
  const vehicles = await FleetVehicleModel.find({ vin: { $exists: true, $ne: "" } })
    .select("vin unitNumber samsaraId")
    .lean();

  const unitsByVin = new Map<string, Set<string>>();
  for (const vehicle of vehicles) {
    const vinKey = normalizeVin(vehicle.vin);
    if (!vinKey) {
      continue;
    }

    const label = vehicle.unitNumber?.trim() || vehicle.samsaraId?.trim();
    if (!label) {
      continue;
    }

    const existing = unitsByVin.get(vinKey) ?? new Set<string>();
    existing.add(label);
    unitsByVin.set(vinKey, existing);
  }

  const conflicts = new Map<string, string[]>();
  for (const [vin, labels] of unitsByVin) {
    if (labels.size > 1) {
      conflicts.set(vin, [...labels].sort());
    }
  }

  return conflicts;
}

async function findFleetVehicleForLoad(load: { openroadTruckId?: number; samsaraVehicleId?: string }) {
  if (!load.openroadTruckId && !load.samsaraVehicleId) {
    return null;
  }

  return FleetVehicleModel.findOne({
    $or: [
      ...(load.openroadTruckId ? [{ openroadTruckId: load.openroadTruckId }] : []),
      ...(load.samsaraVehicleId ? [{ samsaraId: load.samsaraVehicleId }] : []),
    ],
  }).lean();
}

function toDriverView(driver: {
  openroadDriverId: number;
  employeeNr?: string;
  displayName?: string;
  phone?: string;
  team?: string;
  status?: string;
}): TmsDriverView {
  return {
    openroadDriverId: driver.openroadDriverId,
    employeeNr: driver.employeeNr,
    displayName: driver.displayName,
    phone: driver.phone,
    team: driver.team,
    status: driver.status,
  };
}

/** Prefer OpenRoad manager label for filters; fall back to Trimble FirstName. */
function resolveTripDispatcherName(args: {
  openroadManagerName?: string | null;
  trimbleDispatcherName?: string | null;
}) {
  const fromOpenRoad = args.openroadManagerName?.trim();
  if (fromOpenRoad) {
    return fromOpenRoad;
  }
  const fromTrimble = args.trimbleDispatcherName?.trim();
  return fromTrimble || undefined;
}

function buildCopilotSendView(args: {
  fleetVehicle?: {
    trimbleAssetId?: string;
    tripManagementEnabled?: boolean;
    copilotStatus?: string;
    dispatcherName?: string;
  } | null;
  tripStatus?: string;
  tspDriverId?: string | null;
  fuelStopOnTrip: boolean;
}): TripContextView["copilot"] {
  const readiness = evaluateCopilotSendReadiness(args.fleetVehicle ?? null);

  return {
    canSend: readiness.canSend,
    blockedReason: readiness.blockedReason,
    driverAcceptStatus: deriveDriverAcceptLabel(args.tripStatus),
    tripStatus: args.tripStatus,
    tspDriverId: args.tspDriverId ?? readiness.trimbleAssetId ?? null,
    fuelStopOnTrip: args.fuelStopOnTrip,
  };
}

function toTripVehicleView(
  fleetVehicle: NonNullable<Awaited<ReturnType<typeof findFleetVehicleForLoad>>>,
  staleThresholdMs: number,
  openroadManagerName?: string | null,
  vinConflictUnitsByVin?: Map<string, string[]>,
) {
  const fleetView = toFleetVehicleView(fleetVehicle, staleThresholdMs);
  const vinKey = normalizeVin(fleetView.vin);
  const vinConflictUnits =
    fleetVehicle.mappingStatus === "conflict" && vinKey ? vinConflictUnitsByVin?.get(vinKey) : undefined;

  return {
    fleetVehicleId: fleetView.id,
    samsaraId: fleetView.samsaraId,
    unitNumber: fleetView.unitNumber,
    vin: fleetView.vin,
    vinConflictUnits,
    mappingStatus: fleetVehicle.mappingStatus,
    fuelTankCapacityGallons: fleetView.fuelTankCapacityGallons,
    trimbleAssetId: fleetView.trimbleAssetId,
    tripManagementEnabled: fleetView.tripManagementEnabled,
    copilotStatus: fleetView.copilotStatus,
    dispatcherName: resolveTripDispatcherName({
      openroadManagerName,
      trimbleDispatcherName: fleetView.dispatcherName,
    }),
    gps: fleetView.gps,
    fuel: fleetView.fuel,
    engine: fleetVehicle.engine,
  };
}

async function buildTripContextForLoad(loadId: string): Promise<TripContextView> {
  const load = await findActiveLoadByIdentifier(loadId);

  if (!load) {
    throw new HttpError("Active load not found", 404);
  }

  const staleThresholdMs = getSamsaraTelemetryStaleMs();
  const vinConflictUnitsByVin = await buildVinConflictUnitsByVin();
  const loadView = toTmsLoadView(load);

  let driver: TmsDriverView | undefined;
  let openroadManagerName: string | null | undefined;
  if (load.primaryDriverId) {
    const driverDoc = await TmsDriverModel.findOne({ openroadDriverId: load.primaryDriverId }).lean();
    if (driverDoc) {
      driver = toDriverView(driverDoc);
      openroadManagerName = driverDoc.openroadManagerName;
    }
  }

  let vehicle;
  const fleetVehicle = await findFleetVehicleForLoad(load);
  if (fleetVehicle) {
    vehicle = toTripVehicleView(fleetVehicle, staleThresholdMs, openroadManagerName, vinConflictUnitsByVin);
  }

  const hasDriver = Boolean(driver);
  const hasTruckAssignment = Boolean(load.truckUnit);
  const hasFleetVehicle = Boolean(vehicle);
  const hasTelemetry = Boolean(
    isUsableGpsFreshness(vehicle?.gps?.freshness) && isUsableFuelFreshness(vehicle?.fuel?.freshness),
  );
  const hasRoute = Boolean(load.originCity && load.destinationCity);
  const matched = hasDriver && hasTruckAssignment && hasFleetVehicle && hasTelemetry && hasRoute
    ? await loadIdsWithCopilotNameMatch([load.openroadLoadId])
    : new Set<number>();

  const ignoreByLoadId = await listActiveIssueIgnoresForLoadIds([load._id as import("mongoose").Types.ObjectId]);
  const issueIgnore = ignoreByLoadId.get(String(load._id));
  const fuelingEvent = toFuelingEventView(await latestFuelingEventForTruck(load.truckUnit));

  return {
    load: loadView,
    driver,
    vehicle,
    issueIgnore,
    fuelingEvent,
    linkage: {
      hasDriver,
      hasTruckAssignment,
      hasFleetVehicle,
      hasTelemetry,
      isReadyForRecommendation: hasDriver && hasTruckAssignment && hasFleetVehicle && hasTelemetry && hasRoute,
      hasMatchedCopilotTrip: matched.has(load.openroadLoadId),
    },
    copilot: buildCopilotSendView({
      fleetVehicle,
      tripStatus: load.trimbleTrip?.tripStatus,
      tspDriverId: load.trimbleTrip?.tspDriverId,
      fuelStopOnTrip: Boolean(
        load.trimbleTrip?.fuelStop || (load.trimbleTrip?.fuelStops?.length ?? 0) > 0,
      ),
    }),
  };
}

export async function getTripContext(identifier: string): Promise<TripContextView> {
  const loadById = await findActiveLoadByIdentifier(identifier);

  if (loadById) {
    return buildTripContextForLoad(String(loadById._id));
  }

  const fleetVehicle = await findFleetVehicle(identifier);
  if (!fleetVehicle) {
    throw new HttpError("Trip context not found for identifier", 404);
  }

  if (!fleetVehicle.openroadTruckId && !fleetVehicle.samsaraId) {
    throw new HttpError("Fleet vehicle has no linked Open Road or Samsara identifier", 404);
  }

  const activeLoadFilters = [
    ...(fleetVehicle.openroadTruckId ? [{ openroadTruckId: fleetVehicle.openroadTruckId }] : []),
    ...(fleetVehicle.samsaraId ? [{ samsaraVehicleId: fleetVehicle.samsaraId }] : []),
    ...(fleetVehicle.unitNumber ? [{ truckUnit: fleetVehicle.unitNumber }] : []),
  ];
  const load = await TmsLoadModel.findOne({ $or: activeLoadFilters, isActive: true })
    .sort({ updatedAt: -1 })
    .lean();

  if (!load) {
    throw new HttpError(`No active load found for linked truck ${fleetVehicle.unitNumber || identifier}`, 404);
  }

  return buildTripContextForLoad(String(load._id));
}

export async function listTripContexts(actor?: FleetScopeActor | null) {
  const scope = await resolveDispatcherFleetScope(actor);

  if (scope.mode === "none") {
    return {
      summary: {
        ...buildTmsSummary([]),
        readyForRecommendationCount: 0,
        withTelemetryCount: 0,
      },
      items: [] as TripContextView[],
      fleetScope: { mode: scope.mode, reason: scope.reason },
    };
  }

  const loadFilter: Record<string, unknown> = { isActive: true };
  if (scope.mode === "dispatcher") {
    if (scope.unitNumbers.length === 0 && scope.openroadDriverIds.length === 0) {
      return {
        summary: {
          ...buildTmsSummary([]),
          readyForRecommendationCount: 0,
          withTelemetryCount: 0,
        },
        items: [] as TripContextView[],
        fleetScope: { mode: scope.mode, dispatcherName: scope.dispatcherName },
      };
    }
    const scopeClauses: Record<string, unknown>[] = [];
    if (scope.unitNumbers.length > 0) {
      scopeClauses.push({ truckUnit: { $in: scope.unitNumbers } });
    }
    if (scope.openroadDriverIds.length > 0) {
      scopeClauses.push({ primaryDriverId: { $in: scope.openroadDriverIds } });
    }
    loadFilter.$or = scopeClauses;
  }

  const loads = await TmsLoadModel.find(loadFilter).sort({ updatedAt: -1 }).lean();
  const staleThresholdMs = getSamsaraTelemetryStaleMs();
  const vinConflictUnitsByVin = await buildVinConflictUnitsByVin();

  const driverIds = loads.map((load) => load.primaryDriverId).filter((id): id is number => Boolean(id));
  const truckIds = loads.map((load) => load.openroadTruckId).filter((id): id is number => Boolean(id));
  const samsaraVehicleIds = loads
    .map((load) => load.samsaraVehicleId)
    .filter((id): id is string => Boolean(id));

  const fleetVehicleOrFilter = [
    ...(truckIds.length > 0 ? [{ openroadTruckId: { $in: truckIds } }] : []),
    ...(samsaraVehicleIds.length > 0 ? [{ samsaraId: { $in: samsaraVehicleIds } }] : []),
  ];
  const fleetVehicleFilter = fleetVehicleOrFilter.length > 0 ? { $or: fleetVehicleOrFilter } : null;

  const truckUnits = loads.map((load) => load.truckUnit).filter((unit): unit is string => Boolean(unit));
  const [drivers, fleetVehicles, fuelingEvents] = await Promise.all([
    TmsDriverModel.find({ openroadDriverId: { $in: driverIds } }).lean(),
    fleetVehicleFilter ? FleetVehicleModel.find(fleetVehicleFilter).lean() : Promise.resolve([]),
    truckUnits.length > 0
      ? FuelingEventModel.find({ truckUnit: { $in: truckUnits } }).sort({ updatedAt: -1 }).lean()
      : Promise.resolve([]),
  ]);
  const fuelingByTruck = new Map<string, FuelingEventDocument>();
  for (const event of fuelingEvents) {
    if (!fuelingByTruck.has(event.truckUnit)) {
      fuelingByTruck.set(event.truckUnit, event);
    }
  }

  const driversById = new Map(drivers.map((driver) => [driver.openroadDriverId, driver]));
  const vehiclesByOpenRoadId = new Map(
    fleetVehicles
      .filter((vehicle) => vehicle.openroadTruckId)
      .map((vehicle) => [vehicle.openroadTruckId as number, vehicle]),
  );
  const vehiclesBySamsaraId = new Map(
    fleetVehicles
      .filter((vehicle) => vehicle.samsaraId)
      .map((vehicle) => [vehicle.samsaraId as string, vehicle]),
  );

  const eligibleLoads = loads.filter((load) => {
    if (scope.mode === "dispatcher") {
      const unitOk = truckUnitInScope(scope, load.truckUnit);
      const driverOk =
        Boolean(load.primaryDriverId) && scope.openroadDriverIds.includes(load.primaryDriverId!);
      if (!unitOk && !driverOk) {
        return false;
      }
    }
    const driverDoc = load.primaryDriverId ? driversById.get(load.primaryDriverId) : undefined;
    return !driverDoc || (driverDoc.isActive && !isDemoDriver(driverDoc));
  });

  const items: TripContextView[] = eligibleLoads.map((load) => {
    const loadView = toTmsLoadView(load);
    const driverDoc = load.primaryDriverId ? driversById.get(load.primaryDriverId) : undefined;
    const fleetVehicle = load.openroadTruckId
      ? vehiclesByOpenRoadId.get(load.openroadTruckId)
      : load.samsaraVehicleId
        ? vehiclesBySamsaraId.get(load.samsaraVehicleId)
        : undefined;
    const vehicle = fleetVehicle
      ? toTripVehicleView(fleetVehicle, staleThresholdMs, driverDoc?.openroadManagerName, vinConflictUnitsByVin)
      : undefined;

    const hasDriver = Boolean(driverDoc);
    const hasTruckAssignment = Boolean(load.truckUnit);
    const hasFleetVehicle = Boolean(vehicle);
    const hasTelemetry = Boolean(
      isUsableGpsFreshness(vehicle?.gps?.freshness) && isUsableFuelFreshness(vehicle?.fuel?.freshness),
    );

    return {
      load: loadView,
      driver: driverDoc ? toDriverView(driverDoc) : undefined,
      vehicle,
      fuelingEvent: toFuelingEventView(load.truckUnit ? fuelingByTruck.get(load.truckUnit) ?? null : null),
      linkage: {
        hasDriver,
        hasTruckAssignment,
        hasFleetVehicle,
        hasTelemetry,
        isReadyForRecommendation:
          hasDriver &&
          hasTruckAssignment &&
          hasFleetVehicle &&
          hasTelemetry &&
          Boolean(load.originCity && load.destinationCity),
        hasMatchedCopilotTrip: false,
      },
      copilot: buildCopilotSendView({
        fleetVehicle,
        tripStatus: load.trimbleTrip?.tripStatus,
        tspDriverId: load.trimbleTrip?.tspDriverId,
        fuelStopOnTrip: Boolean(
        load.trimbleTrip?.fuelStop || (load.trimbleTrip?.fuelStops?.length ?? 0) > 0,
      ),
      }),
    };
  });

  const matched = await loadIdsWithCopilotNameMatch(
    items.filter((item) => item.linkage.isReadyForRecommendation).map((item) => item.load.openroadLoadId),
  );
  for (const item of items) {
    item.linkage.hasMatchedCopilotTrip = matched.has(item.load.openroadLoadId);
  }

  const ignoreByLoadId = await listActiveIssueIgnoresForLoadIds(
    eligibleLoads.map((load) => load._id as import("mongoose").Types.ObjectId),
  );
  for (const item of items) {
    const ignore = ignoreByLoadId.get(item.load.id);
    if (ignore) {
      item.issueIgnore = ignore;
    }
  }

  return {
    summary: {
      ...buildTmsSummary(items.map((item) => item.load)),
      readyForRecommendationCount: items.filter((item) => item.linkage.isReadyForRecommendation).length,
      withTelemetryCount: items.filter((item) => item.linkage.hasTelemetry).length,
    },
    items,
    fleetScope:
      scope.mode === "dispatcher"
        ? { mode: scope.mode, dispatcherName: scope.dispatcherName }
        : { mode: "all" as const },
  };
}

export async function listAssignments() {
  const assignments = await TmsAssignmentModel.find({ isCurrent: true, assignmentType: "Truck" })
    .sort({ truckUnit: 1 })
    .lean();

  return {
    totalAssignments: assignments.length,
    items: assignments.map((assignment) => ({
      openroadAssignmentId: assignment.openroadAssignmentId,
      openroadDriverId: assignment.openroadDriverId,
      driverName: assignment.driverName,
      driverNr: assignment.driverNr,
      truckUnit: assignment.truckUnit,
      openroadTruckId: assignment.openroadTruckId,
      driverTeam: assignment.driverTeam,
      startDate: assignment.startDate?.toISOString(),
      syncedAt: assignment.syncedAt?.toISOString(),
    })),
  };
}
