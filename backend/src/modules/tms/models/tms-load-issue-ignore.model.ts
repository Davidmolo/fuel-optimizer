import { model, Schema, Types } from "mongoose";

export type TmsLoadIssueIgnoreDocument = {
  tmsLoadId: Types.ObjectId;
  openroadLoadId: number;
  active: boolean;
  issueKey: string;
  issueTitle: string;
  note: string;
  ignoredByEmail: string;
  ignoredAt: Date;
  restoredByEmail?: string;
  restoredAt?: Date;
  createdAt: Date;
  updatedAt: Date;
};

const tmsLoadIssueIgnoreSchema = new Schema<TmsLoadIssueIgnoreDocument>(
  {
    tmsLoadId: { type: Schema.Types.ObjectId, required: true, unique: true, index: true },
    openroadLoadId: { type: Number, required: true, index: true },
    active: { type: Boolean, required: true, default: true, index: true },
    issueKey: { type: String, required: true, trim: true },
    issueTitle: { type: String, required: true, trim: true },
    note: { type: String, required: true, trim: true },
    ignoredByEmail: { type: String, required: true, trim: true, lowercase: true },
    ignoredAt: { type: Date, required: true },
    restoredByEmail: { type: String, trim: true, lowercase: true },
    restoredAt: { type: Date },
  },
  { timestamps: true },
);

tmsLoadIssueIgnoreSchema.index({ active: 1, openroadLoadId: 1 });

export const TmsLoadIssueIgnoreModel = model<TmsLoadIssueIgnoreDocument>(
  "TmsLoadIssueIgnore",
  tmsLoadIssueIgnoreSchema,
);