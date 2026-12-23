import { computeDrivingRoute } from "../../../integrations/routing";
import { nearestPointOnPolyline, type GeoPoint } from "../../../utils/geo";

export const OFF_ROUTE_DETOUR_CUTOFF_MILES = 5;
export const OFF_ROUTE_DETOUR_SPEED_MPH = 30;
export const OFF_ROUTE_CONNECTOR_MIN_MILES = 0.2;

export type OffRouteConnector = {
  routePoint: GeoPoint;
  station: GeoPoint;
  outboundPath?: GeoPoint[];
  returnPath?: GeoPoint[];
};

export type OffRouteDetour = {
  corridorDistanceMiles: number;
  detourMiles: number;
  detourMinutes: number;
  majorDetour: boolean;
  connector: OffRouteConnector;
};

export type ComputeDetourRoute = (waypoints: GeoPoint[]) => Promise<{ polyline: GeoPoint[] }>;

export function buildOffRouteDetour(station: GeoPoint, routePolyline: GeoPoint[]): OffRouteDetour {
  const nearest = nearestPointOnPolyline(station, routePolyline);
  const corridorDistanceMiles = Number.isFinite(nearest.distanceMiles) ? nearest.distanceMiles : 0;
  const detourMiles = Math.round(corridorDistanceMiles * 2 * 10) / 10;
  const detourMinutes = Math.round((detourMiles / OFF_ROUTE_DETOUR_SPEED_MPH) * 60);

  return {
    corridorDistanceMiles: Math.round(corridorDistanceMiles * 10) / 10,
    detourMiles,
    detourMinutes,
    majorDetour: corridorDistanceMiles > OFF_ROUTE_DETOUR_CUTOFF_MILES,
    connector: {
      routePoint: nearest.point,
      station,
    },
  };
}

export async function attachRoadDetourPaths(
  detour: OffRouteDetour,
  computeRoute: ComputeDetourRoute = computeDrivingRoute,
): Promise<OffRouteDetour> {
  if (detour.corridorDistanceMiles < OFF_ROUTE_CONNECTOR_MIN_MILES) {
    return detour;
  }

  try {
    const outbound = await computeRoute([detour.connector.routePoint, detour.connector.station]);
    const inbound = await computeRoute([detour.connector.station, detour.connector.routePoint]);
    if (outbound.polyline.length < 2 || inbound.polyline.length < 2) {
      return detour;
    }

    return {
      ...detour,
      connector: {
        ...detour.connector,
        outboundPath: outbound.polyline,
        returnPath: inbound.polyline,
      },
    };
  } catch (error) {
    console.error("Failed to compute off-route road detour path", error);
    return detour;
  }
}

export function connectorRoadPolyline(connector: OffRouteConnector): GeoPoint[] {
  const outbound = connector.outboundPath ?? [];
  const inbound = connector.returnPath ?? [];
  if (outbound.length < 2 || inbound.length < 2) {
    return [];
  }

  return [...outbound, ...inbound];
}

export function plannedFuelStopIds(fuelPlan?: {
  stops?: Array<{ relayLocationId: string }>;
  now?: { relayLocationId: string };
  then?: { relayLocationId: string };
}) {
  if (fuelPlan?.stops?.length) {
    return fuelPlan.stops.map((stop) => stop.relayLocationId);
  }

  return [fuelPlan?.now?.relayLocationId, fuelPlan?.then?.relayLocationId].filter(
    (id): id is string => Boolean(id),
  );
}

export function isOnRouteStation(corridorDistanceMiles?: number) {
  return corridorDistanceMiles !== undefined && corridorDistanceMiles < OFF_ROUTE_CONNECTOR_MIN_MILES;
}

export function selectMapStations<
  T extends { relayLocationId: string; corridorDistanceMiles?: number },
>(
  corridorStations: T[],
  fuelPlan?: {
    stops?: Array<{ relayLocationId: string }>;
    now?: { relayLocationId: string };
    then?: { relayLocationId: string };
  },
) {
  const plannedIds = new Set(plannedFuelStopIds(fuelPlan));
  return corridorStations.filter(
    (station) => plannedIds.has(station.relayLocationId) || isOnRouteStation(station.corridorDistanceMiles),
  );
}

export async function attachStopRoadDetour<T extends Partial<OffRouteDetour>>(
  stop: T,
  computeRoute: ComputeDetourRoute = computeDrivingRoute,
): Promise<T> {
  if (!stop.connector) {
    return stop;
  }

  const detour = await attachRoadDetourPaths(
    {
      corridorDistanceMiles: stop.corridorDistanceMiles ?? 0,
      detourMiles: stop.detourMiles ?? 0,
      detourMinutes: stop.detourMinutes ?? 0,
      majorDetour: Boolean(stop.majorDetour),
      connector: stop.connector,
    },
    computeRoute,
  );

  return { ...stop, connector: detour.connector };
}

export function buildReturnPathWaypoints(
  truck: GeoPoint,
  originalRoute: GeoPoint[],
  remainingDestinations: GeoPoint[],
) {
  const nearest = nearestPointOnPolyline(truck, originalRoute);
  const waypoints = [truck];

  if (nearest.distanceMiles > 0.05) {
    waypoints.push(nearest.point);
  }

  for (const destination of remainingDestinations) {
    const last = waypoints[waypoints.length - 1];
    if (!last || last.lat !== destination.lat || last.lng !== destination.lng) {
      waypoints.push(destination);
    }
  }

  return waypoints;
}

export function shouldRerouteForFueling(detour: OffRouteDetour) {
  return !detour.majorDetour;
}

export function attachStopDetour<T extends { relayLocationId: string }>(
  stop: T,
  stations: Array<{ relayLocationId: string } & Partial<OffRouteDetour>>,
): T & Partial<OffRouteDetour> {
  const station = stations.find((candidate) => candidate.relayLocationId === stop.relayLocationId);
  if (!station?.connector) {
    return stop;
  }

  return {
    ...stop,
    corridorDistanceMiles: station.corridorDistanceMiles,
    detourMiles: station.detourMiles,
    detourMinutes: station.detourMinutes,
    majorDetour: station.majorDetour,
    connector: station.connector,
  };
}
