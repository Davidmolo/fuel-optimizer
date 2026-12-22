import { text } from "@/constants/text";
import type { PlatformCrosswalkSection } from "@/components/tms/types";
import type { TripContext } from "@/types/tms";

function cell(value?: string | number | null) {
  if (value === undefined || value === null || String(value).trim() === "") {
    return text.tms.platformCrosswalk.empty;
  }
  return String(value);
}

function yesNo(value: boolean | undefined) {
  if (value === undefined) {
    return text.tms.platformCrosswalk.unknown;
  }
  return value ? text.tms.platformCrosswalk.yes : text.tms.platformCrosswalk.no;
}

export function buildTripPlatformCrosswalk(trip: TripContext): PlatformCrosswalkSection[] {
  const copy = text.tms.platformCrosswalk;
  const panel = text.tms.tripPanel;
  const { load, driver, vehicle, linkage, copilot } = trip;
  const trimble = load.trimbleTrip;

  const openroadUnit = load.truckUnit?.trim();
  const fleetUnit = vehicle?.unitNumber?.trim();
  let unitNote: string | undefined;
  if (openroadUnit && fleetUnit) {
    unitNote = openroadUnit === fleetUnit ? copy.unitsAlign : copy.unitsMismatch(openroadUnit, fleetUnit);
  }

  const mappingKey = vehicle?.mappingStatus ?? "";
  const fleetLink =
    (mappingKey && copy.mappingStatus[mappingKey]) || cell(vehicle?.mappingStatus) || panel.fleetUnitMissing;

  const openroad: PlatformCrosswalkSection = {
    title: copy.openroadTitle,
    hint: copy.openroadHint,
    rows: [
      { label: panel.companyLoad, value: cell(load.companyLoad || load.openroadLoadId) },
      { label: copy.openroadLoadId, value: cell(load.openroadLoadId) },
      { label: panel.customerLoad, value: cell(load.customerLoad) },
      { label: copy.loadStatus, value: cell(load.status) },
      { label: panel.driver, value: driver?.displayName?.trim() || panel.unassigned },
      { label: copy.driverId, value: cell(driver?.openroadDriverId) },
      { label: copy.employeeNumber, value: cell(driver?.employeeNr) },
      { label: panel.openroadUnit, value: openroadUnit || panel.openroadUnitMissing, note: unitNote },
      { label: copy.truckId, value: cell(load.openroadTruckId) },
    ].filter(
      (row) =>
        row.value !== copy.empty ||
        row.label === panel.openroadUnit ||
        row.label === panel.driver ||
        row.label === panel.customerLoad,
    ),
  };

  const samsara: PlatformCrosswalkSection = {
    title: copy.samsaraTitle,
    hint: copy.samsaraHint,
    rows: [
      { label: panel.fleetUnit, value: fleetUnit || panel.fleetUnitMissing, note: unitNote },
      { label: copy.samsaraVehicleId, value: cell(vehicle?.samsaraId) },
      { label: copy.fleetLink, value: vehicle ? fleetLink : panel.fleetUnitMissing },
      { label: copy.vin, value: cell(vehicle?.vin) },
    ],
  };

  const copilotTripLabel =
    linkage.hasMatchedCopilotTrip
      ? text.tms.copilot.onTablet
      : trimble?.tripStatus
        ? `${text.tms.copilot.trip}: ${trimble.tripStatus}`
        : text.tms.copilot.notYet;

  const copilotSection: PlatformCrosswalkSection = {
    title: copy.copilotTitle,
    hint: copy.copilotHint,
    rows: [
      { label: copy.assetId, value: cell(vehicle?.trimbleAssetId) },
      { label: copy.dispatcher, value: cell(vehicle?.dispatcherName) },
      { label: copy.tabletStatus, value: cell(vehicle?.copilotStatus) },
      {
        label: copy.tripManagement,
        value: vehicle
          ? vehicle.tripManagementEnabled
            ? copy.enabled
            : copy.disabled
          : copy.unknown,
      },
      { label: copy.loadOnTablet, value: yesNo(linkage.hasMatchedCopilotTrip) },
      { label: copy.trimbleTripStatus, value: copilotTripLabel },
      { label: copy.tabletDriverId, value: cell(trimble?.tspDriverId ?? copilot?.tspDriverId) },
    ],
  };

  return [openroad, samsara, copilotSection];
}