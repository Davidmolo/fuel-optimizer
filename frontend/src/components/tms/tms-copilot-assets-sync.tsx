"use client";

import { useState } from "react";
import Button from "@/components/common/button";
import { IconRefresh } from "@/components/common/icons";
import Tooltip from "@/components/common/tooltip";
import CopilotAssetsSyncResultModal from "@/components/tms/copilot-assets-sync-result-modal";
import CopilotAssetsUploadModal from "@/components/tms/copilot-assets-upload-modal";
import type { TmsCopilotAssetsSyncProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { apiRequest, apiUpload } from "@/lib/api";
import type { SyncCopilotAssetsResult } from "@/types/copilot-assets";

export default function TmsCopilotAssetsSync({ onSyncStart, onSynced }: TmsCopilotAssetsSyncProps) {
  const copy = text.tms.assetSync;
  const [modalOpen, setModalOpen] = useState(false);
  const [resultModalOpen, setResultModalOpen] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncCopilotAssetsResult | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [syncing, setSyncing] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [resultIsError, setResultIsError] = useState(false);
  const [loadsRefreshFailed, setLoadsRefreshFailed] = useState(false);

  async function showSyncResults(data: SyncCopilotAssetsResult) {
    const refreshed = await Promise.resolve(onSynced(data));
    setLoadsRefreshFailed(refreshed === false);
    setSyncResult(data);
    setResultModalOpen(true);
  }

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

  async function handleSyncFromTrimble() {
    onSyncStart?.();
    setSyncing(true);
    setResultMessage(null);
    setResultIsError(false);
    setLoadsRefreshFailed(false);

    const response = await apiRequest<SyncCopilotAssetsResult>("/api/v1/fleet/copilot-assets/sync", {
      method: "POST",
    });
    setSyncing(false);

    if (!response.success || !response.data) {
      setResultIsError(true);
      setResultMessage(response.message || copy.syncError);
      return;
    }

    await showSyncResults(response.data);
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

    setModalOpen(false);
    setFile(null);
    setFileInputKey((value) => value + 1);
    setResultMessage(null);
    setResultIsError(false);
    await showSyncResults(response.data);
  }

  const busy = syncing || uploading;

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Tooltip id="tms-copilot-assets-tooltip" className="relative z-20" content={copy.tooltip}>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSyncFromTrimble()}
            disabled={busy}
            aria-describedby="tms-copilot-assets-tooltip"
          >
            {syncing ? (
              <>
                <span
                  className="inline-block h-3.5 w-3.5 animate-spin-slow rounded-full border-2 border-white/30 border-t-white"
                  aria-hidden="true"
                />
                {copy.syncing}
              </>
            ) : (
              <>
                <IconRefresh className="h-3.5 w-3.5" />
                {copy.button}
              </>
            )}
          </Button>
        </Tooltip>
        <Button
          type="button"
          size="sm"
          variant="secondary"
          disabled={busy}
          onClick={() => {
            setResultMessage(null);
            setResultIsError(false);
            setModalOpen(true);
          }}
        >
          {copy.csvFallback}
        </Button>
      </div>

      {resultMessage && resultIsError && !modalOpen ? (
        <p className="mt-1 text-xs text-danger" role="alert">
          {resultMessage}
        </p>
      ) : null}

      <CopilotAssetsSyncResultModal
        open={resultModalOpen}
        onClose={() => {
          setResultModalOpen(false);
          setSyncResult(null);
          setLoadsRefreshFailed(false);
        }}
        result={syncResult}
        loadsRefreshFailed={loadsRefreshFailed}
      />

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