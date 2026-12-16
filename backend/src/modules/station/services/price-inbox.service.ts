import { simpleParser } from "mailparser";
import { env } from "../../../config/env";
import { HttpError } from "../../../utils/http-error";
import {
  PriceInboxEventModel,
  type PriceInboxEventDocument,
  type PriceInboxEventStatus,
} from "../models/price-inbox-event.model";
import { importParsedPartnerPrices, importPartnerPriceFile } from "./partner-price-import.service";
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

async function claimInboxAttachment(input: {
  messageId: string;
  fileName: string;
  subject: string;
  emailReceivedAt?: Date;
}) {
  const existing = await PriceInboxEventModel.findOne({
    messageId: input.messageId,
    fileName: input.fileName,
  }).lean();

  if (existing && existing.status !== "processing") {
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

async function importSappBrosInboxEmail(input: {
  messageId: string;
  subject: string;
  text: string;
  emailReceivedAt?: Date;
}): Promise<PriceInboxProcessResult> {
  const sheet = parseSappBrosPricingBody(input.subject, input.text);
  const fileName = `Sapp Bros ${sheet.effectiveOn}.email`;

  const prior = await PriceInboxEventModel.findOne({ messageId: input.messageId, fileName }).lean();
  if (prior && prior.status !== "processing") {
    return {
      imported: prior.status === "imported" ? 1 : 0,
      skipped: prior.status === "imported" ? 0 : 1,
      handled: true,
    };
  }

  const claimed = await claimInboxAttachment({
    messageId: input.messageId,
    fileName,
    subject: input.subject,
    emailReceivedAt: input.emailReceivedAt,
  });
  if (!claimed) {
    return { imported: 0, skipped: 1, handled: true };
  }

  try {
    const result = await importParsedPartnerPrices({ ...sheet, fileName });
    await finishInboxEvent(input.messageId, fileName, {
      status: "imported",
      partner: result.partner,
      effectiveOn: result.effectiveOn,
      stationCount: result.stationCount,
    });
    return { imported: 1, skipped: 0, handled: true };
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
}) {
  const claimed = await claimInboxAttachment(input);
  if (!claimed) {
    return;
  }

  try {
    const result = await importPartnerPriceFile({
      fileName: input.fileName,
      buffer: input.buffer,
    });

    await finishInboxEvent(input.messageId, input.fileName, {
      status: "imported",
      partner: result.partner,
      effectiveOn: result.effectiveOn,
      stationCount: result.stationCount,
    });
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
): Promise<PriceInboxProcessResult> {
  const parsed = await simpleParser(source);
  const subject = parsed.subject ?? "";
  const messageId = parsed.messageId ?? `${parsed.date?.toISOString() ?? "unknown"}:${subject}`;
  const emailReceivedAt = parsed.date ?? undefined;
  const from = parsed.from?.text;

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
      });
      await forwardPricingInboxMessage(source, messageId);
      return result;
    }

    const fileName = priceInboxNoAttachmentFileName();
    const claimed = await claimInboxAttachment({ messageId, fileName, subject, emailReceivedAt });
    if (claimed) {
      await finishInboxEvent(messageId, fileName, {
        status: "no_attachment",
        errorMessage: priceInboxMissingAttachmentMessage(subject),
      });
    }
    await forwardPricingInboxMessage(source, messageId);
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

    const prior = await PriceInboxEventModel.findOne({ messageId, fileName }).lean();
    if (prior && prior.status !== "processing") {
      if (prior.status === "imported") {
        imported += 1;
      } else {
        skipped += 1;
      }
      continue;
    }

    await importOneInboxAttachment({ messageId, subject, fileName, buffer, emailReceivedAt });
    const done = await PriceInboxEventModel.findOne({ messageId, fileName }).lean();
    if (done?.status === "imported") {
      imported += 1;
    } else {
      skipped += 1;
    }
  }

  await forwardPricingInboxMessage(source, messageId);
  return { imported, skipped, handled: true };
}

export function buildPriceInboxSearchQuery() {
  return { seen: false };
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