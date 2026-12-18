import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseCopilotAssetsCsv } from "../src/modules/fleet/services/copilot-assets-csv";

const csvPath = path.resolve(__dirname, "../../Docs/Assets-v3.csv");
const rows = parseCopilotAssetsCsv(readFileSync(csvPath, "utf8"));

const outPath = path.resolve(__dirname, "../src/modules/fleet/data/copilot-assets.export.json");
writeFileSync(outPath, `${JSON.stringify(rows, null, 2)}\n`);
console.log(`Wrote ${rows.length} rows to ${outPath}`);