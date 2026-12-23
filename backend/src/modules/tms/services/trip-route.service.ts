import {
  computeDrivingRoute,
  usesTrimbleRouting,
} from "../../../integrations/routing";
import { HttpError } from "../../../utils/http-error";
import type { GeoPoint } from "../../../utils/geo";
import {
  buildRecommendationRoutePolyline,
  buildRoutePolyline,
} from "../../recommendation/services/route-corridor";
import { buildReturnPathWaypoints } from "../../recommendation/services/off-route-detour";
import type { TmsLoadDestinationView } from "../mappers/trip-context.mapper";
import { fuelingEventNeedsReturnPath, latestFuelingEventForTruck } from "./fueling-event.service";
import { getTripContext } from "./tms-query.service";

function toTruckPosition(gps?: { latitude: number; longitude: number }): GeoPoint | undefined {
  if (
    gps &&
    Number.isFinite(gps.latitude) &&
    Number.isFinite(gps.longitude) &&
    Math.abs(gps.latitude) <= 90 &&
    Math.abs(gps.longitude) <= 180
  ) {
    return { lat: gps.latitude, lng: gps.longitude };
  }

  return undefined;
}

export function buildTripDrivingWaypoints(options: {
  truckPosition?: GeoPoint;
  destinations: TmsLoadDestinationView[];
}) {
  const truckPosition = options.truckPosition;
  const destinations = options.destinations;

  if (truckPosition) {
    const forwardPolyline = buildRecommendationRoutePolyline({
      truckPosition,
      destinations,
    });

    if (forwardPolyline.length >= 2) {
      return forwardPolyline;
    }
  }

  return buildRoutePolyline({
    destinations,
    includeCompletedStops: false,
  });
}

export async function getTripDrivingRoute(identifier: string) {
  const trip = await getTripContext(identifier);
  const truckPosition = toTruckPosition(trip.vehicle?.gps);
  let waypoints = buildTripDrivingWaypoints({
    truckPosition,
    destinations: trip.load.destinations,
  });

  const fuelingEvent = await latestFuelingEventForTruck(trip.load.truckUnit);
  if (truckPosition && fuelingEventNeedsReturnPath(fuelingEvent)) {
    const remaining = trip.load.destinations
      .filter((stop) => !stop.completed && stop.lat !== undefined && stop.lng !== undefined)
      .map((stop) => ({ lat: stop.lat as number, lng: stop.lng as number }));
    const originalRoute = buildRoutePolyline({
      destinations: trip.load.destinations,
      includeCompletedStops: false,
    });
    if (originalRoute.length >= 2) {
      waypoints = buildReturnPathWaypoints(truckPosition, originalRoute, remaining);
    }
  }

  if (waypoints.length < 2) {
    throw new HttpError(
      "Not enough geocoded stops to compute a driving route. Sync Open Road TMS and confirm truck GPS.",
      400,
    );
  }

  const route = await computeDrivingRoute(waypoints);

  return {
    routeLabel: trip.load.routeLabel,
    waypointCount: waypoints.length,
    waypoints,
    polyline: route.polyline,
    distanceMiles: route.distanceMiles,
    durationMinutes: route.durationMinutes,
    source: usesTrimbleRouting() ? ("trimble" as const) : ("osrm" as const),
    truckGps: truckPosition ? trip.vehicle?.gps : undefined,
  };
}
