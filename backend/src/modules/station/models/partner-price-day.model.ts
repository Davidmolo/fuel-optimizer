import { model, Schema } from "mongoose";
import { PARTNER_PRICE_PARTNERS, type PartnerPricePartner } from "./fuel-station.model";
import type { PartnerPriceRow } from "../services/partner-price-file";

export type PartnerPriceDayDocument = {
  partner: PartnerPricePartner;
  fileName: string;
  effectiveOn: string;
  effectiveThrough: string;
  stationCount: number;
  rows: PartnerPriceRow[];
  activatedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const partnerPriceDaySchema = new Schema<PartnerPriceDayDocument>(
  {
    partner: { type: String, required: true, enum: PARTNER_PRICE_PARTNERS },
    fileName: { type: String, required: true, trim: true },
    effectiveOn: { type: String, required: true },
    effectiveThrough: { type: String, required: true },
    stationCount: { type: Number, required: true },
    rows: { type: [Schema.Types.Mixed], required: true },
    activatedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

partnerPriceDaySchema.index({ partner: 1, effectiveOn: 1 }, { unique: true });

export const PartnerPriceDayModel = model<PartnerPriceDayDocument>("PartnerPriceDay", partnerPriceDaySchema);
