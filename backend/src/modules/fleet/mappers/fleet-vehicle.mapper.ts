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
  gps?: FleetGpsTelemetry & { freshness: TelemetryFreshness };
  fuel?: FleetFuelTelemetry & { freshness: TelemetryFreshness; isLow: boolean };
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
        }
      : undefined,
    fuel: vehicle.fuel
      ? {
          ...vehicle.fuel,
          freshness: fuelFreshness,
          isLow: vehicle.fuel.percent <= LOW_FUEL_PERCENT_THRESHOLD,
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