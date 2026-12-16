import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { syncTmsAssignments, syncTmsActiveLoads } from "../src/modules/tms/services/tms-sync.service";
import { normalizeUnitNumber } from "../src/utils/fleet-identifiers";

async function main() {
  await connectDatabase();
  if (process.argv.includes("--refresh-openroad")) {
    await syncTmsAssignments();
    await syncTmsActiveLoads();
  }
  const loads = await TmsLoadModel.find({ isActive: true }).lean();
  const syncedAtMax = loads.reduce((max, l) => {
    const t = l.syncedAt?.getTime() ?? 0;
    return t > max ? t : max;
  }, 0);

  let missingCoords = 0;
  let noTruck = 0;
  let noTrimbleId = 0;
  const examples: Array<{ openroadLoadId: number; truckUnit?: string; reason: string }> = [];

  const allFleetUnits = await FleetVehicleModel.find({ isActive: true })
    .select("unitNumber trimbleAssetId")
    .lean();
  const fleetUnitSet = new Set(allFleetUnits.map((v) => normalizeUnitNumber(v.unitNumber)));
  const vehicleByUnit = new Map(allFleetUnits.map((v) => [normalizeUnitNumber(v.unitNumber), v]));

  for (const load of loads) {
    const dests = load.destinations ?? [];
    const hasCoords = dests.filter((d) => typeof d.lat === "number" && typeof d.lng === "number").length >= 2;
    if (!hasCoords) missingCoords += 1;

    const unit = load.truckUnit?.trim();
    if (!unit) {
      noTruck += 1;
      continue;
    }

    const vehicle = vehicleByUnit.get(normalizeUnitNumber(unit));
    const trimble = vehicle?.trimbleAssetId?.trim();
    if (!trimble) {
      noTrimbleId += 1;
      if (examples.length < 5) {
        examples.push({
          openroadLoadId: load.openroadLoadId,
          truckUnit: unit,
          reason: vehicle ? "trimbleAssetId_empty" : "fleet_vehicle_not_found",
        });
      }
    }
  }

  const withTrimble = await FleetVehicleModel.countDocuments({
    isActive: true,
    trimbleAssetId: { $exists: true, $nin: [null, ""] },
  });
  const activeFleet = await FleetVehicleModel.countDocuments({ isActive: true });

  let hasTrimble = 0;
  let fleetRowNoTrimble = 0;
  let fleetRowMissing = 0;
  const truck101Loads: number[] = [];
  const noTrimbleOnFleetRow: Array<{ openroadLoadId: number; truckUnit: string }> = [];
  for (const load of loads) {
    const unit = load.truckUnit?.trim();
    if (!unit) continue;
    const vehicle = vehicleByUnit.get(normalizeUnitNumber(unit));
    if (!vehicle) {
      fleetRowMissing += 1;
      continue;
    }
    if (vehicle.trimbleAssetId?.trim()) {
      hasTrimble += 1;
    } else {
      fleetRowNoTrimble += 1;
      if (unit === "101") truck101Loads.push(load.openroadLoadId);
      if (noTrimbleOnFleetRow.length < 3) {
        noTrimbleOnFleetRow.push({ openroadLoadId: load.openroadLoadId, truckUnit: unit });
      }
    }
  }

  console.log(
    JSON.stringify(
      {
        checkedAt: new Date().toISOString(),
        activeLoadCount: loads.length,
        activeLoadsSyncedAtMax: syncedAtMax ? new Date(syncedAtMax).toISOString() : null,
        missingCoords,
        noTruck,
        loadsWithResolvableTrimbleAssetId: hasTrimble,
        loadsMissingTrimbleAssetId: noTrimbleId,
        breakdown: { fleetRowMissing, fleetRowNoTrimble, hasTrimble },
        truck101LoadsMissingTrimble: truck101Loads,
        exampleFleetRowNoTrimble: noTrimbleOnFleetRow,
        examplesMissingTrimble: examples,
        activeFleetVehicles: activeFleet,
        activeFleetWithTrimbleAssetId: withTrimble,
        loadsWithFleetUnitNumber: loads.filter((l) => {
          const u = l.truckUnit?.trim();
          return u && fleetUnitSet.has(normalizeUnitNumber(u));
        }).length,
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
