import { model, Schema } from "mongoose";
import { PARTNER_PRICE_PARTNERS, type PartnerPricePartner } from "./fuel-station.model";
import type { PartnerPriceRow } from "../services/partner-price-file";

export type PartnerPricePendingDocument = {
  partner: PartnerPricePartner;
  fileName: string;
  effectiveOn: string;
  effectiveThrough: string;
  rows: PartnerPriceRow[];
  rejectedCount: number;
  messageId?: string;
  subject?: string;
  emailReceivedAt?: Date;
  createdAt: Date;
  updatedAt: Date;
};

const partnerPricePendingSchema = new Schema<PartnerPricePendingDocument>(
  {
    partner: { type: String, required: true, enum: PARTNER_PRICE_PARTNERS },
    fileName: { type: String, required: true, trim: true },
    effectiveOn: { type: String, required: true },
    effectiveThrough: { type: String, required: true },
    rows: { type: [Schema.Types.Mixed], required: true },
    rejectedCount: { type: Number, required: true },
    messageId: { type: String, trim: true },
    subject: { type: String, trim: true },
    emailReceivedAt: { type: Date },
  },
  { timestamps: true },
);

partnerPricePendingSchema.index({ partner: 1, effectiveOn: 1 }, { unique: true });

export const PartnerPricePendingModel = model<PartnerPricePendingDocument>(
  "PartnerPricePending",
  partnerPricePendingSchema,
);
