import type { ReactNode } from "react";
import type { TripLinkageIssue } from "@/lib/trip-linkage-status";
import type { TripContext, TripContextVehicle } from "@/types/tms";

export type TripTelemetrySummaryProps = {
  vehicle?: TripContextVehicle | null;
  compact?: boolean;
  variant?: "rows" | "glance";
};

export type TripSidePanelTab = "trip" | "fuel";

export type PlatformCrosswalkRow = {
  label: string;
  value: string;
  note?: string;
};

export type PlatformCrosswalkSection = {
  title: string;
  hint: string;
  rows: PlatformCrosswalkRow[];
};

export type TripPlatformCrosswalkProps = {
  trip: TripContext;
};

export type TripIssueIgnoreModalProps = {
  open: boolean;
  loadSummary: { routeLabel: string; companyLoad: string } | null;
  submitting: boolean;
  onClose: () => void;
  onConfirm: (note: string) => void;
};

export type TripIgnoredLoadPanelProps = {
  trip: TripContext;
  onRestored?: () => void | Promise<void>;
};

export type TripLinkageAlertsProps = {
  issues: TripLinkageIssue[];
  compact?: boolean;
  hideLabel?: boolean;
};

export type TripSidePanelChromeProps = {
  trip: TripContext | null;
  tab: TripSidePanelTab;
  onTabChange: (tab: TripSidePanelTab) => void;
  issueCount: number;
};

export type TripPanelDisclosureProps = {
  summary: string;
  preview?: string;
  defaultOpen?: boolean;
  children: ReactNode;
};

export type CopilotAssetsUploadZoneProps = {
  file: File | null;
  fileInputKey: number;
  disabled?: boolean;
  onFileChange: (file: File | null) => void;
  onInvalidFile: () => void;
};

export type CopilotAssetsUploadModalProps = {
  open: boolean;
  onClose: () => void;
  file: File | null;
  fileInputKey: number;
  uploading: boolean;
  resultMessage: string | null;
  resultIsError: boolean;
  onFileChange: (file: File | null) => void;
  onUpload: () => void;
  onInvalidFile: () => void;
};

import type { SyncCopilotAssetsResult } from "@/types/copilot-assets";

export type TmsCopilotAssetsSyncProps = {
  onSyncStart?: () => void;
  onSynced: (result: SyncCopilotAssetsResult) => void | Promise<boolean>;
};

export type CopilotAssetsSyncResultModalProps = {
  open: boolean;
  onClose: () => void;
  result: SyncCopilotAssetsResult | null;
  loadsRefreshFailed?: boolean;
};