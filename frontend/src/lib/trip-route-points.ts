import type { TripContext, TripContextVehicle, TmsLoadDestination } from "@/types/tms";

export type TripRouteMapPoint = {
  lat: number;
  lng: number;
  label: string;
  kind: "stop" | "truck";
  completed?: boolean;
  position?: number;
  stopType?: string;
  companyName?: string;
  city?: string;
  stateCode?: string;
};

export type TripRouteMapData = {
  points: TripRouteMapPoint[];
  routeLine: Array<{ lat: number; lng: number }>;
  routeLabel: string;
};

function isValidCoordinate(lat?: number, lng?: number): lat is number {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function formatStopLabel(destination: TmsLoadDestination) {
  const location = [destination.city, destination.stateCode].filter(Boolean).join(", ");
  const stopType = destination.stopType.replaceAll("_", " ");

  if (location) {
    return `${destination.position}. ${stopType} — ${location}`;
  }

  return `${destination.position}. ${stopType}`;
}

export function buildTripRouteMapData(
  trip: TripContext | null,
  routeGps?: TripContextVehicle["gps"],
): TripRouteMapData | null {
  if (!trip) {
    return null;
  }

  const stopPoints: TripRouteMapPoint[] = trip.load.destinations
    .filter((destination) => isValidCoordinate(destination.lat, destination.lng))
    .map((destination) => ({
      lat: destination.lat as number,
      lng: destination.lng as number,
      label: formatStopLabel(destination),
      kind: "stop" as const,
      completed: destination.completed,
      position: destination.position,
      stopType: destination.stopType,
      companyName: destination.companyName,
      city: destination.city,
      stateCode: destination.stateCode,
    }));

  const points = [...stopPoints];

  const truckGps = routeGps ?? trip.vehicle?.gps;
  if (truckGps && isValidCoordinate(truckGps.latitude, truckGps.longitude)) {
    points.push({
      lat: truckGps.latitude,
      lng: truckGps.longitude,
      label: truckGps.formattedLocation || `Truck ${trip.load.truckUnit || "position"}`,
      kind: "truck",
    });
  }

  if (points.length === 0) {
    return null;
  }

  const remainingStops = stopPoints.filter((point) => !point.completed);
  const truckPoint = points.find((point) => point.kind === "truck");
  const routeLine = [
    ...(truckPoint ? [{ lat: truckPoint.lat, lng: truckPoint.lng }] : []),
    ...remainingStops.map((point) => ({ lat: point.lat, lng: point.lng })),
  ];

  return {
    points,
    routeLine,
    routeLabel: trip.load.routeLabel,
  };
}

export function headingAlongRoute(
  from: { lat: number; lng: number },
  to: { lat: number; lng: number },
) {
  const toRad = (degrees: number) => (degrees * Math.PI) / 180;
  const lat1 = toRad(from.lat);
  const lat2 = toRad(to.lat);
  const deltaLng = toRad(to.lng - from.lng);
  const y = Math.sin(deltaLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(deltaLng);
  return ((Math.atan2(y, x) * 180) / Math.PI + 360) % 360;
}

export function remainingRoutePlace(trip: TripContext | null) {
  const nextStop = trip?.load.destinations.find((destination) => !destination.completed);
  if (!nextStop) {
    return null;
  }

  return [nextStop.city, nextStop.stateCode].filter(Boolean).join(", ") || nextStop.stopType;
}

const MOVING_MPH = 5;

export function truckMarkerHeading(
  gps: { headingDegrees?: number; speedMilesPerHour?: number } | undefined,
  from: { lat: number; lng: number },
  to?: { lat: number; lng: number },
) {
  const moving = (gps?.speedMilesPerHour ?? 0) > MOVING_MPH;
  if (moving && Number.isFinite(gps?.headingDegrees)) {
    return Number(gps?.headingDegrees);
  }

  if (to) {
    return headingAlongRoute(from, to);
  }

  return Number.isFinite(gps?.headingDegrees) ? Number(gps?.headingDegrees) : 0;
}
