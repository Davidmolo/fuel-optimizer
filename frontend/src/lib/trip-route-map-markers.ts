import { text } from "@/constants/text";
import type { TripRouteMapPoint } from "@/lib/trip-route-points";
import type { CorridorStation, FuelPlan } from "@/types/recommendation";

export type CorridorStationMarkerKind =
  | "fill-now"
  | "fill-then"
  | "cheapest"
  | "in-range"
  | "out-of-range";

const MARKER_STYLES: Record<
  CorridorStationMarkerKind,
  { background: string; border: string; scale: number; showPrice: boolean }
> = {
  "fill-now": { background: "#7c3aed", border: "#5b21b6", scale: 1.15, showPrice: true },
  "fill-then": { background: "#059669", border: "#047857", scale: 1.15, showPrice: true },
  cheapest: { background: "#ca8a04", border: "#a16207", scale: 1.1, showPrice: true },
  "in-range": { background: "#ea580c", border: "#c2410c", scale: 0.9, showPrice: false },
  "out-of-range": { background: "#94a3b8", border: "#64748b", scale: 0.75, showPrice: false },
};

function escapeHtml(value: string) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

type MapHoverMetric = { value: string; label: string; tone?: "default" | "price" };

function cleanTooltipLabel(value?: string) {
  const trimmed = value?.trim();
  if (!trimmed || trimmed === "-" || trimmed === "—") {
    return "";
  }
  return trimmed;
}

export function shortenTruckLocation(formattedLocation: string) {
  const parts = formattedLocation
    .split(",")
    .map((part) => part.trim())
    .filter(Boolean);
  const placeParts = parts.filter((part) => !/^\d{5}(-\d{4})?$/.test(part));
  if (placeParts.length >= 2) {
    return `${placeParts[placeParts.length - 2]}, ${placeParts[placeParts.length - 1]}`;
  }
  if (formattedLocation.length > 34) {
    return `${formattedLocation.slice(0, 32)}…`;
  }
  return formattedLocation;
}

function buildMapHoverTooltipHtml(options: {
  title: string;
  tag?: string;
  subtitle?: string;
  metrics?: MapHoverMetric[];
  footnote?: string;
}) {
  const tag = options.tag ? `<span class="map-tip-tag">${escapeHtml(options.tag)}</span>` : "";
  const subtitleBlock = options.subtitle
    ? `<div class="map-tip-sub">${escapeHtml(options.subtitle)}</div>`
    : "";
  const metrics =
    options.metrics && options.metrics.length > 0
      ? `<div class="map-tip-meta">${options.metrics
          .map((metric) => {
            const tone = metric.tone === "price" ? "map-tip-meta-price" : "";
            return `<span class="map-tip-meta-item ${tone}">${escapeHtml(metric.value)} <span class="map-tip-meta-label">${escapeHtml(metric.label)}</span></span>`;
          })
          .join('<span class="map-tip-meta-sep"> · </span>')}</div>`
      : "";
  const footnote = options.footnote
    ? `<div class="map-tip-foot">${escapeHtml(options.footnote)}</div>`
    : "";

  return `<div class="map-tip">
    <div class="map-tip-head">
      <span class="map-tip-title">${escapeHtml(options.title)}</span>
      ${tag}
    </div>
    ${subtitleBlock}
    ${metrics}
    ${footnote}
  </div>`;
}

export function resolveCorridorStationMarkerKind(
  station: CorridorStation,
  options: {
    cheapestId?: string;
    fillNowId?: string;
    fillThenId?: string;
    /** Ordered planned fuel-chain location ids (preferred over now/then when present). */
    plannedStopIds?: string[];
  },
): CorridorStationMarkerKind {
  const planned = options.plannedStopIds ?? [];
  if (planned.length > 0) {
    const index = planned.indexOf(station.relayLocationId);
    if (index === 0) {
      return "fill-now";
    }
    if (index > 0) {
      return "fill-then";
    }
  } else {
    if (options.fillNowId && station.relayLocationId === options.fillNowId) {
      return "fill-now";
    }

    if (options.fillThenId && station.relayLocationId === options.fillThenId) {
      return "fill-then";
    }
  }

  if (options.cheapestId && station.relayLocationId === options.cheapestId) {
    return "cheapest";
  }

  return station.withinCurrentFuelRange ? "in-range" : "out-of-range";
}

export type InspectedMapStation = {
  relayLocationId: string;
  merchantDisplayName: string;
  name?: string;
  city?: string;
  state?: string;
  effectivePricePerGallon?: number;
  distanceAlongRouteMiles?: number;
  priceEffectiveOn?: string;
  kind?: CorridorStationMarkerKind;
  badge?: string;
  detourMiles?: number;
  detourMinutes?: number;
  majorDetour?: boolean;
};

export function toInspectedMapStation(
  station: CorridorStation,
  kind: CorridorStationMarkerKind,
  badge?: string,
): InspectedMapStation {
  return {
    relayLocationId: station.relayLocationId,
    merchantDisplayName: station.merchantDisplayName,
    name: station.name,
    city: station.city,
    state: station.state,
    effectivePricePerGallon: station.effectivePricePerGallon,
    distanceAlongRouteMiles: station.distanceAlongRouteMiles,
    priceEffectiveOn: station.priceEffectiveOn,
    kind,
    badge,
    detourMiles: station.detourMiles,
    detourMinutes: station.detourMinutes,
    majorDetour: station.majorDetour,
  };
}

export function buildCorridorStationMarkerHtml(
  station: CorridorStation,
  kind: CorridorStationMarkerKind,
  _badge?: string,
  selected = false,
) {
  const style = MARKER_STYLES[kind];
  const price =
    station.effectivePricePerGallon === undefined
      ? ""
      : `$${station.effectivePricePerGallon.toFixed(3)}`;
  const ring = selected ? "0 0 0 3px #fff, 0 0 0 5px #3c50e0, 0 2px 8px rgba(15,23,42,0.28)" : "0 2px 8px rgba(15,23,42,0.28)";

  return `
    <div style="display:flex;flex-direction:column;align-items:center;transform:scale(${style.scale});cursor:pointer;">
      <div style="
        display:flex;align-items:center;gap:4px;
        padding:3px 7px 3px 5px;
        border-radius:999px;
        background:${style.background};
        border:2px solid ${style.border};
        color:#fff;
        font:600 11px/1.2 system-ui,-apple-system,sans-serif;
        box-shadow:${ring};
        white-space:nowrap;
      ">
        <span style="font-size:12px;line-height:1;">⛽</span>
        ${style.showPrice && price ? `<span>${price}</span>` : ""}
      </div>
    </div>
  `;
}

export function buildCorridorStationTooltipHtml(
  station: CorridorStation,
  kind: CorridorStationMarkerKind,
  badge?: string,
) {
  const location = [station.name, station.city, station.state].filter(Boolean).join(" · ");
  const metrics: MapHoverMetric[] = [];

  if (station.distanceAlongRouteMiles !== undefined) {
    metrics.push({
      value: `${station.distanceAlongRouteMiles.toFixed(0)} mi`,
      label: text.map.fromTruckShort,
    });
  }

  if (station.effectivePricePerGallon !== undefined) {
    metrics.push({
      value: `$${station.effectivePricePerGallon.toFixed(3)}/gal`,
      label: text.map.pricePerGallon,
      tone: "price",
    });
  }

  const tag =
    badge ??
    (kind === "cheapest" ? text.map.cheapest : kind === "in-range" ? text.map.corridor : undefined);

  return buildMapHoverTooltipHtml({
    title: station.merchantDisplayName,
    tag,
    subtitle: location || undefined,
    metrics,
  });
}

export function buildStopTooltipHtml(
  point: Pick<
    TripRouteMapPoint,
    "stopType" | "position" | "companyName" | "city" | "stateCode" | "completed"
  >,
  milesFromTruck?: number,
) {
  const isPickup = point.stopType?.toLowerCase().includes("pick") ?? false;
  const kind = isPickup ? text.map.pickup : text.map.delivery;
  const markerId = point.position ? `${isPickup ? "P" : "D"}${point.position}` : "";
  const location = [point.city, point.stateCode].filter(Boolean).join(", ");
  const company = cleanTooltipLabel(point.companyName);
  const title = company || location || kind;
  const subtitle =
    company && location ? `${kind} · ${location}` : !company && location ? kind : undefined;
  const metrics: MapHoverMetric[] = [];

  if (!point.completed && milesFromTruck !== undefined) {
    metrics.push({
      value: `${milesFromTruck.toFixed(0)} mi`,
      label: text.map.fromTruckShort,
    });
  }

  return buildMapHoverTooltipHtml({
    title,
    tag: markerId || undefined,
    subtitle,
    metrics,
    footnote: point.completed ? text.map.stopCompleted : undefined,
  });
}

export function buildTruckTooltipHtml(formattedLocation: string) {
  return buildMapHoverTooltipHtml({
    title: text.map.yourTruck,
    subtitle: shortenTruckLocation(formattedLocation),
  });
}

export function buildCorridorStationPopupHtml(
  station: CorridorStation,
  kind: CorridorStationMarkerKind,
  options: { milesAhead: number; badge?: string },
) {
  const location = escapeHtml([station.name, station.city, station.state].filter(Boolean).join(", "));
  const badge = options.badge ? `<div style="margin-top:6px;font-weight:700;color:#7c3aed;">${escapeHtml(options.badge)}</div>` : "";

  const kindLabel =
    kind === "fill-now"
      ? "Step 1 — add fuel here"
      : kind === "fill-then"
        ? "Step 2 — fill at cheapest stop"
        : kind === "cheapest"
          ? "Cheapest contracted stop on route"
          : station.withinCurrentFuelRange
            ? "Within current fuel range"
            : "Ahead on route, outside current range";

  return `
    <div style="min-width:180px;font:13px/1.45 system-ui,-apple-system,sans-serif;color:#0f172a;">
      <strong style="font-size:14px;">${escapeHtml(station.merchantDisplayName)}</strong>
      <div style="margin-top:4px;color:#475569;">${location || "Fuel stop"}</div>
      <div style="margin-top:8px;font-size:15px;font-weight:700;color:#15803d;">$${station.effectivePricePerGallon.toFixed(3)}/gal</div>
      <div style="margin-top:4px;color:#475569;">${options.milesAhead.toFixed(0)} mi ahead on route</div>
      <div style="margin-top:6px;font-size:12px;color:#334155;">${kindLabel}</div>
      ${badge}
    </div>
  `;
}

export function buildTruckMarkerHtml(label: string, headingDegrees?: number) {
  const rotation = Number.isFinite(headingDegrees) ? Number(headingDegrees) : 0;
  return `
    <div style="display:flex;flex-direction:column;align-items:center;">
      <div style="
        width:34px;height:34px;
        display:flex;align-items:center;justify-content:center;
        border-radius:999px;
        background:#16a34a;
        border:3px solid #fff;
        box-shadow:0 2px 10px rgba(15,23,42,0.3);
        font-size:17px;
        transform:rotate(${rotation}deg);
      ">
        <span style="display:block;transform:rotate(-90deg);">➤</span>
      </div>
      <span style="
        margin-top:4px;
        padding:2px 8px;
        border-radius:999px;
        background:#14532d;
        color:#fff;
        font:700 10px/1.3 system-ui,-apple-system,sans-serif;
        white-space:nowrap;
      ">${escapeHtml(label)}</span>
    </div>
  `;
}

export function buildStopMarkerHtml(label: string, completed: boolean) {
  const background = completed ? "#64748b" : "#2563eb";
  return `
    <div style="display:flex;flex-direction:column;align-items:center;">
      <div style="
        width:28px;height:28px;
        display:flex;align-items:center;justify-content:center;
        border-radius:999px;
        background:${background};
        border:2px solid #fff;
        box-shadow:0 2px 8px rgba(15,23,42,0.22);
        color:#fff;
        font:700 11px/1 system-ui,-apple-system,sans-serif;
      ">${escapeHtml(label)}</div>
    </div>
  `;
}

export function getCorridorStationBadge(
  kind: CorridorStationMarkerKind,
  fuelPlan?: FuelPlan,
): string | undefined {
  if (kind === "fill-now") {
    return "Fuel 1";
  }

  if (kind === "fill-then") {
    return fuelPlan?.then ? "Later fill" : "Cheapest";
  }

  if (kind === "cheapest") {
    return "Cheapest";
  }

  return undefined;
}

export function estimateCorridorLineWeight(bufferMiles: number) {
  return Math.min(48, Math.max(18, Math.round(bufferMiles * 1.6)));
}
