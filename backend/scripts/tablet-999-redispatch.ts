import { connectDatabase } from "../src/config/database";
import {
  deleteTrip,
  getTripByAlkTripId,
  modifyTrip,
  normalizeTripStatus,
  planTrip,
  searchTripsByDriverId,
} from "../src/integrations/trip-management";
import { buildFuelOptimizerTmsTripId } from "../src/integrations/trip-management/build-plan-trip-body";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { buildTripStopsWithFuelStops } from "../src/modules/tms/services/fuel-stop-builder";
import { mapLoadDestinationsToTripStops } from "../src/modules/tms/services/map-load-to-trip-stops";
import type { TripManagementStopInput } from "../src/integrations/trip-management";

const TABLET = "999";
const LOAD_ID = 2513749;
const EXISTING_ALK = "340810312";
const RECEIVED = new Set(["Dispatched", "ReceivedByClient", "InProgress"]);

const FUEL_STATIONS = [
  { latitude: 35.0844, longitude: -106.6504, name: "Loves", city: "Albuquerque", state: "NM", suggestedGallons: 75 },
  { latitude: 35.2119, longitude: -101.8313, name: "Pilot", city: "Amarillo", state: "TX", suggestedGallons: 70 },
  { latitude: 39.0997, longitude: -94.5786, name: "Pilot", city: "Kansas City", state: "MO", suggestedGallons: 65 },
  { latitude: 41.5868, longitude: -93.625, name: "Loves", city: "Des Moines", state: "IA", suggestedGallons: 60 },
];

function sleep(ms: number) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function stopsFromTrip(trip: Awaited<ReturnType<typeof getTripByAlkTripId>>): TripManagementStopInput[] {
  const mapped: TripManagementStopInput[] = [];
  for (const stop of trip.stops ?? []) {
    const lat = Number(stop.location?.coords?.lat);
    const lon = Number(stop.location?.coords?.lon);
    if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
      continue;
    }
    mapped.push({
      stopType: stop.stopType as TripManagementStopInput["stopType"],
      lat,
      lon,
      label: stop.location?.label,
    });
  }
  return mapped;
}

async function pollDispatch(alkTripId: string, maxMs: number) {
  const deadline = Date.now() + maxMs;
  while (Date.now() < deadline) {
    const trip = await getTripByAlkTripId(alkTripId);
    const status = normalizeTripStatus(trip.tripStatus);
    if (RECEIVED.has(status)) {
      return { trip, status };
    }
    await sleep(5000);
  }
  const trip = await getTripByAlkTripId(alkTripId);
  return { trip, status: normalizeTripStatus(trip.tripStatus) };
}

async function tryDispatch(alkTripId: string) {
  const trip = await getTripByAlkTripId(alkTripId);
  const stops = stopsFromTrip(trip);
  console.log(`Try full modify dispatch ${alkTripId} (${stops.length} stops, ${stops.filter((s) => s.stopType === "FuelStop").length} fuel)`);
  await modifyTrip({ alkTripId, tspDriverId: TABLET, stops, routingType: 0 });
  let result = await pollDispatch(alkTripId, 45_000);
  if (RECEIVED.has(result.status)) {
    return result;
  }

  console.log(`Try tspDriverId-only modify ${alkTripId}`);
  await modifyTrip({ alkTripId, tspDriverId: TABLET });
  result = await pollDispatch(alkTripId, 45_000);
  return result;
}

async function freshPlan() {
  console.log("Deleting stale planned trip and creating a new one…");
  try {
    await deleteTrip(EXISTING_ALK);
  } catch (error) {
    console.log("Delete skipped:", error instanceof Error ? error.message : error);
  }
  await sleep(3000);

  const load = await TmsLoadModel.findOne({ openroadLoadId: LOAD_ID });
  if (!load) {
    throw new Error("Load not found");
  }

  const destinations = load.destinations.map((stop) => ({
    position: stop.position,
    stopType: stop.stopType,
    companyName: stop.companyName,
    city: stop.city,
    stateCode: stop.stateCode,
    lat: stop.lat,
    lng: stop.lng,
  }));

  const freight = mapLoadDestinationsToTripStops(destinations);
  const polyline = freight.map((stop) => ({ lat: stop.lat, lng: stop.lon }));
  const { stops: planStops } = buildTripStopsWithFuelStops(destinations, FUEL_STATIONS, polyline);
  const tmsTripId = `${buildFuelOptimizerTmsTripId(LOAD_ID)}-${Date.now()}`;

  const planned = await planTrip({
    storeTrip: true,
    tmsTripId,
    name: String(LOAD_ID),
    stops: planStops,
    routingType: 0,
    assignTablet: true,
    tspDriverId: TABLET,
  });

  const alkTripId = String(planned.alkTripId);
  return tryDispatch(alkTripId);
}

async function main() {
  await connectDatabase();

  let result = await tryDispatch(EXISTING_ALK);
  if (!RECEIVED.has(result.status)) {
    result = await freshPlan();
  }

  const fuels = (result.trip.stops ?? []).filter((s) => s.stopType === "FuelStop").length;
  const summary = {
    alkTripId: result.trip.alkTripId,
    status: result.status,
    tspDriverId: result.trip.tspDriverId,
    fuelStops: fuels,
    totalStops: (result.trip.stops ?? []).length,
  };

  console.log("\nResult:", JSON.stringify(summary, null, 2));

  const live = (await searchTripsByDriverId(TABLET)).filter(
    (trip) => !["Canceled", "Deleted", "Completed"].includes(normalizeTripStatus(trip.tripStatus)),
  );
  console.log(
    "Queue on 999:",
    live.map((trip) => ({
      alk: trip.alkTripId,
      status: normalizeTripStatus(trip.tripStatus),
      fuels: (trip.stops ?? []).filter((s) => s.stopType === "FuelStop").length,
    })),
  );

  await TmsLoadModel.updateOne(
    { openroadLoadId: LOAD_ID },
    {
      $set: {
        "trimbleTrip.alkTripId": String(result.trip.alkTripId),
        "trimbleTrip.tmsTripId": result.trip.tmsTripId,
        "trimbleTrip.tripStatus": result.status,
        "trimbleTrip.tspDriverId": TABLET,
        "trimbleTrip.refreshedAt": new Date(),
      },
    },
  );

  if (!RECEIVED.has(result.status)) {
    process.exit(1);
  }
}

main().catch((error) => {
  console.error(error instanceof Error ? error.message : error);
  process.exit(1);
});