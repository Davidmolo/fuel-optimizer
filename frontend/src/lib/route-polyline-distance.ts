type GeoPoint = { lat: number; lng: number };

const EARTH_RADIUS_MILES = 3958.8;

function toRadians(degrees: number) {
  return (degrees * Math.PI) / 180;
}

function haversineDistanceMiles(a: GeoPoint, b: GeoPoint) {
  const lat1 = toRadians(a.lat);
  const lat2 = toRadians(b.lat);
  const deltaLat = toRadians(b.lat - a.lat);
  const deltaLng = toRadians(b.lng - a.lng);
  const sinLat = Math.sin(deltaLat / 2);
  const sinLng = Math.sin(deltaLng / 2);
  const haversine = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLng * sinLng;
  return 2 * EARTH_RADIUS_MILES * Math.asin(Math.sqrt(haversine));
}

function clamp(value: number, min: number, max: number) {
  return Math.min(max, Math.max(min, value));
}

function interpolatePoint(a: GeoPoint, b: GeoPoint, fraction: number): GeoPoint {
  return {
    lat: a.lat + (b.lat - a.lat) * fraction,
    lng: a.lng + (b.lng - a.lng) * fraction,
  };
}

function distanceAlongPolylineMiles(point: GeoPoint, polyline: GeoPoint[]) {
  if (polyline.length < 2) {
    return 0;
  }

  let bestDistanceAlong = 0;
  let bestDistanceToPolyline = Number.POSITIVE_INFINITY;
  let cumulativeDistance = 0;

  for (let index = 0; index < polyline.length - 1; index += 1) {
    const segmentStart = polyline[index];
    const segmentEnd = polyline[index + 1];
    const segmentLength = haversineDistanceMiles(segmentStart, segmentEnd);

    let low = 0;
    let high = 1;
    let bestFraction = 0;
    let segmentBestDistance = Number.POSITIVE_INFINITY;

    for (let iteration = 0; iteration < 12; iteration += 1) {
      const left = (2 * low + high) / 3;
      const right = (low + 2 * high) / 3;
      const leftPoint = interpolatePoint(segmentStart, segmentEnd, left);
      const rightPoint = interpolatePoint(segmentStart, segmentEnd, right);
      const leftDistance = haversineDistanceMiles(point, leftPoint);
      const rightDistance = haversineDistanceMiles(point, rightPoint);

      if (leftDistance < rightDistance) {
        high = right;
        if (leftDistance < segmentBestDistance) {
          segmentBestDistance = leftDistance;
          bestFraction = left;
        }
      } else {
        low = left;
        if (rightDistance < segmentBestDistance) {
          segmentBestDistance = rightDistance;
          bestFraction = right;
        }
      }
    }

    const distanceAlong = cumulativeDistance + segmentLength * clamp(bestFraction, 0, 1);
    if (segmentBestDistance < bestDistanceToPolyline) {
      bestDistanceToPolyline = segmentBestDistance;
      bestDistanceAlong = distanceAlong;
    }

    cumulativeDistance += segmentLength;
  }

  return bestDistanceAlong;
}

/** Driving miles from reference to target along the route polyline. */
export function milesAheadOnRouteFrom(
  reference: GeoPoint,
  target: GeoPoint,
  polyline: GeoPoint[],
): number | undefined {
  if (polyline.length < 2) {
    return undefined;
  }

  const ahead = distanceAlongPolylineMiles(target, polyline) - distanceAlongPolylineMiles(reference, polyline);
  if (ahead < 0.5) {
    return undefined;
  }

  return Math.round(ahead);
}