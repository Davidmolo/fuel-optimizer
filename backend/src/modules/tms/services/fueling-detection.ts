import { haversineDistanceMiles, type GeoPoint } from "../../../utils/geo";

/** About 200 meters: truck is at the station pin, not merely in the corridor. */
export const FUELING_DWELL_RADIUS_MILES = 200 / 1609.344;
/** Short dwell before inferring fueling started. */
export const FUELING_DWELL_WINDOW_MS = 4 * 60 * 1000;
/** Brief GPS jumps outside the radius do not reset a dwell. */
export const FUELING_DRIFT_GRACE_MS = 90 * 1000;
/** Highway pass-bys stay above this speed. */
export const FUELING_PASS_BY_MPH = 12;

export type FuelingGpsSample = {
  latitude: number;
  longitude: number;
  recordedAt: Date;
  speedMilesPerHour?: number;
};

export type FuelingStationPin = {
  relayLocationId: string;
  latitude: number;
  longitude: number;
  name?: string;
};

export type FuelingDetectionResult = {
  detected: boolean;
  stationRelayLocationId?: string;
  startedAt?: Date;
  reason: "dwell" | "pass_by" | "drift" | "none";
};

function samplePoint(sample: FuelingGpsSample): GeoPoint {
  return { lat: sample.latitude, lng: sample.longitude };
}

function isInsidePin(sample: FuelingGpsSample, station: FuelingStationPin) {
  const distance = haversineDistanceMiles(samplePoint(sample), {
    lat: station.latitude,
    lng: station.longitude,
  });
  if (distance > FUELING_DWELL_RADIUS_MILES) {
    return false;
  }
  const speed = sample.speedMilesPerHour;
  return speed === undefined || speed <= FUELING_PASS_BY_MPH;
}

function nearestPin(sample: FuelingGpsSample, stations: FuelingStationPin[]) {
  let best: FuelingStationPin | undefined;
  let bestDistance = Number.POSITIVE_INFINITY;

  for (const station of stations) {
    const distance = haversineDistanceMiles(samplePoint(sample), {
      lat: station.latitude,
      lng: station.longitude,
    });
    if (distance < bestDistance) {
      best = station;
      bestDistance = distance;
    }
  }

  return best && bestDistance <= FUELING_DWELL_RADIUS_MILES * 3 ? best : undefined;
}

export function detectFuelingFromTrace(
  samples: FuelingGpsSample[],
  stations: FuelingStationPin[],
): FuelingDetectionResult {
  const ordered = [...samples].sort((left, right) => left.recordedAt.getTime() - right.recordedAt.getTime());
  if (ordered.length === 0 || stations.length === 0) {
    return { detected: false, reason: "none" };
  }

  let dwellStation: FuelingStationPin | undefined;
  let dwellStart: Date | undefined;
  let lastInside: Date | undefined;
  let sawNear = false;
  let sawFastNear = false;

  for (const sample of ordered) {
    const pin = dwellStation ?? nearestPin(sample, stations);
    if (!pin) {
      dwellStation = undefined;
      dwellStart = undefined;
      lastInside = undefined;
      continue;
    }

    const inside = isInsidePin(sample, pin);
    if (inside) {
      sawNear = true;
      dwellStation = pin;
      dwellStart = dwellStart ?? sample.recordedAt;
      lastInside = sample.recordedAt;
      if (lastInside.getTime() - dwellStart.getTime() >= FUELING_DWELL_WINDOW_MS) {
        return {
          detected: true,
          stationRelayLocationId: pin.relayLocationId,
          startedAt: dwellStart,
          reason: "dwell",
        };
      }
      continue;
    }

    const distance = haversineDistanceMiles(samplePoint(sample), {
      lat: pin.latitude,
      lng: pin.longitude,
    });
    if (distance <= FUELING_DWELL_RADIUS_MILES && (sample.speedMilesPerHour ?? 0) > FUELING_PASS_BY_MPH) {
      sawFastNear = true;
    }

    if (dwellStart && lastInside && sample.recordedAt.getTime() - lastInside.getTime() <= FUELING_DRIFT_GRACE_MS) {
      continue;
    }

    dwellStation = undefined;
    dwellStart = undefined;
    lastInside = undefined;
  }

  if (sawFastNear) {
    return { detected: false, reason: "pass_by" };
  }
  if (sawNear) {
    return { detected: false, reason: "drift" };
  }
  return { detected: false, reason: "none" };
}

export function gpsNearAloneCountsAsFueling() {
  return false;
}
