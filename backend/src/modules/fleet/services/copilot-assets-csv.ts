import type { CopilotAssetExportRow } from "./copilot-asset-matching";

const REQUIRED_HEADERS = ["AssetId", "ExternalName", "Status"] as const;

function parseCsvLine(line: string): string[] {
  const result: string[] = [];
  let cur = "";
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (c === '"') {
      if (inQuotes && line[i + 1] === '"') {
        cur += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (c === "," && !inQuotes) {
      result.push(cur);
      cur = "";
    } else {
      cur += c;
    }
  }
  result.push(cur);
  return result;
}

export function parseCopilotAssetsCsv(text: string): CopilotAssetExportRow[] {
  const lines = text.trim().split(/\r?\n/);
  if (lines.length < 2) {
    throw new Error("Upload a CoPilot Account Manager CSV with a header row and at least one asset.");
  }

  const headerCols = parseCsvLine(lines[0]!);
  const headerIndex = new Map(headerCols.map((name, index) => [name.trim(), index]));

  for (const required of REQUIRED_HEADERS) {
    if (!headerIndex.has(required)) {
      throw new Error(`CSV is missing required column "${required}".`);
    }
  }

  const assetIdCol = headerIndex.get("AssetId")!;
  const firstNameCol = headerIndex.get("FirstName");
  const statusCol = headerIndex.get("Status")!;
  const externalNameCol = headerIndex.get("ExternalName")!;
  const productAddonsCol = headerIndex.get("ProductAddons");

  const rows: CopilotAssetExportRow[] = [];

  for (const line of lines.slice(1)) {
    if (!line.trim()) {
      continue;
    }

    const cols = parseCsvLine(line);
    const assetId = cols[assetIdCol]?.trim() ?? "";
    if (!assetId) {
      continue;
    }

    const dispatcher = firstNameCol !== undefined ? cols[firstNameCol]?.trim() : "";
    rows.push({
      assetId,
      externalName: cols[externalNameCol]?.trim() ?? "",
      status: cols[statusCol]?.trim() ?? "",
      ...(dispatcher ? { dispatcherName: dispatcher } : {}),
      ...(productAddonsCol !== undefined
        ? { productAddons: cols[productAddonsCol]?.trim() ?? "" }
        : {}),
    });
  }

  if (rows.length === 0) {
    throw new Error("CSV has no asset rows.");
  }

  return rows;
}