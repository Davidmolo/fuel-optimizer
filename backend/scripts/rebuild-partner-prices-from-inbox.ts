/**
 * Rebuild partner price collections from received pricing emails.
 * Usage: npx tsx scripts/rebuild-partner-prices-from-inbox.ts
 */
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { env } from "../src/config/env";
import { arizonaTodayIso } from "../src/utils/app-time";
import { FuelStationModel } from "../src/modules/station/models/fuel-station.model";
import { PartnerPriceDayModel } from "../src/modules/station/models/partner-price-day.model";
import { PartnerPriceImportModel } from "../src/modules/station/models/partner-price-import.model";
import { PartnerPricePendingModel } from "../src/modules/station/models/partner-price-pending.model";
import { PriceInboxEventModel } from "../src/modules/station/models/price-inbox-event.model";
import { currentPartnerPriceFilter } from "../src/modules/station/services/partner-price-current";
import { catchUpPriceInbox } from "../src/modules/station/services/price-inbox.service";

async function main() {
  if (process.env.APP_ENV === "prod" || env.MONGODB_URI.includes("mongodb.net")) {
    throw new Error("Rebuild is limited to the local database.");
  }

  await connectDatabase();
  const today = arizonaTodayIso();
  console.log(`Arizona today: ${today}`);

  const deletedStations = await FuelStationModel.deleteMany({ priceSource: "partner_file" });
  const deletedImports = await PartnerPriceImportModel.deleteMany({});
  const deletedEvents = await PriceInboxEventModel.deleteMany({});
  const deletedPending = await PartnerPricePendingModel.deleteMany({});
  const deletedDays = await PartnerPriceDayModel.deleteMany({});
  console.log(
    `Cleaned stations=${deletedStations.deletedCount} imports=${deletedImports.deletedCount} events=${deletedEvents.deletedCount} pending=${deletedPending.deletedCount} days=${deletedDays.deletedCount}`,
  );

  const catchUp = await catchUpPriceInbox();
  console.log(`Catch-up processed ${catchUp.processed} pricing messages`);

  const live = await FuelStationModel.find(currentPartnerPriceFilter()).lean();
  const byPartner = new Map<string, number>();
  for (const station of live) {
    byPartner.set(station.partner ?? "unknown", (byPartner.get(station.partner ?? "unknown") ?? 0) + 1);
  }

  console.log(`Live current stations: ${live.length}`);
  for (const [partner, count] of byPartner) {
    console.log(`  ${partner}: ${count}`);
  }

  const staleLive = await FuelStationModel.countDocuments({
    priceSource: "partner_file",
    isActive: true,
    $or: [{ priceEffectiveOn: { $gt: today } }, { priceEffectiveThrough: { $lt: today } }, { priceEffectiveThrough: { $exists: false } }],
  });
  const pending = await PartnerPricePendingModel.find({}).lean();
  const days = await PartnerPriceDayModel.find({}).sort({ effectiveOn: 1 }).lean();
  console.log(`Stale active partner stations: ${staleLive}`);
  console.log(`Pending sheets: ${pending.map((sheet) => `${sheet.partner} ${sheet.effectiveOn}`).join(", ") || "none"}`);
  console.log(`Daily snapshots: ${days.length}`);

  if (live.length === 0) {
    throw new Error("Rebuild produced no current Arizona prices");
  }

  await mongoose.disconnect();
}

main().catch(async (error) => {
  console.error(error);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});
