"use client";

import { useState } from "react";
import Button from "@/components/common/button";
import type { TripIgnoredLoadPanelProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { restoreIgnoredTmsLoad } from "@/lib/tms-load-ignore-api";
import { formatAppDateTime } from "@/lib/app-time";
import type { TripIssueIgnore } from "@/types/tms";

function IgnoredMeta({ issueIgnore }: { issueIgnore: TripIssueIgnore }) {
  const copy = text.tms.issueIgnore;
  return (
    <p className="mt-1 text-xs text-muted">
      {copy.ignoredMeta(issueIgnore.ignoredByEmail, formatAppDateTime(issueIgnore.ignoredAt))}
    </p>
  );
}

export default function TripIgnoredLoadPanel({ trip, onRestored }: TripIgnoredLoadPanelProps) {
  const copy = text.tms.issueIgnore;
  const issueIgnore = trip.issueIgnore;
  const [restoring, setRestoring] = useState(false);
  const [note, setNote] = useState("");

  if (!issueIgnore?.active) {
    return null;
  }

  async function handleRestore() {
    setRestoring(true);
    const response = await restoreIgnoredTmsLoad(trip.load.id, note.trim() || undefined);
    setRestoring(false);

    if (response.success) {
      await onRestored?.();
    }
  }

  return (
    <div className="rounded-xl border border-slate-200 bg-slate-50/90 px-3 py-3 ring-1 ring-slate-200/80">
      <p className="text-sm font-semibold text-foreground">{copy.restoreTitle}</p>
      <p className="mt-0.5 text-xs text-muted">{copy.restoreHint}</p>
      <p className="mt-2 text-sm font-medium text-foreground">
        {trip.load.companyLoad || trip.load.openroadLoadId}
      </p>
      <p className="mt-1 text-xs leading-snug text-muted">{issueIgnore.note}</p>
      <IgnoredMeta issueIgnore={issueIgnore} />
      <textarea
        value={note}
        onChange={(event) => setNote(event.target.value)}
        placeholder={copy.restoreNotePlaceholder}
        rows={2}
        disabled={restoring}
        className="mt-3 w-full resize-none rounded-[var(--radius-lg)] border border-border bg-surface px-3 py-2 text-xs text-foreground outline-none focus:border-primary focus:ring-2 focus:ring-primary/10"
      />
      <Button type="button" size="sm" className="mt-2" disabled={restoring} onClick={() => void handleRestore()}>
        {restoring ? copy.restoring : copy.restoreButton}
      </Button>
    </div>
  );
}