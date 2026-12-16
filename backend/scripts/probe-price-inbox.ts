/**
 * Read-only audit of pricing@ inbox — lists subjects, senders, and attachments.
 * Usage: cross-env APP_ENV=local npx tsx scripts/probe-price-inbox.ts
 */
import { simpleParser } from "mailparser";
import { getPriceInboxConfig } from "../src/modules/station/services/price-inbox-config";
import { pickExcelPriceAttachments } from "../src/modules/station/services/price-inbox-attachment";

async function main() {
  const config = getPriceInboxConfig();
  if (!config) {
    console.error("Set PRICE_INBOX_USER and PRICE_INBOX_PASSWORD in .env.local or .env.prod");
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
  const take = Math.min(total, 40);
  const start = Math.max(1, total - take + 1);
  const range = `${start}:${total}`;

  console.log(`INBOX ${config.user}: ${total} message(s), listing ${range}\n`);

  const listed: Array<{
    uid: number;
    subject: string;
    from: string;
    date: string;
    seen: boolean;
    excelFiles: string[];
    otherFiles: string[];
  }> = [];

  for await (const item of client.fetch(range, { uid: true, envelope: true, flags: true, source: true })) {
    if (!item.source) {
      continue;
    }

    const parsed = await simpleParser(item.source);
    const excel = pickExcelPriceAttachments(parsed.attachments).map((a) => a.filename ?? "?");
    const other = parsed.attachments
      .filter((a) => !excel.includes(a.filename ?? ""))
      .map((a) => a.filename ?? a.contentType ?? "?");

    listed.push({
      uid: item.uid,
      subject: parsed.subject ?? "(no subject)",
      from: parsed.from?.text ?? "(unknown)",
      date: parsed.date?.toISOString() ?? "",
      seen: item.flags?.has("\\Seen") ?? false,
      excelFiles: excel,
      otherFiles: other,
    });
  }

  listed.sort((a, b) => a.date.localeCompare(b.date));

  const subjects = new Set<string>();
  for (const row of listed) {
    subjects.add(row.subject);
    console.log("---");
    console.log(`UID ${row.uid} · ${row.seen ? "read" : "unread"}`);
    console.log(`Date: ${row.date}`);
    console.log(`From: ${row.from}`);
    console.log(`Subject: ${row.subject}`);
    console.log(`Excel: ${row.excelFiles.length ? row.excelFiles.join(", ") : "(none)"}`);
    if (row.otherFiles.length) {
      console.log(`Other attachments: ${row.otherFiles.join(", ")}`);
    }
  }

  console.log("\n=== Unique subjects (set PRICE_INBOX_SUBJECT to comma-separated phrases) ===");
  for (const s of [...subjects].sort()) {
    console.log(`- ${s}`);
  }

  await client.logout();
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});