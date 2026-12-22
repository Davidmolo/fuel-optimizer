import { text } from "@/constants/text";
import type { TripContext } from "@/types/tms";

export function tripAssignmentGlance(trip: TripContext) {
  const panel = text.tms.tripPanel;
  const { load, driver, vehicle } = trip;

  return {
    companyLoad: String(load.companyLoad || load.openroadLoadId),
    openroadUnit: load.truckUnit?.trim() || panel.openroadUnitMissing,
    fleetUnit: vehicle?.unitNumber?.trim() || panel.fleetUnitMissing,
    driver: driver?.displayName?.trim() || panel.unassigned,
  };
}

export function tripAssignmentGlanceSubtitle(
  glance: ReturnType<typeof tripAssignmentGlance>,
  panel: (typeof text.tms)["tripPanel"] = text.tms.tripPanel,
) {
  return [
    `${panel.companyLoad} ${glance.companyLoad}`,
    `${panel.openroadUnit} ${glance.openroadUnit}`,
    `${panel.fleetUnit} ${glance.fleetUnit}`,
    `${panel.driver} ${glance.driver}`,
  ].join(" · ");
}