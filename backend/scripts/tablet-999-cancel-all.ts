/**
 * Delete/cancel all Trip Management trips assigned to CoPilot tablet 999.
 * Usage: cross-env APP_ENV=local npx tsx scripts/tablet-999-cancel-all.ts
 */
import { deleteTrip, normalizeTripStatus, searchTripsByDriverId } from "../src/integrations/trip-management";

const TABLET_ID = "999";
const TERMINAL = new Set(["Completed", "Canceled", "Deleted"]);

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function main() {
  const results: Array<{ alkTripId: string; before: string; ok: boolean; detail: string }> = [];

  for (let round = 1; round <= 3; round += 1) {
    const trips = await searchTripsByDriverId(TABLET_ID);
    const pending = trips.filter(
      (trip) => trip.alkTripId != null && !TERMINAL.has(normalizeTripStatus(trip.tripStatus)),
    );
    if (pending.length === 0) {
      break;
    }

    console.log(`Round ${round}: removing ${pending.length} trip(s) on tablet ${TABLET_ID}`);
    for (const trip of pending) {
      const alkTripId = String(trip.alkTripId);
      const before = normalizeTripStatus(trip.tripStatus);
      try {
        await deleteTrip(alkTripId);
        results.push({ alkTripId, before, ok: true, detail: "deleted" });
      } catch (error) {
        const detail = error instanceof Error ? error.message : String(error);
        results.push({ alkTripId, before, ok: false, detail });
      }
    }
    await sleep(2000);
  }

  const after = await searchTripsByDriverId(TABLET_ID);
  const remaining = after.map((trip) => ({
    alkTripId: trip.alkTripId,
    status: normalizeTripStatus(trip.tripStatus),
    name: trip.name ?? "",
    stops: (trip.stops ?? []).length,
  }));

  console.log(JSON.stringify({ results, remaining }, null, 2));

  const blocking = remaining.filter((trip) => !TERMINAL.has(trip.status));
  if (blocking.length > 0) {
    console.warn(`Warning: ${blocking.length} non-terminal trip(s) still assigned to tablet ${TABLET_ID}.`);
    process.exit(1);
  }

  console.log(`All trips on tablet ${TABLET_ID} are cleared or terminal.`);
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});