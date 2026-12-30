import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { confirmRelayFill } from "./relay-fill-confirmation";

const pins = [
  {
    relayAccount: "blue_stallion",
    relayLocationId: "loves:874",
    partner: "loves" as const,
    externalStationId: "874",
    merchantName: "Love's",
  },
];

const fill = {
  transactionId: "txn_1",
  relayAccount: "blue_stallion",
  locationId: "loc_9Pi2LVD35gZ1iL",
  merchantName: "Love's",
  fuelMerchantLocationId: "874",
  truckUnit: "5566",
  gallons: 120,
  amountPaid: 468,
  pricePerGallon: 3.9,
  occurredAt: new Date("2026-12-23T12:20:00.000Z"),
};

describe("confirmRelayFill", () => {
  it("confirms a Relay fill that follows GPS detection for the same truck", () => {
    const result = confirmRelayFill({
      fill,
      pins,
      gpsEvents: [
        {
          truckUnit: "5566",
          planStationId: "loves:874",
          relayAccount: "blue_stallion",
          startedAt: new Date("2026-12-23T12:05:00.000Z"),
        },
      ],
    });
    assert.equal(result.status, "confirmed");
    if (result.status === "confirmed") {
      assert.equal(result.gallons, 120);
      assert.equal(result.planStationId, "loves:874");
      assert.equal(result.gpsStartedAt.toISOString(), "2026-12-23T12:05:00.000Z");
    }
  });

  it("surfaces a Relay fill with no matching GPS event as unmatched", () => {
    const result = confirmRelayFill({ fill, pins, gpsEvents: [] });
    assert.equal(result.status, "unmatched");
    if (result.status === "unmatched") {
      assert.equal(result.planStationId, "loves:874");
    }
  });

  it("does not confirm a fill for a different truck", () => {
    const result = confirmRelayFill({
      fill,
      pins,
      gpsEvents: [
        {
          truckUnit: "9999",
          planStationId: "loves:874",
          relayAccount: "blue_stallion",
          startedAt: new Date("2026-12-23T12:05:00.000Z"),
        },
      ],
    });
    assert.equal(result.status, "unmatched");
  });

  it("does not confirm from station and time alone when Truck # is missing", () => {
    const result = confirmRelayFill({
      fill: { ...fill, truckUnit: undefined },
      pins,
      gpsEvents: [
        {
          truckUnit: "5566",
          planStationId: "loves:874",
          relayAccount: "blue_stallion",
          startedAt: new Date("2026-12-23T12:05:00.000Z"),
        },
      ],
    });
    assert.equal(result.status, "unmatched");
  });

  it("does not attach an AZFS fill to a Blue Stallion pin when the store number differs", () => {
    const result = confirmRelayFill({
      fill: { ...fill, relayAccount: "azfs", fuelMerchantLocationId: "111", locationId: "loc_azfs" },
      pins,
      gpsEvents: [],
    });
    assert.equal(result.status, "mapping_failed");
  });

  it("flags a mapping mismatch instead of attaching the fill to the wrong pin", () => {
    const result = confirmRelayFill({
      fill: { ...fill, fuelMerchantLocationId: "000", locationId: "loc_other" },
      pins,
      gpsEvents: [],
    });
    assert.equal(result.status, "mapping_failed");
  });
});
