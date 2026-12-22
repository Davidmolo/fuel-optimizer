import type { Types } from "mongoose";
import type { RequestUser } from "../../../middlewares/require-authenticated-user";
import { HttpError } from "../../../utils/http-error";
import { TmsLoadIssueIgnoreAuditModel } from "../models/tms-load-issue-ignore-audit.model";
import { TmsLoadIssueIgnoreModel } from "../models/tms-load-issue-ignore.model";
import type { TripIssueIgnoreView } from "../mappers/trip-context.mapper";
import { findActiveLoadByIdentifier } from "./tms-query.service";

function requireActorEmail(actor?: RequestUser | null) {
  const email = actor?.email?.trim();
  if (!email) {
    throw new HttpError("Authentication required", 401);
  }
  return email.toLowerCase();
}

function toIgnoreView(doc: {
  active: boolean;
  issueKey: string;
  issueTitle: string;
  note: string;
  ignoredByEmail: string;
  ignoredAt: Date;
  restoredByEmail?: string;
  restoredAt?: Date;
}): TripIssueIgnoreView {
  return {
    active: doc.active,
    issueKey: doc.issueKey,
    issueTitle: doc.issueTitle,
    note: doc.note,
    ignoredByEmail: doc.ignoredByEmail,
    ignoredAt: doc.ignoredAt.toISOString(),
    restoredByEmail: doc.restoredByEmail,
    restoredAt: doc.restoredAt?.toISOString(),
  };
}

async function appendAudit(input: {
  tmsLoadId: Types.ObjectId;
  openroadLoadId: number;
  action: "ignored" | "restored";
  issueKey?: string;
  issueTitle?: string;
  note: string;
  actorEmail: string;
}) {
  await TmsLoadIssueIgnoreAuditModel.create({
    tmsLoadId: input.tmsLoadId,
    openroadLoadId: input.openroadLoadId,
    action: input.action,
    issueKey: input.issueKey,
    issueTitle: input.issueTitle,
    note: input.note,
    actorEmail: input.actorEmail,
  });
}

export async function listActiveIssueIgnoresForLoadIds(loadIds: Types.ObjectId[]) {
  if (loadIds.length === 0) {
    return new Map<string, TripIssueIgnoreView>();
  }

  const rows = await TmsLoadIssueIgnoreModel.find({
    tmsLoadId: { $in: loadIds },
    active: true,
  }).lean();

  const map = new Map<string, TripIssueIgnoreView>();
  for (const row of rows) {
    map.set(String(row.tmsLoadId), toIgnoreView(row));
  }
  return map;
}

const WHOLE_LOAD_IGNORE_KEY = "load";
const WHOLE_LOAD_IGNORE_TITLE = "Ignored from Issues";

export async function ignoreLoadFromIssues(loadId: string, note: string, actor?: RequestUser | null) {
  const actorEmail = requireActorEmail(actor);
  const trimmedNote = note.trim();
  if (trimmedNote.length < 3) {
    throw new HttpError("Enter a short reason for ignoring this load (at least 3 characters).", 400);
  }

  const load = await findActiveLoadByIdentifier(loadId);
  if (!load) {
    throw new HttpError("Active load not found", 404);
  }

  const now = new Date();
  const tmsLoadId = load._id as Types.ObjectId;

  const existing = await TmsLoadIssueIgnoreModel.findOne({ tmsLoadId }).lean();
  if (existing?.active) {
    throw new HttpError("This load is already ignored. Restore it first if you need to change the reason.", 409);
  }

  const doc = await TmsLoadIssueIgnoreModel.findOneAndUpdate(
    { tmsLoadId },
    {
      $set: {
        openroadLoadId: load.openroadLoadId,
        active: true,
        issueKey: WHOLE_LOAD_IGNORE_KEY,
        issueTitle: WHOLE_LOAD_IGNORE_TITLE,
        note: trimmedNote,
        ignoredByEmail: actorEmail,
        ignoredAt: now,
        restoredByEmail: undefined,
        restoredAt: undefined,
      },
    },
    { upsert: true, new: true },
  ).lean();

  await appendAudit({
    tmsLoadId,
    openroadLoadId: load.openroadLoadId,
    action: "ignored",
    issueKey: WHOLE_LOAD_IGNORE_KEY,
    issueTitle: WHOLE_LOAD_IGNORE_TITLE,
    note: trimmedNote,
    actorEmail,
  });

  return toIgnoreView(doc);
}

/** @deprecated Use ignoreLoadFromIssues — kept for backwards compatibility. */
export async function ignoreTripIssueForLoad(
  loadId: string,
  input: { issueKey: string; issueTitle: string; note: string },
  actor?: RequestUser | null,
) {
  return ignoreLoadFromIssues(loadId, input.note, actor);
}

export async function restoreIgnoredLoad(loadId: string, note: string, actor?: RequestUser | null) {
  const actorEmail = requireActorEmail(actor);
  const load = await findActiveLoadByIdentifier(loadId);
  if (!load) {
    throw new HttpError("Active load not found", 404);
  }

  const tmsLoadId = load._id as Types.ObjectId;
  const existing = await TmsLoadIssueIgnoreModel.findOne({ tmsLoadId, active: true }).lean();
  if (!existing) {
    throw new HttpError("This load is not ignored.", 404);
  }

  const restoreNote = note.trim() || "Restored to Issues";
  const now = new Date();

  await TmsLoadIssueIgnoreModel.updateOne(
    { _id: existing._id },
    {
      $set: {
        active: false,
        restoredByEmail: actorEmail,
        restoredAt: now,
      },
    },
  );

  await appendAudit({
    tmsLoadId,
    openroadLoadId: load.openroadLoadId,
    action: "restored",
    issueKey: existing.issueKey,
    issueTitle: existing.issueTitle,
    note: restoreNote,
    actorEmail,
  });

  return { restored: true as const };
}