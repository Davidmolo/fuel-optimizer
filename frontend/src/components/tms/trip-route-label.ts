import type { TripContext } from "@/types/tms";

export function routeEnds(trip: TripContext) {
  const { load } = trip;
  const origin = [load.originCity, load.originStateCode].filter(Boolean).join(", ");
  const destination = [load.destinationCity, load.destinationStateCode].filter(Boolean).join(", ");

  if (origin && destination) {
    return { origin, destination };
  }

  const [from, to] = load.routeLabel.split("→").map((part) => part.trim());
  return {
    origin: origin || from || load.routeLabel,
    destination: destination || to || "",
  };
}