"use client";

import { useEffect, useState } from "react";
import Alert from "@/components/common/alert";
import Button from "@/components/common/button";
import FuelPriceUploadModal from "@/components/settings/fuel-price-upload-modal";
import Spinner from "@/components/common/spinner";
import type { FuelPriceImport, FuelPriceInboxEvent, FuelPriceLatestResponse, FuelPricePending } from "@/components/settings/types";
import { text } from "@/constants/text";
import { formatAppDate } from "@/lib/app-time";
import { apiRequest, apiUpload } from "@/lib/api";

export default function FuelPriceUpload() {
  const copy = text.fuelPrices;
  const [imports, setImports] = useState<FuelPriceImport[]>([]);
  const [pending, setPending] = useState<FuelPricePending[]>([]);
  const [arizonaToday, setArizonaToday] = useState("");
  const [inboxEvents, setInboxEvents] = useState<FuelPriceInboxEvent[]>([]);
  const [file, setFile] = useState<File | null>(null);
  const [fileInputKey, setFileInputKey] = useState(0);
  const [loading, setLoading] = useState(true);
  const [uploading, setUploading] = useState(false);
  const [uploadModalOpen, setUploadModalOpen] = useState(false);
  const [message, setMessage] = useState("");
  const [isError, setIsError] = useState(false);

  useEffect(() => {
    void loadImports();
  }, []);

  async function loadImports() {
    setLoading(true);
    const result = await apiRequest<FuelPriceLatestResponse>("/api/v1/stations/prices/latest");
    setLoading(false);

    if (!result.success || !result.data) {
      setIsError(true);
      setMessage(result.message || copy.loadError);
      return;
    }

    setImports(result.data.items);
    setPending(result.data.pending ?? []);
    setArizonaToday(result.data.arizonaToday ?? "");
    setInboxEvents(result.data.inboxEvents ?? []);
  }

  function inboxStatusLabel(event: FuelPriceInboxEvent) {
    if (event.status === "imported") {
      return copy.inboxImported;
    }
    if (event.status === "pending") {
      return copy.inboxPending;
    }
    if (event.status === "skipped") {
      return copy.inboxSkipped;
    }
    if (event.status === "no_attachment") {
      return copy.inboxNoAttachment;
    }
    return copy.inboxFailed;
  }

  function closeUploadModal() {
    if (uploading) {
      return;
    }
    setUploadModalOpen(false);
    setFile(null);
    setFileInputKey((value) => value + 1);
  }

  async function handleUpload() {
    if (!file) {
      setIsError(true);
      setMessage(copy.chooseFile);
      return;
    }

    setUploading(true);
    setMessage("");
    setIsError(false);
    const result = await apiUpload<FuelPriceImport>("/api/v1/stations/prices/upload", file);
    setUploading(false);

    if (!result.success || !result.data) {
      setIsError(true);
      setMessage(result.message || copy.loadError);
      return;
    }

    setFile(null);
    setFileInputKey((value) => value + 1);
    setUploadModalOpen(false);
    setIsError(false);
    setMessage(
      `${result.data.partnerLabel} · ${copy.effective} ${formatAppDate(result.data.effectiveOn)} · ${result.data.stationCount} ${copy.stations}, ${result.data.createdCount} ${copy.added}, ${result.data.updatedCount} ${copy.updated}`,
    );
    await loadImports();
  }

  return (
    <div className="space-y-4">
      {message ? <Alert variant={isError ? "error" : "success"}>{message}</Alert> : null}
      {loading ? <Spinner label={copy.loading} /> : null}
      {!loading ? (
        <div className="space-y-2">
          {arizonaToday ? (
            <p className="text-sm text-muted">
              {copy.arizonaToday} {formatAppDate(arizonaToday)}
            </p>
          ) : null}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <h2 className="text-base font-semibold tracking-tight text-foreground">{copy.latest}</h2>
            <Button type="button" disabled={uploading} onClick={() => setUploadModalOpen(true)}>
              {uploading ? copy.uploading : copy.upload}
            </Button>
          </div>
          {imports.length === 0 ? <Alert>{copy.empty}</Alert> : null}
          {imports.length > 0 ? (
            <div className="overflow-x-auto rounded-[var(--radius-xl)] border border-border bg-surface">
              <table className="min-w-full text-left text-sm">
                <thead className="bg-surface-muted text-xs font-medium tracking-wide text-muted uppercase">
                  <tr>
                    <th className="px-4 py-3 font-medium">{copy.partner}</th>
                    <th className="px-4 py-3 font-medium">{copy.fileLabel}</th>
                    <th className="px-4 py-3 font-medium">{copy.effective}</th>
                    <th className="px-4 py-3 font-medium">{copy.stations}</th>
                  </tr>
                </thead>
                <tbody>
                  {imports.map((item) => (
                    <tr key={item.partner} className="border-t border-border">
                      <td className="px-4 py-3 font-medium text-foreground">{item.partnerLabel}</td>
                      <td className="px-4 py-3 text-foreground">{item.fileName}</td>
                      <td className="px-4 py-3 text-foreground">
                        {formatAppDate(item.effectiveOn)}
                        {item.current ? ` · ${copy.current}` : ` · ${copy.waiting}`}
                      </td>
                      <td className="px-4 py-3 text-foreground">
                        {item.stationCount}
                        {item.missingLocationCount > 0
                          ? ` · ${item.missingLocationCount} ${copy.missingLocation}`
                          : ""}
                        {item.rejectedCount > 0 ? ` · ${item.rejectedCount} ${copy.skipped}` : ""}
                        {item.deactivatedCount > 0 ? ` · ${item.deactivatedCount} ${copy.deactivated}` : ""}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}
          {pending.length > 0 ? (
            <div className="space-y-2 pt-4">
              <h2 className="text-base font-semibold tracking-tight text-foreground">{copy.pendingTitle}</h2>
              {pending.map((item) => (
                <p key={`${item.partner}:${item.effectiveOn}`} className="text-sm text-foreground">
                  {item.partnerLabel} · {copy.effective} {formatAppDate(item.effectiveOn)} · {item.stationCount}{" "}
                  {copy.stations}
                </p>
              ))}
            </div>
          ) : null}
          <div className="space-y-2 pt-4">
            <h2 className="text-base font-semibold tracking-tight text-foreground">{copy.inboxTitle}</h2>
            {inboxEvents.length === 0 ? <Alert>{copy.inboxEmpty}</Alert> : null}
            {inboxEvents.length > 0 ? (
              <div className="overflow-x-auto rounded-[var(--radius-xl)] border border-border bg-surface">
                <table className="min-w-full text-left text-sm">
                  <thead className="bg-surface-muted text-xs font-medium tracking-wide text-muted uppercase">
                    <tr>
                      <th className="px-4 py-3 font-medium">{copy.fileLabel}</th>
                      <th className="px-4 py-3 font-medium">{copy.inboxStatus}</th>
                      <th className="px-4 py-3 font-medium">{copy.inboxProcessed}</th>
                    </tr>
                  </thead>
                  <tbody>
                    {inboxEvents.map((event) => (
                      <tr key={`${event.messageId}:${event.fileName}`} className="border-t border-border">
                        <td className="px-4 py-3 text-foreground">
                          <div>{event.fileName}</div>
                          {event.errorMessage ? (
                            <p className="mt-1 text-xs text-muted">{event.errorMessage}</p>
                          ) : null}
                        </td>
                        <td className="px-4 py-3 text-foreground">
                          {inboxStatusLabel(event)}
                          {event.status === "imported" && event.effectiveOn
                            ? ` · ${copy.effective} ${formatAppDate(event.effectiveOn)} · ${event.stationCount ?? 0} ${copy.stations}`
                            : ""}
                        </td>
                        <td className="px-4 py-3 text-foreground">{formatAppDate(event.processedAt)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}
      <FuelPriceUploadModal
        open={uploadModalOpen}
        onClose={closeUploadModal}
        file={file}
        fileInputKey={fileInputKey}
        uploading={uploading}
        onFileChange={setFile}
        onUpload={() => void handleUpload()}
        onInvalidFile={() => {
          setIsError(true);
          setMessage(copy.invalidFileType);
        }}
      />
    </div>
  );
}
