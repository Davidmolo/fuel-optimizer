import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { syncTmsAssignments, syncTmsActiveLoads } from "../src/modules/tms/services/tms-sync.service";
import { tripMatchesLoad } from "../src/modules/tms/services/tablet-trip-match";
import { haversineDistanceMiles } from "../src/utils/geo";

type Dest = { lat?: number; lng?: number; position?: number; city?: string; stateCode?: string };

function loadEnds(destinations: Dest[] | undefined) {
  const sorted = [...(destinations ?? [])]
    .filter((d) => typeof d.lat === "number" && typeof d.lng === "number")
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  if (sorted.length < 2) return null;
  return { pickup: sorted[0], delivery: sorted[sorted.length - 1] };
}

function geocodedStops(destinations: Dest[] | undefined) {
  return (destinations ?? [])
    .filter((d) => typeof d.lat === "number" && typeof d.lng === "number")
    .map((d) => ({ lat: d.lat as number, lon: d.lng as number }));
}

async function main() {
  await connectDatabase();
  if (process.argv.includes("--refresh-openroad")) {
    await syncTmsAssignments();
    await syncTmsActiveLoads();
  }

  const fleet = await FleetVehicleModel.find({ isActive: true }).select("unitNumber openroadTruckId trimbleAssetId").lean();
  const unitByOpenRoadTruckId = new Map<string, string>();
  for (const vehicle of fleet) {
    if (vehicle.openroadTruckId != null) {
      unitByOpenRoadTruckId.set(String(vehicle.openroadTruckId), vehicle.unitNumber);
    }
    unitByOpenRoadTruckId.set(vehicle.unitNumber, vehicle.unitNumber);
  }

  const loads = await TmsLoadModel.find({ isActive: true })
    .select("openroadLoadId status truckUnit destinations.lat destinations.lng destinations.city destinations.stateCode destinations.position syncedAt")
    .lean();

  const syncedAtMax = loads.reduce((max, l) => Math.max(max, l.syncedAt?.getTime() ?? 0), 0);

  const byTruck = new Map<string, typeof loads>();
  for (const load of loads) {
    const truck = load.truckUnit?.trim();
    if (!truck) continue;
    byTruck.set(truck, [...(byTruck.get(truck) ?? []), load]);
  }

  const pairDetails: unknown[] = [];
  let pairsWithin2MilesEndpoints = 0;
  let pairsCrossMatchWithin2Miles = 0;
  let closestPairPickupMiles = Number.POSITIVE_INFINITY;
  let closestPairDeliveryMiles = Number.POSITIVE_INFINITY;

  for (const [truck, rows] of byTruck) {
    if (rows.length < 2) continue;
    const usable = rows.map((row) => ({ row, end: loadEnds(row.destinations) })).filter((item) => item.end);
    for (let i = 0; i < usable.length; i += 1) {
      for (let j = i + 1; j < usable.length; j += 1) {
        const a = usable[i];
        const b = usable[j];
        const aStops = geocodedStops(a.row.destinations);
        const bStops = geocodedStops(b.row.destinations);
        const aOnB = tripMatchesLoad(
          (a.row.destinations ?? []).map((d) => ({ lat: d.lat, lng: d.lng })),
          bStops.map((s) => ({ lat: s.lat, lon: s.lon })),
        );
        const bOnA = tripMatchesLoad(
          (b.row.destinations ?? []).map((d) => ({ lat: d.lat, lng: d.lng })),
          aStops.map((s) => ({ lat: s.lat, lon: s.lon })),
        );
        const pickupMiles = haversineDistanceMiles(
          { lat: a.end!.pickup.lat as number, lng: a.end!.pickup.lng as number },
          { lat: b.end!.pickup.lat as number, lng: b.end!.pickup.lng as number },
        );
        const deliveryMiles = haversineDistanceMiles(
          { lat: a.end!.delivery.lat as number, lng: a.end!.delivery.lng as number },
          { lat: b.end!.delivery.lat as number, lng: b.end!.delivery.lng as number },
        );
        const endpointsWithin2 =
          pickupMiles <= 2 && deliveryMiles <= 2;
        const wouldCrossMatch = aOnB || bOnA;
        if (endpointsWithin2) pairsWithin2MilesEndpoints += 1;
        if (wouldCrossMatch) pairsCrossMatchWithin2Miles += 1;
        if (pickupMiles < closestPairPickupMiles) closestPairPickupMiles = pickupMiles;
        if (deliveryMiles < closestPairDeliveryMiles) closestPairDeliveryMiles = deliveryMiles;

        pairDetails.push({
          truck,
          a: a.row.openroadLoadId,
          aStatus: a.row.status,
          aLane: `${a.end!.pickup.city}, ${a.end!.pickup.stateCode} -> ${a.end!.delivery.city}, ${a.end!.delivery.stateCode}`,
          b: b.row.openroadLoadId,
          bStatus: b.row.status,
          bLane: `${b.end!.pickup.city}, ${b.end!.pickup.stateCode} -> ${b.end!.delivery.city}, ${b.end!.delivery.stateCode}`,
          pickupMiles: Number(pickupMiles.toFixed(1)),
          deliveryMiles: Number(deliveryMiles.toFixed(1)),
          endpointsWithin2Miles: endpointsWithin2,
          wouldCrossMatch,
        });
      }
    }
  }

  const multiTrucks = [...byTruck.values()].filter((rows) => rows.length >= 2);

  const multiLoadTruckExamples = [...byTruck.entries()]
    .filter(([, rows]) => rows.length >= 2)
    .sort((left, right) => right[1].length - left[1].length)
    .slice(0, 5)
    .map(([truckUnitKey, rows]) => ({
      truckUnitOnLoad: truckUnitKey,
      fleetUnitNumber: unitByOpenRoadTruckId.get(truckUnitKey) ?? null,
      trimbleAssetId: fleet.find((v) => v.unitNumber === unitByOpenRoadTruckId.get(truckUnitKey))?.trimbleAssetId ?? null,
      loadCount: rows.length,
      loads: rows.map((row) => {
        const end = loadEnds(row.destinations);
        return {
          openroadLoadId: row.openroadLoadId,
          status: row.status,
          lane: end
            ? `${end.pickup.city}, ${end.pickup.stateCode} -> ${end.delivery.city}, ${end.delivery.stateCode}`
            : null,
        };
      }),
    }));

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        activeLoadCount: loads.length,
        activeLoadsSyncedAtMax: syncedAtMax ? new Date(syncedAtMax).toISOString() : null,
        trucksWithTwoOrMoreActiveLoads: multiTrucks.length,
        loadPairsOnSameTruck: pairDetails.length,
        pairsWithEndpointsWithin2Miles: pairsWithin2MilesEndpoints,
        pairsThatCrossMatchWithin2Miles: pairsCrossMatchWithin2Miles,
        closestPairPickupMiles: Number.isFinite(closestPairPickupMiles) ? Number(closestPairPickupMiles.toFixed(1)) : null,
        closestPairDeliveryMiles: Number.isFinite(closestPairDeliveryMiles) ? Number(closestPairDeliveryMiles.toFixed(1)) : null,
        crossMatchExamples: pairDetails.filter((row) => (row as { wouldCrossMatch: boolean }).wouldCrossMatch).slice(0, 8),
        nearestEndpointPairs: [...pairDetails]
          .sort(
            (left, right) =>
              (left as { pickupMiles: number }).pickupMiles +
              (left as { deliveryMiles: number }).deliveryMiles -
              ((right as { pickupMiles: number }).pickupMiles + (right as { deliveryMiles: number }).deliveryMiles),
          )
          .slice(0, 5),
        multiLoadTruckExamples,
      },
      null,
      2,
    ),
  );

  await mongoose.disconnect();
}

void main().catch(async (e) => {
  console.error(e);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});
