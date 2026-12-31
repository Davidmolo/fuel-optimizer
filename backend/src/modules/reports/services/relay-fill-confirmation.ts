import {
  mapRelayStationToPlanPin,
  type PlanStationPin,
  type RelayStationRef,
} from "../../station/services/relay-station-id-map";

export const RELAY_CONFIRM_WINDOW_MS = 6 * 60 * 60 * 1000;

export type GpsFuelingEvent = {
  fuelingEventId?: string;
  truckUnit: string;
  planStationId: string;
  relayAccount: string;
  startedAt: Date;
};

export type RelayFillInput = {
  transactionId: string;
  relayAccount: string;
  locationId: string;
  merchantName?: string;
  fuelMerchantLocationId?: string;
  truckUnit?: string;
  gallons?: number;
  amountPaid?: number;
  pricePerGallon?: number;
  occurredAt: Date;
};

export type RelayFillConfirmation =
  | {
      status: "confirmed";
      transactionId: string;
      planStationId: string;
      truckUnit: string;
      fuelingEventId?: string;
      gpsStartedAt: Date;
      gallons?: number;
      amountPaid?: number;
      pricePerGallon?: number;
      occurredAt: Date;
    }
  | {
      status: "unmatched";
      transactionId: string;
      planStationId?: string;
      truckUnit?: string;
      gallons?: number;
      amountPaid?: number;
      occurredAt: Date;
    }
  | {
      status: "mapping_failed";
      transactionId: string;
      relayLocationId: string;
      reason: "unmapped" | "ambiguous";
      truckUnit?: string;
      occurredAt: Date;
    };

export function normalizeTruckUnit(value?: string) {
  const trimmed = value?.trim() ?? "";
  if (!trimmed) {
    return "";
  }
  return trimmed.replace(/^0+(?=\d)/, "");
}

export function truckUnitFromRelayRaw(raw?: Record<string, unknown>) {
  const prompts = raw?.prompts;
  if (!Array.isArray(prompts)) {
    return undefined;
  }

  for (const prompt of prompts) {
    if (!prompt || typeof prompt !== "object") {
      continue;
    }
    const label = "label" in prompt ? String(prompt.label ?? "") : "";
    const value = "value" in prompt ? String(prompt.value ?? "") : "";
    if (label.trim().toLowerCase() === "truck #" && value.trim()) {
      return value.trim();
    }
  }

  return undefined;
}

export function fuelMerchantLocationIdFromRaw(raw?: Record<string, unknown>) {
  const location = raw?.location;
  if (!location || typeof location !== "object" || !("fuel_merchant_location_id" in location)) {
    return undefined;
  }
  const value = location.fuel_merchant_location_id;
  return typeof value === "string" && value.trim() ? value.trim() : undefined;
}

export function confirmRelayFill(input: {
  fill: RelayFillInput;
  pins: PlanStationPin[];
  gpsEvents: GpsFuelingEvent[];
}): RelayFillConfirmation {
  const stationRef: RelayStationRef = {
    relayAccount: input.fill.relayAccount,
    locationId: input.fill.locationId,
    merchantName: input.fill.merchantName,
    fuelMerchantLocationId: input.fill.fuelMerchantLocationId,
  };
  const mapped = mapRelayStationToPlanPin(stationRef, input.pins);

  if (!mapped.ok) {
    return {
      status: "mapping_failed",
      transactionId: input.fill.transactionId,
      relayLocationId: input.fill.locationId,
      reason: mapped.reason,
      truckUnit: input.fill.truckUnit,
      occurredAt: input.fill.occurredAt,
    };
  }

  const fillTruck = normalizeTruckUnit(input.fill.truckUnit);
  const match = input.gpsEvents.find((event) => {
    if (event.planStationId !== mapped.planStationId) {
      return false;
    }
    if (!fillTruck || normalizeTruckUnit(event.truckUnit) !== fillTruck) {
      return false;
    }
    const delta = input.fill.occurredAt.getTime() - event.startedAt.getTime();
    return delta >= -15 * 60 * 1000 && delta <= RELAY_CONFIRM_WINDOW_MS;
  });

  if (!match) {
    return {
      status: "unmatched",
      transactionId: input.fill.transactionId,
      planStationId: mapped.planStationId,
      truckUnit: input.fill.truckUnit,
      gallons: input.fill.gallons,
      amountPaid: input.fill.amountPaid,
      occurredAt: input.fill.occurredAt,
    };
  }

  return {
    status: "confirmed",
    transactionId: input.fill.transactionId,
    planStationId: mapped.planStationId,
    truckUnit: match.truckUnit,
    fuelingEventId: match.fuelingEventId,
    gpsStartedAt: match.startedAt,
    gallons: input.fill.gallons,
    amountPaid: input.fill.amountPaid,
    pricePerGallon: input.fill.pricePerGallon,
    occurredAt: input.fill.occurredAt,
  };
}
