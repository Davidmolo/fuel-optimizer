import { HttpError } from "../../utils/http-error";
import type { GeoPoint } from "../../utils/geo";
import { getTrimbleRuntimeConfig } from "./trimble.config";
import type { DrivingRouteResult } from "./routing.types";

type TrimbleRoutePathResponse = {
  type?: string;
  geometry?: {
    type?: string;
    coordinates?: Array<Array<[number, number]>>;
  };
  TMinutes?: number;
  TDistance?: number;
};

export const TRIMBLE_MAX_ATTEMPTS = 3;
const TRIMBLE_RETRY_BASE_DELAY_MS = 300;
const TRIMBLE_REQUEST_TIMEOUT_MS = 15_000;
export const TRIMBLE_UNAVAILABLE_MESSAGE =
  "The routing service is temporarily unavailable. Please try again in a moment.";

type TrimbleRequestDeps = {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
};

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

function networkFailureReason(error: unknown) {
  if (!(error instanceof Error)) {
    return "network error";
  }
  const cause = error.cause as { code?: string } | undefined;
  return cause?.code ?? error.name;
}

/** Retries transient network and server failures so one dropped connection does not fail the route. */
export async function fetchTrimbleWithRetry(
  url: URL,
  init: RequestInit,
  { fetchImpl = fetch, sleep = defaultSleep }: TrimbleRequestDeps = {},
): Promise<Response> {
  for (let attempt = 1; ; attempt += 1) {
    let failure: string;
    try {
      const response = await fetchImpl(url, { ...init, signal: AbortSignal.timeout(TRIMBLE_REQUEST_TIMEOUT_MS) });
      if (response.status !== 429 && response.status < 500) {
        return response;
      }
      failure = `HTTP ${response.status}`;
      await response.body?.cancel();
    } catch (error) {
      failure = networkFailureReason(error);
    }

    if (attempt >= TRIMBLE_MAX_ATTEMPTS) {
      console.error(`Trimble routing failed after ${TRIMBLE_MAX_ATTEMPTS} attempts (${failure})`);
      throw new HttpError(TRIMBLE_UNAVAILABLE_MESSAGE, 503);
    }
    console.warn(`Trimble routing attempt ${attempt} failed (${failure}); retrying`);
    await sleep(TRIMBLE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1));
  }
}

function roundMiles(miles: number) {
  return Math.round(miles * 10) / 10;
}

export function buildTrimbleStopsPath(waypoints: GeoPoint[]) {
  return waypoints.map((point) => `${point.lng},${point.lat}`).join(";");
}

function flattenRouteCoordinates(coordinates: Array<Array<[number, number]>> | undefined): GeoPoint[] {
  if (!coordinates?.length) {
    return [];
  }

  const points: GeoPoint[] = [];

  for (const line of coordinates) {
    for (const pair of line) {
      const [lng, lat] = pair;
      if (!Number.isFinite(lat) || !Number.isFinite(lng)) {
        continue;
      }
      points.push({ lat, lng });
    }
  }

  return points;
}

export async function computeTrimbleDrivingRoute(waypoints: GeoPoint[]): Promise<DrivingRouteResult> {
  if (waypoints.length < 2) {
    throw new HttpError("At least two waypoints are required to compute a driving route", 400);
  }

  const { apiKey, baseUrl } = getTrimbleRuntimeConfig();
  const url = new URL(`${baseUrl}/route/routePath`);
  url.searchParams.set("stops", buildTrimbleStopsPath(waypoints));
  url.searchParams.set("vehType", "0");
  url.searchParams.set("routeType", "0");
  url.searchParams.set("hwyOnly", "false");
  url.searchParams.set("distUnits", "0");
  url.searchParams.set("region", "4");

  const response = await fetchTrimbleWithRetry(url, {
    method: "GET",
    headers: {
      Authorization: apiKey,
      Accept: "application/json",
    },
  });

  if (!response.ok) {
    throw new HttpError(
      `Trimble route request failed (${response.status})`,
      response.status === 401 || response.status === 403 ? 502 : response.status,
    );
  }

  const body = (await response.json().catch(() => null)) as TrimbleRoutePathResponse | null;
  const polyline = flattenRouteCoordinates(body?.geometry?.coordinates);

  if (polyline.length < 2) {
    throw new HttpError("Trimble did not return a usable driving route", 502);
  }

  const distanceMiles = Number.isFinite(body?.TDistance) ? roundMiles(Number(body?.TDistance)) : 0;
  const durationMinutes = Number.isFinite(body?.TMinutes)
    ? Math.round(Number(body?.TMinutes) * 10) / 10
    : 0;

  return {
    polyline,
    distanceMiles,
    durationMinutes,
  };
}
