import type { AccountManagerAssignment, AccountManagerUser } from "../../../integrations/account-manager";
import type { CopilotAssetExportRow } from "./copilot-asset-matching";

export function deriveCopilotStatusFromAssignments(
  assignments: AccountManagerAssignment[] | null | undefined,
): string {
  const list = assignments ?? [];
  if (list.length === 0) {
    return "Unassigned";
  }

  const activated = list.some((item) => Boolean(item.firstActivation?.trim()));
  if (activated) {
    return "Activated";
  }

  return "Assigned";
}

export function joinProductAddons(assignments: AccountManagerAssignment[] | null | undefined): string {
  const addons = new Set<string>();
  for (const assignment of assignments ?? []) {
    for (const addon of assignment.addons ?? []) {
      const trimmed = addon.trim();
      if (trimmed) {
        addons.add(trimmed);
      }
    }
  }

  return [...addons].join(",");
}

export function accountManagerUserToExportRow(user: AccountManagerUser): CopilotAssetExportRow {
  const assignments = user.assignments ?? [];
  const status = deriveCopilotStatusFromAssignments(assignments);
  const productAddons = joinProductAddons(assignments);
  const dispatcherName = user.firstName?.trim();

  return {
    assetId: user.externalId,
    externalName: user.externalName?.trim() ?? user.externalId,
    status,
    ...(dispatcherName ? { dispatcherName } : {}),
    ...(productAddons ? { productAddons } : {}),
  };
}

export function mapAccountManagerUsersToExportRows(users: AccountManagerUser[]): CopilotAssetExportRow[] {
  return users.map(accountManagerUserToExportRow);
}