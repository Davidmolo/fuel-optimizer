import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { confirmRelayFill } from "../../reports/services/relay-fill-confirmation";
import { mapRelayStationToPlanPin } from "../../station/services/relay-station-id-map";
import {
  buildOffRouteDetour,
  buildReturnPathWaypoints,
  shouldRerouteForFueling,
} from "../../recommendation/services/off-route-detour";
import { detectFuelingFromTrace, gpsNearAloneCountsAsFueling } from "./fueling-detection";
import {
  driftTrace,
  dwellTrace,
  LAFAYETTE_ROUTE,
  LOVES_874,
  MACH1_TILTON,
  ON_CORRIDOR_STATION,
  passByTrace,
} from "./off-route-fueling.fixtures";

const pins = [
  {
    relayAccount: "blue_stallion",
    relayLocationId: "loves:874",
    partner: "loves" as const,
    externalStationId: "874",
    merchantName: "Love's",
  },
];

describe("off-route fueling scenarios", () => {
  it("detects arrival near an on-corridor station", () => {
    const result = detectFuelingFromTrace(dwellTrace(ON_CORRIDOR_STATION, "2026-12-23T12:00:00.000Z"), [
      ON_CORRIDOR_STATION,
    ]);
    assert.equal(result.detected, true);
    const path = buildReturnPathWaypoints(
      { lat: ON_CORRIDOR_STATION.latitude, lng: ON_CORRIDOR_STATION.longitude },
      LAFAYETTE_ROUTE,
      [LAFAYETTE_ROUTE[2]!],
    );
    assert.ok(path.length >= 2);
  });

  it("does not false-trigger when the truck passes a station without stopping", () => {
    const result = detectFuelingFromTrace(passByTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, false);
  });

  it("detects a 2-mile off-route stop and builds a return path", () => {
    const result = detectFuelingFromTrace(dwellTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, true);
    const detour = buildOffRouteDetour({ lat: LOVES_874.latitude, lng: LOVES_874.longitude }, LAFAYETTE_ROUTE);
    assert.equal(detour.majorDetour, false);
    assert.equal(shouldRerouteForFueling(detour), true);
    const path = buildReturnPathWaypoints(
      { lat: LOVES_874.latitude, lng: LOVES_874.longitude },
      LAFAYETTE_ROUTE,
      [LAFAYETTE_ROUTE[2]!],
    );
    assert.ok(path.length >= 3);
  });

  it("excludes a 31-mile off-route station with the five-mile cutoff", () => {
    const gps = detectFuelingFromTrace(dwellTrace(MACH1_TILTON, "2026-12-23T12:00:00.000Z"), [MACH1_TILTON]);
    assert.equal(gps.detected, true);
    const detour = buildOffRouteDetour(
      { lat: MACH1_TILTON.latitude, lng: MACH1_TILTON.longitude },
      LAFAYETTE_ROUTE,
    );
    assert.equal(detour.majorDetour, true);
    assert.equal(shouldRerouteForFueling(detour), false);
  });

  it("confirms a Relay transaction that arrives after GPS detection", () => {
    const gps = detectFuelingFromTrace(dwellTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(gps.detected, true);
    const result = confirmRelayFill({
      fill: {
        transactionId: "txn_after_gps",
        relayAccount: "blue_stallion",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
        fuelMerchantLocationId: "874",
        truckUnit: "5566",
        gallons: 118,
        amountPaid: 460,
        occurredAt: new Date("2026-12-23T12:18:00.000Z"),
      },
      pins,
      gpsEvents: [
        {
          truckUnit: "5566",
          planStationId: gps.stationRelayLocationId!,
          relayAccount: "blue_stallion",
          startedAt: gps.startedAt!,
        },
      ],
    });
    assert.equal(result.status, "confirmed");
  });

  it("surfaces a Relay transaction with no matching GPS event", () => {
    const result = confirmRelayFill({
      fill: {
        transactionId: "txn_no_gps",
        relayAccount: "blue_stallion",
        locationId: "loc_9Pi2LVD35gZ1iL",
        merchantName: "Love's",
        fuelMerchantLocationId: "874",
        truckUnit: "5566",
        gallons: 90,
        occurredAt: new Date("2026-12-23T12:18:00.000Z"),
      },
      pins,
      gpsEvents: [],
    });
    assert.equal(result.status, "unmatched");
  });

  it("does not trigger on GPS drift near a station without fueling", () => {
    const result = detectFuelingFromTrace(driftTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, false);
    assert.equal(gpsNearAloneCountsAsFueling(), false);
  });

  it("flags Relay and plan pin ID mismatches instead of dropping the fill", () => {
    const mapped = mapRelayStationToPlanPin(
      {
        relayAccount: "azfs",
        locationId: "loc_mismatch",
        merchantName: "Love's",
        fuelMerchantLocationId: "111",
      },
      pins,
    );
    assert.equal(mapped.ok, false);
    const result = confirmRelayFill({
      fill: {
        transactionId: "txn_mismatch",
        relayAccount: "azfs",
        locationId: "loc_mismatch",
        merchantName: "Love's",
        fuelMerchantLocationId: "111",
        truckUnit: "5566",
        occurredAt: new Date("2026-12-23T12:18:00.000Z"),
      },
      pins,
      gpsEvents: [],
    });
    assert.equal(result.status, "mapping_failed");
  });
});
