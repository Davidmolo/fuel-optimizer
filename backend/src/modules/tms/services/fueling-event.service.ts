import { FuelStationModel } from "../../station/models/fuel-station.model";
import { currentPartnerPriceFilter } from "../../station/services/partner-price-current";
import { RelayFuelTransactionModel } from "../../reports/models/relay-fuel-transaction.model";
import {
  confirmRelayFill,
  fuelMerchantLocationIdFromRaw,
  normalizeTruckUnit,
  truckUnitFromRelayRaw,
} from "../../reports/services/relay-fill-confirmation";
import { buildOffRouteDetour } from "../../recommendation/services/off-route-detour";
import { FleetVehicleModel } from "../../fleet/models/fleet-vehicle.model";
import { FuelingEventModel, type FuelingEventDocument } from "../models/fueling-event.model";
import { TmsLoadModel } from "../models/tms-load.model";
import {
  detectFuelingFromTrace,
  type FuelingGpsSample,
  type FuelingStationPin,
} from "./fueling-detection";
import { withDerivedStopCompletion } from "../utils/stop-progress";

const GPS_TRAIL_LIMIT = 8;
const RELAY_LOOKBACK_MS = 2 * 24 * 60 * 60 * 1000;

function toPins(
  stations: Array<{
    relayLocationId: string;
    latitude?: number;
    longitude?: number;
    name?: string;
  }>,
): FuelingStationPin[] {
  return stations.flatMap((station) =>
    station.latitude !== undefined && station.longitude !== undefined
      ? [{
          relayLocationId: station.relayLocationId,
          latitude: station.latitude,
          longitude: station.longitude,
          name: station.name,
        }]
      : [],
  );
}

function trailSamples(vehicle: { gps?: FuelingGpsSample; gpsTrail?: FuelingGpsSample[] }): FuelingGpsSample[] {
  const trail = vehicle.gpsTrail ?? [];
  if (vehicle.gps && !trail.some((sample) => sample.recordedAt.getTime() === vehicle.gps!.recordedAt.getTime())) {
    return [...trail, vehicle.gps];
  }
  return trail;
}

export async function appendGpsTrail(samples: Array<FuelingGpsSample & { truckUnit: string }>) {
  for (const sample of samples) {
    const vehicle = await FleetVehicleModel.findOne({ unitNumber: sample.truckUnit, isActive: true });
    if (!vehicle) {
      continue;
    }
    const next = [...(vehicle.gpsTrail ?? []), {
      latitude: sample.latitude,
      longitude: sample.longitude,
      recordedAt: sample.recordedAt,
      speedMilesPerHour: sample.speedMilesPerHour,
    }].slice(-GPS_TRAIL_LIMIT);
    vehicle.gpsTrail = next;
    await vehicle.save();
  }
}

export async function detectFuelingForActiveLoads() {
  const [loads, stations] = await Promise.all([
    TmsLoadModel.find({ isActive: true, truckUnit: { $exists: true, $nin: [null, ""] } }),
    FuelStationModel.find(currentPartnerPriceFilter()).lean(),
  ]);
  const pins = toPins(stations);
  let started = 0;

  for (const load of loads) {
    const truckUnit = load.truckUnit?.trim();
    if (!truckUnit) {
      continue;
    }

    const vehicle = await FleetVehicleModel.findOne({
      isActive: true,
      $or: [
        ...(load.openroadTruckId ? [{ openroadTruckId: load.openroadTruckId }] : []),
        { unitNumber: truckUnit },
      ],
    }).lean();
    if (!vehicle) {
      continue;
    }

    const detection = detectFuelingFromTrace(trailSamples(vehicle), pins);
    if (!detection.detected || !detection.stationRelayLocationId || !detection.startedAt) {
      continue;
    }

    const station = pins.find((pin) => pin.relayLocationId === detection.stationRelayLocationId);
    if (!station) {
      continue;
    }

    const originalRoute = withDerivedStopCompletion(load.destinations, load.status)
      .filter((stop) => !stop.completed && stop.lat !== undefined && stop.lng !== undefined)
      .map((stop) => ({ lat: stop.lat as number, lng: stop.lng as number }));
    const detour = originalRoute.length >= 2
      ? buildOffRouteDetour({ lat: station.latitude, lng: station.longitude }, originalRoute)
      : undefined;
    const majorDetour = Boolean(detour?.majorDetour);
    const status = majorDetour ? "major_detour" : "started";

    await FuelingEventModel.findOneAndUpdate(
      { truckUnit, status: { $in: ["started", "major_detour"] }, planStationId: station.relayLocationId },
      {
        $set: {
          truckUnit,
          loadId: String(load._id),
          companyLoad: load.companyLoad,
          status,
          planStationId: station.relayLocationId,
          stationName: station.name,
          gpsStartedAt: detection.startedAt,
          majorDetour,
          detourMiles: detour?.detourMiles,
          relayAccount: "blue_stallion",
        },
      },
      { upsert: true },
    );
    started += 1;
  }

  return { started };
}

export async function confirmRelayFillsFromArchive() {
  const since = new Date(Date.now() - RELAY_LOOKBACK_MS);
  const [transactions, stations, gpsEvents] = await Promise.all([
    RelayFuelTransactionModel.find({ occurredAt: { $gte: since } }).lean(),
    FuelStationModel.find(currentPartnerPriceFilter()).lean(),
    FuelingEventModel.find({ status: { $in: ["started", "major_detour"] } }).lean(),
  ]);

  const pins = stations.map((station) => ({
    relayAccount: station.relayAccount,
    relayLocationId: station.relayLocationId,
    partner: station.partner,
    externalStationId: station.externalStationId,
    merchantName: station.merchantName,
  }));
  const events = gpsEvents.flatMap((event) =>
    event.planStationId && event.gpsStartedAt
      ? [{
          truckUnit: event.truckUnit,
          planStationId: event.planStationId,
          relayAccount: event.relayAccount ?? "blue_stallion",
          startedAt: event.gpsStartedAt,
        }]
      : [],
  );

  const activeTrucks = new Set(
    (await TmsLoadModel.find({ isActive: true, truckUnit: { $exists: true, $nin: [null, ""] } })
      .select({ truckUnit: 1 })
      .lean())
      .map((load) => load.truckUnit?.trim())
      .filter((unit): unit is string => Boolean(unit)),
  );

  let confirmed = 0;
  let unmatched = 0;
  let mappingFailed = 0;

  for (const transaction of transactions) {
    const raw = transaction.raw;
    const truckUnit = truckUnitFromRelayRaw(raw);
    const normalizedTruck = normalizeTruckUnit(truckUnit);
    if (!normalizedTruck || ![...activeTrucks].some((unit) => normalizeTruckUnit(unit) === normalizedTruck)) {
      continue;
    }

    const result = confirmRelayFill({
      fill: {
        transactionId: transaction.transactionId,
        relayAccount: transaction.relayAccount,
        locationId: transaction.locationId,
        merchantName: transaction.merchantName,
        fuelMerchantLocationId: fuelMerchantLocationIdFromRaw(raw),
        truckUnit: truckUnitFromRelayRaw(raw),
        gallons: transaction.gallons,
        amountPaid: transaction.amountPaid,
        occurredAt: transaction.occurredAt,
      },
      pins,
      gpsEvents: events,
    });

    const fillUpdate = {
      truckUnit: result.status === "confirmed" ? result.truckUnit : (result.truckUnit || "unknown"),
      status: result.status,
      planStationId: "planStationId" in result ? result.planStationId : undefined,
      relayLocationId: transaction.locationId,
      relayAccount: transaction.relayAccount,
      transactionId: transaction.transactionId,
      gallons: transaction.gallons,
      amountPaid: transaction.amountPaid,
      occurredAt: transaction.occurredAt,
      mappingError: result.status === "mapping_failed" ? result.reason : undefined,
    };

    if (result.status === "confirmed") {
      const merged = await FuelingEventModel.findOneAndUpdate(
        {
          truckUnit: result.truckUnit,
          planStationId: result.planStationId,
          status: { $in: ["started", "major_detour"] },
          gpsStartedAt: result.gpsStartedAt,
        },
        { $set: fillUpdate },
        { new: true },
      );
      if (merged) {
        await FuelingEventModel.deleteMany({
          transactionId: result.transactionId,
          _id: { $ne: merged._id },
        });
      } else {
        await FuelingEventModel.findOneAndUpdate(
          { transactionId: transaction.transactionId },
          { $set: fillUpdate },
          { upsert: true },
        );
      }
      confirmed += 1;
    } else {
      await FuelingEventModel.findOneAndUpdate(
        { transactionId: transaction.transactionId },
        { $set: fillUpdate },
        { upsert: true },
      );
      if (result.status === "unmatched") {
        unmatched += 1;
      } else {
        mappingFailed += 1;
      }
    }
  }

  return { confirmed, unmatched, mappingFailed };
}

export async function latestFuelingEventForTruck(truckUnit?: string) {
  if (!truckUnit?.trim()) {
    return null;
  }
  return FuelingEventModel.findOne({ truckUnit: truckUnit.trim() }).sort({ updatedAt: -1 }).lean();
}

export function fuelingEventNeedsReturnPath(event: FuelingEventDocument | null) {
  if (!event || event.majorDetour) {
    return false;
  }
  return event.status === "started" || event.status === "confirmed";
}
