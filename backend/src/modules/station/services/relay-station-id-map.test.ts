import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapRelayStationToPlanPin } from "./relay-station-id-map";

const pins = [
  {
    relayAccount: "blue_stallion",
    relayLocationId: "loves:874",
    partner: "loves" as const,
    externalStationId: "874",
    merchantName: "Love's",
  },
];

describe("mapRelayStationToPlanPin", () => {
  it("maps Love's 874 through the merchant store number", () => {
    const result = mapRelayStationToPlanPin(
      {
        relayAccount: "blue_stallion",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
        fuelMerchantLocationId: "874",
      },
      pins,
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.planStationId, "loves:874");
    }
  });

  it("maps an AZFS Love's 874 fill through the same store number", () => {
    const result = mapRelayStationToPlanPin(
      {
        relayAccount: "azfs",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
        fuelMerchantLocationId: "874",
      },
      pins,
    );
    assert.equal(result.ok, true);
    if (result.ok) {
      assert.equal(result.planStationId, "loves:874");
    }
  });

  it("does not treat Relay loc IDs as equal to plan pin IDs", () => {
    const result = mapRelayStationToPlanPin(
      {
        relayAccount: "blue_stallion",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
      },
      pins,
    );
    assert.equal(result.ok, false);
  });

  it("flags an ambiguous store-number match", () => {
    const result = mapRelayStationToPlanPin(
      {
        relayAccount: "blue_stallion",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
        fuelMerchantLocationId: "874",
      },
      [
        { ...pins[0]!, relayLocationId: "partner-a:874" },
        { ...pins[0]!, relayLocationId: "partner-b:874" },
      ],
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "ambiguous");
    }
  });

  it("flags an unmapped Relay location instead of dropping it", () => {
    const result = mapRelayStationToPlanPin(
      {
        relayAccount: "blue_stallion",
        locationId: "loc_unknown",
        merchantName: "Love's",
        fuelMerchantLocationId: "9999",
      },
      pins,
    );
    assert.equal(result.ok, false);
    if (!result.ok) {
      assert.equal(result.reason, "unmapped");
      assert.equal(result.relayLocationId, "loc_unknown");
    }
  });
});
