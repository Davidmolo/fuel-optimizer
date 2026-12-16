import { model, Schema } from "mongoose";

export type PriceInboxForwardDocument = {
  messageId: string;
  forwardedAt: Date;
  createdAt: Date;
  updatedAt: Date;
};

const priceInboxForwardSchema = new Schema<PriceInboxForwardDocument>(
  {
    messageId: { type: String, required: true, trim: true, unique: true, index: true },
    forwardedAt: { type: Date, required: true },
  },
  { timestamps: true },
);

export const PriceInboxForwardModel = model<PriceInboxForwardDocument>(
  "PriceInboxForward",
  priceInboxForwardSchema,
);