"use client";

import { useEffect, useState } from "react";
import Button from "@/components/common/button";
import Modal from "@/components/common/modal";
import type { TripIssueIgnoreModalProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { cn } from "@/lib/utils";

export default function TripIssueIgnoreModal({
  open,
  loadSummary,
  submitting,
  onClose,
  onConfirm,
}: TripIssueIgnoreModalProps) {
  const copy = text.tms.issueIgnore;
  const [note, setNote] = useState("");

  useEffect(() => {
    if (open) {
      setNote("");
    }
  }, [open, loadSummary?.companyLoad]);

  return (
    <Modal
      open={open}
      onClose={() => {
        if (!submitting) {
          onClose();
        }
      }}
      title={copy.modalTitle}
      subtitle={copy.modalSubtitle}
      className="max-w-lg"
      footer={
        <div className="flex justify-end gap-2">
          <Button variant="secondary" disabled={submitting} onClick={onClose}>
            {copy.cancel}
          </Button>
          <Button
            type="button"
            disabled={submitting || note.trim().length < 3}
            onClick={() => onConfirm(note.trim())}
          >
            {submitting ? copy.ignoring : copy.confirm}
          </Button>
        </div>
      }
    >
      <div className="space-y-4 px-4 py-4">
        {loadSummary ? (
          <div className="rounded-xl border border-border bg-surface-muted/60 px-3 py-2.5">
            <p className="text-[10px] font-medium tracking-wide text-muted uppercase">{copy.loadLabel}</p>
            <p className="mt-1 text-sm font-semibold text-foreground">{loadSummary.routeLabel}</p>
            <p className="mt-0.5 text-xs text-muted">{loadSummary.companyLoad}</p>
          </div>
        ) : null}
        <div>
          <label htmlFor="load-ignore-note" className="section-label mb-2 block">
            {copy.noteLabel}
          </label>
          <textarea
            id="load-ignore-note"
            value={note}
            onChange={(event) => setNote(event.target.value)}
            placeholder={copy.notePlaceholder}
            rows={5}
            disabled={submitting}
            className={cn(
              "w-full resize-none rounded-[var(--radius-lg)] border border-border bg-surface px-3.5 py-3 text-sm leading-relaxed text-foreground outline-none transition",
              "placeholder:text-slate-400 focus:border-primary focus:ring-2 focus:ring-primary/10",
            )}
          />
        </div>
      </div>
    </Modal>
  );
}