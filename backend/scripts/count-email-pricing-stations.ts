import { connectDatabase } from "../src/config/database";
import { FuelStationModel, PARTNER_PRICE_PARTNERS } from "../src/modules/station/models/fuel-station.model";
import { PartnerPriceImportModel } from "../src/modules/station/models/partner-price-import.model";
import { partnerPriceLabel } from "../src/modules/station/services/partner-price-file";

async function main() {
  await connectDatabase();

  const latestImports = await Promise.all(
    PARTNER_PRICE_PARTNERS.map(async (partner) => {
      const record = await PartnerPriceImportModel.findOne({ partner })
        .sort({ effectiveOn: -1, uploadedAt: -1 })
        .lean();
      return { partner, record };
    }),
  );

  console.log("=== Latest email/file import (rows in sheet) ===\n");
  let sheetTotal = 0;
  for (const { partner, record } of latestImports) {
    const label = partnerPriceLabel(partner);
    if (!record) {
      console.log(`${label}: no import yet`);
      continue;
    }
    sheetTotal += record.stationCount;
    console.log(
      `${label}: ${record.stationCount} stations · effective ${record.effectiveOn} · ${record.fileName} · uploaded ${record.uploadedAt.toISOString()}`,
    );
  }
  console.log(`\nCombined rows on latest sheets (all partners): ${sheetTotal}\n`);

  console.log("=== Active stations in DB from inbox/uploads (partner_file) ===\n");
  let dbActiveTotal = 0;
  for (const partner of PARTNER_PRICE_PARTNERS) {
    const active = await FuelStationModel.countDocuments({
      partner,
      priceSource: "partner_file",
      isActive: true,
    });
    const all = await FuelStationModel.countDocuments({
      partner,
      priceSource: "partner_file",
    });
    dbActiveTotal += active;
    console.log(`${partnerPriceLabel(partner)}: ${active} active (${all} total including deactivated)`);
  }
  console.log(`\nActive partner-file stations (sum of partners): ${dbActiveTotal}`);

  const emailPartners = ["loves", "ut322", "sapp_bros"] as const;
  const emailActive = await FuelStationModel.countDocuments({
    partner: { $in: [...emailPartners] },
    priceSource: "partner_file",
    isActive: true,
  });
  console.log(`\nEmail-auto partners only (Love's + UT322 + Sapp Bros), active: ${emailActive}`);

  console.log("\n=== Email coverage (inbox subjects) ===");
  console.log("Love's · UT322 (AMBEST) · Sapp Bros: auto from inbox");
  console.log("Pilot: inbox matched but link-only — upload Excel manually until link import exists");
}

main().catch((error) => {
  console.error(error);
  process.exit(1);
});