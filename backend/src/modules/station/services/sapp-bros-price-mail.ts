import { isoDateFromParts } from "../../../utils/app-time";
import { HttpError } from "../../../utils/http-error";
import type { PartnerPriceRow } from "./partner-price-file";

const SKIP_LINE =
  /^(location|state|price|blue stallion|cost plus|retail minus|your price|posted retail|your savings)$/i;

export function isSappBrosPricingSubject(subject: string) {
  return /sapp bros pricing/i.test(subject);
}

export function parseSappBrosEffectiveDate(subject: string, text: string) {
  const fromSubject = /pricing for\s+(\d{1,2})\/(\d{1,2})\/(\d{4})/i.exec(subject);
  if (fromSubject) {
    return isoDateFromParts(Number(fromSubject[3]), Number(fromSubject[1]), Number(fromSubject[2]));
  }

  const fromBody = /(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(text);
  if (fromBody) {
    return isoDateFromParts(Number(fromBody[3]), Number(fromBody[1]), Number(fromBody[2]));
  }

  return undefined;
}

export function sappBrosStationId(city: string, state: string) {
  const slug = city
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return `${slug}-${state.trim().toUpperCase()}`;
}

export function parseSappBrosPricingBody(subject: string, text: string) {
  const effectiveOn = parseSappBrosEffectiveDate(subject, text);
  if (!effectiveOn) {
    throw new HttpError("The Sapp Bros email is missing a pricing date.", 400);
  }

  const lines = text
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => line.length > 0);

  const rows: PartnerPriceRow[] = [];
  let rejectedCount = 0;
  let index = 0;

  while (index < lines.length) {
    const line = lines[index];
    if (line.startsWith("Note:") || /not guaranteed/i.test(line)) {
      break;
    }

    if (/^\d{1,2}\/\d{1,2}\/\d{4}$/.test(line) || SKIP_LINE.test(line)) {
      index += 1;
      continue;
    }

    if (!/^[A-Za-z]/.test(line)) {
      index += 1;
      continue;
    }

    const cityParts: string[] = [];
    while (index < lines.length && !/^[A-Z]{2}\s*$/.test(lines[index])) {
      if (/^-?[\d.]+$/.test(lines[index])) {
        break;
      }
      if (SKIP_LINE.test(lines[index]) || /^\d{1,2}\/\d{1,2}\/\d{4}$/.test(lines[index])) {
        index += 1;
        continue;
      }
      cityParts.push(lines[index]);
      index += 1;
    }

    if (index >= lines.length || !/^[A-Z]{2}\s*$/.test(lines[index])) {
      rejectedCount += 1;
      break;
    }

    const state = lines[index].trim().toUpperCase();
    index += 1;
    const prices: number[] = [];

    while (index < lines.length && /^-?[\d.]+$/.test(lines[index]) && prices.length < 5) {
      prices.push(Number(lines[index]));
      index += 1;
    }

    const city = cityParts.join(" ").trim();
    const discountedPricePerUnit = prices[2];
    const retailPricePerUnit = prices[3];

    if (
      !city ||
      !state ||
      prices.length < 4 ||
      !Number.isFinite(discountedPricePerUnit) ||
      !Number.isFinite(retailPricePerUnit) ||
      discountedPricePerUnit <= 0 ||
      retailPricePerUnit <= 0
    ) {
      rejectedCount += 1;
      continue;
    }

    const externalStationId = sappBrosStationId(city, state);
    rows.push({
      externalStationId,
      merchantName: "Sapp Bros",
      name: `Sapp Bros ${city}`,
      city,
      state,
      retailPricePerUnit,
      discountedPricePerUnit,
    });
  }

  if (rows.length === 0) {
    throw new HttpError("The Sapp Bros email has no station prices.", 400);
  }

  return {
    partner: "sapp_bros" as const,
    effectiveOn,
    rows,
    rejectedCount,
  };
}