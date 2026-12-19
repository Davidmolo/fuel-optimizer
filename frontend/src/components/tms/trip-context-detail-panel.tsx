import TripLinkageAlerts from "@/components/tms/trip-linkage-alerts";
import {
  TripPanelCard,
  TripPanelDisclosure,
  TripPanelDivider,
  TripPanelSection,
  TripStat,
} from "@/components/tms/trip-panel-primitives";
import TripTelemetrySummary from "@/components/tms/trip-telemetry-summary";
import { routeEnds } from "@/components/tms/trip-route-label";
import { LoadStatusBadge } from "@/components/tms/trip-context-row";
import { text } from "@/constants/text";
import { formatAppDateTime } from "@/lib/app-time";
import { getTripLinkageIssues } from "@/lib/trip-linkage-status";
import { cn } from "@/lib/utils";
import type { TripContext } from "@/types/tms";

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

function FreightDetailRow({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-[11px] text-muted">{label}</dt>
      <dd className="truncate text-xs font-medium text-foreground">{value}</dd>
    </>
  );
}

export function TripSidePanelTripContent({ trip }: { trip: TripContext }) {
  const { load, driver, vehicle } = trip;
  const linkageIssues = getTripLinkageIssues(trip);
  const panel = text.tms.tripPanel;
  const loadId = String(load.companyLoad || load.openroadLoadId);
  const driverLabel = driver?.displayName || panel.unassigned;
  const truckLabel = load.truckUnit ? String(load.truckUnit) : panel.noTruck;

  const freightRows = [
    load.customerLoad ? { label: panel.customerLoad, value: load.customerLoad } : null,
    driver?.team ? { label: panel.driverTeam, value: driver.team } : null,
    load.customerName ? { label: panel.customer, value: load.customerName } : null,
    load.commodity ? { label: panel.commodity, value: load.commodity } : null,
    load.equipment ? { label: panel.equipment, value: load.equipment } : null,
  ].filter((row): row is { label: string; value: string } => Boolean(row));

  const freightPreview = [
    load.commodity,
    load.equipment,
    load.customerName,
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div className="space-y-3 px-3 py-3">
      {linkageIssues.length > 0 ? <TripLinkageAlerts issues={linkageIssues} compact /> : null}

      <TripPanelCard>
        <TripPanelSection>
          <div className="grid grid-cols-3 gap-2">
            <TripStat label={panel.load} value={loadId} />
            <TripStat label={panel.truck} value={truckLabel} />
            <TripStat label={panel.driver} value={driverLabel} />
          </div>
        </TripPanelSection>

        {freightRows.length > 0 ? (
          <>
            <TripPanelDivider />
            <TripPanelDisclosure summary={panel.customerFreight} preview={freightPreview || undefined} defaultOpen={false}>
              <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-2">
                {freightRows.map((row) => (
                  <FreightDetailRow key={row.label} label={row.label} value={row.value} />
                ))}
              </dl>
            </TripPanelDisclosure>
          </>
        ) : null}

        {load.destinations.length > 0 ? (
          <>
            <TripPanelDivider />
            <TripPanelSection className="pb-3">
              <TripStopTimeline trip={trip} compact embedded />
            </TripPanelSection>
          </>
        ) : null}
      </TripPanelCard>

      <TripTelemetrySummary vehicle={vehicle} variant="glance" />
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

function formatAppointment(value?: string) {
  if (!value) {
    return null;
  }

  const date = new Date(value);
  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return formatAppDateTime(value);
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

  return (
    <div className={compact && !embedded ? undefined : !embedded ? "mt-2" : undefined}>
      <p className={cn("section-label", embedded ? "mb-2" : "mb-0")}>{text.tms.tripPanel.stops}</p>
      <div className={embedded ? undefined : "mt-2"}>
        {stops.map((destination, index) => {
          const appointment = formatAppointment(destination.appointmentDate);
          const place = [destination.city, destination.stateCode].filter(Boolean).join(", ");

          return (
            <div key={`${trip.load.openroadLoadId}-${destination.position}`} className="flex gap-2.5">
              <div className="flex flex-col items-center">
                <span
                  className={cn(
                    "flex h-5 w-5 shrink-0 items-center justify-center rounded-full text-[10px] font-bold text-white",
                    destination.completed ? "bg-nav-icon" : "bg-primary",
                  )}
                >
                  {destination.position}
                </span>
                {index < stops.length - 1 ? <span className="my-1 w-px min-h-3 flex-1 bg-border" /> : null}
              </div>
              <div className={cn("min-w-0 flex-1", index < stops.length - 1 && "pb-2.5")}>
                <div className="flex items-center justify-between gap-2">
                  <p className="truncate text-sm font-medium capitalize text-foreground">
                    {destination.stopType.replaceAll("_", " ")}
                    {destination.companyName ? ` · ${destination.companyName}` : ""}
                  </p>
                  <span
                    className={cn(
                      "shrink-0 rounded-md px-1.5 py-0.5 text-[10px] font-medium",
                      destination.completed ? "bg-surface-muted text-muted" : "bg-primary/10 text-primary",
                    )}
                  >
                    {destination.completed ? "Done" : "Next"}
                  </span>
                </div>
                <p className="mt-0.5 truncate text-xs text-muted">
                  {place || "Location pending"}
                  {appointment ? ` · ${appointment}` : ""}
                </p>
              </div>
            </div>
          );
        })}
      </div>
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
        <DetailField label="Driver" value={driver?.displayName} />
        <DetailField label="Driver team" value={driver?.team} />
        <DetailField label="Truck" value={load.truckUnit} />
        <DetailField label="Equipment" value={load.equipment} />
        <DetailField label="Commodity" value={load.commodity} />
        <DetailField label="Customer" value={load.customerName} />
      </div>

      <TripTelemetrySummary vehicle={vehicle} compact={compact} />

      <TripStopTimeline trip={trip} />
    </div>
  );
}
