import { simpleParser } from "mailparser";
import { env } from "../../../config/env";
import { HttpError } from "../../../utils/http-error";
import { FuelStationModel } from "../models/fuel-station.model";
import {
  PriceInboxEventModel,
  type PriceInboxEventDocument,
  type PriceInboxEventStatus,
} from "../models/price-inbox-event.model";
import { activateDuePartnerPrices, importParsedPartnerPrices, importPartnerPriceFile } from "./partner-price-import.service";
import {
  isSappBrosPricingSubject,
  parseSappBrosPricingBody,
} from "./sapp-bros-price-mail";
import {
  attachmentBuffer,
  pickExcelPriceAttachments,
  priceInboxMissingAttachmentMessage,
  priceInboxNoAttachmentFileName,
  shouldProcessPricingInboxMessage,
} from "./price-inbox-attachment";
import { getPriceInboxConfig, type PriceInboxConfig } from "./price-inbox-config";
import { forwardPricingInboxMessage } from "./price-inbox-forward.service";

function isDuplicateKeyError(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

function inboxSkipStatus(error: unknown): PriceInboxEventStatus {
  if (error instanceof HttpError && (error.statusCode === 400 || error.statusCode === 409)) {
    return "skipped";
  }

  return "failed";
}

function inboxErrorMessage(error: unknown) {
  if (error instanceof HttpError) {
    return error.message;
  }

  if (error instanceof Error) {
    return error.message;
  }

  return "Price inbox import failed";
}

async function claimInboxAttachment(
  input: {
    messageId: string;
    fileName: string;
    subject: string;
    emailReceivedAt?: Date;
  },
  catchUp = false,
) {
  const existing = await PriceInboxEventModel.findOne({
    messageId: input.messageId,
    fileName: input.fileName,
  }).lean();

  if (existing?.status === "imported" || (existing?.status === "pending" && !catchUp)) {
    return false;
  }

  if (existing && !catchUp && existing.status !== "processing" && existing.status !== "skipped") {
    return false;
  }

  if (!existing) {
    try {
      await PriceInboxEventModel.create({
        messageId: input.messageId,
        fileName: input.fileName,
        subject: input.subject,
        status: "processing",
        emailReceivedAt: input.emailReceivedAt,
        processedAt: new Date(),
      });
      return true;
    } catch (error) {
      if (isDuplicateKeyError(error)) {
        return false;
      }
      throw error;
    }
  }

  return true;
}

async function finishInboxEvent(
  messageId: string,
  fileName: string,
  update: Pick<
    PriceInboxEventDocument,
    "status" | "partner" | "effectiveOn" | "stationCount" | "errorMessage"
  >,
) {
  await PriceInboxEventModel.updateOne(
    { messageId, fileName },
    {
      $set: {
        ...update,
        processedAt: new Date(),
      },
    },
  );
}

async function finishImportedOrPending(
  messageId: string,
  fileName: string,
  result: Awaited<ReturnType<typeof importParsedPartnerPrices>>,
) {
  await finishInboxEvent(messageId, fileName, {
    status: result.status === "pending" ? "pending" : "imported",
    partner: result.partner,
    effectiveOn: result.effectiveOn,
    stationCount: result.stationCount,
    errorMessage: result.status === "pending" ? "Held until the Arizona effective date." : undefined,
  });
}

async function importSappBrosInboxEmail(input: {
  messageId: string;
  subject: string;
  text: string;
  emailReceivedAt?: Date;
  catchUp?: boolean;
}): Promise<PriceInboxProcessResult> {
  const sheet = parseSappBrosPricingBody(input.subject, input.text);
  const fileName = `Sapp Bros ${sheet.effectiveOn}.email`;

  const claimed = await claimInboxAttachment(
    {
      messageId: input.messageId,
      fileName,
      subject: input.subject,
      emailReceivedAt: input.emailReceivedAt,
    },
    input.catchUp,
  );
  if (!claimed) {
    const prior = await PriceInboxEventModel.findOne({ messageId: input.messageId, fileName }).lean();
    return {
      imported: prior?.status === "imported" ? 1 : 0,
      skipped: prior?.status === "imported" ? 0 : 1,
      handled: true,
    };
  }

  try {
    const result = await importParsedPartnerPrices({
      ...sheet,
      fileName,
      messageId: input.messageId,
      subject: input.subject,
      emailReceivedAt: input.emailReceivedAt,
    });
    await finishImportedOrPending(input.messageId, fileName, result);
    return { imported: result.status === "imported" ? 1 : 0, skipped: 0, handled: true };
  } catch (error) {
    await finishInboxEvent(input.messageId, fileName, {
      status: inboxSkipStatus(error),
      errorMessage: inboxErrorMessage(error),
    });
    return { imported: 0, skipped: 1, handled: true };
  }
}

async function importOneInboxAttachment(input: {
  messageId: string;
  subject: string;
  fileName: string;
  buffer: Buffer;
  emailReceivedAt?: Date;
  catchUp?: boolean;
}) {
  const claimed = await claimInboxAttachment(input, input.catchUp);
  if (!claimed) {
    return;
  }

  try {
    const result = await importPartnerPriceFile({
      fileName: input.fileName,
      buffer: input.buffer,
      subject: input.subject,
      messageId: input.messageId,
      emailReceivedAt: input.emailReceivedAt,
    });

    await finishImportedOrPending(input.messageId, input.fileName, result);
  } catch (error) {
    await finishInboxEvent(input.messageId, input.fileName, {
      status: inboxSkipStatus(error),
      errorMessage: inboxErrorMessage(error),
    });
  }
}

export type PriceInboxProcessResult = {
  imported: number;
  skipped: number;
  handled: boolean;
};

export async function processPriceInboxMessage(
  source: Buffer,
  config: PriceInboxConfig,
  options: { catchUp?: boolean; forward?: boolean } = {},
): Promise<PriceInboxProcessResult> {
  const parsed = await simpleParser(source);
  const subject = parsed.subject ?? "";
  const messageId = parsed.messageId ?? `${parsed.date?.toISOString() ?? "unknown"}:${subject}`;
  const emailReceivedAt = parsed.date ?? undefined;
  const from = parsed.from?.text;
  const catchUp = Boolean(options.catchUp);

  if (
    !shouldProcessPricingInboxMessage({
      subject,
      from,
      subjectPhrases: config.subjectPhrases,
    })
  ) {
    return { imported: 0, skipped: 0, handled: false };
  }

  const excelAttachments = pickExcelPriceAttachments(parsed.attachments);
  if (excelAttachments.length === 0) {
    if (isSappBrosPricingSubject(subject) && parsed.text) {
      const result = await importSappBrosInboxEmail({
        messageId,
        subject,
        text: parsed.text,
        emailReceivedAt,
        catchUp,
      });
      if (options.forward !== false) {
        await forwardPricingInboxMessage(source, messageId);
      }
      return result;
    }

    const fileName = priceInboxNoAttachmentFileName();
    const claimed = await claimInboxAttachment({ messageId, fileName, subject, emailReceivedAt }, catchUp);
    if (claimed) {
      await finishInboxEvent(messageId, fileName, {
        status: "no_attachment",
        errorMessage: priceInboxMissingAttachmentMessage(subject),
      });
    }
    if (options.forward !== false) {
      await forwardPricingInboxMessage(source, messageId);
    }
    return { imported: 0, skipped: 0, handled: true };
  }

  let imported = 0;
  let skipped = 0;

  for (const attachment of excelAttachments) {
    const fileName = attachment.filename?.trim() ?? "price.xls";
    const buffer = attachmentBuffer(attachment);
    if (!buffer) {
      continue;
    }

    await importOneInboxAttachment({
      messageId,
      subject,
      fileName,
      buffer,
      emailReceivedAt,
      catchUp,
    });
    const done = await PriceInboxEventModel.findOne({ messageId, fileName }).lean();
    if (done?.status === "imported") {
      imported += 1;
    } else {
      skipped += 1;
    }
  }

  if (options.forward !== false) {
    await forwardPricingInboxMessage(source, messageId);
  }
  return { imported, skipped, handled: true };
}

export function buildPriceInboxSearchQuery() {
  return { seen: false };
}

export async function catchUpPriceInbox() {
  const config = getPriceInboxConfig();
  if (!config) {
    return { processed: 0 };
  }

  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: config.host,
    port: 993,
    secure: true,
    auth: { user: config.user, pass: config.password },
    logger: false,
  });

  await client.connect();
  await client.mailboxOpen("INBOX");
  const uids = await client.search({ all: true }, { uid: true });
  let processed = 0;

  for (const uid of uids ?? []) {
    const message = await client.fetchOne(uid, { source: true }, { uid: true });
    if (message === false || !message.source) {
      continue;
    }

    const result = await processPriceInboxMessage(message.source, config, { catchUp: true, forward: false });
    if (result.handled) {
      processed += 1;
      await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
    }
  }

  await client.logout();
  await activateDuePartnerPrices();
  await markActivatedInboxEvents();
  return { processed };
}

async function markActivatedInboxEvents() {
  const pendingEvents = await PriceInboxEventModel.find({ status: "pending" }).lean();
  for (const event of pendingEvents) {
    const stillPending = await PriceInboxEventModel.findOne({
      _id: event._id,
      status: "pending",
    }).lean();
    if (!stillPending || !event.partner || !event.effectiveOn) {
      continue;
    }

    const imported = await PriceInboxEventModel.findOne({
      partner: event.partner,
      effectiveOn: event.effectiveOn,
      status: "imported",
    }).lean();
    if (imported) {
      continue;
    }

    const live = await FuelStationModel.findOne({
      partner: event.partner,
      priceEffectiveOn: event.effectiveOn,
      isActive: true,
    }).lean();
    if (live) {
      await finishInboxEvent(event.messageId, event.fileName, {
        status: "imported",
        partner: event.partner,
        effectiveOn: event.effectiveOn,
        stationCount: event.stationCount,
      });
    }
  }
}

export async function activateDuePartnerPricesAndInbox() {
  const result = await activateDuePartnerPrices();
  await markActivatedInboxEvents();
  return result;
}

export async function listRecentPriceInboxEvents(limit = 20) {
  const items = await PriceInboxEventModel.find({ status: { $ne: "processing" } })
    .sort({ processedAt: -1 })
    .limit(limit)
    .lean();

  return items.map((item) => toPriceInboxEventView(item));
}

function toPriceInboxEventView(record: {
  messageId: string;
  fileName: string;
  subject: string;
  status: PriceInboxEventStatus;
  partner?: PriceInboxEventDocument["partner"];
  effectiveOn?: string;
  stationCount?: number;
  errorMessage?: string;
  emailReceivedAt?: Date;
  processedAt: Date;
}) {
  return {
    messageId: record.messageId,
    fileName: record.fileName,
    subject: record.subject,
    status: record.status,
    partner: record.partner,
    effectiveOn: record.effectiveOn,
    stationCount: record.stationCount,
    errorMessage: record.errorMessage,
    emailReceivedAt: record.emailReceivedAt?.toISOString(),
    processedAt: record.processedAt.toISOString(),
  };
}

export function isPriceInboxWatcherEnabled(schedulerEnabled: boolean) {
  return schedulerEnabled && getPriceInboxConfig() !== null && env.NODE_ENV !== "test";
}
