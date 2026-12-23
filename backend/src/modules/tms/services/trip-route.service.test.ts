import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { buildTripDrivingWaypoints } from "./trip-route.service";

describe("buildTripDrivingWaypoints", () => {
  it("starts at the truck GPS when GPS is present", () => {
    const truckPosition = { lat: 39.758928, lng: -87.238481 };
    const waypoints = buildTripDrivingWaypoints({
      truckPosition,
      destinations: [
        { position: 1, stopType: "pick_up", lat: 42.8955029, lng: -85.645723, completed: true },
        { position: 2, stopType: "delivery", lat: 39.4667, lng: -87.4139, completed: false },
      ],
    });

    assert.equal(waypoints[0]?.lat, truckPosition.lat);
    assert.equal(waypoints[0]?.lng, truckPosition.lng);
  });
});
