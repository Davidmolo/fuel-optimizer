import {
  normalizeTripStatus,
  type TripManagementStopResponse,
  type TripManagementTripResponse,
} from "../../../integrations/trip-management";

const ACTIVE_TABLET_STATUSES = ["InProgress", "Dispatched", "ReceivedByClient"] as const;

export type TabletTripStop = {
  lat: number;
  lon: number;
  stopType?: string;
  label?: string;
};

export type TabletTripCandidate = {
  alkTripId: string;
  tmsTripId: string | null;
  tripStatus: string;
  tspDriverId: string | null;
  /** OpenRoad load id, stored by Trimble as the CoPilot trip name. */
  name: string | null;
  /** Trimble leaves this empty. The load id is on `name`, not here. */
  externalOrderIds: string[];
  stops: TabletTripStop[];
};

export type LoadTripMatch =
  | { ok: true; trip: TabletTripCandidate }
  | { ok: false; reason: "not_opened" }
  | { ok: false; reason: "opened_in_copilot"; alkTripIds: string[] }
  | { ok: false; reason: "multiple"; alkTripIds: string[] }
  | { ok: false; reason: "not_live"; trips: Array<{ alkTripId: string; tripStatus: string }> };

export function tripNameMatchesLoadId(name: string | null | undefined, loadId: string | number) {
  return (name?.trim() || "") === String(loadId);
}

export function isActiveTabletTripStatus(tripStatus: string) {
  return (ACTIVE_TABLET_STATUSES as readonly string[]).includes(tripStatus);
}

function externalOrderIdsOf(trip: TripManagementTripResponse) {
  const value = (trip as { externalOrderIds?: unknown }).externalOrderIds;
  if (!Array.isArray(value)) {
    return [];
  }
  return value.map((item) => String(item));
}

export function toTabletTripCandidate(trip: TripManagementTripResponse): TabletTripCandidate | null {
  if (trip.alkTripId == null || String(trip.alkTripId).trim() === "") {
    return null;
  }

  return {
    alkTripId: String(trip.alkTripId),
    tmsTripId: trip.tmsTripId?.trim() || null,
    tripStatus: normalizeTripStatus(trip.tripStatus),
    tspDriverId: trip.tspDriverId?.trim() || null,
    name: trip.name?.trim() || null,
    externalOrderIds: externalOrderIdsOf(trip),
    stops: stopsFromTripResponse(trip.stops),
  };
}

export function stopsFromTripResponse(stops: TripManagementStopResponse[] | undefined): TabletTripStop[] {
  const mapped: TabletTripStop[] = [];
  for (const stop of stops ?? []) {
    const lat = Number(stop.location?.coords?.lat);
    const lon = Number(stop.location?.coords?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }
    mapped.push({
      lat,
      lon,
      stopType: stop.stopType,
      label: stop.location?.label,
    });
  }
  return mapped;
}

/**
 * Live CoPilot trip whose name is this OpenRoad load id.
 * One live trip is used when an older finished trip still has the same name.
 * Two live trips with that name are not a match.
 * A live trip with a blank name was started inside CoPilot.
 */
export function pickTripByLoadId(candidates: TabletTripCandidate[], loadId: string | number): LoadTripMatch {
  const named = candidates.filter((candidate) => tripNameMatchesLoadId(candidate.name, loadId));
  const live = named.filter((candidate) => isActiveTabletTripStatus(candidate.tripStatus));

  if (live.length === 1) {
    return { ok: true, trip: live[0]! };
  }
  if (live.length > 1) {
    return { ok: false, reason: "multiple", alkTripIds: live.map((candidate) => candidate.alkTripId) };
  }
  if (named.length > 0) {
    return {
      ok: false,
      reason: "not_live",
      trips: named.map((candidate) => ({ alkTripId: candidate.alkTripId, tripStatus: candidate.tripStatus })),
    };
  }
  const openedInCopilot = candidates.filter(
    (candidate) => isActiveTabletTripStatus(candidate.tripStatus) && !candidate.name?.trim(),
  );
  if (openedInCopilot.length > 0) {
    return { ok: false, reason: "opened_in_copilot", alkTripIds: openedInCopilot.map((candidate) => candidate.alkTripId) };
  }
  return { ok: false, reason: "not_opened" };
}

export type CopilotSendAction =
  | { action: "update"; trip: TabletTripCandidate }
  | { action: "create" }
  | { action: "refuse"; match: Exclude<LoadTripMatch, { ok: true }> }
  | { action: "busy"; alkTripIds: string[] };

/** Update a live named trip, or create only when the tablet has no live trip. */
export function resolveCopilotSendAction(
  candidates: TabletTripCandidate[],
  loadId: string | number,
): CopilotSendAction {
  const match = pickTripByLoadId(candidates, loadId);
  if (match.ok) {
    return { action: "update", trip: match.trip };
  }
  if (match.reason !== "not_opened") {
    return { action: "refuse", match };
  }
  const live = candidates.filter((candidate) => isActiveTabletTripStatus(candidate.tripStatus));
  if (live.length > 0) {
    return { action: "busy", alkTripIds: live.map((candidate) => candidate.alkTripId) };
  }
  return { action: "create" };
}

export function loadTripMatchMessage(loadId: string | number, match: Exclude<LoadTripMatch, { ok: true }>) {
  if (match.reason === "multiple") {
    return `More than one live CoPilot trip is named ${loadId} (${match.alkTripIds.join(", ")}). Fuel stops were not changed.`;
  }
  if (match.reason === "not_live") {
    const described = match.trips.map((trip) => `${trip.alkTripId} is ${trip.tripStatus}`).join(", ");
    return `The CoPilot trip for load ${loadId} is no longer live (${described}). Open the load again with Open in CoPilot. Fuel stops were not changed.`;
  }
  if (match.reason === "opened_in_copilot") {
    return `CoPilot trip ${match.alkTripIds.join(", ")} is on the tablet with no load id. The driver started it in CoPilot instead of Open in CoPilot, so fuel stops were not changed.`;
  }
  return `Load ${loadId} has no CoPilot trip yet. The driver needs OpenRoad Driver 3.8.1 or later and CoPilot 10.28.2.142 or later, and must tap Open in CoPilot.`;
}

