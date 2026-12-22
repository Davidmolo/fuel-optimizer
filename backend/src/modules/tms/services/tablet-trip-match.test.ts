import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  loadTripMatchMessage,
  pickTripByLoadId,
  resolveCopilotSendAction,
  tripNameMatchesLoadId,
  type TabletTripCandidate,
} from "./tablet-trip-match";

const godfrey = { lat: 38.955, lng: -90.186 };
const pioneer = { lat: 41.657, lng: -84.552 };

function candidate(
  overrides: Partial<TabletTripCandidate> & Pick<TabletTripCandidate, "alkTripId" | "tripStatus">,
): TabletTripCandidate {
  return {
    tmsTripId: null,
    tspDriverId: "946",
    name: null,
    externalOrderIds: [],
    stops: [
      { lat: godfrey.lat, lon: godfrey.lng, stopType: "Work", label: "PCA" },
      { lat: pioneer.lat, lon: pioneer.lng, stopType: "Work", label: "Menards" },
    ],
    ...overrides,
  };
}

describe("pickTripByLoadId", () => {
  it("links the live trip whose name is the OpenRoad load id", () => {
    const trip = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2502980" });
    const match = pickTripByLoadId([trip], 2502980);
    assert.equal(match.ok, true);
    if (match.ok) {
      assert.equal(match.trip.alkTripId, "339923641");
    }
  });

  it("treats a blank live trip as started inside CoPilot", () => {
    const trip = candidate({ alkTripId: "339940706", tripStatus: "InProgress", name: null });
    assert.deepEqual(pickTripByLoadId([trip], 2498065), {
      ok: false,
      reason: "opened_in_copilot",
      alkTripIds: ["339940706"],
    });
  });

  it("uses the new live trip when an older trip with the same name is finished", () => {
    const stale = candidate({ alkTripId: "339885239", tripStatus: "Canceled", name: "2502980" });
    const live = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2502980" });
    const match = pickTripByLoadId([stale, live], "2502980");
    assert.equal(match.ok, true);
    if (match.ok) {
      assert.equal(match.trip.alkTripId, "339923641");
    }
  });

  it("does not pick when two live trips share the load id", () => {
    const first = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2502980" });
    const second = candidate({ alkTripId: "339853642", tripStatus: "Dispatched", name: "2502980" });
    assert.deepEqual(pickTripByLoadId([first, second], 2502980), {
      ok: false,
      reason: "multiple",
      alkTripIds: ["339923641", "339853642"],
    });
  });

  it("matches on the trip name when externalOrderIds is empty", () => {
    const trip = candidate({
      alkTripId: "339853642",
      tripStatus: "InProgress",
      name: "2502254",
      externalOrderIds: [],
    });
    const match = pickTripByLoadId([trip], 2502254);
    assert.equal(match.ok, true);
    if (match.ok) {
      assert.deepEqual(match.trip.externalOrderIds, []);
      assert.equal(match.trip.name, "2502254");
    }
  });

  it("does not match a nearby route whose name is a different load", () => {
    const nearby = candidate({ alkTripId: "339711937", tripStatus: "InProgress", name: "2496851" });
    assert.deepEqual(pickTripByLoadId([nearby], 2502980), { ok: false, reason: "not_opened" });
  });

  it("does not match a company load number", () => {
    const trip = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2612-00610" });
    assert.deepEqual(pickTripByLoadId([trip], 2502980), { ok: false, reason: "not_opened" });
  });

  it("reports a finished trip that still carries the load id", () => {
    const finished = candidate({ alkTripId: "339885239", tripStatus: "Completed", name: "2502980" });
    assert.deepEqual(pickTripByLoadId([finished], 2502980), {
      ok: false,
      reason: "not_live",
      trips: [{ alkTripId: "339885239", tripStatus: "Completed" }],
    });
  });

  it("says a blank live trip was started in CoPilot", () => {
    const trip = candidate({ alkTripId: "339940706", tripStatus: "InProgress", name: "" });
    const match = pickTripByLoadId([trip], 2498065);
    assert.equal(match.ok, false);
    if (!match.ok) {
      assert.equal(match.reason, "opened_in_copilot");
      const message = loadTripMatchMessage(2498065, match);
      assert.equal(message.includes("339940706"), true);
      assert.equal(message.includes("3.8.1"), false);
    }
  });

  it("tells a driver with no trip to open the load from the app", () => {
    const match = pickTripByLoadId([], 2502980);
    assert.equal(match.ok, false);
    if (!match.ok) {
      const message = loadTripMatchMessage(2502980, match);
      assert.equal(message.includes("Open in CoPilot"), true);
      assert.equal(match.reason, "not_opened");
    }
  });

  it("names both trip ids when two live trips share the load id", () => {
    const first = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2502980" });
    const second = candidate({ alkTripId: "339853642", tripStatus: "Dispatched", name: "2502980" });
    const match = pickTripByLoadId([first, second], 2502980);
    assert.equal(match.ok, false);
    if (match.ok || match.reason !== "multiple") {
      throw new Error("expected two live trips to be refused");
    }
    const message = loadTripMatchMessage(2502980, match);
    assert.equal(message.includes("339923641"), true);
    assert.equal(message.includes("339853642"), true);
  });
});

describe("resolveCopilotSendAction", () => {
  it("updates the live trip named with the load id", () => {
    const trip = candidate({ alkTripId: "339923641", tripStatus: "InProgress", name: "2502980" });
    const decision = resolveCopilotSendAction([trip], 2502980);
    assert.equal(decision.action, "update");
    if (decision.action === "update") {
      assert.equal(decision.trip.alkTripId, "339923641");
    }
  });

  it("creates when the tablet has no live trip", () => {
    assert.deepEqual(resolveCopilotSendAction([], 2502980), { action: "create" });
  });

  it("refuses create when the tablet already has a live trip for another load", () => {
    const other = candidate({ alkTripId: "339711937", tripStatus: "Dispatched", name: "2496851" });
    assert.deepEqual(resolveCopilotSendAction([other], 2502980), {
      action: "busy",
      alkTripIds: ["339711937"],
    });
  });

  it("refuses a blank live trip started inside CoPilot", () => {
    const trip = candidate({ alkTripId: "339940706", tripStatus: "InProgress", name: null });
    const decision = resolveCopilotSendAction([trip], 2498065);
    assert.equal(decision.action, "refuse");
    if (decision.action === "refuse") {
      assert.equal(decision.match.reason, "opened_in_copilot");
    }
  });
});

describe("trip name", () => {
  it("matches the OpenRoad load id and rejects the company load number", () => {
    assert.equal(tripNameMatchesLoadId("2502980", 2502980), true);
    assert.equal(tripNameMatchesLoadId(" 2502980 ", 2502980), true);
    assert.equal(tripNameMatchesLoadId("2612-00610", 2502980), false);
    assert.equal(tripNameMatchesLoadId("", 2502980), false);
  });
});
