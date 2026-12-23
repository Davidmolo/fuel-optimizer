const PICKUP_DONE_STATUSES = new Set(["picked_up", "en_route_to_consignee", "at_consignee"]);

export type StopProgressInput = {
  completed?: boolean;
  timeIn?: Date | string | null;
  timeOut?: Date | string | null;
  stopType?: string;
  position?: number;
};

export type PickupState = "not_started" | "at_shipper" | "picked_up";

export function isStopDone(stop: StopProgressInput, loadStatus?: string) {
  if (stop.completed === true) {
    return true;
  }

  if (stop.timeOut) {
    return true;
  }

  return stop.stopType === "pick_up" && PICKUP_DONE_STATUSES.has(loadStatus ?? "");
}

export function withDerivedStopCompletion<T extends StopProgressInput>(destinations: T[], loadStatus?: string) {
  const derived = destinations.map((destination) => ({
    ...destination,
    completed: isStopDone(destination, loadStatus),
  }));
  const order = derived
    .map((destination, index) => ({ index, position: destination.position ?? index }))
    .sort((left, right) => left.position - right.position);

  let laterDone = false;
  for (let index = order.length - 1; index >= 0; index -= 1) {
    const current = derived[order[index].index];
    if (current.completed) {
      laterDone = true;
    } else if (laterDone) {
      derived[order[index].index] = { ...current, completed: true };
    }
  }

  return derived;
}

export function derivePickupState(destinations: StopProgressInput[], loadStatus?: string): PickupState {
  const derived = withDerivedStopCompletion(destinations, loadStatus);
  const pickup = derived.find((stop) => stop.stopType === "pick_up") ?? derived[0];

  if (pickup?.completed) {
    return "picked_up";
  }

  return pickup?.timeIn ? "at_shipper" : "not_started";
}
