"use client";

import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import Alert from "@/components/common/alert";
import Spinner from "@/components/common/spinner";
import DashboardShell from "@/components/dashboard/dashboard-shell";
import TmsLoadListPanel from "@/components/tms/tms-load-list-panel";
import TmsCopilotAssetsSync from "@/components/tms/tms-copilot-assets-sync";
import TmsSummaryCards, { type TmsLoadFilter } from "@/components/tms/tms-summary-cards";
import TripIssueIgnoreModal from "@/components/tms/trip-issue-ignore-modal";
import TmsTripSidePanel from "@/components/tms/tms-trip-side-panel";
import TripRouteMap from "@/components/tms/trip-route-map";
import SyncStatusLine from "@/components/jobs/sync-status-line";
import { text } from "@/constants/text";
import { apiRequest } from "@/lib/api";
import { getAuthSession, subscribeAuthSession } from "@/lib/auth-session";
import { cn } from "@/lib/utils";
import type { InspectedMapStation } from "@/lib/trip-route-map-markers";
import {
  loadCountsInIssuesFilter,
  loadIsMissingCopilotTrip,
  loadIsReadyToSend,
  loadShowsInIgnoreFilter,
} from "@/lib/trip-linkage-status";
import {
  EMPTY_TMS_LOAD_FILTERS,
  normalizeLoadFilters,
  tripMatchesLoadFilters,
} from "@/lib/tms-load-filters";
import { ignoreTmsLoad } from "@/lib/tms-load-ignore-api";
import { usePersistedBoolean, usePersistedJson } from "@/lib/use-persisted-state";
import { newerTripGps, useSelectedTripRefresh } from "@/hooks/use-selected-trip-refresh";
import type { Recommendation } from "@/types/recommendation";
import type { TripContext, TripContextListResponse } from "@/types/tms";

function readAuthRole() {
  return getAuthSession()?.role ?? "";
}

export default function TmsPage() {
  const userRole = useSyncExternalStore(subscribeAuthSession, readAuthRole, () => "");
  const isAdmin = userRole === "admin";
  const [data, setData] = useState<TripContextListResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedTrip, setSelectedTrip] = useState<TripContext | null>(null);
  const [recommendation, setRecommendation] = useState<Recommendation | null>(null);
  const [recommendationLoading, setRecommendationLoading] = useState(false);
  const [recommendationError, setRecommendationError] = useState<string | null>(null);
  const [loadFilter, setLoadFilter] = useState<TmsLoadFilter>("all");
  const [loadSearch, setLoadSearch] = useState("");
  const [ignoreTarget, setIgnoreTarget] = useState<TripContext | null>(null);
  const [ignoringLoad, setIgnoringLoad] = useState(false);
  const [storedLoadFilters, setStoredLoadFilters] = usePersistedJson(
    "tms:load-list-filters",
    EMPTY_TMS_LOAD_FILTERS,
  );
  const loadListFilters = useMemo(() => normalizeLoadFilters(storedLoadFilters), [storedLoadFilters]);
  const [inspectedStation, setInspectedStation] = useState<InspectedMapStation | null>(null);
  const [loadListOpen, setLoadListOpen] = usePersistedBoolean("tms:load-list-open", true);

  const loadTripContexts = useCallback(async () => {
    setError(null);
    setLoading(true);

    try {
      const response = await apiRequest<TripContextListResponse>("/api/v1/tms/trip-context");
      if (!response.success || !response.data) {
        throw new Error(response.message || "Failed to load trip contexts");
      }

      setData(response.data);
      setSelectedTrip((current) => {
        if (!current) {
          return response.data?.items[0] ?? null;
        }

        const next =
          response.data?.items.find((item) => item.load.id === current.load.id) ?? response.data?.items[0] ?? null;
        return next ? newerTripGps(current, next) : null;
      });
    } catch (loadError) {
      setError(loadError instanceof Error ? loadError.message : "Failed to load trip contexts");
    } finally {
      setLoading(false);
    }
  }, []);

  const refreshTripContextsQuiet = useCallback(async () => {
    try {
      const response = await apiRequest<TripContextListResponse>("/api/v1/tms/trip-context");
      if (!response.success || !response.data) {
        return false;
      }

      setData(response.data);
      setSelectedTrip((current) => {
        if (!current) {
          return response.data?.items[0] ?? null;
        }

        const next =
          response.data?.items.find((item) => item.load.id === current.load.id) ?? response.data?.items[0] ?? null;
        return next ? newerTripGps(current, next) : null;
      });
      return true;
    } catch {
      return false;
    }
  }, []);

  useEffect(() => {
    void loadTripContexts();
  }, [loadTripContexts]);

  const mergeSelectedTrip = useCallback((trip: TripContext) => {
    setSelectedTrip((current) => (current?.load.id === trip.load.id ? newerTripGps(current, trip) : current));
    setData((current) =>
      current
        ? {
            ...current,
            items: current.items.map((item) => (item.load.id === trip.load.id ? newerTripGps(item, trip) : item)),
          }
        : current,
    );
  }, []);

  useSelectedTripRefresh(selectedTrip?.load.id, mergeSelectedTrip);

  const handleCopilotAssetsSynced = useCallback(
    () => refreshTripContextsQuiet(),
    [refreshTripContextsQuiet],
  );

  const handleRequestIgnoreLoad = useCallback((trip: TripContext) => {
    setIgnoreTarget(trip);
  }, []);

  const confirmIgnoreLoad = useCallback(
    async (note: string) => {
      if (!ignoreTarget) {
        return;
      }
      setIgnoringLoad(true);
      const response = await ignoreTmsLoad(ignoreTarget.load.id, note);
      setIgnoringLoad(false);
      if (response.success) {
        setIgnoreTarget(null);
        await refreshTripContextsQuiet();
      }
    },
    [ignoreTarget, refreshTripContextsQuiet],
  );

  useEffect(() => {
    let cancelled = false;
    const trip = selectedTrip;

    setRecommendation(null);
    setRecommendationError(null);

    if (!trip) {
      setRecommendationLoading(false);
      return;
    }

    if (!trip.load.truckUnit || !trip.linkage.isReadyForRecommendation) {
      setRecommendationLoading(false);
      return;
    }

    const loadId = trip.load.id;
    setRecommendationLoading(true);

    async function loadRecommendationForTrip() {
      try {
        const response = await apiRequest<Recommendation>(
          `/api/v1/recommendations/${encodeURIComponent(loadId)}`,
        );
        if (cancelled) {
          return;
        }

        if (!response.success || !response.data) {
          throw new Error(response.message || "Failed to load fuel recommendation");
        }

        setRecommendation(response.data);
      } catch (loadError) {
        if (cancelled) {
          return;
        }

        setRecommendation(null);
        setRecommendationError(
          loadError instanceof Error ? loadError.message : "Failed to load fuel recommendation",
        );
      } finally {
        if (!cancelled) {
          setRecommendationLoading(false);
        }
      }
    }

    void loadRecommendationForTrip();

    return () => {
      cancelled = true;
    };
  }, [selectedTrip?.load.id, selectedTrip?.load.truckUnit, selectedTrip?.linkage.isReadyForRecommendation]);

  const recommendationMatchesSelection = Boolean(
    recommendation && selectedTrip && recommendation.tripContext.load.id === selectedTrip.load.id,
  );

  const highlightStationIds = useMemo(() => {
    if (!recommendation || !recommendationMatchesSelection) {
      return [];
    }

    const ids = new Set<string>();

    const needsFuelStop = Boolean(
      recommendation.fuelPlan?.now || recommendation.fuelPlan?.stops?.length,
    );
    if (needsFuelStop && recommendation.primary?.relayLocationId) {
      ids.add(recommendation.primary.relayLocationId);
    }

    const planStops = recommendation.fuelPlan?.stops?.length
      ? recommendation.fuelPlan.stops
      : [recommendation.fuelPlan?.now, recommendation.fuelPlan?.then];
    for (const stop of planStops) {
      if (stop?.relayLocationId) {
        ids.add(stop.relayLocationId);
      }
    }

    return [...ids];
  }, [recommendation, recommendationMatchesSelection]);

  const trips = useMemo(() => data?.items ?? [], [data]);

  const matchesReadinessAndSearch = useCallback(
    (trip: TripContext) => {
      if (loadFilter === "ready" && !loadIsReadyToSend(trip)) {
        return false;
      }

      if (loadFilter === "notOnCopilot" && !loadIsMissingCopilotTrip(trip)) {
        return false;
      }

      if (loadFilter === "attention" && !loadCountsInIssuesFilter(trip)) {
        return false;
      }

      if (loadFilter === "ignore" && !loadShowsInIgnoreFilter(trip)) {
        return false;
      }

      const query = loadSearch.trim().toLowerCase();
      if (!query) {
        return true;
      }

      const haystack = [
        trip.load.routeLabel,
        trip.load.companyLoad,
        trip.load.customerLoad,
        trip.load.customerName,
        trip.load.truckUnit,
        trip.load.commodity,
        trip.load.status,
        trip.driver?.displayName,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();

      return haystack.includes(query);
    },
    [loadFilter, loadSearch],
  );

  const visibleTrips = useMemo(
    () => trips.filter((trip) => matchesReadinessAndSearch(trip) && tripMatchesLoadFilters(trip, loadListFilters)),
    [loadListFilters, matchesReadinessAndSearch, trips],
  );

  useEffect(() => {
    if (visibleTrips.length === 0) {
      if (selectedTrip) {
        setSelectedTrip(null);
      }
      return;
    }

    if (!selectedTrip || !visibleTrips.some((trip) => trip.load.id === selectedTrip.load.id)) {
      setSelectedTrip(visibleTrips[0]);
    }
  }, [selectedTrip, visibleTrips]);

  function handleSelectTrip(trip: TripContext) {
    if (selectedTrip?.load.id === trip.load.id) {
      return;
    }

    setInspectedStation(null);
    setRecommendation(null);
    setRecommendationError(null);
    setSelectedTrip(trip);
  }

  return (
    <DashboardShell
      fill
      title="Active loads"
      subtitle="Pick a load, check the route, then take the fuel plan"
    >
      <div className="flex min-h-0 flex-1 flex-col gap-2 lg:overflow-hidden">
        <div className="flex shrink-0 flex-col gap-2 lg:flex-row lg:items-center">
          {data ? (
            <TmsSummaryCards
              trips={trips}
              activeFilter={loadFilter}
              onFilterChange={setLoadFilter}
              className="min-w-0 flex-1"
            />
          ) : (
            <p className="min-w-0 flex-1 text-xs text-muted">{text.tms.loadsHint}</p>
          )}

          {isAdmin ? (
            <div className="flex shrink-0 flex-wrap items-center gap-2">
              <TmsCopilotAssetsSync
                onSyncStart={() => setError(null)}
                onSynced={handleCopilotAssetsSynced}
              />
            </div>
          ) : null}
        </div>

        <SyncStatusLine jobIds={["samsara.telemetry", "openroad.loads", "openroad.assignments"]} />

        {error ? <Alert variant="error">{error}</Alert> : null}

        {data?.fleetScope?.mode === "dispatcher" && data.fleetScope.dispatcherName ? (
          <Alert variant="info">Showing loads for dispatcher fleet “{data.fleetScope.dispatcherName}” only.</Alert>
        ) : null}

        {data?.fleetScope?.mode === "none" && data.fleetScope.reason ? (
          <Alert variant="info">{data.fleetScope.reason}</Alert>
        ) : null}

        {loading ? (
          <div className="flex min-h-[240px] items-center justify-center">
            <Spinner label="Loading active loads..." />
          </div>
        ) : (
          <div
            className={cn(
              "grid min-h-0 flex-1 items-stretch gap-2 lg:overflow-hidden",
              loadListOpen
                ? "lg:grid-cols-[17.5rem_minmax(0,1fr)_22.5rem]"
                : "lg:grid-cols-[2.75rem_minmax(0,1fr)_22.5rem]",
            )}
          >
            <TmsLoadListPanel
              trips={trips}
              visibleTrips={visibleTrips}
              selectedTripId={selectedTrip?.load.id}
              onSelect={handleSelectTrip}
              search={loadSearch}
              onSearchChange={setLoadSearch}
              filters={loadListFilters}
              onFiltersChange={setStoredLoadFilters}
              extraFilterPredicate={matchesReadinessAndSearch}
              collapsed={!loadListOpen}
              onToggleCollapsed={() => setLoadListOpen((open) => !open)}
            />

            <div className="flex h-full min-h-[28rem] flex-col overflow-hidden rounded-[var(--radius-xl)] border border-border bg-surface shadow-[0_1px_2px_rgba(15,23,42,0.04)] lg:min-h-0">
              <div className="min-h-0 flex-1">
                <TripRouteMap
                  fill
                  trip={selectedTrip}
                  corridorStations={
                    recommendationMatchesSelection ? recommendation?.corridorStations : undefined
                  }
                  highlightStationIds={recommendationMatchesSelection ? highlightStationIds : []}
                  corridorBufferMiles={
                    recommendationMatchesSelection ? recommendation?.corridor?.bufferMiles : undefined
                  }
                  fuelPlan={recommendationMatchesSelection ? recommendation?.fuelPlan : undefined}
                  primaryStationId={
                    recommendationMatchesSelection &&
                    (recommendation?.fuelPlan?.now || recommendation?.fuelPlan?.stops?.length)
                      ? recommendation?.primary?.relayLocationId
                      : undefined
                  }
                  selectedStationId={inspectedStation?.relayLocationId}
                  onStationSelect={setInspectedStation}
                />
              </div>
            </div>

            <TmsTripSidePanel
              trip={selectedTrip}
              recommendation={recommendationMatchesSelection ? recommendation : null}
              loading={recommendationLoading}
              error={recommendationMatchesSelection ? recommendationError : null}
              inspectedStation={inspectedStation}
              onClearInspectedStation={() => setInspectedStation(null)}
              onCopilotSent={loadTripContexts}
              onTripUpdated={() => void refreshTripContextsQuiet()}
              onRequestIgnore={handleRequestIgnoreLoad}
            />
          </div>
        )}
      </div>

      <TripIssueIgnoreModal
        open={Boolean(ignoreTarget)}
        loadSummary={
          ignoreTarget
            ? {
                routeLabel: ignoreTarget.load.routeLabel,
                companyLoad: String(ignoreTarget.load.companyLoad || ignoreTarget.load.openroadLoadId),
              }
            : null
        }
        submitting={ignoringLoad}
        onClose={() => setIgnoreTarget(null)}
        onConfirm={(note) => void confirmIgnoreLoad(note)}
      />
    </DashboardShell>
  );
}