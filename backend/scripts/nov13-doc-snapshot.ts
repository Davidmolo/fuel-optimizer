import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { syncTmsAssignments, syncTmsActiveLoads } from "../src/modules/tms/services/tms-sync.service";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

async function main() {
  await connectDatabase();
  await syncTmsAssignments();
  const loadSync = await syncTmsActiveLoads();

  const loads = await TmsLoadModel.find({ isActive: true }).lean();
  const syncedAtMax = loads.reduce((max, l) => Math.max(max, l.syncedAt?.getTime() ?? 0), 0);

  const fleet = await FleetVehicleModel.find({ isActive: true }).select("unitNumber trimbleAssetId").lean();
  const byUnit = new Map(fleet.map((v) => [normalizeUnitNumber(v.unitNumber), v]));

  let noTruck = 0;
  let missingCoords = 0;
  let missingTrimble = 0;
  let hasTrimble = 0;
  const truck101Loads: number[] = [];

  for (const load of loads) {
    const dests = load.destinations ?? [];
    if (dests.filter((d) => typeof d.lat === "number" && typeof d.lng === "number").length < 2) missingCoords += 1;
    const unit = load.truckUnit?.trim();
    if (!unit) {
      noTruck += 1;
      continue;
    }
    const vehicle = byUnit.get(normalizeUnitNumber(unit));
    if (vehicle?.trimbleAssetId?.trim()) {
      hasTrimble += 1;
    } else {
      missingTrimble += 1;
      if (unit === "101") truck101Loads.push(load.openroadLoadId);
    }
  }

  const loadsByUnit = new Map<string, number>();
  for (const load of loads) {
    const unit = load.truckUnit?.trim();
    if (!unit) continue;
    loadsByUnit.set(unit, (loadsByUnit.get(unit) ?? 0) + 1);
  }
  const multiTruckCount = [...loadsByUnit.values()].filter((n) => n >= 2).length;
  let multiPairs = 0;
  for (const n of loadsByUnit.values()) {
    if (n >= 2) multiPairs += (n * (n - 1)) / 2;
  }

  const withTrimbleFleet = fleet.filter((v) => v.trimbleAssetId?.trim()).length;

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        openRoadLoadSync: loadSync,
        activeLoadCount: loads.length,
        activeLoadsSyncedAtMax: syncedAtMax ? new Date(syncedAtMax).toISOString() : null,
        missingCoords,
        noTruck,
        loadsWithResolvableTrimbleAssetId: hasTrimble,
        loadsMissingTrimbleAssetId: missingTrimble,
        truck101ActiveLoadsMissingTrimble: truck101Loads,
        trucksWithTwoOrMoreActiveLoads: multiTruckCount,
        loadPairsOnSameTruck: multiPairs,
        activeFleetVehicles: fleet.length,
        activeFleetWithTrimbleAssetId: withTrimbleFleet,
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
