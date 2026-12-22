"use client";

import { LoadStatusBadge } from "@/components/tms/trip-context-row";
import { routeEnds } from "@/components/tms/trip-route-label";
import { tripAssignmentGlance, tripAssignmentGlanceSubtitle } from "@/components/tms/trip-assignment-glance";
import type { TripSidePanelChromeProps, TripSidePanelTab } from "@/components/tms/types";
import { text } from "@/constants/text";
import { cn } from "@/lib/utils";

function TabButton({
  active,
  label,
  badge,
  onClick,
}: {
  active: boolean;
  label: string;
  badge?: number;
  onClick: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        "relative flex-1 rounded-md px-2 py-1.5 text-xs font-semibold transition",
        active ? "bg-surface text-foreground shadow-sm" : "text-muted hover:text-foreground",
      )}
    >
      {label}
      {badge != null && badge > 0 ? (
        <span className="ml-1 inline-flex h-4 min-w-4 items-center justify-center rounded-full bg-amber-500 px-1 text-[10px] font-bold text-white">
          {badge > 9 ? "9+" : badge}
        </span>
      ) : null}
    </button>
  );
}

export default function TripSidePanelChrome({ trip, tab, onTabChange, issueCount }: TripSidePanelChromeProps) {
  const panel = text.tms.tripPanel;

  if (!trip) {
    return (
      <div className="shrink-0 border-b border-border bg-surface px-3 py-3">
        <p className="text-sm font-semibold text-foreground">{text.tms.tripPanel.selectLoadTitle}</p>
        <p className="mt-1 text-xs text-muted">{text.tms.tripPanel.selectLoadHint}</p>
      </div>
    );
  }

  const glance = tripAssignmentGlance(trip);
  const { load } = trip;
  const { origin, destination } = routeEnds(trip);
  const routeLine = destination ? `${origin} → ${destination}` : origin;

  function selectTab(next: TripSidePanelTab) {
    onTabChange(next);
  }

  return (
    <div className="shrink-0 border-b border-border bg-surface">
      <div className="px-3 pt-3 pb-2">
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="truncate text-sm font-semibold leading-snug text-foreground" title={routeLine}>
              {routeLine}
            </p>
            <p className="mt-0.5 truncate text-[11px] text-muted" title={tripAssignmentGlanceSubtitle(glance)}>
              {tripAssignmentGlanceSubtitle(glance)}
            </p>
          </div>
          <div className="flex shrink-0 flex-wrap items-center justify-end gap-1">
            {load.hot ? (
              <span className="rounded-full bg-amber-50 px-1.5 py-0.5 text-[10px] font-medium text-amber-800 ring-1 ring-amber-100 ring-inset">
                Hot
              </span>
            ) : null}
            <LoadStatusBadge status={load.status} />
          </div>
        </div>
      </div>

      <div className="flex gap-1 px-3 pb-2">
        <div className="flex flex-1 rounded-lg bg-surface-muted p-0.5 ring-1 ring-border/60">
          <TabButton
            active={tab === "trip"}
            label={panel.tabTrip}
            badge={issueCount}
            onClick={() => selectTab("trip")}
          />
          <TabButton active={tab === "fuel"} label={panel.tabFuel} onClick={() => selectTab("fuel")} />
        </div>
      </div>
    </div>
  );
}