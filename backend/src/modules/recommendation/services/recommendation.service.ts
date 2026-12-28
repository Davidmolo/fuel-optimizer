import { HttpError } from "../../../utils/http-error";
import { env } from "../../../config/env";
import {
  buildPolylineBoundingBox,
  distanceAlongPolylineMiles,
  polylineLengthMiles,
  type GeoPoint,
} from "../../../utils/geo";
import type { RelayAccount } from "../../../integrations/relay";
import {
  extractRoutePathPolyline,
  getTripRoutePath,
  isTripManagementConfigured,
} from "../../../integrations/trip-management";
import { PAULS_ASSETS_SLUG } from "../../contract/constants";
import {
  getCustomerBySlug,
  loadActiveContractRules,
} from "../../contract/services/contract-pricing.service";
import { resolveContractPricing } from "../../contract/services/contract-pricing.engine";
import { relayDieselPriceFields, selectFreshestStations } from "../../station/mappers/fuel-station.mapper";
import { FuelStationModel } from "../../station/models/fuel-station.model";
import { currentPartnerPriceFilter, WAITING_FOR_TODAY_PRICES } from "../../station/services/partner-price-current";
import { TmsLoadModel } from "../../tms/models/tms-load.model";
import { getTripContext } from "../../tms/services/tms-query.service";
import { getRecommendationConfig } from "../../recommendation-config/services/recommendation-config.service";
import { buildRecommendationView } from "../mappers/recommendation.mapper";
import { calculateFuelRangeEstimate, resolveTankCapacityGallons } from "./fuel-range";
import { rankFuelStops } from "./recommendation.engine";
import {
  buildRecommendationRoutePolyline,
  buildRouteCorridor,
  isCollapsedRecommendationRoute,
  isDegenerateRecommendationRoute,
  remainingCorridorBufferMiles,
} from "./route-corridor";
import {
  buildDrivingRoutePolyline,
  fetchDrivingDistancesToStations,
  isRecommendationUsingGoogleRouting,
  isRecommendationUsingTrimbleRouting,
} from "./route-planning.service";
import {
  listCorridorStationCandidates,
  listRadialStationCandidates,
} from "./fuel-plan.service";
import {
  buildFuelPlanFromChain,
  buildFuelStopChain,
  corridorStationsToChainCandidates,
} from "./fuel-stop-chain";
import {
  buildDemoTripContext,
  getDemoNotReadyMessage,
  resolveDemoFuelPercent,
} from "./recommendation-demo.service";
import { shortlistStationsForRouting } from "./station-shortlist";
import { attachStopDetour, attachStopRoadDetour, buildReturnPathWaypoints } from "./off-route-detour";

export type GetRecommendationOptions = {
  customerSlug?: string;
  relayAccount?: RelayAccount;
  demo?: boolean;
  demoFuelPercent?: number;
  /** When set, score stations along this polyline instead of PC*Miler/OSRM. */
  routePolylineOverride?: GeoPoint[];
};

export function isRecommendationDemoAllowed() {
  return env.RECOMMENDATION_DEMO_MODE;
}

function buildNotReadyMessage(tripContext: Awaited<ReturnType<typeof getTripContext>>) {
  const missing: string[] = [];

  if (!tripContext.linkage.hasDriver) {
    missing.push("driver assignment");
  }

  if (!tripContext.linkage.hasTruckAssignment) {
    missing.push("truck assignment");
  }

  if (!tripContext.linkage.hasFleetVehicle) {
    missing.push("linked fleet vehicle");
  }

  if (!tripContext.linkage.hasTelemetry) {
    missing.push("live GPS/fuel telemetry");
  }

  if (!tripContext.load.originCity || !tripContext.load.destinationCity) {
    missing.push("route origin and destination");
  }

  if (missing.length === 0) {
    return "Trip context is not ready for fuel recommendations.";
  }

  return `Trip context is missing ${missing.join(", ")}.`;
}

export async function getRecommendationForTruck(identifier: string, options: GetRecommendationOptions = {}) {
  if (options.demo && !isRecommendationDemoAllowed()) {
    throw new HttpError("Recommendation demo mode is disabled in this environment.", 403);
  }

  const [tripContext, recommendationConfig] = await Promise.all([
    getTripContext(identifier),
    getRecommendationConfig(),
  ]);

  const isDemo = Boolean(options.demo);
  const demoFuelPercent = resolveDemoFuelPercent(options.demoFuelPercent);
  const activeTripContext =
    isDemo ? buildDemoTripContext(tripContext, demoFuelPercent) ?? tripContext : tripContext;

  if (isDemo) {
    if (!activeTripContext.linkage.isReadyForRecommendation || !activeTripContext.vehicle?.gps || !activeTripContext.vehicle.fuel) {
      return buildRecommendationView({
        tripContext: activeTripContext,
        status: "not_ready",
        message: getDemoNotReadyMessage(tripContext),
        isDemo: true,
      });
    }
  } else if (!tripContext.linkage.isReadyForRecommendation) {
    return buildRecommendationView({
      tripContext,
      status: "not_ready",
      message: buildNotReadyMessage(tripContext),
    });
  }

  const truckLatitude = activeTripContext.vehicle?.gps?.latitude;
  const truckLongitude = activeTripContext.vehicle?.gps?.longitude;
  const fuelPercent = activeTripContext.vehicle?.fuel?.percent;

  if (truckLatitude === undefined || truckLongitude === undefined || fuelPercent === undefined) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "not_ready",
      message: isDemo
        ? getDemoNotReadyMessage(tripContext)
        : "Live truck GPS and fuel telemetry are required for recommendations.",
      isDemo,
    });
  }

  const fuelFreshness = activeTripContext.vehicle?.fuel?.freshness;
  const gpsFreshness = activeTripContext.vehicle?.gps?.freshness;
  const fuelUsable = fuelFreshness === "live" || fuelFreshness === "held";
  const gpsUsable = gpsFreshness === "live" || gpsFreshness === "held";
  if (!isDemo && (!gpsUsable || !fuelUsable)) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "not_ready",
      message: "A current truck position and fuel reading are required for recommendations.",
    });
  }

  let routeWaypoints = buildRecommendationRoutePolyline({
    truckPosition: { lat: truckLatitude, lng: truckLongitude },
    destinations: activeTripContext.load.destinations,
  });

  if (activeTripContext.fuelingEvent && !activeTripContext.fuelingEvent.majorDetour
    && (activeTripContext.fuelingEvent.status === "started" || activeTripContext.fuelingEvent.status === "confirmed")) {
    const remaining = activeTripContext.load.destinations
      .filter((stop) => !stop.completed && stop.lat !== undefined && stop.lng !== undefined)
      .map((stop) => ({ lat: stop.lat as number, lng: stop.lng as number }));
    const freightRoute = remaining;
    if (freightRoute.length >= 2) {
      routeWaypoints = buildReturnPathWaypoints(
        { lat: truckLatitude, lng: truckLongitude },
        freightRoute,
        remaining,
      );
    }
  }

  if (routeWaypoints.length < 2) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "not_ready",
      message: isDemo
        ? getDemoNotReadyMessage(tripContext)
        : "Route coordinates are unavailable. Sync active loads with geocoded stops.",
      isDemo,
    });
  }

  let routePolyline: Awaited<ReturnType<typeof buildDrivingRoutePolyline>>;

  const override = options.routePolylineOverride;
  if (override && override.length >= 2) {
    routePolyline = {
      polyline: override,
      routeLengthMiles: polylineLengthMiles(override),
      durationMinutes: 0,
    };
  } else {
    try {
      routePolyline = await buildDrivingRoutePolyline(routeWaypoints);
    } catch (error) {
      const message =
        error instanceof Error
          ? `Unable to compute driving route: ${error.message}`
          : "Unable to compute driving route from truck position and load stops.";

      return buildRecommendationView({
        tripContext: activeTripContext,
        status: "not_ready",
        message,
        isDemo,
      });
    }
  }

  const useEstimatedDistances = !isRecommendationUsingGoogleRouting();
  const routingProvider = isRecommendationUsingTrimbleRouting()
    ? ("trimble" as const)
    : ("osrm" as const);
  const corridorSearchMiles = Math.max(
    routePolyline.routeLengthMiles,
    recommendationConfig.maxSearchAheadMiles,
  );

  const fuelRange = calculateFuelRangeEstimate({
    fuelPercent,
    tankCapacityGallons: resolveTankCapacityGallons(
      activeTripContext.vehicle?.fuelTankCapacityGallons,
      recommendationConfig.defaultTankCapacityGallons,
    ),
    mpg: recommendationConfig.defaultMpg,
    reserveFuelPercent: recommendationConfig.defaultReserveFuelPercent,
  });

  if (fuelRange.usableRangeMiles <= 0) {
    const lowFuelMessage =
      fuelPercent <= recommendationConfig.defaultReserveFuelPercent
        ? "Remaining fuel is below the reserve threshold. Refuel before requesting recommendations."
        : "Remaining usable fuel range is zero. Check tank capacity settings or refuel before requesting recommendations.";

    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "not_ready",
      message: lowFuelMessage,
      fuelRange,
      corridor: {
        bufferMiles: recommendationConfig.corridorBufferMiles,
        pointCount: routePolyline.polyline.length,
        routeLengthMiles: routePolyline.routeLengthMiles,
      },
      isDemo,
    });
  }

  const nearDestination = isDegenerateRecommendationRoute(routePolyline.routeLengthMiles);
  const useRadialSearch = isCollapsedRecommendationRoute(routePolyline.routeLengthMiles);
  const searchMode = useRadialSearch ? ("radial" as const) : ("corridor" as const);
  const stationSearchRadiusMiles = useRadialSearch
    ? Math.min(fuelRange.usableRangeMiles, recommendationConfig.maxSearchAheadMiles)
    : corridorSearchMiles;

  const corridor = buildRouteCorridor(routePolyline.polyline, recommendationConfig.corridorBufferMiles);
  const customerSlug = options.customerSlug ?? PAULS_ASSETS_SLUG;
  const customer = await getCustomerBySlug(customerSlug);
  const contractRules = await loadActiveContractRules(String(customer._id));

  if ((await FuelStationModel.countDocuments(currentPartnerPriceFilter())) === 0) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "not_ready",
      message: WAITING_FOR_TODAY_PRICES,
      isDemo,
    });
  }

  const stationFilter: Record<string, unknown> = { ...currentPartnerPriceFilter() };

  if (options.relayAccount) {
    stationFilter.relayAccount = options.relayAccount;
  }

  // Rely on bounding box + corridor geometry instead of stop-state filtering.
  // Long-haul routes pass through many states that are not listed on TMS stops.

  const boundingBox = buildPolylineBoundingBox(
    [{ lat: truckLatitude, lng: truckLongitude }, ...routePolyline.polyline],
    stationSearchRadiusMiles,
  );

  if (boundingBox) {
    stationFilter.latitude = { $gte: boundingBox.minLat, $lte: boundingBox.maxLat };
    stationFilter.longitude = { $gte: boundingBox.minLng, $lte: boundingBox.maxLng };
  }

  const stations = selectFreshestStations(await FuelStationModel.find(stationFilter).lean());
  const pricingByLocationId = new Map(
    stations.map((station) => [
      station.relayLocationId,
      resolveContractPricing(
        {
          relayLocationId: station.relayLocationId,
          merchantName: station.merchantName,
          ...relayDieselPriceFields(station),
        },
        contractRules,
      ),
    ]),
  );

  const corridorStations = useRadialSearch
    ? listRadialStationCandidates({
        truckPosition: { lat: truckLatitude, lng: truckLongitude },
        usableRangeMiles: fuelRange.usableRangeMiles,
        config: recommendationConfig,
        stations,
        pricingByLocationId,
      })
    : listCorridorStationCandidates({
        truckPosition: { lat: truckLatitude, lng: truckLongitude },
        routePolyline: routePolyline.polyline,
        config: recommendationConfig,
        stations,
        pricingByLocationId,
        usableRangeMiles: corridorSearchMiles,
      });

  const shortlist = shortlistStationsForRouting({
    truckPosition: { lat: truckLatitude, lng: truckLongitude },
    routePolyline: routePolyline.polyline,
    fuelRange,
    config: recommendationConfig,
    stations,
    pricingByLocationId,
  });

  let drivingDistances: Awaited<ReturnType<typeof fetchDrivingDistancesToStations>> | undefined;

  if (!useEstimatedDistances) {
    try {
      drivingDistances = await fetchDrivingDistancesToStations({
        truckPosition: { lat: truckLatitude, lng: truckLongitude },
        stations: shortlist.stations.map((station) => ({
          relayLocationId: station.relayLocationId,
          latitude: station.latitude as number,
          longitude: station.longitude as number,
        })),
      });
    } catch (error) {
      const message =
        error instanceof Error
          ? `Unable to compute driving distances to fuel stations: ${error.message}`
          : "Unable to compute driving distances to fuel stations.";

      return buildRecommendationView({
        tripContext: activeTripContext,
        status: "not_ready",
        message,
        fuelRange,
        corridor: {
          bufferMiles: corridor.bufferMiles,
          pointCount: corridor.pointCount,
          routeLengthMiles: routePolyline.routeLengthMiles,
        },
        routingProvider,
        isDemo,
      });
    }
  }

  const rankedStationInputs =
    useEstimatedDistances || useRadialSearch
      ? stations
          .filter((station) => pricingByLocationId.get(station.relayLocationId)?.available)
          .map((station) => ({
            station,
            pricing: pricingByLocationId.get(station.relayLocationId)!,
          }))
      : shortlist.stations.map((station) => ({
          station,
          pricing: pricingByLocationId.get(station.relayLocationId)!,
        }));

  const ranked = rankFuelStops({
    truckPosition: { lat: truckLatitude, lng: truckLongitude },
    routePolyline: routePolyline.polyline,
    fuelRange,
    stations: rankedStationInputs,
    drivingDistances,
    options: {
      corridorBufferMiles: remainingCorridorBufferMiles(
        routePolyline.routeLengthMiles,
        recommendationConfig.corridorBufferMiles,
      ),
      maxAlternates: recommendationConfig.maxAlternates,
      aheadToleranceMiles: recommendationConfig.minAheadOnRouteMiles,
      useEstimatedDistances: useEstimatedDistances || useRadialSearch,
      searchMode,
    },
  });

  const filterStats = {
    ...ranked.filterStats,
    totalStations: shortlist.stats.totalStations,
    withCoordinates: shortlist.stats.withCoordinates,
    inCorridor: shortlist.stats.inCorridor,
    aheadOnRoute: shortlist.stats.aheadOnRoute,
    withinPreFilterDistance: shortlist.stats.withinPreFilterDistance,
    shortlistedForRouting: shortlist.stats.shortlistedForRouting,
  };

  const truckAlongRouteMiles = distanceAlongPolylineMiles(
    { lat: truckLatitude, lng: truckLongitude },
    routePolyline.polyline,
  );
  const chainCandidates = corridorStationsToChainCandidates(corridorStations, truckAlongRouteMiles);
  const fuelChain = buildFuelStopChain({
    currentAlongRouteMiles: truckAlongRouteMiles,
    destinationAlongRouteMiles: routePolyline.routeLengthMiles,
    fuelPercent,
    fuelRange,
    config: recommendationConfig,
    candidates: chainCandidates,
  });
  const fuelPlanRaw =
    corridorStations.length > 0 || fuelChain.stops.length > 0 || fuelChain.canReachDestination
      ? buildFuelPlanFromChain({
          fuelPercent,
          config: recommendationConfig,
          chain: fuelChain,
          usableRangeMiles: fuelRange.usableRangeMiles,
        })
      : undefined;
  const fuelPlanWithDetours = fuelPlanRaw
    ? {
        ...fuelPlanRaw,
        stops: fuelPlanRaw.stops?.map((stop) => attachStopDetour(stop, corridorStations)),
        now: fuelPlanRaw.now ? attachStopDetour(fuelPlanRaw.now, corridorStations) : undefined,
        then: fuelPlanRaw.then ? attachStopDetour(fuelPlanRaw.then, corridorStations) : undefined,
      }
    : undefined;
  const fuelPlan = fuelPlanWithDetours
    ? {
        ...fuelPlanWithDetours,
        stops: fuelPlanWithDetours.stops
          ? await Promise.all(fuelPlanWithDetours.stops.map((stop) => attachStopRoadDetour(stop)))
          : undefined,
        now: fuelPlanWithDetours.now ? await attachStopRoadDetour(fuelPlanWithDetours.now) : undefined,
        then: fuelPlanWithDetours.then ? await attachStopRoadDetour(fuelPlanWithDetours.then) : undefined,
      }
    : undefined;
  const noFuelStopNeeded =
    Boolean(fuelPlan?.canReachDestination) && (fuelPlan?.stops?.length ?? 0) === 0 && !fuelPlan?.now;
  const remainingRanked = useRadialSearch
    ? ranked
    : {
        ...ranked,
        primary:
          ranked.primary && ranked.primary.distanceAlongRouteMiles <= routePolyline.routeLengthMiles
            ? ranked.primary
            : undefined,
        alternates: ranked.alternates.filter(
          (station) => station.distanceAlongRouteMiles <= routePolyline.routeLengthMiles,
        ),
      };

  if (noFuelStopNeeded) {
    const demoPrefix = isDemo ? "[Demo] " : "";
    const atDestinationPrefix = nearDestination ? "At/near destination — " : "";
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "ready",
      message: `${demoPrefix}${atDestinationPrefix}Remaining route is within fuel range. No fuel stop needed.`,
      fuelRange,
      corridor: {
        bufferMiles: corridor.bufferMiles,
        pointCount: corridor.pointCount,
        routeLengthMiles: routePolyline.routeLengthMiles,
      },
      corridorStations,
      fuelPlan,
      filterStats,
      routingProvider,
      isDemo,
      searchMode,
    });
  }

  if (!remainingRanked.primary && corridorStations.length === 0 && fuelChain.stops.length === 0) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "no_candidates",
      message: useRadialSearch
        ? "No contracted fuel stops found within your remaining fuel range near the truck."
        : "No contracted fuel stops matched the route corridor and remaining fuel range.",
      fuelRange,
      corridor: {
        bufferMiles: corridor.bufferMiles,
        pointCount: corridor.pointCount,
        routeLengthMiles: routePolyline.routeLengthMiles,
      },
      corridorStations,
      filterStats,
      routingProvider,
      isDemo,
      searchMode,
    });
  }

  const chainPrimaryStop = fuelPlan?.stops?.[0] ?? fuelPlan?.now;
  const primaryStation =
    (chainPrimaryStop
      ? corridorStations.find((station) => station.relayLocationId === chainPrimaryStop.relayLocationId)
      : undefined) ?? corridorStations[0];
  const primary = remainingRanked.primary ?? (primaryStation ? {
    relayAccount: primaryStation.relayAccount,
    relayLocationId: primaryStation.relayLocationId,
    merchantName: primaryStation.merchantName,
    name: primaryStation.name,
    city: primaryStation.city,
    state: primaryStation.state,
    latitude: primaryStation.latitude,
    longitude: primaryStation.longitude,
    effectivePricePerGallon: primaryStation.effectivePricePerGallon,
    distanceMiles: primaryStation.distanceAlongRouteMiles,
    drivingDurationMinutes: 0,
    distanceAlongRouteMiles: primaryStation.distanceAlongRouteMiles,
    corridorDistanceMiles: 0,
    pricing: pricingByLocationId.get(primaryStation.relayLocationId)! as Extract<
      Awaited<ReturnType<typeof resolveContractPricing>>,
      { available: true }
    >,
  } : undefined);

  if (!primary) {
    return buildRecommendationView({
      tripContext: activeTripContext,
      status: "no_candidates",
      message: "No contracted fuel stops matched the route corridor.",
      fuelRange,
      corridor: {
        bufferMiles: corridor.bufferMiles,
        pointCount: corridor.pointCount,
        routeLengthMiles: routePolyline.routeLengthMiles,
      },
      corridorStations,
      filterStats,
      routingProvider,
      isDemo,
      searchMode,
    });
  }

  const demoPrefix = isDemo ? "[Demo] " : "";
  const atDestinationPrefix = nearDestination ? "At/near destination — " : "";
  const requiredStopCount = fuelPlan?.stops?.length ?? 0;
  const readyMessage =
    requiredStopCount > 1
      ? `Plan ${requiredStopCount} fuel stops along the route to reach destination.`
      : requiredStopCount === 1
        ? `Plan one fuel stop: ${fuelPlan?.stops?.[0]?.merchantDisplayName ?? primary.merchantName ?? primary.pricing.merchantDisplayName}.`
        : fuelPlan?.canReachCheapestDirectly
          ? `Cheapest contracted stop on route: ${primary.merchantName ?? primary.pricing.merchantDisplayName} at $${primary.effectivePricePerGallon.toFixed(3)}/gal.`
          : fuelPlan?.now
            ? `Add fuel now, then continue toward destination.`
            : fuelPlan?.canReachDestination
              ? "Remaining route is within fuel range. No fuel stop needed."
              : "Fuel stop recommendation generated successfully.";
  const gapSuffix = fuelPlan?.blockedReason ? ` ${fuelPlan.blockedReason}` : "";

  return buildRecommendationView({
    tripContext: activeTripContext,
    status: "ready",
    message: `${demoPrefix}${atDestinationPrefix}${readyMessage}${gapSuffix}`,
    fuelRange,
    corridor: {
      bufferMiles: corridor.bufferMiles,
      pointCount: corridor.pointCount,
      routeLengthMiles: routePolyline.routeLengthMiles,
    },
    primary,
    alternates: remainingRanked.alternates,
    corridorStations,
    fuelPlan,
    filterStats,
    routingProvider,
    isDemo,
    searchMode,
  });
}

export async function getRecommendationByQuery(options: {
  truckId: string;
} & GetRecommendationOptions) {
  if (!options.truckId.trim()) {
    throw new HttpError("truckId is required", 400);
  }

  return getRecommendationForTruck(options.truckId, options);
}

/**
 * Scores fuel stops along the Trimble Trip Management route path for a planned load.
 * Falls back to the normal PC*Miler/OSRM path when the trip has no usable route path.
 */
export async function getRecommendationForLoadAlongTrimbleRoute(
  loadId: string,
  options: Omit<GetRecommendationOptions, "routePolylineOverride"> = {},
) {
  if (!isTripManagementConfigured()) {
    throw new HttpError("Trimble Trip Management is not configured. Set TRIMBLE_API_KEY.", 503);
  }

  const numericId = Number(loadId);
  const load = Number.isFinite(numericId)
    ? await TmsLoadModel.findOne({ openroadLoadId: numericId })
    : await TmsLoadModel.findById(loadId);

  if (!load) {
    throw new HttpError("Load not found", 404);
  }

  const alkTripId = load.trimbleTrip?.alkTripId;
  let routePolylineOverride: GeoPoint[] | undefined;

  if (alkTripId) {
    const routePath = await getTripRoutePath(alkTripId);
    const polyline = extractRoutePathPolyline(routePath);
    if (polyline.length >= 2) {
      routePolylineOverride = polyline;
    }
  }

  return getRecommendationForTruck(String(load.openroadLoadId), {
    ...options,
    routePolylineOverride,
  });
}
