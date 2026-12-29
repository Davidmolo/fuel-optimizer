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
  next?: Plan;
};

type Search<T extends SearchCandidate> = {
  input: FuelStopSearchInput<T>;
  stations: T[];
  maxHopMiles: number;
  plans: Array<Array<Plan | undefined>>;
};

export function gallonsToBuy(options: {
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
  const gallons = Math.max(
    0,
    Math.min(options.tankCapacityGallons - options.arrivalGallons, leaveGallons - options.arrivalGallons),
  );
  return Math.round(gallons * 10) / 10;
}

function isBetter(plan: Plan, current: Plan | undefined) {
  if (!current) {
    return true;
  }
  if (plan.undersized !== current.undersized) {
    return plan.undersized < current.undersized;
  }
  if (plan.cost !== current.cost) {
    return plan.cost < current.cost;
  }
  return plan.count < current.count;
}

function scoreStop<T extends SearchCandidate>(
  input: FuelStopSearchInput<T>,
  station: T,
  gallons: number,
  rest: Pick<Plan, "index" | "next">,
): Plan {
  const price = station.effectivePricePerGallon;
  const detourCost = ((station.detourMiles ?? 0) / input.mpg) * price;
  const next = rest.next;
  return {
    ...rest,
    undersized: (gallons < input.minGallonsPerStop ? 1 : 0) + (next?.undersized ?? 0),
    cost: gallons * price + input.fuelStopCostDollars + detourCost + (next?.cost ?? 0),
    count: 1 + (next?.count ?? 0),
  };
}

function planFrom<T extends SearchCandidate>(
  search: Search<T>,
  index: number,
  arrivalGallons: number,
  budget: number,
): Plan | undefined {
  const { input, stations, plans } = search;
  const station = stations[index]!;
  let best: Plan | undefined;

  for (let ahead = index + 1; ahead <= stations.length; ahead += 1) {
    const aheadAlong = stations[ahead]?.absoluteAlongRouteMiles ?? input.destinationAlongRouteMiles;
    const hopMiles = aheadAlong - station.absoluteAlongRouteMiles;
    if (hopMiles > search.maxHopMiles) {
      break;
    }
    const next = ahead < stations.length ? plans[ahead]![budget - 1] : undefined;
    if (ahead < stations.length && !next) {
      continue;
    }
    const gallons = gallonsToBuy({ ...input, hopMiles, arrivalGallons });
    if (gallons <= 0) {
      continue;
    }
    const plan = scoreStop(input, station, gallons, { index, next });
    if (isBetter(plan, best)) {
      best = plan;
    }
  }
  return best;
}

function fillPlans<T extends SearchCandidate>(search: Search<T>, budget: number) {
  const { input, stations, plans } = search;
  for (let index = stations.length - 1; index >= 0; index -= 1) {
    if (input.maxFuelStops === undefined) {
      plans[index]![0] = planFrom(search, index, input.reserveGallons, 1);
      continue;
    }
    for (let stops = 1; stops < budget; stops += 1) {
      plans[index]![stops] = planFrom(search, index, input.reserveGallons, stops);
    }
  }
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
    plans: stations.map(() => []),
  };
  const budget = input.maxFuelStops ?? 1;
  fillPlans(search, budget);

  let best: Plan | undefined;
  stations.forEach((station, index) => {
    const miles = station.absoluteAlongRouteMiles - input.currentAlongRouteMiles;
    if (miles < input.minAheadOnRouteMiles || miles > input.usableRangeMiles) {
      return;
    }
    const arrivalGallons = Math.max(0, input.startGallons - miles / input.mpg);
    const plan = planFrom(search, index, arrivalGallons, budget);
    if (plan && isBetter(plan, best)) {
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
