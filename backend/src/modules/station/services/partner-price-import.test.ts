import assert from "node:assert/strict";
import { after, before, describe, it } from "node:test";
import mongoose from "mongoose";
import { addIsoDays, arizonaTodayIso } from "../../../utils/app-time";
import { ensureContractSeed } from "../../contract/services/contract-bootstrap.service";
import { FuelStationModel } from "../models/fuel-station.model";
import { PartnerPriceDayModel } from "../models/partner-price-day.model";
import { PartnerPriceImportModel } from "../models/partner-price-import.model";
import { PartnerPricePendingModel } from "../models/partner-price-pending.model";
import { currentPartnerPriceFilter } from "./partner-price-current";
import { activateDuePartnerPrices, importParsedPartnerPrices } from "./partner-price-import.service";

const uri = "mongodb://127.0.0.1:27017/fuel-optimizer-price-test";

function sheet(effectiveOn: string, price: number) {
  return {
    partner: "loves" as const,
    fileName: `loves-${effectiveOn}.xlsx`,
    effectiveOn,
    effectiveThrough: effectiveOn,
    rejectedCount: 0,
    rows: [
      {
        externalStationId: "206",
        merchantName: "Love's",
        name: "Love's 206",
        city: "Loxley",
        state: "AL",
        latitude: 30.6544,
        longitude: -87.7594,
        retailPricePerUnit: price + 0.4,
        discountedPricePerUnit: price,
      },
    ],
  };
}

describe("partner price hold and activate", () => {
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

  it("holds a future sheet and does not serve it", async () => {
    const today = arizonaTodayIso();
    const tomorrow = addIsoDays(today!, 1)!;
    const result = await importParsedPartnerPrices(sheet(tomorrow, 4.11));
    assert.equal(result.status, "pending");
    assert.equal(await FuelStationModel.countDocuments({ partner: "loves" }), 0);
    assert.equal(await PartnerPricePendingModel.countDocuments({ partner: "loves" }), 1);
    assert.equal(await PartnerPriceDayModel.countDocuments({ partner: "loves", effectiveOn: tomorrow }), 1);
  });

  it("activates a held sheet when it becomes today and keeps the snapshot", async () => {
    const today = arizonaTodayIso()!;
    await PartnerPricePendingModel.updateOne(
      { partner: "loves" },
      { $set: { effectiveOn: today, effectiveThrough: today } },
    );
    await PartnerPriceDayModel.updateOne({ partner: "loves" }, { $set: { effectiveOn: today, effectiveThrough: today } });
    const activated = await activateDuePartnerPrices();
    assert.equal(activated.activated, 1);
    const live = await FuelStationModel.findOne(currentPartnerPriceFilter()).lean();
    assert.equal(live?.discountedPricePerUnit, 4.11);
    assert.equal(live?.city, "Loxley");
    assert.equal(await PartnerPriceDayModel.countDocuments({ partner: "loves", effectiveOn: today }), 1);
  });

  it("rejects a past sheet for live use and does not replace today's price", async () => {
    const yesterday = addIsoDays(arizonaTodayIso()!, -1)!;
    await assert.rejects(() => importParsedPartnerPrices(sheet(yesterday, 3.5)), /before today/);
    const live = await FuelStationModel.findOne({ partner: "loves", externalStationId: "206" }).lean();
    assert.equal(live?.discountedPricePerUnit, 4.11);
    assert.equal(await PartnerPriceDayModel.countDocuments({ partner: "loves", effectiveOn: yesterday }), 1);
  });

  it("hides yesterday prices from the current-day filter", async () => {
    await FuelStationModel.updateMany(
      { partner: "loves" },
      { $set: { priceEffectiveOn: addIsoDays(arizonaTodayIso()!, -1), priceEffectiveThrough: addIsoDays(arizonaTodayIso()!, -1) } },
    );
    assert.equal(await FuelStationModel.countDocuments(currentPartnerPriceFilter()), 0);
  });
});
