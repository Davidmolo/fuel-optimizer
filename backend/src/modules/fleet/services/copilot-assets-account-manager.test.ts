import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
  accountManagerUserToExportRow,
  deriveCopilotStatusFromAssignments,
  joinProductAddons,
} from "./copilot-assets-account-manager";
import { isDispatchableCopilotAsset } from "./copilot-asset-matching";

describe("deriveCopilotStatusFromAssignments", () => {
  it("returns Unassigned when there are no assignments", () => {
    assert.equal(deriveCopilotStatusFromAssignments([]), "Unassigned");
    assert.equal(deriveCopilotStatusFromAssignments(undefined), "Unassigned");
  });

  it("returns Assigned when licensed but not activated", () => {
    assert.equal(
      deriveCopilotStatusFromAssignments([
        { addons: ["TripManagement"], firstActivation: null, lastActivity: null },
      ]),
      "Assigned",
    );
  });

  it("returns Activated when firstActivation is set", () => {
    assert.equal(
      deriveCopilotStatusFromAssignments([
        { addons: ["TripManagement"], firstActivation: "2026-07-07T19:57:02.057+00:00" },
      ]),
      "Activated",
    );
  });
});

describe("accountManagerUserToExportRow", () => {
  it("maps AMS user fields like the Account Manager CSV export", () => {
    const row = accountManagerUserToExportRow({
      externalId: "1000",
      externalName: "Deandre Meighan #243",
      firstName: "Dylan",
      assignments: [
        {
          addons: ["TripManagement"],
          firstActivation: "2026-07-07T19:57:02.057+00:00",
          lastActivity: "2026-12-15T19:25:31.28+00:00",
        },
      ],
    });

    assert.deepEqual(row, {
      assetId: "1000",
      externalName: "Deandre Meighan #243",
      dispatcherName: "Dylan",
      status: "Activated",
      productAddons: "TripManagement",
    });

    const dispatchable = isDispatchableCopilotAsset(row);
    assert.equal(dispatchable.ok, true);
    if (dispatchable.ok) {
      assert.equal(dispatchable.unitNumber, "243");
    }
  });

  it("marks Assigned assets as not dispatchable", () => {
    const row = accountManagerUserToExportRow({
      externalId: "451",
      externalName: "Lucian Cantus #693",
      firstName: "Alex",
      assignments: [{ addons: ["TripManagement"], firstActivation: null }],
    });

    assert.equal(row.status, "Assigned");
    const dispatchable = isDispatchableCopilotAsset(row);
    assert.equal(dispatchable.ok, false);
  });
});

describe("joinProductAddons", () => {
  it("deduplicates addons across assignments", () => {
    assert.equal(
      joinProductAddons([
        { addons: ["TripManagement"] },
        { addons: ["TripManagement", "Other"] },
      ]),
      "TripManagement,Other",
    );
  });
});