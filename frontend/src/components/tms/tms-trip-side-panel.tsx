"use client";

import { useEffect, useState } from "react";
import Alert from "@/components/common/alert";
import Card from "@/components/common/card";
import Spinner from "@/components/common/spinner";
import SendToCopilotPanel from "@/components/tms/send-to-copilot-panel";
import TripSidePanelChrome from "@/components/tms/trip-side-panel-chrome";
import { TripSidePanelTripContent } from "@/components/tms/trip-context-detail-panel";
import TripRecommendationPanel from "@/components/tms/trip-recommendation-panel";
import type { TripSidePanelTab } from "@/components/tms/types";
import { text } from "@/constants/text";
import { formatPricePerGallon } from "@/lib/station-utils";
import { getTripLinkageIssues, loadCountsInIssuesFilter } from "@/lib/trip-linkage-status";
import type { InspectedMapStation } from "@/lib/trip-route-map-markers";
import type { Recommendation } from "@/types/recommendation";
import type { TripContext } from "@/types/tms";

type TmsTripSidePanelProps = {
  trip: TripContext | null;
  recommendation: Recommendation | null;
  loading: boolean;
  error: string | null;
  inspectedStation: InspectedMapStation | null;
  onClearInspectedStation: () => void;
  onCopilotSent?: () => Promise<void> | void;
  onTripUpdated?: () => void | Promise<void>;
  onRequestIgnore?: (trip: TripContext) => void;
};

function inspectedKindLabel(kind?: InspectedMapStation["kind"]) {
  switch (kind) {
    case "fill-now":
      return "Recommended on map";
    case "fill-then":
      return "Next fill";
    case "cheapest":
      return "Cheapest on route";
    case "in-range":
      return "In range";
    case "out-of-range":
      return "Ahead, out of range";
    default:
      return "Selected pin";
  }
}

function InspectedStationCard({
  station,
  onClear,
}: {
  station: InspectedMapStation;
  onClear: () => void;
}) {
  const place = [station.city, station.state].filter(Boolean).join(", ");

  return (
    <div className="rounded-[var(--radius-lg)] border border-primary/20 bg-primary-muted/60 px-3 py-2">
      <div className="flex items-start justify-between gap-2">
        <p className="section-label text-primary">{inspectedKindLabel(station.kind)}</p>
        <button
          type="button"
          onClick={onClear}
          className="text-[11px] font-medium text-muted transition hover:text-foreground"
        >
          Clear
        </button>
      </div>
      <p className="mt-1 truncate text-sm font-semibold text-foreground">{station.merchantDisplayName}</p>
      {place ? <p className="mt-0.5 truncate text-xs text-muted">{place}</p> : null}
      <div className="mt-1.5 flex flex-wrap gap-x-3 gap-y-0.5 text-xs text-muted">
        <span className="font-semibold text-success">{formatPricePerGallon(station.effectivePricePerGallon)}</span>
        {station.priceEffectiveOn ? <span>{text.map.priceDate(station.priceEffectiveOn)}</span> : null}
        {station.distanceAlongRouteMiles != null ? (
          <span>{text.map.milesFromTruck(station.distanceAlongRouteMiles.toFixed(0))}</span>
        ) : null}
        {station.detourMiles != null && station.detourMinutes != null ? (
          <span>{text.map.detourBadge(station.detourMiles.toFixed(1), String(station.detourMinutes))}</span>
        ) : null}
        {station.majorDetour ? <span className="font-semibold text-amber-800">{text.map.majorDetour}</span> : null}
      </div>
    </div>
  );
}

function pickDefaultTab(trip: TripContext | null, issueCount: number): TripSidePanelTab {
  if (!trip) {
    return "trip";
  }
  if (issueCount > 0) {
    return "trip";
  }
  return "fuel";
}

export default function TmsTripSidePanel({
  trip,
  recommendation,
  loading,
  error,
  inspectedStation,
  onClearInspectedStation,
  onCopilotSent,
  onTripUpdated,
  onRequestIgnore,
}: TmsTripSidePanelProps) {
  const issueCount = trip && loadCountsInIssuesFilter(trip) ? getTripLinkageIssues(trip).length : 0;
  const [tab, setTab] = useState<TripSidePanelTab>(() => pickDefaultTab(trip, issueCount));

  useEffect(() => {
    if (!trip) {
      setTab("trip");
      return;
    }
    const issues = getTripLinkageIssues(trip).length;
    setTab(pickDefaultTab(trip, issues));
    // Only reset tab when the user selects a different load.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- trip context refreshes in place
  }, [trip?.load.id]);

  const recommendedId = recommendation?.fuelPlan?.now?.relayLocationId;
  const showInspected = Boolean(inspectedStation && inspectedStation.relayLocationId !== recommendedId);
  const primaryIssue = trip ? getTripLinkageIssues(trip)[0] : undefined;
  const notReadyMessage = primaryIssue ? `${primaryIssue.title}. ${primaryIssue.action}` : undefined;

  return (
    <Card className="flex min-h-0 flex-col overflow-hidden p-0 lg:h-full">
      <TripSidePanelChrome trip={trip} tab={tab} onTabChange={setTab} issueCount={issueCount} />

      <div className="flex min-h-0 flex-1 flex-col overflow-hidden bg-surface-muted/30">
        {tab === "trip" ? (
          <div className="min-h-0 flex-1 overflow-y-auto overscroll-contain">
            {trip ? (
              <TripSidePanelTripContent
                trip={trip}
                onTripUpdated={onTripUpdated}
                onRequestIgnore={onRequestIgnore}
              />
            ) : null}
            {showInspected && inspectedStation ? (
              <div className="border-t border-border px-3 py-2">
                <InspectedStationCard station={inspectedStation} onClear={onClearInspectedStation} />
              </div>
            ) : null}
          </div>
        ) : (
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto overscroll-contain">
            {trip ? <SendToCopilotPanel trip={trip} onSent={onCopilotSent} /> : null}
            {trip?.fuelingEvent ? (
              <p className="px-4 pt-2 text-xs text-muted">
                {trip.fuelingEvent.status === "confirmed" && trip.fuelingEvent.gallons != null
                  ? text.map.fuelingConfirmed(trip.fuelingEvent.gallons.toFixed(0))
                  : trip.fuelingEvent.status === "unmatched"
                    ? text.map.fuelingUnmatched
                    : trip.fuelingEvent.status === "mapping_failed"
                      ? text.map.fuelingMappingFailed
                      : trip.fuelingEvent.majorDetour
                        ? text.map.majorDetour
                        : text.map.fuelingStarted}
              </p>
            ) : null}

            {loading ? (
              <div className="flex flex-1 items-center justify-center px-4 py-6">
                <Spinner label="Calculating fuel plan..." />
              </div>
            ) : error ? (
              <div className="space-y-2 px-4 py-3">
                <p className="text-sm font-semibold text-foreground">Fuel plan</p>
                <Alert variant="error">{error}</Alert>
              </div>
            ) : (
              <TripRecommendationPanel
                recommendation={recommendation}
                loading={false}
                error={null}
                embedded
                notReadyMessage={notReadyMessage}
              />
            )}
          </div>
        )}
      </div>
    </Card>
  );
}