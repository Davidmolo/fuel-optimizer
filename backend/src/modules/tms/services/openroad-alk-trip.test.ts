import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { openRoadAlkTripIsLive, pickOpenRoadAlkTripId } from "./openroad-alk-trip";

describe("pickOpenRoadAlkTripId", () => {
  const routes = [
    { driverId: 10, alkTripId: 101 },
    { driverId: 20, alkTripId: 202 },
  ];

  it("uses the primary driver's trip and ignores the other driver", () => {
    assert.equal(pickOpenRoadAlkTripId(routes, 20), "202");
  });

  it("clears the id when the primary driver's leg has none", () => {
    assert.equal(pickOpenRoadAlkTripId([{ driverId: 10, alkTripId: null }, ...routes.slice(1)], 10), null);
  });

  it("clears the id when the primary driver has no leg", () => {
    assert.equal(pickOpenRoadAlkTripId(routes, 99), null);
    assert.equal(pickOpenRoadAlkTripId(routes, undefined), null);
  });
});

describe("openRoadAlkTripIsLive", () => {
  it("accepts a live tablet status without a GPS check", () => {
    assert.equal(openRoadAlkTripIsLive("InProgress"), true);
    assert.equal(openRoadAlkTripIsLive("Dispatched"), true);
    assert.equal(openRoadAlkTripIsLive("ReceivedByClient"), true);
  });

  it("rejects a canceled or finished trip", () => {
    assert.equal(openRoadAlkTripIsLive("Canceled"), false);
    assert.equal(openRoadAlkTripIsLive("Completed"), false);
    assert.equal(openRoadAlkTripIsLive("Planned"), false);
  });
});
