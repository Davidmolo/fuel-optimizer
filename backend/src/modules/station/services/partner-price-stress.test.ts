import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import path from "node:path";
import { after, before, describe, it } from "node:test";
import mongoose from "mongoose";
import { addIsoDays, arizonaTodayIso } from "../../../utils/app-time";
import { ensureContractSeed } from "../../contract/services/contract-bootstrap.service";
import { FuelStationModel } from "../models/fuel-station.model";
import { PartnerPriceDayModel } from "../models/partner-price-day.model";
import { PartnerPriceImportModel } from "../models/partner-price-import.model";
import { PartnerPricePendingModel } from "../models/partner-price-pending.model";
import { currentPartnerPriceFilter } from "./partner-price-current";
import { parsePartnerPriceFile } from "./partner-price-file";
import { activateDuePartnerPrices, importParsedPartnerPrices, importPartnerPriceFile } from "./partner-price-import.service";
import { parseSappBrosPricingBody } from "./sapp-bros-price-mail";

const uri = "mongodb://127.0.0.1:27017/fuel-optimizer-price-stress";
const samples = path.resolve(process.cwd(), "../Docs/pricing files");

function sample(name: string) {
  return readFileSync(path.join(samples, name));
}

describe("partner price stress", () => {
  before(async () => {
    await mongoose.connect(uri);
    await ensureContractSeed();
    await Promise.all([
      FuelStationModel.deleteMany({}),
      PartnerPriceDayModel.deleteMany({}),
      PartnerPriceImportModel.deleteMany({}),
      PartnerPricePendingModel.deleteMany({}),
    ]);
  });

  after(async () => {
    await mongoose.disconnect();
  });

  it("holds tomorrow, activates today, survives duplicates, and ignores a bad file", async () => {
    const today = arizonaTodayIso()!;
    const tomorrow = addIsoDays(today, 1)!;
    const yesterday = addIsoDays(today, -1)!;
    const loves = parsePartnerPriceFile("Blue Stallion LLC261111.xlsx", sample("Blue Stallion LLC261111.xlsx"));
    const ut322 = parsePartnerPriceFile("UT322-083020261111.xls", sample("UT322-083020261111.xls"));

    const held = await importParsedPartnerPrices({
      ...loves,
      effectiveOn: tomorrow,
      effectiveThrough: tomorrow,
      fileName: "loves-tomorrow.xlsx",
    });
    assert.equal(held.status, "pending");

    await Promise.all([
      importParsedPartnerPrices({ ...loves, effectiveOn: today, effectiveThrough: today, fileName: "loves-today.xlsx" }),
      importParsedPartnerPrices({ ...loves, effectiveOn: today, effectiveThrough: today, fileName: "loves-today.xlsx" }),
    ]);
    await importParsedPartnerPrices({ ...ut322, effectiveOn: today, effectiveThrough: today, fileName: "ut-today.xls" });

    const sapp = parseSappBrosPricingBody(
      `Sapp Bros Pricing for ${today.slice(5, 7)}/${today.slice(8, 10)}/${today.slice(0, 4)}`,
      `Blue Stallion LLC\n${today.slice(5, 7)}/${today.slice(8, 10)}/${today.slice(0, 4)}\nLocation\nState\nYour Price\nPosted Retail\nYork\nNE\n3.7\n4.0\n3.7\n4.1\n-0.4\nNote: Prices are not guaranteed`,
    );
    await importParsedPartnerPrices({ ...sapp, fileName: "sapp-today.email" });

    await assert.rejects(
      () => importParsedPartnerPrices({ ...loves, effectiveOn: yesterday, effectiveThrough: yesterday, fileName: "loves-yesterday.xlsx" }),
      /before today/,
    );
    await assert.rejects(
      () => importPartnerPriceFile({ fileName: "UT322-083020261111.xls", buffer: sample("UT322-083020261111.xls"), subject: "AMBEST Estimated Prices 12/12/2026" }),
      /does not match|before today/,
    );

    const live = await FuelStationModel.find(currentPartnerPriceFilter()).lean();
    assert.ok(live.length > 1000);
    assert.equal(live.every((station) => station.priceEffectiveOn === today || (station.priceEffectiveThrough ?? "") >= today), true);
    assert.equal(await PartnerPriceDayModel.countDocuments({ effectiveOn: today }), 3);
    assert.equal(await PartnerPricePendingModel.countDocuments({ effectiveOn: tomorrow }), 1);

    const reads = await Promise.all(Array.from({ length: 20 }, () => FuelStationModel.find(currentPartnerPriceFilter()).lean()));
    assert.equal(reads.every((rows) => rows.length === live.length), true);

    const firstActivate = await activateDuePartnerPrices();
    const secondActivate = await activateDuePartnerPrices();
    assert.equal(firstActivate.activated, 0);
    assert.equal(secondActivate.activated, 0);
    assert.equal(await PartnerPriceDayModel.countDocuments({ partner: "loves", effectiveOn: today }), 1);
  });
});
