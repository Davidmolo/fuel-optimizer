import { useEffect } from "react";
import { apiRequest } from "@/lib/api";
import type { TripContext } from "@/types/tms";

const SELECTED_TRIP_POLL_MS = 60_000;

export function newerTripGps(current: TripContext | null, incoming: TripContext) {
  if (!current || current.load.id !== incoming.load.id) {
    return incoming;
  }

  const currentAt = current.vehicle?.gps?.recordedAt;
  const incomingAt = incoming.vehicle?.gps?.recordedAt;
  if (currentAt && incomingAt && currentAt > incomingAt) {
    return {
      ...incoming,
      vehicle: incoming.vehicle
        ? { ...incoming.vehicle, gps: current.vehicle?.gps }
        : current.vehicle,
    };
  }

  return incoming;
}

export function useSelectedTripRefresh(
  loadId: string | undefined,
  onTrip: (trip: TripContext) => void,
) {
  useEffect(() => {
    if (!loadId) {
      return;
    }

    let cancelled = false;

    async function refresh() {
      try {
        const response = await apiRequest<TripContext>(`/api/v1/tms/trip-context/${loadId}`);
        if (!cancelled && response.success && response.data) {
          onTrip(response.data);
        }
      } catch {
        return;
      }
    }

    void refresh();
    const timer = window.setInterval(() => {
      void refresh();
    }, SELECTED_TRIP_POLL_MS);

    return () => {
      cancelled = true;
      window.clearInterval(timer);
    };
  }, [loadId, onTrip]);
}
