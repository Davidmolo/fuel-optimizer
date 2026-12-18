export type FuelPriceImport = {
  partner: "loves" | "pilot" | "ut322" | "sapp_bros";
  partnerLabel: string;
  fileName: string;
  effectiveOn: string;
  stationCount: number;
  createdCount: number;
  updatedCount: number;
  deactivatedCount: number;
  rejectedCount: number;
  missingLocationCount: number;
  uploadedAt: string;
  current?: boolean;
};

export type FuelPricePending = {
  partner: FuelPriceImport["partner"];
  partnerLabel: string;
  fileName: string;
  effectiveOn: string;
  stationCount: number;
};

export type FuelPriceInboxEvent = {
  messageId: string;
  fileName: string;
  subject: string;
  status: "imported" | "pending" | "skipped" | "failed" | "no_attachment";
  partner?: FuelPriceImport["partner"];
  effectiveOn?: string;
  stationCount?: number;
  errorMessage?: string;
  emailReceivedAt?: string;
  processedAt: string;
};

export type FuelPriceLatestResponse = {
  arizonaToday?: string;
  items: FuelPriceImport[];
  pending?: FuelPricePending[];
  inboxEvents: FuelPriceInboxEvent[];
};

export type FuelPriceUploadModalProps = {
  open: boolean;
  onClose: () => void;
  file: File | null;
  fileInputKey: number;
  uploading: boolean;
  onFileChange: (file: File | null) => void;
  onUpload: () => void;
  onInvalidFile: () => void;
};

export type FuelPriceUploadZoneProps = {
  file: File | null;
  fileInputKey: number;
  disabled?: boolean;
  onFileChange: (file: File | null) => void;
  onInvalidFile: () => void;
};
