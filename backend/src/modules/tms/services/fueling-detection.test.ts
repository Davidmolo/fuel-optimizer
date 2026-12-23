import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { detectFuelingFromTrace, gpsNearAloneCountsAsFueling } from "./fueling-detection";
import { dwellTrace, driftTrace, LOVES_874, ON_CORRIDOR_STATION, passByTrace } from "./off-route-fueling.fixtures";

describe("detectFuelingFromTrace", () => {
  it("detects a dwell at an on-corridor station", () => {
    const result = detectFuelingFromTrace(dwellTrace(ON_CORRIDOR_STATION, "2026-12-23T12:00:00.000Z"), [
      ON_CORRIDOR_STATION,
    ]);
    assert.equal(result.detected, true);
    assert.equal(result.stationRelayLocationId, ON_CORRIDOR_STATION.relayLocationId);
  });

  it("does not trigger on a pass-by", () => {
    const result = detectFuelingFromTrace(passByTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, false);
    assert.equal(result.reason, "pass_by");
  });

  it("does not trigger on GPS drift without a dwell", () => {
    const result = detectFuelingFromTrace(driftTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, false);
  });

  it("detects a dwell at a station about 2 miles off route", () => {
    const result = detectFuelingFromTrace(dwellTrace(LOVES_874, "2026-12-23T12:00:00.000Z"), [LOVES_874]);
    assert.equal(result.detected, true);
    assert.equal(result.stationRelayLocationId, LOVES_874.relayLocationId);
  });

  it("does not treat gpsNear evidence as fueling", () => {
    assert.equal(gpsNearAloneCountsAsFueling(), false);
  });
});
