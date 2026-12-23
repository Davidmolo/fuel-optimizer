import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { derivePickupState, isStopDone, withDerivedStopCompletion } from "./stop-progress";

describe("isStopDone", () => {
  it("treats OpenRoad completed as done", () => {
    assert.equal(isStopDone({ completed: true, stopType: "delivery" }, "en_route_to_consignee"), true);
  });

  it("treats a stop with timeOut as done even when completed is false", () => {
    assert.equal(
      isStopDone({ completed: false, timeOut: new Date("2026-12-22T02:00:15.000Z"), stopType: "pick_up" }),
      true,
    );
  });

  it("treats pickup as done when the load is already en route to consignee", () => {
    assert.equal(
      isStopDone({ completed: false, stopType: "pick_up" }, "en_route_to_consignee"),
      true,
    );
  });

  it("does not mark delivery done from at_consignee alone", () => {
    assert.equal(isStopDone({ completed: false, stopType: "delivery" }, "at_consignee"), false);
  });

  it("does not mark trailer pickup done from picked_up status alone", () => {
    assert.equal(isStopDone({ completed: false, stopType: "trailer_pu" }, "picked_up"), false);
  });
});

describe("withDerivedStopCompletion", () => {
  it("marks the unfinished-looking pickup done for remaining-leg routing", () => {
    const destinations = withDerivedStopCompletion(
      [
        { position: 1, stopType: "pick_up", completed: false, timeOut: "2026-12-22T02:00:15.000Z" },
        { position: 2, stopType: "delivery", completed: false },
      ],
      "en_route_to_consignee",
    );

    assert.equal(destinations[0]?.completed, true);
    assert.equal(destinations[1]?.completed, false);
  });

  it("marks an earlier trailer drop done when the later hook already has timeOut", () => {
    const destinations = withDerivedStopCompletion(
      [
        { position: 1, stopType: "pick_up", completed: false, timeOut: "2026-12-15T22:20:20.000Z" },
        { position: 2, stopType: "trailer_del", completed: false },
        { position: 3, stopType: "trailer_pu", completed: false, timeOut: "2026-12-21T18:30:20.000Z" },
        { position: 4, stopType: "delivery", completed: false },
      ],
      "en_route_to_consignee",
    );

    assert.equal(destinations[1]?.completed, true);
    assert.equal(destinations[2]?.completed, true);
    assert.equal(destinations[3]?.completed, false);
  });
});

describe("derivePickupState", () => {
  it("marks pickup done from timeOut even when completed stays false", () => {
    assert.equal(
      derivePickupState(
        [{ position: 1, stopType: "pick_up", completed: false, timeOut: "2026-12-22T02:00:15.000Z" }],
        "en_route_to_consignee",
      ),
      "picked_up",
    );
  });

  it("marks the truck at shipper when pickup has timeIn and no timeOut", () => {
    assert.equal(
      derivePickupState(
        [{ position: 1, stopType: "pick_up", completed: false, timeIn: "2026-12-22T14:50:09.000Z" }],
        "at_shipper",
      ),
      "at_shipper",
    );
  });
});
