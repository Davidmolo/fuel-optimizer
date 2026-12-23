import { model, Schema } from "mongoose";

export type FuelingEventStatus = "started" | "confirmed" | "unmatched" | "mapping_failed" | "major_detour";

export type FuelingEventDocument = {
  truckUnit: string;
  loadId?: string;
  companyLoad?: string;
  status: FuelingEventStatus;
  planStationId?: string;
  relayAccount?: string;
  relayLocationId?: string;
  stationName?: string;
  gpsStartedAt?: Date;
  transactionId?: string;
  gallons?: number;
  amountPaid?: number;
  pricePerGallon?: number;
  occurredAt?: Date;
  mappingError?: string;
  majorDetour?: boolean;
  detourMiles?: number;
  createdAt: Date;
  updatedAt: Date;
};

const fuelingEventSchema = new Schema<FuelingEventDocument>(
  {
    truckUnit: { type: String, required: true, trim: true, index: true },
    loadId: { type: String, trim: true, index: true },
    companyLoad: { type: String, trim: true },
    status: {
      type: String,
      required: true,
      enum: ["started", "confirmed", "unmatched", "mapping_failed", "major_detour"],
      index: true,
    },
    planStationId: { type: String, trim: true },
    relayAccount: { type: String, trim: true },
    relayLocationId: { type: String, trim: true },
    stationName: { type: String, trim: true },
    gpsStartedAt: { type: Date },
    transactionId: { type: String, trim: true },
    gallons: { type: Number },
    amountPaid: { type: Number },
    pricePerGallon: { type: Number },
    occurredAt: { type: Date },
    mappingError: { type: String, trim: true },
    majorDetour: { type: Boolean },
    detourMiles: { type: Number },
  },
  { timestamps: true },
);

fuelingEventSchema.index({ truckUnit: 1, status: 1, updatedAt: -1 });
fuelingEventSchema.index(
  { transactionId: 1 },
  { unique: true, partialFilterExpression: { transactionId: { $type: "string" } } },
);

export const FuelingEventModel = model<FuelingEventDocument>("FuelingEvent", fuelingEventSchema);
