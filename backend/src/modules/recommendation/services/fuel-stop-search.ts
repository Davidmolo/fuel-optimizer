type SearchCandidate = {
  effectivePricePerGallon: number;
  absoluteAlongRouteMiles: number;
  detourMiles?: number;
};

export type FuelStopSearchInput<T extends SearchCandidate> = {
  candidates: T[];
  currentAlongRouteMiles: number;
  destinationAlongRouteMiles: number;
  startGallons: number;
  reserveGallons: number;
  arrivalTargetGallons: number;
  tankCapacityGallons: number;
  mpg: number;
  usableRangeMiles: number;
  minAheadOnRouteMiles: number;
  minGallonsPerStop: number;
  fuelStopCostDollars: number;
  /** Omit to search without a stop limit. */
  maxFuelStops?: number;
};

type Plan = {
  index: number;
  undersized: number;
  cost: number;
  count: number;
  destArrival: number;
  next?: Plan;
};

type Search<T extends SearchCandidate> = {
  input: FuelStopSearchInput<T>;
  stations: T[];
  maxHopMiles: number;
  maxStops: number;
  memo: Map<string, Plan | undefined>;
};

export function arrivalTargetGallons(options: {
  reserveGallons: number;
  remainingMiles: number;
  mpg: number;
  tankCapacityGallons: number;
  deadheadPercent: number;
}) {
  const deadhead = (options.remainingMiles * options.deadheadPercent) / 100 / options.mpg;
  return Math.min(options.tankCapacityGallons, options.reserveGallons + deadhead);
}

export function shouldFillTank<T extends SearchCandidate>(stations: T[], index: number) {
  const price = stations[index]!.effectivePricePerGallon;
  const later = stations.slice(index + 1);
  return later.length > 0 && later.every((station) => station.effectivePricePerGallon > price);
}

export function gallonsToBuy(options: {
  hopMiles: number;
  mpg: number;
  reserveGallons: number;
  arrivalGallons: number;
  tankCapacityGallons: number;
  arrivalTargetGallons?: number;
  fillTank?: boolean;
}) {
  const leaveTarget = options.arrivalTargetGallons ?? options.reserveGallons;
  const minLeave = Math.min(options.tankCapacityGallons, leaveTarget + options.hopMiles / options.mpg);
  const room = Math.max(0, options.tankCapacityGallons - options.arrivalGallons);
  const minBuy = Math.max(0, Math.min(room, minLeave - options.arrivalGallons));
  return options.fillTank ? room : minBuy;
}

function creditPrice<T extends SearchCandidate>(stations: T[], plan: Plan) {
  let cheapest = plan;
  for (let node: Plan | undefined = plan; node; node = node.next) {
    if (stations[node.index]!.effectivePricePerGallon < stations[cheapest.index]!.effectivePricePerGallon) {
      cheapest = node;
    }
  }
  const later = stations.slice(cheapest.index + 1);
  return later.length === 0 ? 0 : Math.max(...later.map((station) => station.effectivePricePerGallon));
}

function netCost<T extends SearchCandidate>(search: Search<T>, plan: Plan) {
  const extra = Math.max(0, plan.destArrival - search.input.arrivalTargetGallons);
  return plan.cost - extra * creditPrice(search.stations, plan);
}

function isBetter<T extends SearchCandidate>(search: Search<T>, plan: Plan, current: Plan | undefined) {
  if (!current) {
    return true;
  }
  if (plan.undersized !== current.undersized) {
    return plan.undersized < current.undersized;
  }
  const planCost = netCost(search, plan);
  const currentCost = netCost(search, current);
  if (planCost !== currentCost) {
    return planCost < currentCost;
  }
  return plan.count < current.count;
}

function scoreStop<T extends SearchCandidate>(
  input: FuelStopSearchInput<T>,
  station: T,
  gallons: number,
  destArrival: number,
  rest: Pick<Plan, "index" | "next">,
): Plan {
  const price = station.effectivePricePerGallon;
  const detourCost = ((station.detourMiles ?? 0) / input.mpg) * price;
  const next = rest.next;
  return {
    ...rest,
    destArrival,
    undersized: (gallons < input.minGallonsPerStop ? 1 : 0) + (next?.undersized ?? 0),
    cost: gallons * price + input.fuelStopCostDollars + detourCost + (next?.cost ?? 0),
    count: 1 + (next?.count ?? 0),
  };
}

function bestFrom<T extends SearchCandidate>(
  search: Search<T>,
  index: number,
  arrivalGallons: number,
  stopsLeft: number,
): Plan | undefined {
  if (stopsLeft <= 0) {
    return undefined;
  }
  const key = `${index}:${Math.round(arrivalGallons * 10)}:${stopsLeft}`;
  if (search.memo.has(key)) {
    return search.memo.get(key);
  }

  const { input, stations } = search;
  const station = stations[index]!;
  const fillTank = shouldFillTank(stations, index);
  let best: Plan | undefined;

  for (let ahead = index + 1; ahead <= stations.length; ahead += 1) {
    const destHop = ahead === stations.length;
    const aheadAlong = destHop ? input.destinationAlongRouteMiles : stations[ahead]!.absoluteAlongRouteMiles;
    const hopMiles = aheadAlong - station.absoluteAlongRouteMiles;
    if (hopMiles > search.maxHopMiles) {
      break;
    }
    const gallons = gallonsToBuy({
      hopMiles,
      mpg: input.mpg,
      reserveGallons: input.reserveGallons,
      arrivalGallons,
      tankCapacityGallons: input.tankCapacityGallons,
      arrivalTargetGallons: destHop ? input.arrivalTargetGallons : input.reserveGallons,
      fillTank,
    });
    if (gallons <= 0) {
      continue;
    }
    const departGallons = arrivalGallons + gallons;
    const nextArrival = departGallons - hopMiles / input.mpg;
    if (nextArrival + 1e-6 < input.reserveGallons) {
      continue;
    }
    const next = destHop ? undefined : bestFrom(search, ahead, nextArrival, stopsLeft - 1);
    if (!destHop && !next) {
      continue;
    }
    const plan = scoreStop(input, station, gallons, next?.destArrival ?? nextArrival, { index, next });
    if (isBetter(search, plan, best)) {
      best = plan;
    }
  }

  search.memo.set(key, best);
  return best;
}

/** Lowest-cost stop sequence for the whole remaining route, avoiding undersized purchases where possible. */
export function searchFuelStops<T extends SearchCandidate>(input: FuelStopSearchInput<T>): T[] | undefined {
  const stations = input.candidates
    .filter(
      (candidate) =>
        candidate.absoluteAlongRouteMiles > input.currentAlongRouteMiles &&
        candidate.absoluteAlongRouteMiles < input.destinationAlongRouteMiles,
    )
    .sort((left, right) => left.absoluteAlongRouteMiles - right.absoluteAlongRouteMiles);
  const search: Search<T> = {
    input,
    stations,
    maxHopMiles: Math.max(0, (input.tankCapacityGallons - input.reserveGallons) * input.mpg),
    maxStops: input.maxFuelStops ?? Math.max(1, stations.length),
    memo: new Map(),
  };

  let best: Plan | undefined;
  stations.forEach((station, index) => {
    const miles = station.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    if (miles < input.minAheadOnRouteMiles || miles > input.usableRangeMiles) {
      return;
    }
    const arrivalGallons = Math.max(0, input.startGallons - miles / input.mpg);
    const plan = bestFrom(search, index, arrivalGallons, search.maxStops);
    if (plan && isBetter(search, plan, best)) {
      best = plan;
    }
  });

  if (!best) {
    return undefined;
  }
  const chosen: T[] = [];
  for (let plan: Plan | undefined = best; plan; plan = plan.next) {
    chosen.push(stations[plan.index]!);
  }
  return chosen;
}

export function chosenPlanNetCost<T extends SearchCandidate>(
  chosen: T[],
  input: FuelStopSearchInput<T>,
) {
  const stations = input.candidates
    .filter(
      (candidate) =>
        candidate.absoluteAlongRouteMiles > input.currentAlongRouteMiles &&
        candidate.absoluteAlongRouteMiles < input.destinationAlongRouteMiles,
    )
    .sort((left, right) => left.absoluteAlongRouteMiles - right.absoluteAlongRouteMiles);
  let gallons = input.startGallons;
  let along = input.currentAlongRouteMiles;
  let cost = 0;
  chosen.forEach((station, chosenIndex) => {
    const index = stations.findIndex(
      (candidate) => candidate.absoluteAlongRouteMiles === station.absoluteAlongRouteMiles,
    );
    const arrival = Math.max(0, gallons - (station.absoluteAlongRouteMiles - along) / input.mpg);
    const next = chosen[chosenIndex + 1];
    const destHop = !next;
    const hopMiles =
      (next?.absoluteAlongRouteMiles ?? input.destinationAlongRouteMiles) - station.absoluteAlongRouteMiles;
    const buy = gallonsToBuy({
      hopMiles,
      mpg: input.mpg,
      reserveGallons: input.reserveGallons,
      arrivalGallons: arrival,
      tankCapacityGallons: input.tankCapacityGallons,
      arrivalTargetGallons: destHop ? input.arrivalTargetGallons : input.reserveGallons,
      fillTank: index >= 0 && shouldFillTank(stations, index),
    });
    cost += buy * station.effectivePricePerGallon + input.fuelStopCostDollars;
    cost += ((station.detourMiles ?? 0) / input.mpg) * station.effectivePricePerGallon;
    gallons = arrival + buy;
    along = station.absoluteAlongRouteMiles;
  });
  const destArrival = gallons - (input.destinationAlongRouteMiles - along) / input.mpg;
  const extra = Math.max(0, destArrival - input.arrivalTargetGallons);
  const cheapest = chosen.reduce((best, station) =>
    station.effectivePricePerGallon < best.effectivePricePerGallon ? station : best,
  );
  const later = stations.filter((station) => station.absoluteAlongRouteMiles > cheapest.absoluteAlongRouteMiles);
  const credit = later.length === 0 ? 0 : Math.max(...later.map((station) => station.effectivePricePerGallon));
  return cost - extra * credit;
}
