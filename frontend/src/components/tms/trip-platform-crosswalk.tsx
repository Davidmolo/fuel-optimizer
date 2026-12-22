"use client";

import { TripPanelCard, TripPanelDivider, TripPanelSection } from "@/components/tms/trip-panel-primitives";
import TripTelemetrySummary from "@/components/tms/trip-telemetry-summary";
import type { TripPlatformCrosswalkProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { buildTripPlatformCrosswalk } from "@/lib/trip-platform-crosswalk";
import { cn } from "@/lib/utils";

function CrosswalkRows({ rows }: { rows: ReturnType<typeof buildTripPlatformCrosswalk>[number]["rows"] }) {
  const empty = text.tms.platformCrosswalk.empty;
  const panel = text.tms.tripPanel;

  return (
    <ul className="space-y-2">
      {rows.map((row) => {
        if (row.value === empty && !row.note) {
          return null;
        }

        const muted =
          row.value.includes("Not ") ||
          row.value === panel.unassigned ||
          row.value === panel.openroadUnitMissing ||
          row.value === panel.fleetUnitMissing;

        return (
          <li key={row.label}>
            <div className="grid grid-cols-[minmax(0,48%)_minmax(0,1fr)] gap-x-2 text-xs leading-snug">
              <span className="text-muted">{row.label}</span>
              <span className={cn("truncate text-right font-medium", muted ? "text-muted" : "text-foreground")} title={row.value}>
                {row.value}
              </span>
            </div>
            {row.note ? (
              <p
                className={cn(
                  "mt-1 text-[11px] leading-snug",
                  row.note === text.tms.platformCrosswalk.unitsAlign ? "text-emerald-700" : "text-amber-800",
                )}
              >
                {row.note}
              </p>
            ) : null}
          </li>
        );
      })}
    </ul>
  );
}

export default function TripPlatformCrosswalk({ trip }: TripPlatformCrosswalkProps) {
  const copy = text.tms.platformCrosswalk;
  const sections = buildTripPlatformCrosswalk(trip);
  const { vehicle } = trip;

  return (
    <TripPanelCard>
      <TripPanelSection className="pb-2">
        <p className="text-[11px] leading-snug text-muted">{copy.intro}</p>
      </TripPanelSection>
      {sections.map((section, index) => (
        <div key={section.title}>
          {index > 0 ? <TripPanelDivider /> : null}
          <TripPanelSection className={index === sections.length - 1 && !vehicle ? "pb-2.5" : undefined}>
            <p className="text-xs font-semibold text-foreground">{section.title}</p>
            <p className="mt-0.5 text-[11px] text-muted">{section.hint}</p>
            <div className="mt-2.5">
              <CrosswalkRows rows={section.rows} />
            </div>
            {section.title === copy.samsaraTitle && vehicle ? (
              <div className="mt-3 border-t border-border/70 pt-3">
                <TripTelemetrySummary vehicle={vehicle} variant="glance" />
              </div>
            ) : null}
          </TripPanelSection>
        </div>
      ))}
    </TripPanelCard>
  );
}