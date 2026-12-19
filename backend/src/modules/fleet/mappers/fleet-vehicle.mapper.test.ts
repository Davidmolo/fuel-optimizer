import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getFuelFreshness } from "./fleet-vehicle.mapper";

const STALE_MS = 30 * 60 * 1000;
const HOLD_MS = 72 * 60 * 60 * 1000;
const now = new Date("2026-12-19T12:00:00.000Z").getTime();

function fuelAt(minutesAgo: number) {
  return { percent: 50, recordedAt: new Date(now - minutesAgo * 60_000) };
}

describe("getFuelFreshness", () => {
  it("returns missing when there is no fuel reading", () => {
    assert.equal(getFuelFreshness(undefined, undefined, STALE_MS, HOLD_MS, now), "missing");
  });

  it("returns live when the fuel timestamp is within the GPS stale window", () => {
    assert.equal(
      getFuelFreshness(fuelAt(10), { state: "Off", recordedAt: new Date(now) }, STALE_MS, HOLD_MS, now),
      "live",
    );
  });

  it("returns held when the engine is Off and fuel is within the hold window", () => {
    assert.equal(
      getFuelFreshness(fuelAt(8 * 60), { state: "Off", recordedAt: new Date(now) }, STALE_MS, HOLD_MS, now),
      "held",
    );
  });

  it("returns stale when the engine is On and fuel is older than the live window", () => {
    assert.equal(
      getFuelFreshness(fuelAt(8 * 60), { state: "On", recordedAt: new Date(now) }, STALE_MS, HOLD_MS, now),
      "stale",
    );
  });

  it("returns stale when the engine is Off but fuel is older than the hold window", () => {
    assert.equal(
      getFuelFreshness(fuelAt(4 * 24 * 60), { state: "Off", recordedAt: new Date(now) }, STALE_MS, HOLD_MS, now),
      "stale",
    );
  });

  it("returns stale when engine state is missing and fuel is older than the live window", () => {
    assert.equal(getFuelFreshness(fuelAt(8 * 60), undefined, STALE_MS, HOLD_MS, now), "stale");
  });
});