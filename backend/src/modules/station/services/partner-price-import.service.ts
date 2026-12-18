import { syncMerchantContractsFromStations } from "../../contract/services/contract-merchant-sync.service";
import { arizonaDayStart, arizonaTodayIso, formatMmddyy } from "../../../utils/app-time";
import { HttpError } from "../../../utils/http-error";
import { FuelStationModel, PARTNER_PRICE_PARTNERS, type PartnerPricePartner } from "../models/fuel-station.model";
import { PartnerPriceDayModel } from "../models/partner-price-day.model";
import { PartnerPriceImportModel } from "../models/partner-price-import.model";
import { PartnerPricePendingModel } from "../models/partner-price-pending.model";
import {
  matchStationCoordinates,
  parsePartnerPriceFile,
  partnerPriceLabel,
  type PartnerPriceRow,
  type StationCoordinateCandidate,
} from "./partner-price-file";

const DIESEL_FUEL_TYPE = "diesel";
const DIESEL_FUEL_DESCRIPTION = "ULSD";

export type ParsedPartnerPriceSheet = {
  partner: PartnerPricePartner;
  effectiveOn: string;
  effectiveThrough?: string;
  rows: PartnerPriceRow[];
  rejectedCount: number;
  fileName: string;
  messageId?: string;
  subject?: string;
  emailReceivedAt?: Date;
};

export async function importPartnerPriceFile(input: {
  fileName: string;
  buffer: Buffer;
  subject?: string;
  messageId?: string;
  emailReceivedAt?: Date;
}) {
  const parsed = parsePartnerPriceFile(input.fileName, input.buffer, input.subject);
  return importParsedPartnerPrices({
    ...parsed,
    fileName: input.fileName,
    subject: input.subject,
    messageId: input.messageId,
    emailReceivedAt: input.emailReceivedAt,
  });
}

export async function importParsedPartnerPrices(parsed: ParsedPartnerPriceSheet) {
  const today = arizonaTodayIso();
  const effectiveThrough = parsed.effectiveThrough ?? parsed.effectiveOn;
  if (!today) {
    throw new HttpError("Arizona date is unavailable.", 500);
  }

  await savePartnerPriceDay({ ...parsed, effectiveThrough });

  if (parsed.effectiveOn > today) {
    await PartnerPricePendingModel.findOneAndUpdate(
      { partner: parsed.partner, effectiveOn: parsed.effectiveOn },
      {
        $set: {
          fileName: parsed.fileName,
          effectiveThrough,
          rows: parsed.rows,
          rejectedCount: parsed.rejectedCount,
          messageId: parsed.messageId,
          subject: parsed.subject,
          emailReceivedAt: parsed.emailReceivedAt,
        },
      },
      { upsert: true },
    );
    return {
      ...toPartnerPriceImportView({
        partner: parsed.partner,
        fileName: parsed.fileName,
        effectiveOn: parsed.effectiveOn,
        stationCount: parsed.rows.length,
        createdCount: 0,
        updatedCount: 0,
        deactivatedCount: 0,
        rejectedCount: parsed.rejectedCount,
        missingLocationCount: 0,
        uploadedAt: new Date(),
      }),
      status: "pending" as const,
    };
  }

  if (today > effectiveThrough) {
    throw new HttpError(
      `This ${partnerPriceLabel(parsed.partner)} file is dated ${formatMmddyy(parsed.effectiveOn)}, which is before today in Arizona.`,
      400,
    );
  }

  return activatePartnerPriceSheet({ ...parsed, effectiveThrough });
}

export async function activateDuePartnerPrices() {
  const today = arizonaTodayIso();
  if (!today) {
    return { activated: 0 };
  }

  const pending = await PartnerPricePendingModel.find({
    effectiveOn: { $lte: today },
    effectiveThrough: { $gte: today },
  }).lean();

  let activated = 0;
  for (const sheet of pending) {
    await activatePartnerPriceSheet({
      partner: sheet.partner,
      fileName: sheet.fileName,
      effectiveOn: sheet.effectiveOn,
      effectiveThrough: sheet.effectiveThrough,
      rows: sheet.rows,
      rejectedCount: sheet.rejectedCount,
      messageId: sheet.messageId,
      subject: sheet.subject,
      emailReceivedAt: sheet.emailReceivedAt,
    });
    await PartnerPricePendingModel.deleteOne({ _id: sheet._id });
    activated += 1;
  }

  return { activated };
}

async function activatePartnerPriceSheet(parsed: ParsedPartnerPriceSheet & { effectiveThrough: string }) {
  const previous = await PartnerPriceImportModel.findOne({ partner: parsed.partner })
    .sort({ effectiveOn: -1, uploadedAt: -1 })
    .lean();

  if (previous && previous.effectiveOn > parsed.effectiveOn) {
    throw new HttpError(
      `This ${partnerPriceLabel(parsed.partner)} file is dated ${formatMmddyy(parsed.effectiveOn)}, which is older than the prices already loaded for ${formatMmddyy(previous.effectiveOn)}.`,
      409,
    );
  }

  const candidates = await FuelStationModel.find({
    latitude: { $gte: -90, $lte: 90 },
    longitude: { $gte: -180, $lte: 180 },
  })
    .select({ name: 1, merchantName: 1, city: 1, state: 1, latitude: 1, longitude: 1 })
    .lean();

  const syncedAt = new Date();
  const externalIds = parsed.rows.map((row) => row.externalStationId);
  const existing = await FuelStationModel.find({
    partner: parsed.partner,
    externalStationId: { $in: externalIds },
  })
    .select({ externalStationId: 1 })
    .lean();
  const existingIds = new Set(existing.map((station) => station.externalStationId));
  let missingLocationCount = 0;

  await FuelStationModel.bulkWrite(
    parsed.rows.map((row) => {
      const coordinates = matchStationCoordinates(row, candidates as StationCoordinateCandidate[]);
      if (!coordinates) {
        missingLocationCount += 1;
      }

      return {
        updateOne: {
          filter: {
            partner: parsed.partner,
            externalStationId: row.externalStationId,
          },
          update: {
            $set: {
              relayAccount: "blue_stallion" as const,
              relayLocationId: `${parsed.partner}:${row.externalStationId}`,
              priceSource: "partner_file" as const,
              partner: parsed.partner,
              externalStationId: row.externalStationId,
              priceEffectiveOn: parsed.effectiveOn,
              priceEffectiveThrough: parsed.effectiveThrough,
              merchantName: row.merchantName,
              merchantNumber: row.cardStationCode,
              name: row.name,
              address: row.address,
              city: row.city,
              state: row.state,
              ...(coordinates ? { latitude: coordinates.latitude, longitude: coordinates.longitude } : {}),
              opisId: row.opisId,
              fuelType: DIESEL_FUEL_TYPE,
              fuelTypeDescription: DIESEL_FUEL_DESCRIPTION,
              retailPricePerUnit: row.retailPricePerUnit,
              discountedPricePerUnit: row.discountedPricePerUnit,
              lastTransactionAt: arizonaDayStart(parsed.effectiveOn),
              isActive: true,
              syncedAt,
            },
          },
          upsert: true,
        },
      };
    }),
    { ordered: false },
  );

  const deactivated = await FuelStationModel.updateMany(
    {
      partner: parsed.partner,
      priceSource: "partner_file",
      isActive: true,
      externalStationId: { $nin: externalIds },
    },
    { $set: { isActive: false, syncedAt } },
  );

  const createdCount = parsed.rows.filter((row) => !existingIds.has(row.externalStationId)).length;
  const record = await PartnerPriceImportModel.create({
    partner: parsed.partner,
    fileName: parsed.fileName,
    effectiveOn: parsed.effectiveOn,
    stationCount: parsed.rows.length,
    createdCount,
    updatedCount: parsed.rows.length - createdCount,
    deactivatedCount: deactivated.modifiedCount,
    rejectedCount: parsed.rejectedCount,
    missingLocationCount,
    uploadedAt: new Date(),
  });

  await PartnerPricePendingModel.deleteOne({ partner: parsed.partner, effectiveOn: parsed.effectiveOn });
  await syncMerchantContractsFromStations();

  return { ...toPartnerPriceImportView(record.toObject()), status: "imported" as const };
}

async function savePartnerPriceDay(parsed: ParsedPartnerPriceSheet & { effectiveThrough: string }) {
  await PartnerPriceDayModel.findOneAndUpdate(
    { partner: parsed.partner, effectiveOn: parsed.effectiveOn },
    {
      $set: {
        fileName: parsed.fileName,
        effectiveThrough: parsed.effectiveThrough,
        stationCount: parsed.rows.length,
        rows: parsed.rows,
        activatedAt: new Date(),
      },
    },
    { upsert: true },
  );
}

export async function listLatestPartnerPriceImports() {
  const today = arizonaTodayIso();
  const [imports, pending] = await Promise.all([
    Promise.all(
      PARTNER_PRICE_PARTNERS.map((partner) =>
        PartnerPriceImportModel.findOne({ partner }).sort({ uploadedAt: -1 }).lean(),
      ),
    ),
    PartnerPricePendingModel.find({}).sort({ effectiveOn: 1 }).lean(),
  ]);

  const currentPartners = new Set(
    (
      await FuelStationModel.find({
        partner: { $in: [...PARTNER_PRICE_PARTNERS] },
        isActive: true,
        priceSource: "partner_file",
        priceEffectiveOn: { $lte: today },
        priceEffectiveThrough: { $gte: today },
      })
        .select({ partner: 1 })
        .lean()
    ).map((station) => station.partner),
  );

  return {
    arizonaToday: today,
    items: imports.filter((record) => record !== null).map((record) => ({
      ...toPartnerPriceImportView(record),
      current: currentPartners.has(record.partner),
    })),
    pending: pending.map((record) => ({
      partner: record.partner,
      partnerLabel: partnerPriceLabel(record.partner),
      fileName: record.fileName,
      effectiveOn: record.effectiveOn,
      stationCount: record.rows.length,
    })),
  };
}

function toPartnerPriceImportView(record: {
  partner: PartnerPricePartner;
  fileName: string;
  effectiveOn: string;
  stationCount: number;
  createdCount: number;
  updatedCount: number;
  deactivatedCount: number;
  rejectedCount: number;
  missingLocationCount: number;
  uploadedAt: Date;
}) {
  return {
    partner: record.partner,
    partnerLabel: partnerPriceLabel(record.partner),
    fileName: record.fileName,
    effectiveOn: record.effectiveOn,
    stationCount: record.stationCount,
    createdCount: record.createdCount,
    updatedCount: record.updatedCount,
    deactivatedCount: record.deactivatedCount,
    rejectedCount: record.rejectedCount,
    missingLocationCount: record.missingLocationCount,
    uploadedAt: record.uploadedAt.toISOString(),
  };
}
