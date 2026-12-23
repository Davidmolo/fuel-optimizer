"use client";

import LoadIgnoreButton from "@/components/tms/load-ignore-button";
import TripIgnoredLoadPanel from "@/components/tms/trip-ignored-load-panel";
import TripLinkageAlerts from "@/components/tms/trip-linkage-alerts";
import TripPlatformCrosswalk from "@/components/tms/trip-platform-crosswalk";
import { TripPanelCard, TripPanelSection } from "@/components/tms/trip-panel-primitives";
import TripTelemetrySummary from "@/components/tms/trip-telemetry-summary";
import { routeEnds } from "@/components/tms/trip-route-label";
import { LoadStatusBadge } from "@/components/tms/trip-context-row";
import { text } from "@/constants/text";
import { formatAppDateTime } from "@/lib/app-time";
import {
  getTripLinkageIssues,
  getTripLoadListAttentionReason,
  loadCountsInIssuesFilter,
  loadIsIgnored,
} from "@/lib/trip-linkage-status";
import { cn } from "@/lib/utils";
import type { TripContext, TmsLoadDestination } from "@/types/tms";

type TripContextDetailPanelProps = {
  trip: TripContext | null;
  compact?: boolean;
};

function DetailField({ label, value }: { label: string; value?: string | number | null }) {
  if (!value) {
    return null;
  }

  return (
    <div>
      <p className="section-label">{label}</p>
      <p className="mt-1 text-sm text-foreground">{value}</p>
    </div>
  );
}

function TripFreightSummary({
  load,
  driver,
}: {
  load: TripContext["load"];
  driver: TripContext["driver"];
}) {
  const panel = text.tms.tripPanel;
  const headline = [load.commodity, load.equipment].filter(Boolean).join(" · ");
  const rows = [
    load.customerName ? { label: panel.customer, value: load.customerName } : null,
    load.customerLoad ? { label: panel.customerLoad, value: load.customerLoad } : null,
    driver?.team ? { label: panel.driverTeam, value: driver.team } : null,
  ].filter((row): row is { label: string; value: string } => Boolean(row));

  if (!headline && rows.length === 0) {
    return null;
  }

  return (
    <TripPanelCard>
      <TripPanelSection>
        <p className="section-label mb-2">{panel.customerFreight}</p>
        {headline ? <p className="text-sm font-semibold leading-snug text-foreground">{headline}</p> : null}
        {rows.length > 0 ? (
          <ul className={cn("space-y-1.5", headline && "mt-2.5")}>
            {rows.map((row) => (
              <li key={row.label} className="grid grid-cols-[minmax(0,42%)_minmax(0,1fr)] gap-x-2 text-xs leading-snug">
                <span className="text-muted">{row.label}</span>
                <span className="truncate text-right font-medium text-foreground">{row.value}</span>
              </li>
            ))}
          </ul>
        ) : null}
      </TripPanelSection>
    </TripPanelCard>
  );
}

export function TripSidePanelTripContent({
  trip,
  onTripUpdated,
  onRequestIgnore,
}: {
  trip: TripContext;
  onTripUpdated?: () => void | Promise<void>;
  onRequestIgnore?: (trip: TripContext) => void;
}) {
  const { load, driver } = trip;
  const linkageIssues = getTripLinkageIssues(trip);
  const ignored = loadIsIgnored(trip);
  const canIgnoreWholeLoad = loadCountsInIssuesFilter(trip);
  const issuesLabel =
    linkageIssues.length === 1
      ? text.tms.tripPanel.issue
      : linkageIssues.length > 0
        ? text.tms.tripPanel.issuesCount(linkageIssues.length)
        : text.tms.tripPanel.issue;

  return (
    <div className="space-y-3 px-3 py-3">
      {ignored ? (
        <TripIgnoredLoadPanel trip={trip} onRestored={onTripUpdated} />
      ) : canIgnoreWholeLoad || linkageIssues.length > 0 ? (
        <div className="min-w-0">
          <div className="mb-2 flex items-center justify-between gap-2">
            <p className="section-label">{issuesLabel}</p>
            {canIgnoreWholeLoad && onRequestIgnore ? (
              <LoadIgnoreButton onClick={() => onRequestIgnore(trip)} />
            ) : null}
          </div>
          {linkageIssues.length > 0 ? (
            <TripLinkageAlerts issues={linkageIssues} compact hideLabel />
          ) : (
            <p className="text-xs text-muted">{getTripLoadListAttentionReason(trip)}</p>
          )}
        </div>
      ) : null}

      <TripPlatformCrosswalk trip={trip} />

      <TripFreightSummary load={load} driver={driver} />

      {load.destinations.length > 0 ? (
        <TripPanelCard>
          <TripPanelSection className="pb-3">
            <TripStopTimeline trip={trip} compact embedded />
          </TripPanelSection>
        </TripPanelCard>
      ) : null}

    </div>
  );
}

export function TripWorkspaceHeader({
  trip,
  compact = false,
}: {
  trip: TripContext | null;
  compact?: boolean;
}) {
  if (!trip) {
    return (
      <div className={cn("px-4 py-3", !compact && "border-b border-border")}>
        <p className="text-sm font-semibold text-foreground">Select a load</p>
        <p className="mt-1 text-xs text-muted">Pick a trip on the left to see its route and fuel plan.</p>
      </div>
    );
  }

  const { load, driver, vehicle } = trip;
  const linkageIssues = getTripLinkageIssues(trip);
  const { origin, destination } = routeEnds(trip);
  if (compact) {
    return <TripSidePanelTripContent trip={trip} />;
  }

  return (
    <div className="border-b border-border px-4 py-3">
      <div className="flex flex-wrap items-start justify-between gap-2">
        <div className="min-w-0">
          <h2 className="text-sm font-semibold text-foreground">{load.routeLabel}</h2>
          <p className="mt-1 truncate text-xs text-muted">
            Load {load.companyLoad || load.openroadLoadId}
            {driver?.displayName ? ` · ${driver.displayName}` : " · Unassigned"}
            {load.truckUnit ? ` · Truck ${load.truckUnit}` : ""}
            {vehicle?.fuel ? ` · ${vehicle.fuel.percent}% fuel` : ""}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {load.hot ? (
            <span className="rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-medium text-amber-800 ring-1 ring-amber-100 ring-inset">
              Hot
            </span>
          ) : null}
          <LoadStatusBadge status={load.status} />
        </div>
      </div>

      {linkageIssues.length > 0 ? (
        <div className="mt-2">
          <TripLinkageAlerts issues={linkageIssues} />
        </div>
      ) : null}

      <details className="mt-2">
        <summary className="cursor-pointer text-xs font-medium text-primary">Trip details and stops</summary>
        <div className="mt-3">
          <TripContextDetailPanel trip={trip} />
        </div>
      </details>
    </div>
  );
}

function humanizeStopType(stopType: string) {
  return stopType
    .replaceAll("_", " ")
    .toLowerCase()
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

function formatStopAppointment(value?: string) {
  if (!value) {
    return null;
  }

  const dateOnly = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (dateOnly) {
    return `${dateOnly[2]}/${dateOnly[3]}/${dateOnly[1].slice(2)}`;
  }

  const formatted = formatAppDateTime(value);
  return formatted === "—" ? null : formatted;
}

function StopTimelineItem({
  destination,
  isLast,
  isActive,
  dense,
}: {
  destination: TmsLoadDestination;
  isLast: boolean;
  isActive: boolean;
  dense?: boolean;
}) {
  const panel = text.tms.tripPanel;
  const place = [destination.city, destination.stateCode].filter(Boolean).join(", ");
  const appointment = formatStopAppointment(destination.appointmentDate);
  const stopLabel = humanizeStopType(destination.stopType);

  return (
    <li className="flex gap-2">
      <div className="flex flex-col items-center pt-0.5">
        <span
          className={cn(
            "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold",
            destination.completed && "bg-surface-muted text-muted ring-1 ring-border/80",
            !destination.completed && isActive && "bg-primary text-white",
            !destination.completed && !isActive && "bg-background text-muted ring-1 ring-border/80",
          )}
        >
          {destination.position}
        </span>
        {!isLast ? <span className="my-1 w-px min-h-4 flex-1 bg-border/70" aria-hidden /> : null}
      </div>
      <div className={cn("min-w-0 flex-1", !isLast && "pb-0.5")}>
        <p className="text-[10px] font-medium tracking-wide text-muted uppercase">{stopLabel}</p>
        {destination.companyName ? (
          <p
            className={cn(
              "mt-0.5 text-xs font-semibold leading-snug text-foreground",
              dense && "line-clamp-2",
              destination.completed && "font-medium text-muted",
            )}
          >
            {destination.companyName}
          </p>
        ) : null}
        <p className={cn("mt-0.5 text-[11px] leading-snug text-muted", destination.completed && "opacity-90")}>
          {place || panel.locationPending}
        </p>
        {appointment ? (
          <p className="mt-0.5 text-[11px] text-muted">
            {panel.appt}{" "}
            <span className="font-medium text-foreground/90">{appointment}</span>
          </p>
        ) : null}
        {destination.timeIn ? (
          <p className="mt-0.5 text-[11px] text-muted">
            {panel.arrived} {formatAppDateTime(destination.timeIn)}
          </p>
        ) : null}
        {destination.timeOut ? (
          <p className="mt-0.5 text-[11px] text-muted">
            {panel.departed} {formatAppDateTime(destination.timeOut)}
          </p>
        ) : null}
      </div>
    </li>
  );
}

export function TripStopTimeline({
  trip,
  compact = false,
  embedded = false,
}: {
  trip: TripContext;
  compact?: boolean;
  embedded?: boolean;
}) {
  const stops = trip.load.destinations;
  if (stops.length === 0) {
    return null;
  }

  const nextStopIndex = stops.findIndex((stop) => !stop.completed);
  const dense = compact || embedded;

  return (
    <div className={compact && !embedded ? undefined : !embedded ? "mt-2" : undefined}>
      <p className={cn("section-label", embedded ? "mb-2" : "mb-0")}>{text.tms.tripPanel.stops}</p>
      {trip.load.pickupState ? (
        <p className="mb-2 text-xs font-medium text-foreground">{text.tms.tripPanel.pickupState[trip.load.pickupState]}</p>
      ) : null}
      <ol className={cn("list-none", embedded ? "space-y-3" : "mt-2 space-y-3")}>
        {stops.map((destination, index) => (
          <StopTimelineItem
            key={`${trip.load.openroadLoadId}-${destination.position}`}
            destination={destination}
            isLast={index === stops.length - 1}
            isActive={index === nextStopIndex}
            dense={dense}
          />
        ))}
      </ol>
    </div>
  );
}

export default function TripContextDetailPanel({ trip, compact = false }: TripContextDetailPanelProps) {
  if (!trip) {
    return <p className="text-sm text-muted">Select an active load to inspect route stops.</p>;
  }

  const { load, driver, vehicle } = trip;
  const linkageIssues = getTripLinkageIssues(trip);

  return (
    <div className={cn("space-y-4", compact && "space-y-3")}>
      {linkageIssues.length > 0 ? <TripLinkageAlerts issues={linkageIssues} compact={compact} /> : null}

      <div className={cn("grid gap-3", compact ? "grid-cols-2 gap-2" : "sm:grid-cols-2")}>
        <DetailField label="Company load" value={load.companyLoad} />
        <DetailField label="Customer load" value={load.customerLoad} />
        <DetailField label={text.tms.tripPanel.driver} value={driver?.displayName} />
        <DetailField label={text.tms.tripPanel.driverTeam} value={driver?.team} />
        <DetailField label={text.tms.tripPanel.openroadUnit} value={load.truckUnit} />
        <DetailField label={text.tms.tripPanel.fleetUnit} value={vehicle?.unitNumber} />
        <DetailField label="Equipment" value={load.equipment} />
        <DetailField label="Commodity" value={load.commodity} />
        <DetailField label="Customer" value={load.customerName} />
      </div>

      <TripTelemetrySummary vehicle={vehicle} compact={compact} />

      <TripStopTimeline trip={trip} />
    </div>
  );
}
