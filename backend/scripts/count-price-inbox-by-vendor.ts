/**
 * Count pricing inbox messages by vendor (subject phrase match).
 * Usage: APP_ENV=prod npx tsx scripts/count-price-inbox-by-vendor.ts
 */
import { simpleParser } from "mailparser";
import { getPriceInboxConfig } from "../src/modules/station/services/price-inbox-config";
import {
  pickExcelPriceAttachments,
  shouldProcessPricingInboxMessage,
} from "../src/modules/station/services/price-inbox-attachment";
import { isSappBrosPricingSubject } from "../src/modules/station/services/sapp-bros-price-mail";

const VENDOR_RULES = [
  { key: "loves", label: "Love's", test: (s: string) => /loves daily price discounts/i.test(s) },
  { key: "ut322", label: "AMBEST / UT322", test: (s: string) => /ambest estimated prices/i.test(s) },
  {
    key: "pilot",
    label: "Pilot Flying J",
    test: (s: string) =>
      /price quote\s*-\s*pilot flying j/i.test(s) || /pilot travel centers fuel statement/i.test(s),
  },
  { key: "sapp_bros", label: "Sapp Bros", test: (s: string) => isSappBrosPricingSubject(s) },
] as const;

async function main() {
  const config = getPriceInboxConfig();
  if (!config) {
    console.error("Price inbox not configured");
    process.exit(1);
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
  const mailbox = await client.mailboxOpen("INBOX");
  const total = mailbox.exists ?? 0;

  const counts = Object.fromEntries(VENDOR_RULES.map((v) => [v.key, { matched: 0, withExcel: 0, bodyOnly: 0 }])) as Record<
    (typeof VENDOR_RULES)[number]["key"],
    { matched: number; withExcel: number; bodyOnly: number }
  >;

  let pricingTotal = 0;
  let otherInbox = 0;

  if (total > 0) {
    for await (const item of client.fetch("1:*", { uid: true, source: true })) {
      if (!item.source) {
        continue;
      }
      const parsed = await simpleParser(item.source);
      const subject = parsed.subject ?? "";
      const from = parsed.from?.text;

      if (
        !shouldProcessPricingInboxMessage({
          subject,
          from,
          subjectPhrases: config.subjectPhrases,
        })
      ) {
        otherInbox += 1;
        continue;
      }

      pricingTotal += 1;
      const excel = pickExcelPriceAttachments(parsed.attachments).length;
      const vendor = VENDOR_RULES.find((v) => v.test(subject));
      if (!vendor) {
        continue;
      }
      counts[vendor.key].matched += 1;
      if (excel > 0) {
        counts[vendor.key].withExcel += 1;
      } else if (vendor.key === "sapp_bros" && parsed.text) {
        counts[vendor.key].bodyOnly += 1;
      }
    }
  }

  await client.logout();

  console.log(JSON.stringify({ inboxTotal: total, pricingEmails: pricingTotal, otherInbox, byVendor: counts }, null, 2));
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});