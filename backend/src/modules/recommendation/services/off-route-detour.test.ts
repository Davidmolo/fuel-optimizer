import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { haversineDistanceMiles } from "../../../utils/geo";
import {
  attachRoadDetourPaths,
  buildOffRouteDetour,
  buildReturnPathWaypoints,
  connectorRoadPolyline,
  OFF_ROUTE_DETOUR_CUTOFF_MILES,
  selectMapStations,
  shouldRerouteForFueling,
} from "./off-route-detour";
import { LAFAYETTE_ROUTE, LOVES_874, MACH1_TILTON } from "../../tms/services/off-route-fueling.fixtures";

describe("buildOffRouteDetour", () => {
  it("computes detour miles, minutes, and connector endpoints for Love's 874", () => {
    const detour = buildOffRouteDetour(
      { lat: LOVES_874.latitude, lng: LOVES_874.longitude },
      LAFAYETTE_ROUTE,
    );
    assert.ok(detour.corridorDistanceMiles > 1);
    assert.ok(detour.corridorDistanceMiles < OFF_ROUTE_DETOUR_CUTOFF_MILES);
    assert.equal(detour.majorDetour, false);
    assert.equal(detour.detourMiles, Math.round(detour.corridorDistanceMiles * 2 * 10) / 10);
    assert.ok(detour.detourMinutes > 0);
    assert.equal(detour.connector.station.lat, LOVES_874.latitude);
    assert.ok(haversineDistanceMiles(detour.connector.routePoint, detour.connector.station) > 1);
  });

  it("flags a 31-mile station as a major detour and blocks reroute", () => {
    const detour = buildOffRouteDetour(
      { lat: MACH1_TILTON.latitude, lng: MACH1_TILTON.longitude },
      LAFAYETTE_ROUTE,
    );
    assert.ok(detour.corridorDistanceMiles > 20);
    assert.equal(detour.majorDetour, true);
    assert.equal(shouldRerouteForFueling(detour), false);
  });

  it("builds a return path from the truck back to the original route line", () => {
    const truck = { lat: LOVES_874.latitude, lng: LOVES_874.longitude };
    const path = buildReturnPathWaypoints(truck, LAFAYETTE_ROUTE, [LAFAYETTE_ROUTE[2]!]);
    assert.equal(path[0]?.lat, truck.lat);
    assert.ok(path.length >= 3);
    assert.ok(Math.abs((path[1]?.lng ?? 0) - -86.89) < 0.02);
  });

  it("attaches road-snapped outbound and return polylines instead of a straight line", async () => {
    const detour = buildOffRouteDetour(
      { lat: LOVES_874.latitude, lng: LOVES_874.longitude },
      LAFAYETTE_ROUTE,
    );
    const routed = await attachRoadDetourPaths(detour, async ([from, to]) => ({
      polyline: [
        from!,
        { lat: (from!.lat + to!.lat) / 2 + 0.02, lng: (from!.lng + to!.lng) / 2 },
        to!,
      ],
    }));
    const road = connectorRoadPolyline(routed.connector);
    assert.ok((routed.connector.outboundPath?.length ?? 0) > 2);
    assert.ok((routed.connector.returnPath?.length ?? 0) > 2);
    assert.ok(road.length > 3);
    assert.notEqual(road[1]?.lat, detour.connector.station.lat);
    assert.equal(routed.detourMiles, detour.detourMiles);
    assert.equal(routed.detourMinutes, detour.detourMinutes);
    assert.equal(routed.majorDetour, detour.majorDetour);
  });

  it("shows on-road unplanned stations and hides off-road unplanned stations", () => {
    const visible = selectMapStations(
      [
        { relayLocationId: "loves:874", corridorDistanceMiles: 2.1 },
        { relayLocationId: "loves:on-road", corridorDistanceMiles: 0.1 },
        { relayLocationId: "pilot:off-road", corridorDistanceMiles: 1.4 },
      ],
      { now: { relayLocationId: "loves:874" } },
    );
    assert.deepEqual(
      visible.map((station) => station.relayLocationId),
      ["loves:874", "loves:on-road"],
    );
  });
});
