import type { RecommendationConfigValues } from "../constants";
import type { CorridorStationView, FuelPlanStopView, FuelPlanView } from "./fuel-plan.service";

/** Hard cap so a bad corridor never floods Trimble with FuelStops. */
export const DEFAULT_MAX_FUEL_STOPS = 8;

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
  }));
}

function roundGallons(value: number) {
  return Math.round(value * 10) / 10;
}

function roundMiles(value: number) {
  return Math.round(value * 10) / 10;
}

function tankHopMiles(tank: number, mpg: number, reservePercent: number, fillPercent: number) {
  return Math.max(0, ((fillPercent - reservePercent) / 100) * tank * mpg);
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

/** Min-cost later stops after Fuel 1. Hop limit is tank range after a fill, not starting range. */
function planLaterStops(
  first: FuelStopChainCandidate,
  candidates: FuelStopChainCandidate[],
  destinationAlong: number,
  maxHopMiles: number,
  mpg: number,
): FuelStopChainCandidate[] | undefined {
  const later = candidates
    .filter(
      (candidate) =>
        candidate.absoluteAlongRouteMiles > first.absoluteAlongRouteMiles &&
        candidate.absoluteAlongRouteMiles < destinationAlong,
    )
    .sort((left, right) => left.absoluteAlongRouteMiles - right.absoluteAlongRouteMiles);
  const nodes = [...later, undefined];
  const along = (index: number) =>
    index < later.length ? later[index]!.absoluteAlongRouteMiles : destinationAlong;
  const cost = Array.from({ length: nodes.length }, () => Number.POSITIVE_INFINITY);
  const next = Array.from({ length: nodes.length }, () => -1);
  cost[nodes.length - 1] = 0;

  for (let index = nodes.length - 2; index >= 0; index -= 1) {
    const price = later[index]!.effectivePricePerGallon;
    for (let ahead = index + 1; ahead < nodes.length; ahead += 1) {
      const hop = along(ahead) - along(index);
      if (hop > maxHopMiles) {
        break;
      }
      const total = (hop / mpg) * price + cost[ahead]!;
      if (total < cost[index]!) {
        cost[index] = total;
        next[index] = ahead;
      }
    }
  }

  const firstHopLimit = destinationAlong - first.absoluteAlongRouteMiles;
  let bestCost = firstHopLimit <= maxHopMiles ? (firstHopLimit / mpg) * first.effectivePricePerGallon : Number.POSITIVE_INFINITY;
  let bestNext = -1;
  for (let index = 0; index < later.length; index += 1) {
    const hop = later[index]!.absoluteAlongRouteMiles - first.absoluteAlongRouteMiles;
    if (hop > maxHopMiles) {
      break;
    }
    const total = (hop / mpg) * first.effectivePricePerGallon + cost[index]!;
    if (total < bestCost) {
      bestCost = total;
      bestNext = index;
    }
  }

  if (!Number.isFinite(bestCost)) {
    return undefined;
  }

  const path: FuelStopChainCandidate[] = [];
  for (let index = bestNext; index >= 0 && index < later.length; index = next[index]!) {
    path.push(later[index]!);
    if (next[index]! < 0) {
      break;
    }
  }
  return path;
}

function gallonsToBuy(options: {
  hopMiles: number;
  mpg: number;
  reserveGallons: number;
  arrivalGallons: number;
  tankCapacityGallons: number;
}) {
  const leaveGallons = Math.min(
    options.tankCapacityGallons,
    options.reserveGallons + options.hopMiles / options.mpg,
  );
  return roundGallons(Math.max(0, Math.min(options.tankCapacityGallons - options.arrivalGallons, leaveGallons - options.arrivalGallons)));
}

function assignStopFills(
  chosen: FuelStopChainCandidate[],
  input: ChainInput,
  destinationAlong: number,
): FuelPlanStopView[] {
  const tank = input.fuelRange.tankCapacityGallons;
  const mpg = input.fuelRange.mpg;
  const reserveGallons = (tank * input.config.defaultReserveFuelPercent) / 100;
  let gallons = (tank * input.fuelPercent) / 100;
  let along = input.currentAlongRouteMiles;

  return chosen.map((candidate, index) => {
    const hopToStop = candidate.absoluteAlongRouteMiles - along;
    const arrivalGallons = Math.max(0, gallons - hopToStop / mpg);
    const nextAlong = chosen[index + 1]?.absoluteAlongRouteMiles ?? destinationAlong;
    const suggestedGallons = gallonsToBuy({
      hopMiles: nextAlong - candidate.absoluteAlongRouteMiles,
      mpg,
      reserveGallons,
      arrivalGallons,
      tankCapacityGallons: tank,
    });
    gallons = arrivalGallons + suggestedGallons;
    along = candidate.absoluteAlongRouteMiles;
    const milesFromTruck = candidate.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    return toPlanStop(candidate, index === 0 ? "survival_fill" : "strategic_fill", {
      distanceMiles: hopToStop,
      milesFromTruck,
      suggestedGallons: suggestedGallons > 0 ? suggestedGallons : undefined,
      reason:
        index === 0
          ? `Fuel stop 1: fill here to continue toward destination (${roundMiles(destinationAlong - input.currentAlongRouteMiles)} mi remaining).`
          : `Fuel stop ${index + 1}: fill to continue; $${candidate.effectivePricePerGallon.toFixed(3)}/gal.`,
    });
  });
}

/**
 * One-shot fuel plan for the remaining route.
 * Starting range gates Fuel 1; later stops minimize trip fuel cost by price and distance.
 */
export function buildFuelStopChain(input: ChainInput): FuelStopChainResult {
  const maxFuelStops = input.maxFuelStops ?? DEFAULT_MAX_FUEL_STOPS;
  const destinationAlong = Math.max(input.currentAlongRouteMiles, input.destinationAlongRouteMiles);
  const remainingMiles = destinationAlong - input.currentAlongRouteMiles;
  const cheapestOnRoute = cheapestOnRouteStop(input.candidates, input.currentAlongRouteMiles, destinationAlong);
  const usableRangeMiles = input.fuelRange.usableRangeMiles;

  if (remainingMiles <= usableRangeMiles) {
    return { stops: [], canReachDestination: true, remainingMiles, cheapestOnRoute };
  }

  const firstReachable = input.candidates.filter((candidate) => {
    const miles = candidate.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    return miles >= input.config.minAheadOnRouteMiles && miles <= usableRangeMiles && candidate.absoluteAlongRouteMiles < destinationAlong;
  });
  if (firstReachable.length === 0) {
    return {
      stops: [],
      canReachDestination: false,
      remainingMiles,
      cheapestOnRoute,
      blockedReason: `No contracted fuel stop within the remaining ${roundMiles(usableRangeMiles)} mi usable range (${roundMiles(remainingMiles)} mi still to destination).`,
    };
  }

  const maxHopMiles = tankHopMiles(
    input.fuelRange.tankCapacityGallons,
    input.fuelRange.mpg,
    input.config.defaultReserveFuelPercent,
    100,
  );

  let cappedStops: FuelPlanStopView[] | undefined;
  for (const first of rankByPrice(firstReachable)) {
    const later = planLaterStops(first, input.candidates, destinationAlong, maxHopMiles, input.fuelRange.mpg);
    if (!later) {
      continue;
    }
    const chosen = [first, ...later];
    const stops = assignStopFills(chosen, input, destinationAlong);
    if ((stops[0]?.suggestedGallons ?? 0) <= 0) {
      continue;
    }
    if (chosen.length > maxFuelStops) {
      cappedStops ??= assignStopFills(chosen.slice(0, maxFuelStops), input, destinationAlong);
      continue;
    }
    return { stops, canReachDestination: true, remainingMiles, cheapestOnRoute };
  }

  if (cappedStops) {
    return {
      stops: cappedStops,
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

/**
 * Builds the dispatcher-facing fuel plan from a range chain.
 * `stops` is the required CoPilot chain; `now`/`then` are derived for existing UI.
 */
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
    isLowFuel,
    canReachCheapestDirectly,
    canReachDestination,
    blockedReason,
    cheapestOnRoute: cheapestOnRoute ?? stops[0],
    stops,
    now: stops[0],
    then: stops[1],
  };
}
