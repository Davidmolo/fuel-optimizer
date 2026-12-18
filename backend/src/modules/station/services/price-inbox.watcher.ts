import type { ImapFlow } from "imapflow";
import { getPriceInboxConfig } from "./price-inbox-config";
import { buildPriceInboxSearchQuery, catchUpPriceInbox, processPriceInboxMessage } from "./price-inbox.service";

let running = false;
let loopPromise: Promise<void> | undefined;
let caughtUp = false;

async function loadImapFlow() {
  const module = await import("imapflow");
  return module.ImapFlow;
}

async function processUnseen(client: ImapFlow) {
  const config = getPriceInboxConfig();
  if (!config) {
    return;
  }

  const uids = await client.search(buildPriceInboxSearchQuery(), { uid: true });
  if (!uids || uids.length === 0) {
    return;
  }

  for (const uid of uids) {
    const message = await client.fetchOne(uid, { source: true }, { uid: true });
    if (message === false || !message.source) {
      continue;
    }

    const result = await processPriceInboxMessage(message.source, config);
    if (result.handled) {
      await client.messageFlagsAdd(uid, ["\\Seen"], { uid: true });
    }
  }
}

async function runPriceInboxLoop() {
  const config = getPriceInboxConfig();
  if (!config) {
    return;
  }

  const ImapFlow = await loadImapFlow();
  let backoffMs = 5_000;

  while (running) {
    const client = new ImapFlow({
      host: config.host,
      port: 993,
      secure: true,
      auth: { user: config.user, pass: config.password },
      logger: false,
    });
    client.on("error", (error) => {
      console.warn("Price inbox IMAP connection error", error);
      try {
        client.close();
      } catch {
        // ignore close errors after a connection failure
      }
    });

    try {
      await client.connect();
      await client.mailboxOpen("INBOX");
      if (!caughtUp) {
        await catchUpPriceInbox();
        caughtUp = true;
      }
      await processUnseen(client);
      backoffMs = 5_000;

      while (running) {
        await client.idle();
        await processUnseen(client);
      }
    } catch (error) {
      console.warn("Price inbox watcher error", error);
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 60_000);
    } finally {
      try {
        await client.logout();
      } catch {
        // connection already closed
      }
    }
  }
}

export function startPriceInboxWatcher() {
  if (running || !getPriceInboxConfig()) {
    if (!getPriceInboxConfig()) {
      console.log("Price inbox watcher disabled — set PRICE_INBOX_USER and PRICE_INBOX_PASSWORD");
    }
    return;
  }

  running = true;
  loopPromise = runPriceInboxLoop();
  loopPromise.catch((error) => {
    console.error("Price inbox watcher stopped", error);
  });
  console.log("Price inbox watcher started");
}

export async function stopPriceInboxWatcher() {
  if (!running) {
    return;
  }

  running = false;
  await loopPromise;
  loopPromise = undefined;
}