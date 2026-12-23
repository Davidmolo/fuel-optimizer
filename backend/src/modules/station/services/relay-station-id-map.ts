import type { PartnerPricePartner } from "../models/fuel-station.model";

export type PlanStationPin = {
  relayAccount: string;
  relayLocationId: string;
  partner?: PartnerPricePartner | string;
  externalStationId?: string;
  merchantName?: string;
};

export type RelayStationRef = {
  relayAccount: string;
  locationId: string;
  merchantName?: string;
  fuelMerchantLocationId?: string;
};

export type StationIdMapResult =
  | { ok: true; planStationId: string; relayAccount: string }
  | { ok: false; reason: "unmapped" | "ambiguous"; relayLocationId: string };

const MERCHANT_PARTNER: Record<string, PartnerPricePartner> = {
  loves: "loves",
  "love's": "loves",
  pilot: "pilot",
  "flying j": "pilot",
  ut322: "ut322",
  "sapp bros": "sapp_bros",
  "sapp brothers": "sapp_bros",
};

function partnerFromMerchant(merchantName?: string): PartnerPricePartner | undefined {
  const key = merchantName?.trim().toLowerCase() ?? "";
  return MERCHANT_PARTNER[key];
}

function candidatePinIds(ref: RelayStationRef) {
  const ids = new Set<string>();
  if (ref.locationId.includes(":")) {
    ids.add(ref.locationId);
  }

  const storeId = ref.fuelMerchantLocationId?.trim();
  const partner = partnerFromMerchant(ref.merchantName);
  if (storeId && partner) {
    ids.add(`${partner}:${storeId}`);
  }

  return [...ids];
}

export function mapRelayStationToPlanPin(ref: RelayStationRef, pins: PlanStationPin[]): StationIdMapResult {
  const wanted = candidatePinIds(ref);
  const matches = pins.filter((pin) => wanted.includes(pin.relayLocationId));

  if (matches.length === 1) {
    return { ok: true, planStationId: matches[0]!.relayLocationId, relayAccount: matches[0]!.relayAccount };
  }

  if (matches.length > 1) {
    return { ok: false, reason: "ambiguous", relayLocationId: ref.locationId };
  }

  const byExternal = pins.filter((pin) => {
    const storeId = ref.fuelMerchantLocationId?.trim();
    return Boolean(storeId) && pin.externalStationId === storeId && partnerFromMerchant(ref.merchantName) === pin.partner;
  });

  if (byExternal.length === 1) {
    return {
      ok: true,
      planStationId: byExternal[0]!.relayLocationId,
      relayAccount: byExternal[0]!.relayAccount,
    };
  }

  if (byExternal.length > 1) {
    return { ok: false, reason: "ambiguous", relayLocationId: ref.locationId };
  }

  return { ok: false, reason: "unmapped", relayLocationId: ref.locationId };
}

export function relayFillMatchesPlanAccount(fillAccount: string, planAccount: string) {
  return fillAccount === planAccount;
}
