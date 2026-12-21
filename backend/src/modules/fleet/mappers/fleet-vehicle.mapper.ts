import type {
  FleetEngineStateTelemetry,
  FleetFuelTelemetry,
  FleetGpsTelemetry,
  FleetMappingStatus,
} from "../models/fleet-vehicle.model";
import { getSamsaraFuelHoldMs, getSamsaraGpsHoldMs } from "../../../integrations/samsara";
import { LOW_FUEL_PERCENT_THRESHOLD } from "../constants";

export type TelemetryFreshness = "live" | "held" | "stale" | "missing";

export function isUsableFuelFreshness(freshness: TelemetryFreshness | undefined) {
  return freshness === "live" || freshness === "held";
}

export function isUsableGpsFreshness(freshness: TelemetryFreshness | undefined) {
  return freshness === "live" || freshness === "held";
}

export type FleetVehicleView = {
  id: string;
  samsaraId?: string;
  openroadTruckId?: number;
  unitNumber: string;
  vin?: string;
  make?: string;
  model?: string;
  year?: string;
  licensePlate?: string;
  fuelTankCapacityGallons?: number;
  openroadStatus?: string;
  mappingStatus: FleetMappingStatus;
  isActive: boolean;
  trimbleAssetId?: string;
  tripManagementEnabled?: boolean;
  copilotStatus?: string;
  dispatcherName?: string;
  gps?: FleetGpsTelemetry & { freshness: TelemetryFreshness; staleDetail?: string };
  fuel?: FleetFuelTelemetry & { freshness: TelemetryFreshness; isLow: boolean; staleDetail?: string };
  registrySyncedAt?: string;
  telemetrySyncedAt?: string;
  updatedAt: string;
};

export function getGpsFreshness(
  gps: FleetGpsTelemetry | undefined,
  engine: FleetEngineStateTelemetry | undefined,
  staleThresholdMs: number,
  gpsHoldMs: number,
  nowMs = Date.now(),
): TelemetryFreshness {
  if (!gps) {
    return "missing";
  }

  const ageMs = nowMs - gps.recordedAt.getTime();
  if (ageMs <= staleThresholdMs) {
    return "live";
  }

  if (engine?.state === "Off" && ageMs <= gpsHoldMs) {
    return "held";
  }

  return "stale";
}

function formatTelemetryAge(ageMs: number) {
  const minutes = Math.max(1, Math.round(ageMs / 60_000));
  if (minutes < 60) {
    return `${minutes} min`;
  }

  const hours = Math.floor(minutes / 60);
  const remainder = minutes % 60;
  return remainder > 0 ? `${hours}h ${remainder}m` : `${hours}h`;
}

export function describeGpsStaleDetail(
  gps: FleetGpsTelemetry,
  engine: FleetEngineStateTelemetry | undefined,
  staleThresholdMs: number,
  gpsHoldMs: number,
  nowMs = Date.now(),
) {
  const ageMs = nowMs - gps.recordedAt.getTime();
  const ageLabel = formatTelemetryAge(ageMs);
  const staleMinutes = Math.round(staleThresholdMs / 60_000);
  const holdHours = Math.round(gpsHoldMs / 3_600_000);

  if (engine?.state === "On" || engine?.state === "Idle") {
    return `Last position ${ageLabel} ago with engine ${engine.state}. Samsara should update within ${staleMinutes} min while the truck is running.`;
  }

  if (engine?.state === "Off") {
    return `Last position ${ageLabel} ago with engine Off. GPS is held up to ${holdHours}h after the last fix, then treated as stale.`;
  }

  return `Last position ${ageLabel} ago. Engine state is unknown, so GPS is stale after ${staleMinutes} min without a new fix.`;
}

export function describeFuelStaleDetail(
  fuel: FleetFuelTelemetry,
  engine: FleetEngineStateTelemetry | undefined,
  staleThresholdMs: number,
  fuelHoldMs: number,
  nowMs = Date.now(),
) {
  const ageMs = nowMs - fuel.recordedAt.getTime();
  const ageLabel = formatTelemetryAge(ageMs);
  const staleMinutes = Math.round(staleThresholdMs / 60_000);
  const holdHours = Math.round(fuelHoldMs / 3_600_000);

  if (engine?.state === "On" || engine?.state === "Idle") {
    return `Last fuel reading ${fuel.percent}% from ${ageLabel} ago with engine ${engine.state}. Expect updates within ${staleMinutes} min while running.`;
  }

  if (engine?.state === "Off") {
    return `Last fuel reading ${fuel.percent}% from ${ageLabel} ago with engine Off. Fuel is held up to ${holdHours}h, then treated as stale.`;
  }

  return `Last fuel reading ${fuel.percent}% from ${ageLabel} ago. Engine state is unknown; fuel is stale after ${staleMinutes} min.`;
}

export function getFuelFreshness(
  fuel: FleetFuelTelemetry | undefined,
  engine: FleetEngineStateTelemetry | undefined,
  staleThresholdMs: number,
  fuelHoldMs: number,
  nowMs = Date.now(),
): TelemetryFreshness {
  if (!fuel) {
    return "missing";
  }

  const ageMs = nowMs - fuel.recordedAt.getTime();
  if (ageMs <= staleThresholdMs) {
    return "live";
  }

  if (engine?.state === "Off" && ageMs <= fuelHoldMs) {
    return "held";
  }

  return "stale";
}

export function toFleetVehicleView(
  vehicle: {
    _id: unknown;
    samsaraId?: string;
    openroadTruckId?: number;
    unitNumber: string;
    vin?: string;
    make?: string;
    model?: string;
    year?: string;
    licensePlate?: string;
    fuelTankCapacityGallons?: number;
    openroadStatus?: string;
    mappingStatus: FleetMappingStatus;
    isActive: boolean;
    trimbleAssetId?: string;
    tripManagementEnabled?: boolean;
    copilotStatus?: string;
    dispatcherName?: string;
    gps?: FleetGpsTelemetry;
    fuel?: FleetFuelTelemetry;
    engine?: FleetEngineStateTelemetry;
    registrySyncedAt?: Date;
    telemetrySyncedAt?: Date;
    updatedAt: Date;
  },
  staleThresholdMs: number,
  fuelHoldMs = getSamsaraFuelHoldMs(),
  gpsHoldMs = getSamsaraGpsHoldMs(),
): FleetVehicleView {
  const gpsFreshness = getGpsFreshness(vehicle.gps, vehicle.engine, staleThresholdMs, gpsHoldMs);
  const fuelFreshness = getFuelFreshness(vehicle.fuel, vehicle.engine, staleThresholdMs, fuelHoldMs);

  return {
    id: String(vehicle._id),
    samsaraId: vehicle.samsaraId,
    openroadTruckId: vehicle.openroadTruckId,
    unitNumber: vehicle.unitNumber,
    vin: vehicle.vin,
    make: vehicle.make,
    model: vehicle.model,
    year: vehicle.year,
    licensePlate: vehicle.licensePlate,
    fuelTankCapacityGallons:
      vehicle.fuelTankCapacityGallons && vehicle.fuelTankCapacityGallons > 0
        ? vehicle.fuelTankCapacityGallons
        : undefined,
    openroadStatus: vehicle.openroadStatus,
    mappingStatus: vehicle.mappingStatus,
    isActive: vehicle.isActive,
    trimbleAssetId: vehicle.trimbleAssetId,
    tripManagementEnabled: vehicle.tripManagementEnabled,
    copilotStatus: vehicle.copilotStatus,
    dispatcherName: vehicle.dispatcherName,
    gps: vehicle.gps
      ? {
          ...vehicle.gps,
          freshness: gpsFreshness,
          staleDetail:
            gpsFreshness === "stale"
              ? describeGpsStaleDetail(vehicle.gps, vehicle.engine, staleThresholdMs, gpsHoldMs)
              : undefined,
        }
      : undefined,
    fuel: vehicle.fuel
      ? {
          ...vehicle.fuel,
          freshness: fuelFreshness,
          isLow: vehicle.fuel.percent <= LOW_FUEL_PERCENT_THRESHOLD,
          staleDetail:
            fuelFreshness === "stale"
              ? describeFuelStaleDetail(vehicle.fuel, vehicle.engine, staleThresholdMs, fuelHoldMs)
              : undefined,
        }
      : undefined,
    registrySyncedAt: vehicle.registrySyncedAt?.toISOString(),
    telemetrySyncedAt: vehicle.telemetrySyncedAt?.toISOString(),
    updatedAt: vehicle.updatedAt.toISOString(),
  };
}

export function buildFleetSummary(vehicles: FleetVehicleView[], staleThresholdMs: number) {
  const activeVehicles = vehicles.filter((vehicle) => vehicle.isActive);

  return {
    totalVehicles: vehicles.length,
    activeVehicles: activeVehicles.length,
    liveGpsCount: activeVehicles.filter((vehicle) => vehicle.gps?.freshness === "live").length,
    liveFuelCount: activeVehicles.filter((vehicle) => vehicle.fuel?.freshness === "live").length,
    staleTelemetryCount: activeVehicles.filter(
      (vehicle) =>
        vehicle.gps?.freshness === "stale" ||
        vehicle.fuel?.freshness === "stale" ||
        vehicle.gps?.freshness === "missing" ||
        vehicle.fuel?.freshness === "missing",
    ).length,
    lowFuelCount: activeVehicles.filter((vehicle) => vehicle.fuel?.isLow).length,
    staleThresholdMinutes: staleThresholdMs / 60_000,
  };
}