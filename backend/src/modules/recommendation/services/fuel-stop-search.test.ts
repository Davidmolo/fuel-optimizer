import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { RECOMMENDATION_CONFIG_DEFAULTS, type RecommendationConfigValues } from "../constants";
import { calculateFuelRangeEstimate } from "./fuel-range";
import { buildFuelStopChain, type FuelStopChainCandidate } from "./fuel-stop-chain";

function station(id: string, miles: number, price: number, detourMiles = 0): FuelStopChainCandidate {
  return {
    relayAccount: "azfs",
    relayLocationId: id,
    merchantDisplayName: id,
    latitude: 32,
    longitude: -97,
    effectivePricePerGallon: price,
    absoluteAlongRouteMiles: miles,
    detourMiles,
  };
}

function plan(options: {
  fuelPercent: number;
  routeMiles: number;
  candidates: FuelStopChainCandidate[];
  config?: Partial<RecommendationConfigValues>;
  maxFuelStops?: number;
}) {
  return buildFuelStopChain({
    currentAlongRouteMiles: 0,
    destinationAlongRouteMiles: options.routeMiles,
    fuelPercent: options.fuelPercent,
    fuelRange: calculateFuelRangeEstimate({ fuelPercent: options.fuelPercent }),
    config: { ...RECOMMENDATION_CONFIG_DEFAULTS, ...options.config },
    candidates: options.candidates,
    maxFuelStops: options.maxFuelStops,
  });
}

const ids = (result: ReturnType<typeof plan>) => result.stops.map((stop) => stop.relayLocationId);

describe("practical fuel stop search", () => {
  it("drops the two small Ohio stops on the Dallas to Canal Winchester route", () => {
    const result = plan({
      fuelPercent: 63,
      routeMiles: 1057.6,
      candidates: [
        station("hutchins", 3.6, 3.673, 6.4),
        station("elizabethtown", 796.4, 3.664, 3.3),
        station("jeffersonville", 1003.8, 3.192, 0.5),
        station("obetz", 1045.8, 3.187, 3.6),
      ],
    });

    assert.deepEqual(ids(result), ["hutchins", "elizabethtown"]);
    assert.ok((result.stops[0]?.suggestedGallons ?? 0) >= 15);
    assert.ok((result.stops[1]?.suggestedGallons ?? 0) >= 15);
    assert.ok(!ids(result).includes("jeffersonville"));
    assert.ok(!ids(result).includes("obetz"));
  });

  it("adds a cheaper later stop when the savings outweigh the stop cost", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 800,
      candidates: [station("pricey", 40, 4.5), station("cheap", 300, 3.0)],
    });

    assert.deepEqual(ids(result), ["pricey", "cheap"]);
  });

  it("skips a slightly cheaper later stop that does not cover the stop cost", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 800,
      candidates: [station("first", 40, 3.5), station("slightly-cheaper", 300, 3.45)],
    });

    assert.deepEqual(ids(result), ["first"]);
  });

  it("avoids an undersized stop even when stops are free", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 800,
      candidates: [station("first", 40, 4.0), station("near-end", 790, 3.0)],
      config: { fuelStopCostDollars: 0 },
    });

    assert.deepEqual(ids(result), ["first"]);
  });

  it("buys a minimum at a bridge stop when a cheaper stop is ahead", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 800,
      candidates: [station("pricey", 40, 4.5), station("cheap", 300, 3.0)],
    });

    const arrivalGallons = 150 * 0.2 - 40 / 6.5;
    const bridgeGallons = result.stops[0]?.suggestedGallons ?? 0;
    assert.equal(result.stops[0]?.relayLocationId, "pricey");
    assert.ok(bridgeGallons + 0.2 < 150 - arrivalGallons);
  });

  it("fills the tank at the cheapest useful stop when later fuel is more expensive", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 800,
      candidates: [station("cheap", 40, 3.0), station("pricey", 300, 4.5)],
    });

    const arrivalGallons = 150 * 0.2 - 40 / 6.5;
    assert.equal(result.stops[0]?.relayLocationId, "cheap");
    assert.ok(Math.abs((result.stops[0]?.suggestedGallons ?? 0) - (150 - arrivalGallons)) < 0.2);
  });

  it("lets the last stop buy to reserve plus deadhead, not a full tank", () => {
    const result = plan({
      fuelPercent: 40,
      routeMiles: 400,
      candidates: [station("near", 50, 3.0)],
    });

    const arrivalGallons = 150 * 0.4 - 50 / 6.5;
    const deadheadGallons = (400 * 0.1) / 6.5;
    const needed = 150 * 0.15 + deadheadGallons + 350 / 6.5 - arrivalGallons;
    const gallons = result.stops[0]?.suggestedGallons ?? 0;
    assert.ok(gallons + 0.2 >= needed);
    assert.ok(gallons < 150 - arrivalGallons);
  });

  it("allows a small purchase when the route needs it", () => {
    const result = plan({
      fuelPercent: 20,
      routeMiles: 900,
      candidates: [station("bridge", 20, 5.0), station("next", 80, 3.0)],
    });

    assert.equal(result.canReachDestination, true);
    assert.deepEqual(ids(result), ["bridge", "next"]);
    assert.ok((result.stops[0]?.suggestedGallons ?? 0) < RECOMMENDATION_CONFIG_DEFAULTS.minGallonsPerStop);
  });

  it("prefers a station on the route over a slightly cheaper one with a long detour", () => {
    const result = plan({
      fuelPercent: 40,
      routeMiles: 400,
      candidates: [station("off-route", 100, 3.0, 20), station("on-route", 110, 3.02)],
    });

    assert.deepEqual(ids(result), ["on-route"]);
  });

  it("finds a complete plan within the stop limit", () => {
    const candidates = Array.from({ length: 7 }, (_, index) =>
      station(`s${index}`, 50 + index * 200, 4.0 - index * 0.1),
    );
    const route = { fuelPercent: 25, routeMiles: 1400, candidates };
    const config = { fuelStopCostDollars: 0, minGallonsPerStop: 0 };

    assert.ok(plan({ ...route, config }).stops.length > 2);
    const limited = plan({ ...route, config, maxFuelStops: 2 });
    assert.equal(limited.canReachDestination, true);
    assert.equal(limited.stops.length, 2);
  });
});
