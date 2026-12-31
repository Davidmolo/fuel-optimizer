import type { RecommendationConfigValues } from "../constants";
import type { CorridorStationView, FuelPlanStopView, FuelPlanView } from "./fuel-plan.service";
import {
  arrivalTargetGallons,
  chosenPlanNetCost,
  gallonsToBuy,
  searchFuelStops,
  shouldFillTank,
  type FuelStopSearchInput,
} from "./fuel-stop-search";

/** Hard cap so a bad corridor never floods Trimble with FuelStops. */
export const DEFAULT_MAX_FUEL_STOPS = 8;

const MAX_NEAREST_FALLBACK_STOPS = 3;

export type FuelStopChainCandidate = {
  relayAccount: CorridorStationView["relayAccount"];
  relayLocationId: string;
  merchantName?: string;
  merchantDisplayName: string;
  name?: string;
  city?: string;
  state?: string;
  latitude: number;
  longitude: number;
  effectivePricePerGallon: number;
  /** Absolute miles along the route polyline from the origin. */
  absoluteAlongRouteMiles: number;
  detourMiles?: number;
};

export type FuelStopChainResult = {
  stops: FuelPlanStopView[];
  canReachDestination: boolean;
  remainingMiles: number;
  blockedReason?: string;
  cheapestOnRoute?: FuelPlanStopView;
};

type ChainInput = {
  currentAlongRouteMiles: number;
  destinationAlongRouteMiles: number;
  fuelPercent: number;
  fuelRange: {
    mpg: number;
    usableGallons: number;
    usableRangeMiles: number;
    tankCapacityGallons: number;
  };
  config: RecommendationConfigValues;
  candidates: FuelStopChainCandidate[];
  maxFuelStops?: number;
};

export function corridorStationsToChainCandidates(
  stations: CorridorStationView[],
  truckAlongRouteMiles: number,
): FuelStopChainCandidate[] {
  return stations.map((station) => ({
    relayAccount: station.relayAccount,
    relayLocationId: station.relayLocationId,
    merchantName: station.merchantName,
    merchantDisplayName: station.merchantDisplayName,
    name: station.name,
    city: station.city,
    state: station.state,
    latitude: station.latitude,
    longitude: station.longitude,
    effectivePricePerGallon: station.effectivePricePerGallon,
    absoluteAlongRouteMiles: truckAlongRouteMiles + station.distanceAlongRouteMiles,
    detourMiles: station.detourMiles,
  }));
}

function roundMiles(value: number) {
  return Math.round(value * 10) / 10;
}

function rankByPrice(candidates: FuelStopChainCandidate[]) {
  return [...candidates].sort((left, right) => {
    if (left.effectivePricePerGallon !== right.effectivePricePerGallon) {
      return left.effectivePricePerGallon - right.effectivePricePerGallon;
    }
    return right.absoluteAlongRouteMiles - left.absoluteAlongRouteMiles;
  });
}

function pickCheapest(candidates: FuelStopChainCandidate[]) {
  return rankByPrice(candidates)[0];
}

function partnerStationsAhead(
  candidates: FuelStopChainCandidate[],
  currentAlong: number,
  destinationAlong: number,
  minAheadOnRouteMiles: number,
) {
  return candidates
    .filter((candidate) => {
      const miles = candidate.absoluteAlongRouteMiles - currentAlong;
      return miles >= minAheadOnRouteMiles && candidate.absoluteAlongRouteMiles < destinationAlong;
    })
    .sort(
      (left, right) =>
        left.absoluteAlongRouteMiles - currentAlong - (right.absoluteAlongRouteMiles - currentAlong),
    );
}

function nearestPartnerFallback(
  input: ChainInput,
  destinationAlong: number,
  remainingMiles: number,
  usableRangeMiles: number,
  cheapestOnRoute: FuelPlanStopView | undefined,
): FuelStopChainResult {
  const ahead = partnerStationsAhead(
    input.candidates,
    input.currentAlongRouteMiles,
    destinationAlong,
    input.config.minAheadOnRouteMiles,
  );
  if (ahead.length === 0) {
    return {
      stops: [],
      canReachDestination: false,
      remainingMiles,
      cheapestOnRoute,
      blockedReason: `No contracted fuel stop within the remaining ${roundMiles(usableRangeMiles)} mi usable range (${roundMiles(remainingMiles)} mi still to destination).`,
    };
  }

  const tank = input.fuelRange.tankCapacityGallons;
  const mpg = input.fuelRange.mpg;
  const remainingRangeMiles = ((tank * input.fuelPercent) / 100) * mpg;
  const nearestMiles = ahead[0]!.absoluteAlongRouteMiles - input.currentAlongRouteMiles;

  if (nearestMiles <= remainingRangeMiles) {
    const chosen = [ahead[0]!];
    return {
      stops: assignStopFills(chosen, input, destinationAlong).map((stop, index) =>
        index === 0
          ? {
              ...stop,
              reason: `Nearest partner stop ${roundMiles(nearestMiles)} mi ahead. This may use reserve fuel.`,
            }
          : stop,
      ),
      canReachDestination: false,
      remainingMiles,
      cheapestOnRoute,
      blockedReason: `No partner stop within ${roundMiles(usableRangeMiles)} mi usable range. Nearest is ${roundMiles(nearestMiles)} mi ahead and may require using reserve fuel.`,
    };
  }

  const chosen = ahead.slice(0, MAX_NEAREST_FALLBACK_STOPS);
  return {
    stops: assignStopFills(chosen, input, destinationAlong).map((stop, index) =>
      index === 0
        ? {
            ...stop,
            reason: `Nearest partner option ${roundMiles(nearestMiles)} mi ahead — beyond current fuel range.`,
          }
        : stop,
    ),
    canReachDestination: false,
    remainingMiles,
    cheapestOnRoute,
    blockedReason: `No partner stop is within the truck's remaining fuel (${roundMiles(usableRangeMiles)} mi usable). Nearest options are ${roundMiles(nearestMiles)} mi or farther ahead.`,
  };
}

function toPlanStop(
  candidate: FuelStopChainCandidate,
  kind: FuelPlanStopView["kind"],
  options: { distanceMiles: number; milesFromTruck: number; suggestedGallons?: number; reason: string },
): FuelPlanStopView {
  return {
    kind,
    relayAccount: candidate.relayAccount,
    relayLocationId: candidate.relayLocationId,
    merchantName: candidate.merchantName,
    merchantDisplayName: candidate.merchantDisplayName,
    name: candidate.name,
    city: candidate.city,
    state: candidate.state,
    latitude: candidate.latitude,
    longitude: candidate.longitude,
    distanceMiles: roundMiles(options.distanceMiles),
    distanceAlongRouteMiles: roundMiles(options.milesFromTruck),
    milesFromPreviousStop: roundMiles(options.distanceMiles),
    absoluteAlongRouteMiles: roundMiles(candidate.absoluteAlongRouteMiles),
    effectivePricePerGallon: candidate.effectivePricePerGallon,
    suggestedGallons: options.suggestedGallons,
    reason: options.reason,
  };
}

function cheapestOnRouteStop(
  candidates: FuelStopChainCandidate[],
  currentAlong: number,
  destinationAlong: number,
): FuelPlanStopView | undefined {
  const cheapest = pickCheapest(
    candidates.filter(
      (candidate) =>
        candidate.absoluteAlongRouteMiles > currentAlong && candidate.absoluteAlongRouteMiles < destinationAlong,
    ),
  );
  if (!cheapest) {
    return undefined;
  }
  const miles = cheapest.absoluteAlongRouteMiles - currentAlong;
  return toPlanStop(cheapest, "strategic_fill", {
    distanceMiles: miles,
    milesFromTruck: miles,
    reason: `Cheapest contracted stop on your route at $${cheapest.effectivePricePerGallon.toFixed(3)}/gal.`,
  });
}

function assignStopFills(
  chosen: FuelStopChainCandidate[],
  input: ChainInput,
  destinationAlong: number,
): FuelPlanStopView[] {
  const tank = input.fuelRange.tankCapacityGallons;
  const mpg = input.fuelRange.mpg;
  const reserveGallons = (tank * input.config.defaultReserveFuelPercent) / 100;
  const remainingMiles = destinationAlong - input.currentAlongRouteMiles;
  const targetGallons = arrivalTargetGallons({
    reserveGallons,
    remainingMiles,
    mpg,
    tankCapacityGallons: tank,
    deadheadPercent: input.config.deadheadPercentOfRemainingMiles,
  });
  const stations = input.candidates
    .filter(
      (candidate) =>
        candidate.absoluteAlongRouteMiles > input.currentAlongRouteMiles &&
        candidate.absoluteAlongRouteMiles < destinationAlong,
    )
    .sort((left, right) => left.absoluteAlongRouteMiles - right.absoluteAlongRouteMiles);
  let gallons = (tank * input.fuelPercent) / 100;
  let along = input.currentAlongRouteMiles;

  return chosen.map((candidate, index) => {
    const hopToStop = candidate.absoluteAlongRouteMiles - along;
    const arrivalGallons = Math.max(0, gallons - hopToStop / mpg);
    const nextAlong = chosen[index + 1]?.absoluteAlongRouteMiles ?? destinationAlong;
    const stationIndex = stations.findIndex(
      (station) => station.absoluteAlongRouteMiles === candidate.absoluteAlongRouteMiles,
    );
    const suggestedGallons = gallonsToBuy({
      hopMiles: nextAlong - candidate.absoluteAlongRouteMiles,
      mpg,
      reserveGallons,
      arrivalGallons,
      tankCapacityGallons: tank,
      arrivalTargetGallons: index === chosen.length - 1 ? targetGallons : reserveGallons,
      fillTank: stationIndex >= 0 && shouldFillTank(stations, stationIndex),
    });
    gallons = arrivalGallons + suggestedGallons;
    along = candidate.absoluteAlongRouteMiles;
    const milesFromTruck = candidate.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    return toPlanStop(candidate, index === 0 ? "survival_fill" : "strategic_fill", {
      distanceMiles: hopToStop,
      milesFromTruck,
      suggestedGallons: suggestedGallons > 0 ? Math.ceil(suggestedGallons * 10) / 10 : undefined,
      reason:
        index === 0
          ? `Fuel stop 1: fill here to continue toward destination (${roundMiles(destinationAlong - input.currentAlongRouteMiles)} mi remaining).`
          : `Fuel stop ${index + 1}: fill to continue; $${candidate.effectivePricePerGallon.toFixed(3)}/gal.`,
    });
  });
}

/** One-shot fuel plan for the remaining route. Reserve first, then whole-trip cost. */
export function buildFuelStopChain(input: ChainInput): FuelStopChainResult {
  const maxFuelStops = input.maxFuelStops ?? DEFAULT_MAX_FUEL_STOPS;
  const destinationAlong = Math.max(input.currentAlongRouteMiles, input.destinationAlongRouteMiles);
  const remainingMiles = destinationAlong - input.currentAlongRouteMiles;
  const cheapestOnRoute = cheapestOnRouteStop(input.candidates, input.currentAlongRouteMiles, destinationAlong);
  const usableRangeMiles = input.fuelRange.usableRangeMiles;
  const tank = input.fuelRange.tankCapacityGallons;
  const mpg = input.fuelRange.mpg;
  const startGallons = (tank * input.fuelPercent) / 100;
  const reserveGallons = (tank * input.config.defaultReserveFuelPercent) / 100;
  const destArrivalGallons = startGallons - remainingMiles / mpg;
  const targetGallons = arrivalTargetGallons({
    reserveGallons,
    remainingMiles,
    mpg,
    tankCapacityGallons: tank,
    deadheadPercent: input.config.deadheadPercentOfRemainingMiles,
  });
  const canFinishSafely = destArrivalGallons + 1e-6 >= reserveGallons;

  const firstReachable = input.candidates.filter((candidate) => {
    const miles = candidate.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    return miles >= input.config.minAheadOnRouteMiles && miles <= usableRangeMiles && candidate.absoluteAlongRouteMiles < destinationAlong;
  });
  if (firstReachable.length === 0) {
    return canFinishSafely
      ? { stops: [], canReachDestination: true, remainingMiles, cheapestOnRoute }
      : nearestPartnerFallback(input, destinationAlong, remainingMiles, usableRangeMiles, cheapestOnRoute);
  }

  const search: FuelStopSearchInput<FuelStopChainCandidate> = {
    candidates: input.candidates,
    currentAlongRouteMiles: input.currentAlongRouteMiles,
    destinationAlongRouteMiles: destinationAlong,
    startGallons,
    reserveGallons,
    arrivalTargetGallons: targetGallons,
    tankCapacityGallons: tank,
    mpg,
    usableRangeMiles: canFinishSafely ? Math.max(usableRangeMiles, remainingMiles) : usableRangeMiles,
    minAheadOnRouteMiles: input.config.minAheadOnRouteMiles,
    minGallonsPerStop: input.config.minGallonsPerStop,
    fuelStopCostDollars: input.config.fuelStopCostDollars,
  };
  const uncapped = searchFuelStops(search);
  const chosen =
    uncapped && uncapped.length > maxFuelStops ? searchFuelStops({ ...search, maxFuelStops }) : uncapped;
  if (chosen) {
    const stops = assignStopFills(chosen, input, destinationAlong);
    if (canFinishSafely) {
      const smallBuy = stops.some((stop) => (stop.suggestedGallons ?? 0) < input.config.minGallonsPerStop);
      const noSavings = destArrivalGallons >= targetGallons && chosenPlanNetCost(chosen, search) >= 0;
      if (smallBuy || noSavings) {
        return { stops: [], canReachDestination: true, remainingMiles, cheapestOnRoute };
      }
    }
    return {
      stops,
      canReachDestination: true,
      remainingMiles,
      cheapestOnRoute,
    };
  }

  if (canFinishSafely) {
    return { stops: [], canReachDestination: true, remainingMiles, cheapestOnRoute };
  }

  if (uncapped) {
    return {
      stops: assignStopFills(uncapped.slice(0, maxFuelStops), input, destinationAlong),
      canReachDestination: false,
      remainingMiles,
      cheapestOnRoute,
      blockedReason: `Fuel stop plan hit the maximum of ${maxFuelStops} stops with miles still remaining.`,
    };
  }

  const fallback = pickCheapest(firstReachable)!;
  return {
    stops: assignStopFills([fallback], input, destinationAlong),
    canReachDestination: false,
    remainingMiles,
    cheapestOnRoute,
    blockedReason: `No contracted fuel stop sequence can cover the remaining ${roundMiles(remainingMiles)} mi to destination.`,
  };
}

/** Dispatcher-facing fuel plan. `stops` is the CoPilot chain; `now`/`then` feed existing UI. */
export function buildFuelPlanFromChain(input: {
  fuelPercent: number;
  config: RecommendationConfigValues;
  chain: FuelStopChainResult;
  usableRangeMiles: number;
}): FuelPlanView {
  const isLowFuel = input.fuelPercent < input.config.sweetSpotMinPercent;
  const { stops, canReachDestination, blockedReason, cheapestOnRoute } = input.chain;
  const canReachCheapestDirectly = Boolean(
    cheapestOnRoute && cheapestOnRoute.distanceAlongRouteMiles <= input.usableRangeMiles,
  );

  if (stops.length === 0) {
    return {
      isLowFuel,
      canReachCheapestDirectly,
      canReachDestination,
      blockedReason,
      cheapestOnRoute,
      stops: [],
    };
  }

  return {
    isLowFuel, canReachCheapestDirectly, canReachDestination, blockedReason,
    cheapestOnRoute: cheapestOnRoute ?? stops[0], stops, now: stops[0], then: stops[1],
  };
}
