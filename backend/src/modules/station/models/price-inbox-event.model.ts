import { model, Schema } from "mongoose";
import type { PartnerPricePartner } from "./fuel-station.model";

export const PRICE_INBOX_EVENT_STATUSES = [
  "processing",
  "pending",
  "imported",
  "skipped",
  "failed",
  "no_attachment",
] as const;

export type PriceInboxEventStatus = (typeof PRICE_INBOX_EVENT_STATUSES)[number];

export type PriceInboxEventDocument = {
  messageId: string;
  fileName: string;
  subject: string;
  status: PriceInboxEventStatus;
  partner?: PartnerPricePartner;
  effectiveOn?: string;
  stationCount?: number;
  errorMessage?: string;
  emailReceivedAt?: Date;
  processedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const priceInboxEventSchema = new Schema<PriceInboxEventDocument>(
  {
    messageId: { type: String, required: true, trim: true, index: true },
    fileName: { type: String, required: true, trim: true },
    subject: { type: String, required: true, trim: true },
    status: { type: String, required: true, enum: PRICE_INBOX_EVENT_STATUSES, index: true },
    partner: { type: String, enum: ["loves", "pilot", "ut322", "sapp_bros"] },
    effectiveOn: { type: String },
    stationCount: { type: Number },
    errorMessage: { type: String, trim: true },
    emailReceivedAt: { type: Date },
    processedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

priceInboxEventSchema.index({ messageId: 1, fileName: 1 }, { unique: true });
priceInboxEventSchema.index({ processedAt: -1 });

export const PriceInboxEventModel = model<PriceInboxEventDocument>(
  "PriceInboxEvent",
  priceInboxEventSchema,
);