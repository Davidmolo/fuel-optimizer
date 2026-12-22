"use client";

import { useEffect, useState } from "react";
import Alert from "@/components/common/alert";
import Button from "@/components/common/button";
import Modal from "@/components/common/modal";
import type { CopilotAssetsSyncResultModalProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { cn } from "@/lib/utils";

type ResultTab = "updated" | "skipped";

export default function CopilotAssetsSyncResultModal({
  open,
  onClose,
  result,
  loadsRefreshFailed = false,
}: CopilotAssetsSyncResultModalProps) {
  const copy = text.tms.assetSync;
  const [tab, setTab] = useState<ResultTab>("updated");

  const matched = result?.matched ?? [];
  const skipped = result?.unmatched ?? [];

  useEffect(() => {
    if (open && result) {
      setTab(result.matched.length > 0 ? "updated" : "skipped");
    }
  }, [open, result]);

  function handleClose() {
    setTab("updated");
    onClose();
  }

  const subtitle = result
    ? copy.success(result.matchedCount, result.exportCount, skipped.length)
    : undefined;

  return (
    <Modal
      open={open}
      onClose={handleClose}
      title={copy.resultModalTitle}
      subtitle={subtitle}
      className="max-w-3xl"
      toolbar={
        <div
          className="flex items-center gap-1 overflow-x-auto rounded-full border border-border bg-surface p-1"
          role="tablist"
          aria-label="Sync result views"
        >
          {(
            [
              { id: "updated" as const, count: matched.length, label: copy.resultTabUpdated },
              { id: "skipped" as const, count: skipped.length, label: copy.resultTabSkipped },
            ] as const
          ).map((chip) => {
            const active = tab === chip.id;
            return (
              <button
                key={chip.id}
                type="button"
                role="tab"
                aria-selected={active}
                onClick={() => setTab(chip.id)}
                className={cn(
                  "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition",
                  active
                    ? chip.id === "updated"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : "bg-amber-500 text-white shadow-sm"
                    : "text-muted hover:bg-surface-muted hover:text-foreground",
                )}
              >
                <span className="tabular-nums font-semibold">{chip.count}</span>
                {chip.label}
              </button>
            );
          })}
        </div>
      }
      footer={
        <div className="flex justify-end">
          <Button type="button" onClick={handleClose}>
            {copy.resultModalClose}
          </Button>
        </div>
      }
    >
      {loadsRefreshFailed ? (
        <div className="px-4 pt-4">
          <Alert variant="info">{copy.resultLoadsRefreshFailed}</Alert>
        </div>
      ) : null}
      {tab === "updated" ? (
        matched.length === 0 ? (
          <p className="px-4 py-8 text-center text-sm text-muted">{copy.resultUpdatedEmpty}</p>
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="sticky top-0 bg-surface-muted text-xs text-muted">
              <tr>
                <th className="px-4 py-2 font-medium">{copy.resultColUnit}</th>
                <th className="px-3 py-2 font-medium">{copy.resultColAssetId}</th>
                <th className="px-4 py-2 font-medium">{copy.resultColDispatcher}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {matched.map((row) => (
                <tr key={`${row.unitNumber}-${row.assetId}`} className="text-foreground">
                  <td className="px-4 py-2 font-medium tabular-nums">{row.unitNumber}</td>
                  <td className="px-3 py-2 font-mono text-xs">{row.assetId}</td>
                  <td className="px-4 py-2 text-muted">{row.dispatcherName ?? "—"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
      ) : skipped.length === 0 ? (
        <p className="px-4 py-8 text-center text-sm text-muted">{copy.resultSkippedEmpty}</p>
      ) : (
        <table className="w-full text-left text-sm">
          <thead className="sticky top-0 bg-surface-muted text-xs text-muted">
            <tr>
              <th className="px-4 py-2 font-medium">{copy.resultColAssetId}</th>
              <th className="px-3 py-2 font-medium">{copy.resultColName}</th>
              <th className="px-3 py-2 font-medium">{copy.resultColUnit}</th>
              <th className="px-4 py-2 font-medium">{copy.resultColReason}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            {skipped.map((row) => (
              <tr key={row.assetId} className="text-foreground">
                <td className="px-4 py-2 font-mono text-xs">{row.assetId}</td>
                <td className="max-w-[12rem] truncate px-3 py-2 text-muted" title={row.externalName}>
                  {row.externalName}
                </td>
                <td className="px-3 py-2 tabular-nums">{row.unitNumber ?? "—"}</td>
                <td className="px-4 py-2 text-xs text-muted">{copy.skipReason(row.skipReason)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Modal>
  );
}