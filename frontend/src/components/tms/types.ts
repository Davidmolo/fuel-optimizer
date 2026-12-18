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
  onSynced: (result: SyncCopilotAssetsResult) => void;
};