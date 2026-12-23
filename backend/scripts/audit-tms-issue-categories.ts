/**
 * Counts TMS "Issues" loads by category (same rules as frontend trip-linkage-status).
 * Usage: APP_ENV=prod npx tsx scripts/audit-tms-issue-categories.ts
 */
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { listTripContexts } from "../src/modules/tms/services/tms-query.service";
import type { TripContextView } from "../src/modules/tms/mappers/trip-context.mapper";

function isValidCoordinate(lat?: number, lng?: number) {
  return (
    typeof lat === "number" &&
    typeof lng === "number" &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    Math.abs(lat) <= 90 &&
    Math.abs(lng) <= 180
  );
}

function geocodedStops(destinations: TripContextView["load"]["destinations"]) {
  return destinations.filter((d) => isValidCoordinate(d.lat, d.lng));
}

function incompleteGeocodedStops(destinations: TripContextView["load"]["destinations"]) {
  return geocodedStops(destinations).filter((d) => !d.completed);
}

function hasTruckGps(trip: TripContextView) {
  return Boolean(
    trip.vehicle?.gps &&
      isValidCoordinate(trip.vehicle.gps.latitude, trip.vehicle.gps.longitude),
  );
}

function hasUsableGps(trip: TripContextView) {
  const f = trip.vehicle?.gps?.freshness;
  return hasTruckGps(trip) && (f === "live" || f === "held");
}

function hasUsableFuel(trip: TripContextView) {
  const f = trip.vehicle?.fuel?.freshness;
  return f === "live" || f === "held";
}

function canEstimateDrivingRoute(trip: TripContextView) {
  const openStops = incompleteGeocodedStops(trip.load.destinations).length;
  if (hasTruckGps(trip) && openStops >= 1) return true;
  return openStops >= 2;
}

function loadHasUpdatePrerequisites(trip: TripContextView) {
  return (
    trip.linkage.hasDriver &&
    trip.linkage.hasTruckAssignment &&
    trip.linkage.hasFleetVehicle &&
    hasUsableGps(trip) &&
    hasUsableFuel(trip) &&
    Boolean(trip.load.originCity && trip.load.destinationCity) &&
    Boolean(trip.copilot?.canSend)
  );
}

function loadIsReadyToSend(trip: TripContextView) {
  return loadHasUpdatePrerequisites(trip) && trip.linkage.hasMatchedCopilotTrip;
}

function loadIsMissingCopilotTrip(trip: TripContextView) {
  return loadHasUpdatePrerequisites(trip) && !trip.linkage.hasMatchedCopilotTrip;
}

function loadNeedsAttention(trip: TripContextView) {
  return !loadIsReadyToSend(trip) && !loadIsMissingCopilotTrip(trip);
}

type IssueKey =
  | "no-driver"
  | "no-truck-assignment"
  | "no-fleet-link"
  | "mapping-conflict"
  | "no-gps"
  | "stale-gps"
  | "gps-not-live"
  | "no-fuel"
  | "stale-fuel"
  | "fuel-not-live"
  | "missing-route-cities"
  | "no-geocoded-stops"
  | "route-all-stops-done"
  | "route-not-enough-waypoints"
  | "copilot-blocked";

function issueKeysForTrip(trip: TripContextView): IssueKey[] {
  const issues: IssueKey[] = [];
  const { load, driver, vehicle, linkage } = trip;

  if (!linkage.hasDriver) {
    issues.push("no-driver");
  } else if (!linkage.hasTruckAssignment) {
    issues.push("no-truck-assignment");
  }

  if (linkage.hasTruckAssignment && !linkage.hasFleetVehicle) {
    issues.push("no-fleet-link");
  }

  if (vehicle?.mappingStatus === "conflict") {
    issues.push("mapping-conflict");
  }

  if (vehicle && !vehicle.gps) {
    issues.push("no-gps");
  } else if (vehicle && !hasUsableGps(trip)) {
    issues.push(vehicle.gps?.freshness === "stale" ? "stale-gps" : "gps-not-live");
  }

  if (vehicle && !vehicle.fuel) {
    issues.push("no-fuel");
  } else if (vehicle && !hasUsableFuel(trip)) {
    issues.push(vehicle.fuel?.freshness === "stale" ? "stale-fuel" : "fuel-not-live");
  }

  if (!load.originCity || !load.destinationCity) {
    issues.push("missing-route-cities");
  }

  const openStops = incompleteGeocodedStops(load.destinations).length;
  const geocodedCount = geocodedStops(load.destinations).length;

  if (geocodedCount === 0) {
    issues.push("no-geocoded-stops");
  } else if (!canEstimateDrivingRoute(trip)) {
    if (openStops === 0) {
      issues.push("route-all-stops-done");
    } else {
      issues.push("route-not-enough-waypoints");
    }
  }

  if (trip.copilot && !trip.copilot.canSend && trip.copilot.blockedReason) {
    issues.push("copilot-blocked");
  }

  return issues;
}

const LABELS: Record<IssueKey, string> = {
  "no-driver": "No driver (Open Road)",
  "no-truck-assignment": "No truck assigned (Open Road)",
  "no-fleet-link": "No Samsara fleet link",
  "mapping-conflict": "VIN conflict (Samsara)",
  "no-gps": "No GPS on file",
  "stale-gps": "GPS stale",
  "gps-not-live": "GPS not live",
  "no-fuel": "No fuel data",
  "stale-fuel": "Fuel stale",
  "fuel-not-live": "Fuel not live",
  "missing-route-cities": "Route cities missing",
  "no-geocoded-stops": "Stops not geocoded",
  "route-all-stops-done": "All stops complete / no route leg",
  "route-not-enough-waypoints": "Cannot map driving route",
  "copilot-blocked": "CoPilot / tablet blocked",
};

function copilotBlockedSubcategory(reason: string): string {
  if (reason.includes("Trimble AssetId")) return "No AssetId (trimbleAssetId)";
  if (reason.includes("No linked fleet vehicle")) return "No fleet vehicle for CoPilot";
  if (reason.includes("Trip Management")) return "No Trip Management add-on";
  if (reason.toLowerCase().includes("activated")) return "Tablet not Activated";
  if (reason.includes("Test tablet")) return "Test tablet 999";
  return "Other CoPilot block";
}

async function main() {
  await connectDatabase();
  const { items } = await listTripContexts(null);
  const attention = items.filter(loadNeedsAttention);
  const ready = items.filter(loadIsReadyToSend);
  const awaiting = items.filter(loadIsMissingCopilotTrip);

  const categoryCounts = new Map<IssueKey, number>();
  const copilotSub = new Map<string, number>();
  const loadsPerCategory = new Map<IssueKey, number[]>();

  for (const trip of attention) {
    const keys = issueKeysForTrip(trip);
    const seen = new Set<IssueKey>();
    for (const key of keys) {
      categoryCounts.set(key, (categoryCounts.get(key) ?? 0) + 1);
      if (!seen.has(key)) {
        seen.add(key);
        const list = loadsPerCategory.get(key) ?? [];
        list.push(trip.load.openroadLoadId);
        loadsPerCategory.set(key, list);
      }
    }
    if (trip.copilot?.blockedReason) {
      const sub = copilotBlockedSubcategory(trip.copilot.blockedReason);
      copilotSub.set(sub, (copilotSub.get(sub) ?? 0) + 1);
    }
  }

  const sorted = [...categoryCounts.entries()].sort((a, b) => b[1] - a[1]);

  console.log(
    JSON.stringify(
      {
        totals: {
          activeLoads: items.length,
          updateReady: ready.length,
          awaitingCopilotTrip: awaiting.length,
          issues: attention.length,
        },
        issuesByCategory: sorted.map(([key, count]) => ({
          category: LABELS[key],
          key,
          loadsWithThisIssue: count,
          pctOfIssueLoads: `${((count / attention.length) * 100).toFixed(1)}%`,
          sampleOpenroadLoadIds: (loadsPerCategory.get(key) ?? []).slice(0, 5),
        })),
        copilotBlockedBreakdown: [...copilotSub.entries()]
          .sort((a, b) => b[1] - a[1])
          .map(([reason, count]) => ({ reason, loads: count })),
        note: "A load can appear in multiple categories. Percentages are of the 55 issue loads, not of 79 total.",
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

void main().catch(async (error) => {
  console.error(error instanceof Error ? error.message : error);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});