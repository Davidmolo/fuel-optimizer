import type { Attachment } from "mailparser";

const NO_ATTACHMENT_FILE_NAME = "(no attachment)";

const DEFAULT_VENDOR_SUBJECT_MARKERS = [
  "loves daily price",
  "ambest estimated",
  "price quote - pilot",
  "pilot travel centers fuel statement",
  "sapp bros pricing",
] as const;

export function priceInboxNoAttachmentFileName() {
  return NO_ATTACHMENT_FILE_NAME;
}

export function subjectMatchesPricingInbox(subject: string | undefined, phrases: string[]) {
  if (phrases.length === 0) {
    return matchesDefaultPricingSubject(subject);
  }

  const haystack = (subject ?? "").toLowerCase();
  return phrases.some((phrase) => haystack.includes(phrase.trim().toLowerCase()));
}

function matchesDefaultPricingSubject(subject: string | undefined) {
  const haystack = (subject ?? "").toLowerCase();
  return DEFAULT_VENDOR_SUBJECT_MARKERS.some((marker) => haystack.includes(marker));
}

export function isPricingInboxNoise(subject: string | undefined, from: string | undefined) {
  const fromLower = (from ?? "").toLowerCase();
  const sub = (subject ?? "").toLowerCase();

  if (!fromLower.includes("google.com")) {
    return false;
  }

  return (
    sub.includes("security alert") ||
    sub.includes("verification") ||
    sub.includes("2-step") ||
    sub.includes("2 step")
  );
}

export function shouldProcessPricingInboxMessage(input: {
  subject?: string;
  from?: string;
  subjectPhrases: string[];
}) {
  if (isPricingInboxNoise(input.subject, input.from)) {
    return false;
  }

  return subjectMatchesPricingInbox(input.subject, input.subjectPhrases);
}

export function priceInboxMissingAttachmentMessage(subject: string) {
  const sub = subject.toLowerCase();
  if (sub.includes("pilot") && (sub.includes("price quote") || sub.includes("fuel statement"))) {
    return "Pilot sends a download link only, not an Excel file. Download from the Pilot customer portal and upload manually.";
  }

  return "No Excel price attachment";
}

export function pickExcelPriceAttachments(attachments: Attachment[]) {
  return attachments.filter((attachment) => {
    const name = (attachment.filename ?? "").trim().toLowerCase();
    return name.endsWith(".xls") || name.endsWith(".xlsx");
  });
}

export function attachmentBuffer(attachment: Attachment): Buffer | null {
  if (!attachment.content || !Buffer.isBuffer(attachment.content)) {
    return null;
  }

  return attachment.content;
}