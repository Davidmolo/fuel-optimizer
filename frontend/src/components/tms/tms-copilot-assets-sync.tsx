"use client";

import { useState } from "react";
import Button from "@/components/common/button";
import { IconRefresh } from "@/components/common/icons";
import Tooltip from "@/components/common/tooltip";
import CopilotAssetsUploadModal from "@/components/tms/copilot-assets-upload-modal";
import type { TmsCopilotAssetsSyncProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { apiUpload } from "@/lib/api";
import type { SyncCopilotAssetsResult } from "@/types/copilot-assets";

export default function TmsCopilotAssetsSync({ onSynced }: TmsCopilotAssetsSyncProps) {
  const copy = text.tms.assetSync;
  const [modalOpen, setModalOpen] = useState(false);
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [uploading, setUploading] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [resultIsError, setResultIsError] = useState(false);
  function closeModal() {
    if (uploading) {
      return;
    }
    setModalOpen(false);
    setFile(null);
    setFileInputKey((value) => value + 1);
    setResultMessage(null);
    setResultIsError(false);
  }

  function openModal() {
    setResultMessage(null);
    setResultIsError(false);
    setModalOpen(true);
  }

  async function handleUpload() {
    if (!file) {
      setResultIsError(true);
      setResultMessage(copy.chooseFile);
      return;
    }

    setUploading(true);
    setResultMessage(null);
    setResultIsError(false);

    const response = await apiUpload<SyncCopilotAssetsResult>("/api/v1/fleet/copilot-assets/upload", file);
    setUploading(false);

    if (!response.success || !response.data) {
      setResultIsError(true);
      setResultMessage(response.message || copy.uploadError);
      return;
    }

    const { matchedCount, exportCount, unmatched } = response.data;
    const message = copy.success(matchedCount, exportCount, unmatched.length);
    setResultMessage(message);
    setResultIsError(false);
    setFile(null);
    setFileInputKey((value) => value + 1);
    onSynced(response.data);
    window.setTimeout(() => {
      closeModal();
    }, 1200);
  }

  return (
    <>
      <Tooltip
        id="tms-copilot-assets-tooltip"
        className="relative z-20"
        content={copy.tooltip}
      >
        <Button
          type="button"
          size="sm"
          onClick={openModal}
          disabled={uploading}
          aria-describedby="tms-copilot-assets-tooltip"
        >
          {uploading ? (
            <>
              <span
                className="inline-block h-3.5 w-3.5 animate-spin-slow rounded-full border-2 border-white/30 border-t-white"
                aria-hidden="true"
              />
              {copy.uploading}
            </>
          ) : (
            <>
              <IconRefresh className="h-3.5 w-3.5" />
              {copy.button}
            </>
          )}
        </Button>
      </Tooltip>

      <CopilotAssetsUploadModal
      open={modalOpen}
      onClose={closeModal}
      file={file}
      fileInputKey={fileInputKey}
      uploading={uploading}
      resultMessage={resultMessage}
      resultIsError={resultIsError}
      onFileChange={setFile}
      onUpload={() => void handleUpload()}
      onInvalidFile={() => {
        setResultIsError(true);
        setResultMessage(copy.invalidFileType);
      }}
      />
    </>
  );
}