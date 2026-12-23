import type { FuelingGpsSample, FuelingStationPin } from "./fueling-detection";
import type { GeoPoint } from "../../../utils/geo";

export const LOVES_874: FuelingStationPin = {
  relayLocationId: "loves:874",
  latitude: 40.4523,
  longitude: -86.85,
  name: "Love's 874",
};

/** Roughly I-65 west of Love's 874, about 2 miles from the pin. */
export const LAFAYETTE_ROUTE: GeoPoint[] = [
  { lat: 40.35, lng: -86.89 },
  { lat: 40.45, lng: -86.89 },
  { lat: 40.55, lng: -86.89 },
];

export const ON_CORRIDOR_STATION: FuelingStationPin = {
  relayLocationId: "loves:on-route",
  latitude: 40.45,
  longitude: -86.89,
  name: "On-route stop",
};

export const MACH1_TILTON: FuelingStationPin = {
  relayLocationId: "ut322:tilton",
  latitude: 40.45,
  longitude: -86.30,
  name: "Mach 1 Tilton",
};

export function dwellTrace(station: FuelingStationPin, startIso: string, minutes = 5): FuelingGpsSample[] {
  const start = new Date(startIso).getTime();
  const samples: FuelingGpsSample[] = [];
  for (let minute = 0; minute <= minutes; minute += 1) {
    samples.push({
      latitude: station.latitude,
      longitude: station.longitude,
      recordedAt: new Date(start + minute * 60 * 1000),
      speedMilesPerHour: 0,
    });
  }
  return samples;
}

export function passByTrace(station: FuelingStationPin, startIso: string): FuelingGpsSample[] {
  const start = new Date(startIso).getTime();
  return [
    {
      latitude: station.latitude - 0.01,
      longitude: station.longitude,
      recordedAt: new Date(start),
      speedMilesPerHour: 55,
    },
    {
      latitude: station.latitude,
      longitude: station.longitude,
      recordedAt: new Date(start + 30 * 1000),
      speedMilesPerHour: 55,
    },
    {
      latitude: station.latitude + 0.01,
      longitude: station.longitude,
      recordedAt: new Date(start + 60 * 1000),
      speedMilesPerHour: 55,
    },
  ];
}

export function driftTrace(station: FuelingStationPin, startIso: string): FuelingGpsSample[] {
  const start = new Date(startIso).getTime();
  return [
    {
      latitude: station.latitude,
      longitude: station.longitude,
      recordedAt: new Date(start),
      speedMilesPerHour: 1,
    },
    {
      latitude: station.latitude + 0.004,
      longitude: station.longitude,
      recordedAt: new Date(start + 30 * 1000),
      speedMilesPerHour: 2,
    },
    {
      latitude: station.latitude,
      longitude: station.longitude,
      recordedAt: new Date(start + 60 * 1000),
      speedMilesPerHour: 1,
    },
    {
      latitude: station.latitude + 0.005,
      longitude: station.longitude + 0.004,
      recordedAt: new Date(start + 90 * 1000),
      speedMilesPerHour: 3,
    },
  ];
}
