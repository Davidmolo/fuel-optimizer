import { useEffect, useState } from "react";
import { apiRequest } from "@/lib/api";
import type { TripContext, TripDrivingRoute } from "@/types/tms";

function gpsKey(trip: TripContext | null) {
  const gps = trip?.vehicle?.gps;
  return gps ? `${gps.latitude},${gps.longitude},${gps.recordedAt}` : "";
}

export function useTripDrivingRoute(trip: TripContext | null) {
  const loadId = trip?.load.id;
  const truckGpsKey = gpsKey(trip);
  const [routeLoadId, setRouteLoadId] = useState(loadId);
  const [drivingRoute, setDrivingRoute] = useState<TripDrivingRoute | null>(null);
  const [routeError, setRouteError] = useState<string | null>(null);
  const [routeLoading, setRouteLoading] = useState(false);

  if (loadId !== routeLoadId) {
    setRouteLoadId(loadId);
    setDrivingRoute(null);
    setRouteError(null);
    setRouteLoading(Boolean(loadId));
  }

  useEffect(() => {
    if (!loadId) {
      setDrivingRoute(null);
      setRouteError(null);
      setRouteLoading(false);
      return;
    }

    let cancelled = false;
    setRouteLoading(true);

    async function loadDrivingRoute() {
      try {
        const response = await apiRequest<TripDrivingRoute>(`/api/v1/tms/trip-context/${loadId}/route`);
        if (cancelled) {
          return;
        }
        if (!response.success || !response.data) {
          setDrivingRoute(null);
          setRouteError(response.message || "Failed to load driving route");
          return;
        }
        setDrivingRoute(response.data);
        setRouteError(null);
      } catch {
        if (!cancelled) {
          setDrivingRoute(null);
          setRouteError("Failed to load driving route");
        }
      } finally {
        if (!cancelled) {
          setRouteLoading(false);
        }
      }
    }

    void loadDrivingRoute();
    return () => {
      cancelled = true;
    };
  }, [loadId, truckGpsKey]);

  return { drivingRoute, routeError, routeLoading };
}
