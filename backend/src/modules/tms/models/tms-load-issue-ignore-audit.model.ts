import { model, Schema, Types } from "mongoose";

export type TmsLoadIssueIgnoreAuditAction = "ignored" | "restored";

export type TmsLoadIssueIgnoreAuditDocument = {
  tmsLoadId: Types.ObjectId;
  openroadLoadId: number;
  action: TmsLoadIssueIgnoreAuditAction;
  issueKey?: string;
  issueTitle?: string;
  note: string;
  actorEmail: string;
  createdAt: Date;
  updatedAt: Date;
};

const tmsLoadIssueIgnoreAuditSchema = new Schema<TmsLoadIssueIgnoreAuditDocument>(
  {
    tmsLoadId: { type: Schema.Types.ObjectId, required: true, index: true },
    openroadLoadId: { type: Number, required: true, index: true },
    action: { type: String, required: true, enum: ["ignored", "restored"], index: true },
    issueKey: { type: String, trim: true },
    issueTitle: { type: String, trim: true },
    note: { type: String, required: true, trim: true },
    actorEmail: { type: String, required: true, trim: true, lowercase: true },
  },
  { timestamps: true },
);

tmsLoadIssueIgnoreAuditSchema.index({ tmsLoadId: 1, createdAt: -1 });

export const TmsLoadIssueIgnoreAuditModel = model<TmsLoadIssueIgnoreAuditDocument>(
  "TmsLoadIssueIgnoreAudit",
  tmsLoadIssueIgnoreAuditSchema,
);