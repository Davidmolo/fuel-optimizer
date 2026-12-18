import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { parseCopilotAssetsCsv } from "./copilot-assets-csv";

const SAMPLE = `AssetId,Email,FirstName,LastName,PhoneNumber,Products,LastCommunicated,Status,CoPilotVersion,MapDataVersion,MapSets,OSType,OSVersion,DeviceModel,ExternalName,ProductAddons
1000,,Dylan,,,CoPilot Truck,2026-12-15 19:25:47,Activated,11.4.0.2166,GRD,"United States",Android,14,samsung,Deandre Meighan #243,TripManagement
`;

describe("parseCopilotAssetsCsv", () => {
  it("maps Account Manager columns into export rows", () => {
    const rows = parseCopilotAssetsCsv(SAMPLE);
    assert.equal(rows.length, 1);
    assert.deepEqual(rows[0], {
      assetId: "1000",
      externalName: "Deandre Meighan #243",
      dispatcherName: "Dylan",
      status: "Activated",
      productAddons: "TripManagement",
    });
  });

  it("requires AssetId and ExternalName headers", () => {
    assert.throws(
      () => parseCopilotAssetsCsv("AssetId,Status\n1,Activated\n"),
      /ExternalName/,
    );
  });
});