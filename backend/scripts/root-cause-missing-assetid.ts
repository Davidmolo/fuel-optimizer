/**
 * Root-cause: loads blocked for missing trimbleAssetId vs fleet / AMS mapping.
 * APP_ENV=local|prod npx tsx scripts/root-cause-missing-assetid.ts
 */
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { TmsLoadModel } from "../src/modules/tms/models/tms-load.model";
import { evaluateCopilotSendReadiness } from "../src/modules/fleet/services/dispatcher-fleet-scope";
import { extractUnitNumberFromExternalName } from "../src/modules/fleet/services/copilot-asset-matching";
import { loadCopilotAssetExport } from "../src/modules/fleet/services/copilot-assets-sync.service";

async function main() {
  await connectDatabase();

  const exportRows = await loadCopilotAssetExport();
  const exportByUnit = new Map<string, string>();
  const exportByAsset = new Map<string, (typeof exportRows)[0]>();
  for (const row of exportRows) {
    exportByAsset.set(row.assetId, row);
    const unit = extractUnitNumberFromExternalName(row.externalName);
    if (unit) exportByUnit.set(unit, row.assetId);
  }

  const loads = await TmsLoadModel.find({ isActive: true, truckUnit: { $exists: true, $nin: [null, ""] } })
    .select("openroadLoadId truckUnit openroadTruckId samsaraVehicleId primaryDriverId")
    .lean();

  const vehicles = await FleetVehicleModel.find({ isActive: true })
    .select("unitNumber trimbleAssetId openroadTruckId samsaraId tripManagementEnabled copilotStatus")
    .lean();

  const vehicleByUnit = new Map(vehicles.map((v) => [v.unitNumber, v]));
  const vehicleByOpenRoad = new Map(
    vehicles.filter((v) => v.openroadTruckId).map((v) => [v.openroadTruckId!, v]),
  );

  type Reason =
    | "no_fleet_vehicle_for_unit"
    | "fleet_vehicle_trimble_empty"
    | "ams_has_asset_unit_not_on_fleet"
    | "ams_skipped_not_dispatchable"
    | "unit_not_in_ams_export"
    | "truck_unit_on_load_missing";

  const byReason = new Map<Reason, number>();
  const samples: Record<string, unknown[]> = {};

  function bump(reason: Reason, sample: unknown) {
    byReason.set(reason, (byReason.get(reason) ?? 0) + 1);
    (samples[reason] ??= []).push(sample);
    if ((samples[reason] as unknown[]).length > 8) (samples[reason] as unknown[]).pop();
  }

  let blockedNoAssetId = 0;

  for (const load of loads) {
    const unit = load.truckUnit?.trim();
    if (!unit) continue;

    const vehicle =
      vehicleByUnit.get(unit) ??
      (load.openroadTruckId ? vehicleByOpenRoad.get(load.openroadTruckId) : undefined);

    const readiness = evaluateCopilotSendReadiness(vehicle ?? null);
    if (!readiness.blockedReason?.includes("Trimble AssetId")) {
      continue;
    }

    blockedNoAssetId += 1;
    const amsRow = exportByUnit.get(unit);
    const amsAssetForUnit = amsRow ? exportByAsset.get(amsRow) : undefined;

    if (!vehicle) {
      if (amsRow) {
        bump("ams_has_asset_unit_not_on_fleet", {
          loadId: load.openroadLoadId,
          truckUnit: unit,
          amsAssetId: amsRow,
          amsStatus: amsAssetForUnit?.status,
        });
      } else {
        bump("no_fleet_vehicle_for_unit", { loadId: load.openroadLoadId, truckUnit: unit, inAms: false });
      }
      continue;
    }

    if (!vehicle.trimbleAssetId?.trim()) {
      if (!amsRow) {
        bump("unit_not_in_ams_export", {
          loadId: load.openroadLoadId,
          truckUnit: unit,
          fleetVehicleId: String(vehicle._id),
        });
      } else if (amsAssetForUnit && amsAssetForUnit.status !== "Activated") {
        bump("ams_skipped_not_dispatchable", {
          loadId: load.openroadLoadId,
          truckUnit: unit,
          amsAssetId: amsRow,
          status: amsAssetForUnit.status,
          addons: amsAssetForUnit.productAddons,
        });
      } else {
        bump("fleet_vehicle_trimble_empty", {
          loadId: load.openroadLoadId,
          truckUnit: unit,
          amsAssetId: amsRow,
          fleetHasUnit: true,
        });
      }
    }
  }

  const fleetWithUnitNoTrimble = vehicles.filter((v) => {
    const unit = v.unitNumber?.trim();
    if (!unit) return false;
    if (v.trimbleAssetId?.trim()) return false;
    const ams = exportByUnit.get(unit);
    return Boolean(ams);
  });

  const fleetUnitsNotInAms = vehicles.filter((v) => {
    const unit = v.unitNumber?.trim();
    return unit && !exportByUnit.has(unit) && !v.trimbleAssetId?.trim();
  });

  console.log(
    JSON.stringify(
      {
        activeLoadsWithTruckUnit: loads.length,
        loadsBlockedMissingAssetId: blockedNoAssetId,
        breakdownAmongThoseLoads: Object.fromEntries(byReason),
        samples,
        fleetSummary: {
          activeFleetVehicles: vehicles.length,
          withTrimbleAssetId: vehicles.filter((v) => v.trimbleAssetId?.trim()).length,
          withoutTrimbleAssetId: vehicles.filter((v) => !v.trimbleAssetId?.trim()).length,
          activatedAmsMappedButStillEmptyTrimble: fleetWithUnitNoTrimble.length,
          fleetUnitsNoAmsRowAndNoTrimble: fleetUnitsNotInAms.length,
          sampleEmptyDespiteAms: fleetWithUnitNoTrimble.slice(0, 10).map((v) => ({
            unit: v.unitNumber,
            amsAsset: exportByUnit.get(v.unitNumber),
          })),
          sampleNoAmsRow: fleetUnitsNotInAms.slice(0, 10).map((v) => v.unitNumber),
        },
        exportAssetCount: exportRows.length,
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