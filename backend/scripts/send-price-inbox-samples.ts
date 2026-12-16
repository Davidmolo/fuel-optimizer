/**
 * Forwards one recent pricing email per vendor to PRICE_INBOX_FORWARD_TO.
 * Usage: cross-env APP_ENV=local npx tsx scripts/send-price-inbox-samples.ts
 */
import { env } from "../src/config/env";
import { getPriceInboxConfig } from "../src/modules/station/services/price-inbox-config";
import { sendPricingInboxForwardEmail } from "../src/modules/station/services/price-inbox-forward.service";

const VENDOR_SAMPLES = [
  { label: "Love's", subject: "Loves Daily Price Discounts" },
  { label: "UT322", subject: "AMBEST Estimated Prices" },
  { label: "Pilot", subject: "Price Quote - Pilot Flying J" },
  { label: "Sapp Bros", subject: "Sapp Bros Pricing" },
] as const;

async function main() {
  const inbox = getPriceInboxConfig();
  const to = env.PRICE_INBOX_FORWARD_TO?.trim();
  if (!inbox || !to) {
    console.error("Set PRICE_INBOX_* and PRICE_INBOX_FORWARD_TO");
    process.exit(1);
  }

  const { ImapFlow } = await import("imapflow");
  const client = new ImapFlow({
    host: inbox.host,
    port: 993,
    secure: true,
    auth: { user: inbox.user, pass: inbox.password },
    logger: false,
  });

  await client.connect();
  await client.mailboxOpen("INBOX");

  for (const vendor of VENDOR_SAMPLES) {
    const uids = await client.search({ subject: vendor.subject }, { uid: true });
    const uid = uids?.[uids.length - 1];
    if (!uid) {
      console.warn(`No mail found for ${vendor.label}`);
      continue;
    }

    const message = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
    if (message === false || !message.source) {
      console.warn(`Could not read UID ${uid} (${vendor.label})`);
      continue;
    }

    await sendPricingInboxForwardEmail(message.source, {
      subjectPrefix: `[Sample ${vendor.label}] `,
    });
    console.log(`Sent ${vendor.label} · UID ${uid} · ${message.envelope?.subject ?? ""}`);
  }

  await client.logout();
  console.log(`Done — check ${to}`);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});