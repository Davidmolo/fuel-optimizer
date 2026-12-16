import { isActiveTabletTripStatus } from "./tablet-trip-match";

export type OpenRoadAlkTripLeg = {
  driverId?: number | null;
  alkTripId?: number | null;
};

/** The primary driver's last planned CoPilot trip. Another driver's id is not this load. */
export function pickOpenRoadAlkTripId(
  routes: OpenRoadAlkTripLeg[],
  primaryDriverId: number | undefined,
): string | null {
  if (primaryDriverId == null) {
    return null;
  }
  const leg = routes.find((route) => route.driverId === primaryDriverId);
  if (leg?.alkTripId == null) {
    return null;
  }
  return String(leg.alkTripId);
}

/** Live tablet statuses only. A canceled CoPilot trip must not be used as the match. */
export function openRoadAlkTripIsLive(tripStatus: string) {
  return isActiveTabletTripStatus(tripStatus);
}
