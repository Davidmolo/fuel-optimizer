"use client";

import { useState } from "react";
import Button from "@/components/common/button";
import { IconRefresh } from "@/components/common/icons";
import Tooltip from "@/components/common/tooltip";
import CopilotAssetsSyncResultModal from "@/components/tms/copilot-assets-sync-result-modal";
import type { TmsCopilotAssetsSyncProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { apiRequest } from "@/lib/api";
import type { SyncCopilotAssetsResult } from "@/types/copilot-assets";

export default function TmsCopilotAssetsSync({ onSyncStart, onSynced }: TmsCopilotAssetsSyncProps) {
  const copy = text.tms.assetSync;
  const [resultModalOpen, setResultModalOpen] = useState(false);
  const [syncResult, setSyncResult] = useState<SyncCopilotAssetsResult | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [resultMessage, setResultMessage] = useState<string | null>(null);
  const [resultIsError, setResultIsError] = useState(false);
  const [loadsRefreshFailed, setLoadsRefreshFailed] = useState(false);

  async function showSyncResults(data: SyncCopilotAssetsResult) {
    const refreshed = await Promise.resolve(onSynced(data));
    setLoadsRefreshFailed(refreshed === false);
    setSyncResult(data);
    setResultModalOpen(true);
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

  return (
    <>
      <div className="flex flex-wrap items-center gap-2">
        <Tooltip id="tms-copilot-assets-tooltip" className="relative z-20" content={copy.tooltip}>
          <Button
            type="button"
            size="sm"
            onClick={() => void handleSyncFromTrimble()}
            disabled={syncing}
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
      </div>

      {resultMessage && resultIsError ? (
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
    </>
  );
}