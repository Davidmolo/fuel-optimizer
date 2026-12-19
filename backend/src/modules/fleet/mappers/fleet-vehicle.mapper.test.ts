import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { getFuelFreshness, getGpsFreshness } from "./fleet-vehicle.mapper";

const STALE_MS = 30 * 60 * 1000;
const HOLD_MS = 72 * 60 * 60 * 1000;
const now = new Date("2026-12-19T12:00:00.000Z").getTime();

function fuelAt(minutesAgo: number) {
  return { percent: 50, recordedAt: new Date(now - minutesAgo * 60_000) };
}

function gpsAt(minutesAgo: number) {
  return { latitude: 41, longitude: -87, recordedAt: new Date(now - minutesAgo * 60_000) };
}

const engineOff = { state: "Off" as const, recordedAt: new Date(now) };
const engineOn = { state: "On" as const, recordedAt: new Date(now) };

describe("getFuelFreshness", () => {
  it("returns missing when there is no fuel reading", () => {
    assert.equal(getFuelFreshness(undefined, undefined, STALE_MS, HOLD_MS, now), "missing");
  });

  it("returns live when the fuel timestamp is within the GPS stale window", () => {
    assert.equal(getFuelFreshness(fuelAt(10), engineOff, STALE_MS, HOLD_MS, now), "live");
  });

  it("returns held when the engine is Off and fuel is within the hold window", () => {
    assert.equal(getFuelFreshness(fuelAt(8 * 60), engineOff, STALE_MS, HOLD_MS, now), "held");
  });

  it("returns stale when the engine is On and fuel is older than the live window", () => {
    assert.equal(getFuelFreshness(fuelAt(8 * 60), engineOn, STALE_MS, HOLD_MS, now), "stale");
  });

  it("returns stale when the engine is Off but fuel is older than the hold window", () => {
    assert.equal(getFuelFreshness(fuelAt(4 * 24 * 60), engineOff, STALE_MS, HOLD_MS, now), "stale");
  });

  it("returns stale when engine state is missing and fuel is older than the live window", () => {
    assert.equal(getFuelFreshness(fuelAt(8 * 60), undefined, STALE_MS, HOLD_MS, now), "stale");
  });
});

describe("getGpsFreshness", () => {
  it("returns missing when there is no GPS reading", () => {
    assert.equal(getGpsFreshness(undefined, undefined, STALE_MS, HOLD_MS, now), "missing");
  });

  it("returns live when the GPS timestamp is within the stale window", () => {
    assert.equal(getGpsFreshness(gpsAt(10), engineOff, STALE_MS, HOLD_MS, now), "live");
  });

  it("returns held when the engine is Off and GPS is within the hold window", () => {
    assert.equal(getGpsFreshness(gpsAt(14 * 60), engineOff, STALE_MS, HOLD_MS, now), "held");
  });

  it("returns stale when the engine is On and GPS is older than the live window", () => {
    assert.equal(getGpsFreshness(gpsAt(50), engineOn, STALE_MS, HOLD_MS, now), "stale");
  });

  it("returns stale when the engine is Off but GPS is older than the hold window", () => {
    assert.equal(getGpsFreshness(gpsAt(4 * 24 * 60), engineOff, STALE_MS, HOLD_MS, now), "stale");
  });

  it("returns stale when engine state is missing and GPS is older than the live window", () => {
    assert.equal(getGpsFreshness(gpsAt(50), undefined, STALE_MS, HOLD_MS, now), "stale");
  });
});