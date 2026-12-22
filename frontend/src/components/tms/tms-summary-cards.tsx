import { text } from "@/constants/text";
import {
  loadCountsInIssuesFilter,
  loadIsMissingCopilotTrip,
  loadIsReadyToSend,
  loadShowsInIgnoreFilter,
} from "@/lib/trip-linkage-status";
import { cn } from "@/lib/utils";
import type { TripContext } from "@/types/tms";

export type TmsLoadFilter = "all" | "ready" | "notOnCopilot" | "attention" | "ignore";

type TmsSummaryCardsProps = {
  trips: TripContext[];
  activeFilter: TmsLoadFilter;
  onFilterChange: (filter: TmsLoadFilter) => void;
  className?: string;
};

export default function TmsSummaryCards({
  trips,
  activeFilter,
  onFilterChange,
  className,
}: TmsSummaryCardsProps) {
  const readyCount = trips.filter(loadIsReadyToSend).length;
  const notOnCopilotCount = trips.filter(loadIsMissingCopilotTrip).length;
  const attentionCount = trips.filter(loadCountsInIssuesFilter).length;
  const ignoreCount = trips.filter(loadShowsInIgnoreFilter).length;
  const chips: Array<{ id: TmsLoadFilter; label: string; value: number; hint: string }> = [
    { id: "all", label: text.tms.filters.all, value: trips.length, hint: text.tms.filters.allHint },
    { id: "ready", label: text.tms.filters.ready, value: readyCount, hint: text.tms.filters.readyHint },
    {
      id: "notOnCopilot",
      label: text.tms.filters.notOnCopilot,
      value: notOnCopilotCount,
      hint: text.tms.filters.notOnCopilotHint,
    },
    {
      id: "attention",
      label: text.tms.filters.attention,
      value: attentionCount,
      hint: text.tms.filters.attentionHint,
    },
    {
      id: "ignore",
      label: text.tms.filters.ignore,
      value: ignoreCount,
      hint: text.tms.filters.ignoreHint,
    },
  ];

  return (
    <div
      role="tablist"
      aria-label="Filter loads"
      className={cn(
        "flex min-w-0 items-center gap-1 overflow-x-auto rounded-full border border-border bg-surface p-1",
        className,
      )}
    >
      {chips.map((chip) => {
        const active = activeFilter === chip.id;

        return (
          <button
            key={chip.id}
            type="button"
            role="tab"
            aria-selected={active}
            title={chip.hint}
            onClick={() => onFilterChange(chip.id)}
            className={cn(
              "inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-xs font-medium whitespace-nowrap transition",
              active
                ? chip.id === "attention"
                  ? "bg-amber-500 text-white shadow-sm"
                  : chip.id === "ignore"
                    ? "bg-slate-600 text-white shadow-sm"
                    : chip.id === "ready"
                      ? "bg-emerald-600 text-white shadow-sm"
                      : chip.id === "notOnCopilot"
                        ? "bg-sky-600 text-white shadow-sm"
                        : "bg-primary text-white shadow-sm"
                : "text-muted hover:bg-surface-muted hover:text-foreground",
            )}
          >
            <span className="tabular-nums font-semibold">{chip.value}</span>
            {chip.label}
          </button>
        );
      })}
    </div>
  );
}
