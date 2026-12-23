import FleetFreshnessBadge from "@/components/fleet/fleet-freshness-badge";
import FleetFuelBar from "@/components/fleet/fleet-fuel-bar";
import type { TripTelemetrySummaryProps } from "@/components/tms/types";
import { text } from "@/constants/text";
import { formatFleetRelativeAge, formatFleetTimestamp } from "@/lib/fleet-utils";
import { cn } from "@/lib/utils";
import type { ReactNode } from "react";
import type { TelemetryFreshness } from "@/types/fleet";

function gpsMotionLabel(gps?: { headingDegrees?: number; speedMilesPerHour?: number }) {
  const speed = gps?.speedMilesPerHour ?? 0;
  if (speed > 5 && Number.isFinite(gps?.headingDegrees)) {
    return text.tms.tripPanel.moving(speed.toFixed(0), Number(gps?.headingDegrees).toFixed(0));
  }

  return text.tms.tripPanel.parked;
}

function readingMeta(recordedAt?: string) {
  if (!recordedAt) {
    return text.tms.tripPanel.notReported;
  }

  return text.tms.tripPanel.readingAge(formatFleetRelativeAge(recordedAt), formatFleetTimestamp(recordedAt));
}

function EngineStateBadge({ state }: { state: "Off" | "On" | "Idle" }) {
  return (
    <span
      className={cn(
        "inline-flex rounded-full px-2 py-0.5 text-[11px] font-medium ring-1 ring-inset",
        state === "On" && "bg-emerald-50 text-emerald-800 ring-emerald-100",
        state === "Idle" && "bg-amber-50 text-amber-800 ring-amber-100",
        state === "Off" && "bg-slate-100 text-slate-700 ring-slate-200",
      )}
    >
      {text.tms.tripPanel.engineState[state]}
    </span>
  );
}

function FreshnessDot({ freshness }: { freshness: TelemetryFreshness }) {
  const tone =
    freshness === "live"
      ? "bg-emerald-500"
      : freshness === "held"
        ? "bg-sky-500"
        : freshness === "stale"
          ? "bg-amber-500"
          : "bg-slate-300";

  return <span className={cn("inline-block h-1.5 w-1.5 rounded-full", tone)} aria-hidden />;
}

function GlanceCell({
  label,
  primary,
  secondary,
  freshness,
  warning,
}: {
  label: string;
  primary: string;
  secondary: string;
  freshness?: TelemetryFreshness;
  warning?: boolean;
}) {
  return (
    <div className="flex min-w-0 flex-col rounded-lg border border-border bg-surface px-2 py-1.5">
      <div className="flex items-center justify-between gap-1">
        <p className={cn("truncate text-base font-semibold tabular-nums leading-tight", warning && "text-amber-700")}>
          {primary}
        </p>
        {freshness ? <FreshnessDot freshness={freshness} /> : null}
      </div>
      <p className="mt-0.5 truncate text-[10px] font-medium tracking-wide text-muted uppercase">{label}</p>
      <p className="mt-0.5 truncate text-[10px] text-muted">{secondary}</p>
    </div>
  );
}

function TelemetryRow({
  label,
  compact,
  children,
  meta,
}: {
  label: string;
  compact?: boolean;
  children: ReactNode;
  meta?: string;
}) {
  return (
    <div
      className={cn(
        "grid gap-x-2 gap-y-1",
        compact ? "grid-cols-[3.25rem_minmax(0,1fr)]" : "sm:grid-cols-[4rem_minmax(0,1fr)]",
      )}
    >
      <p className="section-label pt-0.5">{label}</p>
      <div className="min-w-0">
        {children}
        {meta ? <p className="mt-0.5 truncate text-[11px] text-muted">{meta}</p> : null}
      </div>
    </div>
  );
}

function TelemetryGlance({ vehicle }: { vehicle: NonNullable<TripTelemetrySummaryProps["vehicle"]> }) {
  const panel = text.tms.tripPanel;
  const gpsLabel =
    vehicle.gps?.formattedLocation ||
    (vehicle.gps ? `${vehicle.gps.latitude.toFixed(4)}, ${vehicle.gps.longitude.toFixed(4)}` : panel.notReported);

  const fuelPrimary = vehicle.fuel ? `${vehicle.fuel.percent}%` : "—";
  const fuelSecondary = vehicle.fuel ? formatFleetRelativeAge(vehicle.fuel.recordedAt) : panel.notReported;

  const enginePrimary = vehicle.engine ? panel.engineState[vehicle.engine.state] : "—";
  const engineSecondary = vehicle.engine ? formatFleetRelativeAge(vehicle.engine.recordedAt) : panel.notReported;

  const gpsPrimary = vehicle.gps ? text.fleet.freshness[vehicle.gps.freshness] : "—";
  const gpsSecondary = vehicle.gps ? formatFleetRelativeAge(vehicle.gps.recordedAt) : panel.notReported;

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-3 gap-1.5">
        <GlanceCell
          label={panel.fuel}
          primary={fuelPrimary}
          secondary={fuelSecondary}
          freshness={vehicle.fuel?.freshness}
          warning={vehicle.fuel?.isLow}
        />
        <GlanceCell label={panel.engine} primary={enginePrimary} secondary={engineSecondary} />
        <GlanceCell label={panel.gps} primary={gpsPrimary} secondary={gpsSecondary} freshness={vehicle.gps?.freshness} />
      </div>

      <details className="group rounded-lg border border-border bg-background">
        <summary className="cursor-pointer list-none px-2.5 py-2 text-xs font-medium text-primary marker:content-none [&::-webkit-details-marker]:hidden">
          {panel.samsaraDetails}
        </summary>
        <div className="space-y-2.5 border-t border-border px-2.5 pb-2.5 pt-2">
          <TelemetryRow label={panel.fuel} compact meta={vehicle.fuel ? readingMeta(vehicle.fuel.recordedAt) : panel.notReported}>
            {vehicle.fuel ? (
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <FleetFuelBar percent={vehicle.fuel.percent} isLow={vehicle.fuel.isLow} />
                <FleetFreshnessBadge freshness={vehicle.fuel.freshness} />
              </div>
            ) : (
              <p className="text-sm text-muted">{panel.notReported}</p>
            )}
          </TelemetryRow>
          <TelemetryRow label={panel.gps} compact meta={vehicle.gps ? readingMeta(vehicle.gps.recordedAt) : panel.notReported}>
            {vehicle.gps ? (
              <div className="space-y-1">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <FleetFreshnessBadge freshness={vehicle.gps.freshness} />
                </div>
                <p className="text-xs leading-snug text-foreground">{gpsLabel}</p>
                <p className="text-[11px] text-muted">{gpsMotionLabel(vehicle.gps)}</p>
              </div>
            ) : (
              <p className="text-sm text-muted">{panel.notReported}</p>
            )}
          </TelemetryRow>
          <TelemetryRow
            label={panel.engine}
            compact
            meta={vehicle.engine ? readingMeta(vehicle.engine.recordedAt) : panel.notReported}
          >
            {vehicle.engine ? (
              <EngineStateBadge state={vehicle.engine.state} />
            ) : (
              <p className="text-sm text-muted">{panel.notReported}</p>
            )}
          </TelemetryRow>
        </div>
      </details>
    </div>
  );
}

export default function TripTelemetrySummary({
  vehicle,
  compact = false,
  variant = "rows",
}: TripTelemetrySummaryProps) {
  const panel = text.tms.tripPanel;

  if (!vehicle) {
    return <p className="text-xs text-muted">{panel.notReported}</p>;
  }

  if (variant === "glance" || compact) {
    return <TelemetryGlance vehicle={vehicle} />;
  }

  const gpsLabel =
    vehicle.gps?.formattedLocation ||
    (vehicle.gps ? `${vehicle.gps.latitude.toFixed(4)}, ${vehicle.gps.longitude.toFixed(4)}` : panel.notReported);

  return (
    <div className={cn("rounded-[var(--radius-lg)] border border-border bg-surface-muted/80", "space-y-3 px-3 py-2.5")}>
      <p className="section-label text-muted">{panel.samsara}</p>

      <TelemetryRow label={panel.fuel} meta={vehicle.fuel ? readingMeta(vehicle.fuel.recordedAt) : panel.notReported}>
        {vehicle.fuel ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <FleetFuelBar percent={vehicle.fuel.percent} isLow={vehicle.fuel.isLow} />
            <FleetFreshnessBadge freshness={vehicle.fuel.freshness} />
          </div>
        ) : (
          <p className="text-sm text-muted">{panel.notReported}</p>
        )}
      </TelemetryRow>

      <TelemetryRow label={panel.gps} meta={vehicle.gps ? readingMeta(vehicle.gps.recordedAt) : panel.notReported}>
        {vehicle.gps ? (
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <p className="min-w-0 flex-1 truncate text-sm text-foreground">{gpsLabel}</p>
            <FleetFreshnessBadge freshness={vehicle.gps.freshness} />
            <p className="w-full text-[11px] text-muted">{gpsMotionLabel(vehicle.gps)}</p>
          </div>
        ) : (
          <p className="text-sm text-muted">{panel.notReported}</p>
        )}
      </TelemetryRow>

      <TelemetryRow label={panel.engine} meta={vehicle.engine ? readingMeta(vehicle.engine.recordedAt) : panel.notReported}>
        {vehicle.engine ? (
          <EngineStateBadge state={vehicle.engine.state} />
        ) : (
          <p className="text-sm text-muted">{panel.notReported}</p>
        )}
      </TelemetryRow>
    </div>
  );
}