import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RECOMMENDATION_CONFIG_DEFAULTS } from "../constants";
import { calculateFuelRangeEstimate } from "./fuel-range";
import {
  buildFuelPlanFromChain,
  buildFuelStopChain,
  type FuelStopChainCandidate,
} from "./fuel-stop-chain";

const config = { ...RECOMMENDATION_CONFIG_DEFAULTS };

function candidate(
  id: string,
  absoluteAlongRouteMiles: number,
  price: number,
  extras: Partial<FuelStopChainCandidate> = {},
): FuelStopChainCandidate {
  return {
    relayAccount: "azfs",
    relayLocationId: id,
    merchantDisplayName: id,
    merchantName: id,
    name: id,
    city: "City",
    state: "TX",
    latitude: 32 + absoluteAlongRouteMiles / 1000,
    longitude: -97,
    effectivePricePerGallon: price,
    absoluteAlongRouteMiles,
    ...extras,
  };
}

const baseFuelRange = {
  mpg: 6.5,
  usableGallons: 50,
  usableRangeMiles: 325,
  tankCapacityGallons: 150,
};

function planFrom(chain: ReturnType<typeof buildFuelStopChain>, fuelPercent: number, usableRangeMiles: number) {
  return buildFuelPlanFromChain({ fuelPercent, config, chain, usableRangeMiles });
}

describe("buildFuelStopChain", () => {
  it("returns no stops when remaining distance is within usable range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 200,
      fuelPercent: 50,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("mid", 100, 3.5), candidate("later-cheap", 180, 3.1)],
    });

    assert.equal(result.canReachDestination, true);
    assert.equal(result.stops.length, 0);
    assert.equal(result.cheapestOnRoute?.relayLocationId, "later-cheap");
  });

  it("adds a cheap fill when destination is reachable and later fuel is more expensive", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 200,
      fuelPercent: 50,
      fuelRange: calculateFuelRangeEstimate({ fuelPercent: 50 }),
      config,
      candidates: [candidate("cheap", 100, 3.1), candidate("far", 180, 3.5)],
    });

    assert.equal(result.canReachDestination, true);
    assert.equal(result.stops[0]?.relayLocationId, "cheap");
    assert.ok((result.stops[0]?.suggestedGallons ?? 0) >= config.minGallonsPerStop);
  });

  it("plans one cheapest in-range stop when destination is just beyond current range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 400,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("mid", 250, 3.2), candidate("near", 50, 3.0)],
    });

    assert.equal(result.canReachDestination, true);
    assert.equal(result.stops.length, 1);
    assert.equal(result.stops[0]?.relayLocationId, "near");
  });

  it("plans a cost-minimizing later sequence for a long corridor", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 1200,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("a", 250, 3.4), candidate("b", 700, 3.1), candidate("c", 1050, 3.2)],
    });

    assert.equal(result.canReachDestination, true);
    assert.equal(result.stops[0]?.relayLocationId, "a");
    assert.ok(result.stops.some((stop) => stop.relayLocationId === "b"));
    assert.ok((result.stops[1]?.milesFromPreviousStop ?? 0) <= 828.75);
  });

  it("suggests the nearest partner station ahead when nothing is within usable range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 800,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("too-far", 500, 3.0)],
    });

    assert.equal(result.canReachDestination, false);
    assert.equal(result.stops.length, 1);
    assert.equal(result.stops[0]?.relayLocationId, "too-far");
    assert.match(result.blockedReason ?? "", /remaining fuel/i);
  });

  it("warns about reserve fuel when the nearest partner stop is within remaining tank range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 800,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("ahead", 350, 3.0)],
    });

    assert.equal(result.canReachDestination, false);
    assert.equal(result.stops[0]?.relayLocationId, "ahead");
    assert.match(result.blockedReason ?? "", /reserve fuel/i);
  });

  it("respects maxFuelStops cap", () => {
    const candidates = Array.from({ length: 24 }, (_, index) =>
      candidate(`s${index}`, 200 + index * 200, 3.0 + index * 0.01),
    );

    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 5000,
      fuelPercent: 30,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 280, usableGallons: 43 },
      config,
      candidates,
      maxFuelStops: 3,
    });

    assert.ok(result.stops.length <= 3);
    if (!result.canReachDestination) {
      assert.match(result.blockedReason ?? "", /maximum of 3/);
    }
  });

  it("picks the cheapest station inside starting range, even if it is closer", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 500,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [
        candidate("early-cheap", 40, 2.9),
        candidate("late-pricey", 280, 3.5),
        candidate("late-cheap", 300, 3.0),
      ],
    });

    assert.equal(result.stops[0]?.relayLocationId, "early-cheap");
  });

  it("ignores a far cheapest station when cheaper reachable alternatives exist", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 400,
      fuelPercent: 20,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 50, usableGallons: 7.7 },
      config,
      candidates: [
        candidate("near-pricey", 20, 4.8),
        candidate("mid", 30, 4.5),
        candidate("far-in-range", 45, 4.0),
        candidate("route-cheapest", 220, 3.0),
      ],
    });

    assert.equal(result.stops[0]?.relayLocationId, "far-in-range");
    assert.equal(result.cheapestOnRoute?.relayLocationId, "route-cheapest");
    assert.notEqual(result.stops[0]?.relayLocationId, "route-cheapest");
  });

  it("chooses the cheapest station just inside starting range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 400,
      fuelPercent: 20,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 50, usableGallons: 7.7 },
      config,
      candidates: [candidate("inside", 49, 3.1), candidate("outside", 51, 2.9)],
    });

    assert.equal(result.stops[0]?.relayLocationId, "inside");
  });

  it("allows a station exactly at the starting-range boundary", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 400,
      fuelPercent: 20,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 48.8, usableGallons: 7.5 },
      config,
      candidates: [candidate("boundary", 48.8, 3.2), candidate("beyond", 56, 3.0)],
    });

    assert.equal(result.stops[0]?.relayLocationId, "boundary");
  });

  it("builds a 3-4 stop one-shot sequence with rising then falling prices", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 1600,
      fuelPercent: 25,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 80, usableGallons: 12.3 },
      config,
      candidates: [
        candidate("s1", 60, 4.4),
        candidate("s2", 400, 4.1),
        candidate("s3", 780, 3.6),
        candidate("s4", 1120, 3.2),
        candidate("s5", 1450, 3.8),
        candidate("expensive-skip", 900, 4.9),
      ],
    });

    assert.equal(result.canReachDestination, true);
    assert.ok(result.stops.length >= 2 && result.stops.length <= 4);
    assert.equal(result.stops[0]?.relayLocationId, "s1");
    assert.ok((result.stops[0]?.distanceAlongRouteMiles ?? 0) <= 80);
    assert.ok(!result.stops.some((stop) => stop.relayLocationId === "expensive-skip"));
    for (let index = 1; index < result.stops.length; index += 1) {
      assert.ok((result.stops[index]?.milesFromPreviousStop ?? 0) > 0);
    }
  });

  it("fills Fuel 1 with enough gallons for the next hop plus reserve, not a full tank", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 400,
      fuelPercent: 40,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("near", 50, 3.0)],
    });

    const gallons = result.stops[0]?.suggestedGallons ?? 0;
    const arrivalGallons = 150 * 0.4 - 50 / 6.5;
    const needed = 150 * 0.15 + (400 * 0.1) / 6.5 + 350 / 6.5 - arrivalGallons;
    assert.ok(gallons + 0.2 >= needed);
    assert.ok(gallons < 150 - arrivalGallons);
  });

  it("skips a reachable first stop that needs no fuel and fills at the next needed station", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 1232.7,
      fuelPercent: 96,
      fuelRange: { mpg: 6.5, usableGallons: 121.5, usableRangeMiles: 789.8, tankCapacityGallons: 150 },
      config,
      candidates: [
        candidate("aurora", 400, 3.521),
        candidate("newton", 690.7, 3.538),
        candidate("davenport", 812.1, 3.593),
      ],
    });

    assert.equal(result.canReachDestination, true);
    assert.equal(result.stops[0]?.relayLocationId, "newton");
    assert.ok((result.stops[0]?.suggestedGallons ?? 0) > 0);
    assert.ok(!result.stops.some((stop) => stop.relayLocationId === "aurora"));
  });

  it("does not recommend Jeffersonville when it is outside the 48.8 mi starting range", () => {
    const result = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 711.9,
      fuelPercent: 20,
      fuelRange: { mpg: 6.5, usableGallons: 7.5, usableRangeMiles: 48.8, tankCapacityGallons: 150 },
      config,
      candidates: [
        candidate("loves:670", 56, 3.568),
        candidate("loves:352", 705.9, 3.192),
      ],
    });
    const plan = planFrom(result, 20, 48.8);

    assert.equal(result.canReachDestination, false);
    assert.equal(result.stops[0]?.relayLocationId, "loves:670");
    assert.match(result.blockedReason ?? "", /reserve fuel/i);
    assert.equal(plan.now?.relayLocationId, "loves:670");
    assert.equal(plan.canReachCheapestDirectly, false);
  });
});

describe("buildFuelPlanFromChain", () => {
  it("derives now/then from required stops", () => {
    const chain = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 1200,
      fuelPercent: 20,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("a", 250, 3.4), candidate("b", 700, 3.1), candidate("c", 1050, 3.2)],
    });

    const plan = planFrom(chain, 20, baseFuelRange.usableRangeMiles);
    assert.ok((plan.stops?.length ?? 0) >= 2);
    assert.equal(plan.now?.relayLocationId, plan.stops?.[0]?.relayLocationId);
    assert.equal(plan.then?.relayLocationId, plan.stops?.[1]?.relayLocationId);
    assert.equal(plan.isLowFuel, true);
    assert.ok((plan.stops?.[1]?.distanceAlongRouteMiles ?? 0) > (plan.stops?.[0]?.distanceAlongRouteMiles ?? 0));
    assert.equal(plan.stops?.[1]?.milesFromPreviousStop, plan.stops?.[1]?.distanceMiles);
  });

  it("stops for reserve when gallons cannot finish, even if a stale range looks sufficient", () => {
    const chain = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 100,
      fuelPercent: 20,
      fuelRange: baseFuelRange,
      config,
      candidates: [candidate("cheap", 60, 3.1)],
    });

    const plan = planFrom(chain, 20, baseFuelRange.usableRangeMiles);
    assert.equal(plan.stops?.[0]?.relayLocationId, "cheap");
    assert.ok((plan.stops?.[0]?.suggestedGallons ?? 0) > 0);
    assert.equal(plan.now?.relayLocationId, "cheap");
  });

  it("does not suggest a cheapest fill past the remaining destination", () => {
    const chain = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 3,
      fuelPercent: 29,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 137 },
      config,
      candidates: [candidate("cheap", 93, 3.1)],
    });

    const plan = planFrom(chain, 29, 137);
    assert.equal(plan.canReachDestination, true);
    assert.deepEqual(plan.stops, []);
    assert.equal(plan.now, undefined);
    assert.equal(plan.canReachCheapestDirectly, false);
  });

  it("never marks an out-of-range cheapest station as directly reachable", () => {
    const chain = buildFuelStopChain({
      currentAlongRouteMiles: 0,
      destinationAlongRouteMiles: 800,
      fuelPercent: 20,
      fuelRange: { ...baseFuelRange, usableRangeMiles: 48.8, usableGallons: 7.5 },
      config,
      candidates: [candidate("too-far", 500, 3.0)],
    });

    const plan = planFrom(chain, 20, 48.8);
    assert.equal(plan.now?.relayLocationId, "too-far");
    assert.equal(plan.canReachCheapestDirectly, false);
    assert.match(plan.blockedReason ?? "", /beyond current fuel range|remaining fuel/i);
  });
});
