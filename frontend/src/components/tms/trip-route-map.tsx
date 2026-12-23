"use client";

import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  buildCorridorStationMarkerHtml,
  buildStopMarkerHtml,
  buildTruckMarkerHtml,
  estimateCorridorLineWeight,
  resolveCorridorStationMarkerKind,
  toInspectedMapStation,
  type InspectedMapStation,
} from "@/lib/trip-route-map-markers";
import { buildTripRouteMapData, remainingRoutePlace, truckMarkerHeading } from "@/lib/trip-route-points";
import { useTripDrivingRoute } from "@/hooks/use-trip-driving-route";
import TripRouteMapLegend from "@/components/tms/trip-route-map-legend";
import { getTripRouteMapHint } from "@/lib/trip-linkage-status";
import type { CorridorStation, FuelPlan } from "@/types/recommendation";
import type { TripContext, TripDrivingRoute } from "@/types/tms";
import { text } from "@/constants/text";

type TripRouteMapProps = {
  trip: TripContext | null;
  corridorStations?: CorridorStation[];
  highlightStationIds?: string[];
  demoMode?: boolean;
  corridorBufferMiles?: number;
  fuelPlan?: FuelPlan;
  primaryStationId?: string;
  fill?: boolean;
  selectedStationId?: string | null;
  onStationSelect?: (station: InspectedMapStation) => void;
};

type LeafletNamespace = typeof import("leaflet");

const ROUTE_COLOR = "#2563eb";
const CORRIDOR_COLOR = "#38bdf8";
const OFF_ROUTE_CONNECTOR_MIN_MILES = 0.2;

function plannedFuelStopIds(fuelPlan?: FuelPlan) {
  if (fuelPlan?.stops?.length) {
    return fuelPlan.stops.map((stop) => stop.relayLocationId);
  }

  return [fuelPlan?.now?.relayLocationId, fuelPlan?.then?.relayLocationId].filter(
    (id): id is string => Boolean(id),
  );
}

function isOnRouteStation(station: CorridorStation) {
  return (
    station.corridorDistanceMiles !== undefined &&
    station.corridorDistanceMiles < OFF_ROUTE_CONNECTOR_MIN_MILES
  );
}

function visibleMapStations(corridor: CorridorStation[] | undefined, fuelPlan?: FuelPlan) {
  const plannedIds = new Set(plannedFuelStopIds(fuelPlan));
  return (corridor ?? []).filter(
    (station) =>
      Number.isFinite(station.latitude) &&
      Number.isFinite(station.longitude) &&
      (plannedIds.has(station.relayLocationId) || isOnRouteStation(station)),
  );
}

function plannedFuelStops(fuelPlan?: FuelPlan) {
  return fuelPlan?.stops?.length ? fuelPlan.stops : [fuelPlan?.now, fuelPlan?.then].filter(Boolean);
}

function connectorRoadCoords(connector: NonNullable<FuelPlan["now"]>["connector"]) {
  const outbound = connector?.outboundPath ?? [];
  const inbound = connector?.returnPath ?? [];
  if (outbound.length < 2 || inbound.length < 2) {
    return [];
  }

  return [...outbound, ...inbound].map((point) => [point.lat, point.lng] as [number, number]);
}

function formatRouteSummary(route: TripDrivingRoute) {
  return `${route.distanceMiles.toLocaleString()} mi · ${route.durationMinutes.toLocaleString()} min drive`;
}

function markerZIndex(kind: ReturnType<typeof resolveCorridorStationMarkerKind>) {
  switch (kind) {
    case "fill-now":
      return 1200;
    case "fill-then":
      return 1100;
    case "cheapest":
      return 1000;
    case "in-range":
      return 400;
    default:
      return 100;
  }
}

export default function TripRouteMap({
  trip,
  corridorStations,
  highlightStationIds = [],
  demoMode = false,
  corridorBufferMiles = 15,
  fuelPlan,
  primaryStationId,
  fill = false,
  selectedStationId = null,
  onStationSelect,
}: TripRouteMapProps) {
  const containerRef = useRef<HTMLDivElement>(null);
  const mapRef = useRef<import("leaflet").Map | null>(null);
  const leafletRef = useRef<LeafletNamespace | null>(null);
  const routeLayersRef = useRef<import("leaflet").LayerGroup | null>(null);
  const stationLayersRef = useRef<import("leaflet").LayerGroup | null>(null);
  const resizeObserverRef = useRef<ResizeObserver | null>(null);
  const corridorStationsRef = useRef<CorridorStation[] | undefined>(undefined);
  const highlightStationIdsRef = useRef<string[]>([]);
  const fuelPlanRef = useRef<FuelPlan | undefined>(undefined);
  const primaryStationIdRef = useRef<string | undefined>(undefined);
  const selectedStationIdRef = useRef<string | null>(null);
  const onStationSelectRef = useRef<TripRouteMapProps["onStationSelect"]>(onStationSelect);

  const { drivingRoute, routeError, routeLoading } = useTripDrivingRoute(trip);
  const truckGps = drivingRoute?.truckGps ?? trip?.vehicle?.gps;
  const mapData = useMemo(() => buildTripRouteMapData(trip, truckGps), [trip, truckGps]);
  const fittedKeyRef = useRef<string | null>(null);
  const useCorridorStations = corridorStations !== undefined;
  const mappableCorridorStations = useMemo(
    () => visibleMapStations(corridorStations, fuelPlan),
    [corridorStations, fuelPlan],
  );
  const stationCount = mappableCorridorStations.length;
  const routeHint = getTripRouteMapHint(trip, {
    hasMapData: Boolean(mapData),
    hasDrivingRoute: Boolean(drivingRoute),
    routeLoading,
    routeError,
  });

  const renderStationMarkers = useCallback(
    (
      corridor: CorridorStation[] | undefined,
      highlightedIds: string[],
      plan?: FuelPlan,
      primaryId?: string,
    ) => {
      const stationLayers = stationLayersRef.current;
      const leafletModule = leafletRef.current;

      if (!stationLayers || !leafletModule) {
        return;
      }

      const L = leafletModule;
      stationLayers.clearLayers();

      const mapStations = visibleMapStations(corridor, plan);
      const cheapestId =
        plan?.now || plan?.stops?.length ? corridor?.[0]?.relayLocationId : undefined;
      const plannedStopIds = plannedFuelStopIds(plan);
      const fillNowId = plan?.now?.relayLocationId;
      const fillThenId = plan?.then?.relayLocationId;
      const selectedId = selectedStationIdRef.current;

      for (const station of mapStations) {
        const plannedIndex = plannedStopIds.indexOf(station.relayLocationId);
        const kind =
          plannedIndex >= 0
            ? resolveCorridorStationMarkerKind(station, {
                cheapestId,
                fillNowId,
                fillThenId,
                plannedStopIds,
              })
            : station.withinCurrentFuelRange
              ? "in-range"
              : "out-of-range";
        const badge = plannedIndex >= 0 ? text.map.fuelStop(plannedIndex + 1) : undefined;
        const selected = selectedId === station.relayLocationId;
        const marker = L.marker([station.latitude, station.longitude], {
          icon: L.divIcon({
            className: "",
            html: buildCorridorStationMarkerHtml(station, kind, badge, selected),
            iconSize: [104, 52],
            iconAnchor: [52, 26],
          }),
          zIndexOffset:
            markerZIndex(kind) +
            (selected ? 200 : 0) +
            (highlightedIds.includes(station.relayLocationId) ? 150 : 0) +
            (primaryId && station.relayLocationId === primaryId && kind === "in-range" ? 80 : 0),
        }).addTo(stationLayers);

        marker.on("click", () => {
          const inspected = toInspectedMapStation(station, kind, badge);
          onStationSelectRef.current?.(
            plannedIndex >= 0
              ? inspected
              : { ...inspected, detourMiles: undefined, detourMinutes: undefined, majorDetour: undefined },
          );
        });
      }
    },
    [],
  );

  useEffect(() => {
    let cancelled = false;

    async function ensureMap() {
      if (!containerRef.current || mapRef.current) {
        return;
      }

      const L = await import("leaflet");

      if (cancelled || !containerRef.current) {
        return;
      }

      leafletRef.current = L;

      const map = L.map(containerRef.current, {
        zoomControl: false,
        attributionControl: true,
      }).setView([39.8283, -98.5795], 4);

      L.control.zoom({ position: "topright" }).addTo(map);

      map.whenReady(() => {
        if (mapRef.current === map) {
          map.invalidateSize();
        }
      });

      L.tileLayer("https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png", {
        attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
        maxZoom: 19,
      }).addTo(map);

      const routeLayers = L.layerGroup().addTo(map);
      const stationLayers = L.layerGroup().addTo(map);
      mapRef.current = map;
      routeLayersRef.current = routeLayers;
      stationLayersRef.current = stationLayers;
      resizeObserverRef.current?.disconnect();
      const observer = new ResizeObserver(() => {
        if (mapRef.current === map) {
          map.invalidateSize();
        }
      });
      observer.observe(containerRef.current);
      resizeObserverRef.current = observer;
      renderStationMarkers(
        corridorStationsRef.current,
        highlightStationIdsRef.current,
        fuelPlanRef.current,
        primaryStationIdRef.current,
      );
    }

    void ensureMap();

    return () => {
      cancelled = true;
      resizeObserverRef.current?.disconnect();
      resizeObserverRef.current = null;
      mapRef.current?.remove();
      mapRef.current = null;
      routeLayersRef.current = null;
      stationLayersRef.current = null;
      leafletRef.current = null;
    };
  }, [renderStationMarkers]);

  useEffect(() => {
    corridorStationsRef.current = corridorStations;
    highlightStationIdsRef.current = highlightStationIds;
    fuelPlanRef.current = fuelPlan;
    primaryStationIdRef.current = primaryStationId;
    selectedStationIdRef.current = selectedStationId;
    onStationSelectRef.current = onStationSelect;
    renderStationMarkers(corridorStations, highlightStationIds, fuelPlan, primaryStationId);
  }, [
    corridorStations,
    fuelPlan,
    highlightStationIds,
    onStationSelect,
    primaryStationId,
    renderStationMarkers,
    selectedStationId,
  ]);

  useEffect(() => {
    const map = mapRef.current;
    const routeLayers = routeLayersRef.current;
    const leafletModule = leafletRef.current;

    if (!map || !routeLayers || !leafletModule) {
      return;
    }

    const L = leafletModule;
    routeLayers.clearLayers();

    if (!mapData) {
      map.setView([39.8283, -98.5795], 4);
      return;
    }

    const routeLine = drivingRoute?.polyline ?? mapData.routeLine;
    const routeCoords = routeLine.map((point) => [point.lat, point.lng] as [number, number]);

    if (useCorridorStations && routeCoords.length >= 2) {
      L.polyline(routeCoords, {
        color: CORRIDOR_COLOR,
        weight: estimateCorridorLineWeight(corridorBufferMiles),
        opacity: 0.22,
        lineCap: "round",
        lineJoin: "round",
      }).addTo(routeLayers);
    }

    if (routeCoords.length >= 2) {
      L.polyline(routeCoords, {
        color: ROUTE_COLOR,
        weight: 5,
        opacity: drivingRoute ? 0.95 : 0.6,
        dashArray: drivingRoute ? undefined : "8 6",
        lineCap: "round",
        lineJoin: "round",
      }).addTo(routeLayers);
    }

    for (const stop of plannedFuelStops(fuelPlan)) {
      const connector = stop?.connector;
      if (!connector || (stop.corridorDistanceMiles ?? 0) < OFF_ROUTE_CONNECTOR_MIN_MILES) {
        continue;
      }
      const roadCoords = connectorRoadCoords(connector);
      if (roadCoords.length < 2) {
        continue;
      }
      L.polyline(roadCoords, {
        color: stop?.majorDetour ? "#b45309" : "#7c3aed",
        weight: 3,
        opacity: 0.9,
        dashArray: "6 6",
      }).addTo(routeLayers);
    }

    for (const point of mapData.points) {
      const isTruck = point.kind === "truck";

      if (isTruck) {
        const nextPoint = routeCoords[1];
        const heading = truckMarkerHeading(
          truckGps,
          { lat: point.lat, lng: point.lng },
          nextPoint ? { lat: nextPoint[0], lng: nextPoint[1] } : undefined,
        );
        L.marker([point.lat, point.lng], {
          icon: L.divIcon({
            className: "",
            html: buildTruckMarkerHtml(demoMode ? text.map.demoTruckLabel : text.map.yourTruck, heading),
            iconSize: [88, 58],
            iconAnchor: [44, 29],
          }),
          zIndexOffset: 1500,
        })
          .addTo(routeLayers)
          .bindTooltip(point.label, { direction: "top", offset: [0, -18], opacity: 0.92 });
        continue;
      }

      const stopPrefix = point.stopType?.includes("pick") ? "P" : point.stopType?.includes("del") ? "D" : "";
      const stopNumber = point.position ? `${stopPrefix}${point.position}` : "•";
      L.marker([point.lat, point.lng], {
        icon: L.divIcon({
          className: "",
          html: buildStopMarkerHtml(stopNumber, Boolean(point.completed)),
          iconSize: [32, 32],
          iconAnchor: [16, 16],
        }),
        zIndexOffset: 800,
      })
        .addTo(routeLayers)
        .bindTooltip(point.label, { direction: "top", offset: [0, -14], opacity: 0.92 });
    }

    const currentTripPoints = mapData.points.filter((point) => point.kind === "truck" || !point.completed);
    const boundsPoints =
      drivingRoute && routeCoords.length >= 2
        ? routeCoords
        : (currentTripPoints.length > 0 ? currentTripPoints : mapData.points).map(
            (point) => [point.lat, point.lng] as [number, number],
          );

    const loadId = trip?.load.id ?? null;
    const fitKey = loadId ? `${loadId}:${drivingRoute ? "route" : "pending"}` : null;
    if (!loadId) {
      fittedKeyRef.current = null;
    }

    if (fitKey && fittedKeyRef.current !== fitKey && boundsPoints.length > 0) {
      const bounds = L.latLngBounds(boundsPoints);
      map.fitBounds(bounds, {
        paddingTopLeft: [28, 72],
        paddingBottomRight: [72, 72],
        maxZoom: 14,
      });
      fittedKeyRef.current = fitKey;
    }
  }, [
    corridorBufferMiles,
    demoMode,
    drivingRoute,
    fuelPlan,
    mapData,
    trip,
    truckGps,
    useCorridorStations,
  ]);

  const selectedRouteLabel = trip?.load.routeLabel?.trim() || null;
  const selectedLoadRef =
    trip?.load.companyLoad?.trim() || trip?.load.customerLoad?.trim() || null;
  const remainingPlace = remainingRoutePlace(trip);
  const pickupState = trip?.load.pickupState;
  const mapHint = trip
    ? routeLoading
      ? text.map.updating
      : pickupState === "at_shipper"
        ? text.map.atShipper
        : remainingPlace && pickupState === "picked_up"
          ? text.map.pickedUpTo(remainingPlace)
          : remainingPlace && pickupState === "not_started"
            ? text.map.notPickedUpTo(remainingPlace)
            : remainingPlace
              ? text.map.remainingTo(remainingPlace)
              : useCorridorStations
                ? text.map.corridorHint(corridorBufferMiles)
                : demoMode
                  ? text.map.demoTruck
                  : text.map.remainingFromTruck
    : text.map.selectLoad;

  return (
    <div className={fill ? "relative isolate z-0 h-full min-h-[28rem] lg:min-h-0" : "relative isolate z-0"}>
      <div
        ref={containerRef}
        className={
          fill
            ? "absolute inset-0 bg-slate-100"
            : "h-[420px] w-full overflow-hidden bg-slate-100 sm:h-[520px]"
        }
      />

      <div className="pointer-events-none absolute inset-x-0 top-0 z-[400] flex flex-wrap items-start justify-between gap-2 p-2 pr-12">
        <div className="pointer-events-auto max-w-[min(100%,28rem)] rounded-xl border border-border/80 bg-white/92 px-3 py-2 shadow-[0_8px_20px_rgba(15,23,42,0.08)] backdrop-blur-sm">
          <h2 className="text-sm font-semibold text-foreground">{text.map.title}</h2>
          {selectedRouteLabel ? (
            <p className="mt-0.5 truncate text-xs font-medium text-foreground" title={selectedRouteLabel}>
              {selectedRouteLabel}
              {selectedLoadRef ? (
                <span className="font-normal text-muted"> · {selectedLoadRef}</span>
              ) : null}
            </p>
          ) : null}
          <p className="mt-0.5 truncate text-xs text-muted">{mapHint}</p>
        </div>

        {trip ? (
          <div className="pointer-events-auto flex flex-wrap items-center gap-1.5">
            {routeLoading ? (
              <span className="inline-flex items-center gap-1.5 rounded-full bg-white/92 px-2.5 py-1 text-xs text-muted shadow-sm ring-1 ring-border">
                <span
                  className="inline-block h-3 w-3 animate-spin-slow rounded-full border-2 border-border border-t-primary"
                  aria-hidden="true"
                />
                {text.map.calculating}
              </span>
            ) : null}
            {!routeLoading && drivingRoute ? (
              <span className="rounded-full bg-white/92 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm ring-1 ring-border">
                {formatRouteSummary(drivingRoute)}
              </span>
            ) : null}
            {!routeLoading && stationCount > 0 ? (
              <span className="rounded-full bg-white/92 px-2.5 py-1 text-xs font-medium text-foreground shadow-sm ring-1 ring-border">
                {text.map.fuelStopsOnRoute(stationCount.toLocaleString())}
              </span>
            ) : null}
          </div>
        ) : null}
      </div>

      {routeHint ? (
        <div className="pointer-events-none absolute inset-x-0 top-[4.25rem] z-[400] px-2">
          <div className="max-w-lg rounded-lg border border-amber-200 bg-warning-muted/95 px-3 py-1.5 shadow-sm">
            <p className="text-xs text-amber-800">{routeHint}</p>
          </div>
        </div>
      ) : null}

      {!mapData && trip ? (
        <div className="absolute inset-0 z-[350] flex items-center justify-center bg-slate-100/90">
          <p className="max-w-sm px-4 text-center text-sm text-muted">
            {text.map.noCoordinates}
          </p>
        </div>
      ) : null}

      <TripRouteMapLegend hasTrip={Boolean(mapData)} useCorridorStations={useCorridorStations} />
    </div>
  );
}
