import type { TmsLoadDestinationDocument } from "../../tms/models/tms-load.model";
import type { TripManagementStopInput } from "../../../integrations/trip-management";
import { withDerivedStopCompletion } from "../utils/stop-progress";

export type GeocodedLoadStop = Pick<
  TmsLoadDestinationDocument,
  "position" | "stopType" | "companyName" | "city" | "stateCode" | "lat" | "lng"
> & {
  completed?: boolean;
  timeOut?: Date | string | null;
};

export type RemainingTripStopOptions = {
  loadStatus?: string;
  truckPosition?: { lat: number; lng: number };
};

function buildStopLabel(stop: GeocodedLoadStop) {
  const parts = [
    stop.companyName,
    [stop.city, stop.stateCode].filter(Boolean).join(", "),
  ].filter(Boolean);

  return parts.join(" — ") || undefined;
}

function hasCoordinates(stop: GeocodedLoadStop) {
  return (
    Number.isFinite(stop.lat) &&
    Number.isFinite(stop.lng) &&
    Math.abs(Number(stop.lat)) <= 90 &&
    Math.abs(Number(stop.lng)) <= 180
  );
}

function toTripStops(
  stops: Array<GeocodedLoadStop & { lat: number; lng: number }>,
): TripManagementStopInput[] {
  return stops.map((stop, index) => {
    let stopType: TripManagementStopInput["stopType"] = "Work";
    if (index === 0) {
      stopType = "Origin";
    } else if (index === stops.length - 1) {
      stopType = "Destination";
    }

    return {
      stopType,
      lat: stop.lat,
      lon: stop.lng,
      label: buildStopLabel(stop),
    };
  });
}

/**
 * Maps remaining OpenRoad destinations to Trip Management stops.
 * Finished pickup is skipped. If only one freight stop remains, truck GPS becomes Origin.
 */
export function mapLoadDestinationsToTripStops(
  destinations: GeocodedLoadStop[],
  options: RemainingTripStopOptions = {},
): TripManagementStopInput[] {
  const remaining = withDerivedStopCompletion(destinations, options.loadStatus)
    .filter((stop) => !stop.completed && hasCoordinates(stop))
    .sort((left, right) => left.position - right.position)
    .map((stop) => ({
      ...stop,
      lat: Number(stop.lat),
      lng: Number(stop.lng),
    }));

  if (remaining.length >= 2) {
    return toTripStops(remaining);
  }

  const nextStop = remaining[0];
  const truck = options.truckPosition;
  if (
    nextStop &&
    truck &&
    Number.isFinite(truck.lat) &&
    Number.isFinite(truck.lng)
  ) {
    return [
      { stopType: "Origin", lat: truck.lat, lon: truck.lng, label: "Current truck position" },
      {
        stopType: "Destination",
        lat: nextStop.lat,
        lon: nextStop.lng,
        label: buildStopLabel(nextStop),
      },
    ];
  }

  return [];
}
