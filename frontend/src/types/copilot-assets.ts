export type SyncCopilotAssetsResult = {
  exportCount: number;
  matchedCount: number;
  updatedCount: number;
  unmatched: Array<{
    assetId: string;
    externalName: string;
    unitNumber: string | null;
    skipReason?: string;
  }>;
  matched: Array<{ assetId: string; unitNumber: string; dispatcherName?: string }>;
};