import { readFileSync } from "node:fs";
import path from "node:path";
import mongoose from "mongoose";
import { connectDatabase } from "../src/config/database";
import { FleetVehicleModel } from "../src/modules/fleet/models/fleet-vehicle.model";
import { extractUnitNumberFromExternalName } from "../src/modules/fleet/services/copilot-asset-matching";

type Row = { assetId: string; externalName: string; status: string; productAddons?: string };

const oldPath = path.resolve(__dirname, "copilot-assets.export.pre-v2.json");
const newPath = path.resolve(__dirname, "../src/modules/fleet/data/copilot-assets.export.json");

const oldRows = JSON.parse(readFileSync(oldPath, "utf8")) as Row[];
const newRows = JSON.parse(readFileSync(newPath, "utf8")) as Row[];

function byUnit(rows: Row[]) {
  const m = new Map<string, Row>();
  for (const r of rows) {
    const u = extractUnitNumberFromExternalName(r.externalName);
    if (u) m.set(u, r);
  }
  return m;
}

const oldBy = byUnit(oldRows);
const newBy = byUnit(newRows);

const assetIdChanges: Array<{ unit: string; was: string; now: string; wasName: string; nowName: string }> = [];
for (const [unit, nw] of newBy) {
  const od = oldBy.get(unit);
  if (od && od.assetId !== nw.assetId) {
    assetIdChanges.push({ unit, was: od.assetId, now: nw.assetId, wasName: od.externalName, nowName: nw.externalName });
  }
}

const newUnits = [...newBy.keys()].filter((u) => !oldBy.has(u));
const removedUnits = [...oldBy.keys()].filter((u) => !newBy.has(u));

const newAssetIdsOnly = newRows.filter((n) => !oldRows.some((o) => o.assetId === n.assetId));
const removedAssetIds = oldRows.filter((o) => !newRows.some((n) => n.assetId === o.assetId));

const labelChanges: Array<{ unit: string; assetId: string; wasName: string; nowName: string }> = [];
for (const [unit, nw] of newBy) {
  const od = oldBy.get(unit);
  if (od && od.assetId === nw.assetId && od.externalName !== nw.externalName) {
    labelChanges.push({ unit, assetId: nw.assetId, wasName: od.externalName, nowName: nw.externalName });
  }
}

async function main() {
  const unitsToQuery = [
    ...new Set([...assetIdChanges.map((c) => c.unit), ...newUnits, "242", "249", "190", "267"]),
  ];
  await connectDatabase();
  const mongo = await FleetVehicleModel.find({ unitNumber: { $in: unitsToQuery } })
    .select("unitNumber trimbleAssetId copilotStatus dispatcherName tripManagementEnabled")
    .lean();

  console.log(
    JSON.stringify(
      {
        oldExportCount: oldRows.length,
        newExportCount: newRows.length,
        exportDiff: {
          assetIdChanges,
          newUnits,
          removedUnits,
          newAssetIdsOnly: newAssetIdsOnly.map((r) => ({
            assetId: r.assetId,
            externalName: r.externalName,
            status: r.status,
          })),
          removedAssetIds: removedAssetIds.map((r) => ({
            assetId: r.assetId,
            externalName: r.externalName,
          })),
          labelChanges,
        },
        mongoVehicles: mongo.map((v) => ({
          unitNumber: v.unitNumber,
          trimbleAssetId: v.trimbleAssetId ?? null,
          copilotStatus: v.copilotStatus ?? null,
          dispatcherName: v.dispatcherName ?? null,
          tripManagementEnabled: v.tripManagementEnabled ?? null,
        })),
      },
      null,
      2,
    ),
  );
  await mongoose.disconnect();
}

void main().catch(async (e) => {
  console.error(e instanceof Error ? e.message : e);
  try {
    await mongoose.disconnect();
  } catch {
    // ignore
  }
  process.exit(1);
});
