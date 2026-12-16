/**
 * One-pass import of unseen pricing inbox messages (Love's, UT322, etc.).
 * Usage: cross-env APP_ENV=local npx tsx scripts/import-price-inbox-unseen.ts
 */
import { connectDatabase } from "../src/config/database";
import { getPriceInboxConfig } from "../src/modules/station/services/price-inbox-config";
import { buildPriceInboxSearchQuery, processPriceInboxMessage } from "../src/modules/station/services/price-inbox.service";

async function main() {
  const config = getPriceInboxConfig();
  if (!config) {
    console.error("Price inbox is not configured");
    process.exit(1);
  }

  await connectDatabase();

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
  const uids = await client.search(buildPriceInboxSearchQuery(), { uid: true });
  let handled = 0;
  let imported = 0;
  let skipped = 0;
  let ignored = 0;

  for (const uid of uids ?? []) {
    const message = await client.fetchOne(uid, { envelope: true, source: true }, { uid: true });
    if (message === false || !message.source) {
      continue;
    }

    const result = await processPriceInboxMessage(message.source, config);
    if (result.handled) {
      handled += 1;
      imported += result.imported;
      skipped += result.skipped;
      await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
      console.log(
        `UID ${uid} · ${message.envelope?.subject ?? ""} · imported ${result.imported}, skipped ${result.skipped}`,
      );
    } else {
      ignored += 1;
    }
  }

  console.log(`Done · handled ${handled}, ignored ${ignored}, imported files ${imported}, skipped files ${skipped}`);
  await client.logout();
  process.exit(0);
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});