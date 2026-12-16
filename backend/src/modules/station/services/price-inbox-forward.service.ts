import { simpleParser } from "mailparser";
import { env } from "../../../config/env";
import { createMailTransporter, getEmailConfig } from "../../mail-config/services/mail-config.service";
import { PriceInboxForwardModel } from "../models/price-inbox-forward.model";

function isDuplicateKeyError(error: unknown) {
  return Boolean(error && typeof error === "object" && "code" in error && error.code === 11000);
}

export async function sendPricingInboxForwardEmail(
  source: Buffer,
  options?: { subjectPrefix?: string },
) {
  const to = env.PRICE_INBOX_FORWARD_TO?.trim();
  if (!to) {
    throw new Error("PRICE_INBOX_FORWARD_TO is not set");
  }

  const emailConfig = getEmailConfig();
  if (!emailConfig) {
    throw new Error("SMTP is not configured");
  }

  const parsed = await simpleParser(source);
  const subject = parsed.subject ?? "(no subject)";
  const base = /^fwd:/i.test(subject) ? subject : `Fwd: ${subject}`;
  const forwardSubject = options?.subjectPrefix ? `${options.subjectPrefix}${base}` : base;
  const transporter = createMailTransporter(emailConfig);

  await transporter.sendMail({
    from: `"${emailConfig.fromName}" <${emailConfig.username}>`,
    to,
    subject: forwardSubject,
    text: parsed.text || undefined,
    html: typeof parsed.html === "string" ? parsed.html : undefined,
    attachments: parsed.attachments.map((attachment) => ({
      filename: attachment.filename,
      content: attachment.content,
      contentType: attachment.contentType,
    })),
  });
}

export async function forwardPricingInboxMessage(source: Buffer, messageId: string) {
  if (!env.PRICE_INBOX_FORWARD_TO?.trim()) {
    return;
  }

  if (!getEmailConfig()) {
    console.warn("Price inbox forward skipped — SMTP is not configured");
    return;
  }

  try {
    await PriceInboxForwardModel.create({ messageId, forwardedAt: new Date() });
  } catch (error) {
    if (isDuplicateKeyError(error)) {
      return;
    }
    throw error;
  }

  try {
    await sendPricingInboxForwardEmail(source);
  } catch (error) {
    await PriceInboxForwardModel.deleteOne({ messageId });
    console.warn("Price inbox forward failed", error);
  }
}