import { arizonaTodayIso } from "../../../utils/app-time";

export function currentPartnerPriceFilter(today = arizonaTodayIso()) {
  return {
    isActive: true,
    priceSource: "partner_file" as const,
    priceEffectiveOn: { $lte: today },
    priceEffectiveThrough: { $gte: today },
  };
}

export const WAITING_FOR_TODAY_PRICES =
  "Waiting for today's fuel prices in Arizona. Outdated prices are not shown.";
