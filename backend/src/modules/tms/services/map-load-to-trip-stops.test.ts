import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { mapLoadDestinationsToTripStops } from "./map-load-to-trip-stops";

describe("mapLoadDestinationsToTripStops", () => {
  it("maps first/last geocoded stops to Origin/Destination and middle to Work", () => {
    const stops = mapLoadDestinationsToTripStops([
      {
        position: 2,
        stopType: "delivery",
        companyName: "Mid Stop",
        city: "Omaha",
        stateCode: "NE",
        lat: 41.2565,
        lng: -95.9345,
      },
      {
        position: 1,
        stopType: "pick_up",
        companyName: "Origin Co",
        city: "Denver",
        stateCode: "CO",
        lat: 39.7392,
        lng: -104.9903,
      },
      {
        position: 3,
        stopType: "delivery",
        companyName: "Dest Co",
        city: "Chicago",
        stateCode: "IL",
        lat: 41.8781,
        lng: -87.6298,
      },
    ]);

    assert.equal(stops.length, 3);
    assert.equal(stops[0]?.stopType, "Origin");
    assert.equal(stops[0]?.lat, 39.7392);
    assert.equal(stops[0]?.lon, -104.9903);
    assert.equal(stops[1]?.stopType, "Work");
    assert.equal(stops[2]?.stopType, "Destination");
    assert.match(stops[0]?.label ?? "", /Origin Co/);
  });

  it("drops stops without coordinates and returns empty when fewer than two remain", () => {
    const stops = mapLoadDestinationsToTripStops([
      {
        position: 1,
        stopType: "pick_up",
        city: "Denver",
        stateCode: "CO",
        lat: 39.7392,
        lng: -104.9903,
      },
      {
        position: 2,
        stopType: "delivery",
        city: "Unknown",
        stateCode: "XX",
      },
    ]);

    assert.deepEqual(stops, []);
  });

  it("uses truck GPS as origin when pickup is already done", () => {
    const stops = mapLoadDestinationsToTripStops(
      [
        {
          position: 1,
          stopType: "pick_up",
          city: "West Jefferson",
          stateCode: "OH",
          lat: 39.9368428,
          lng: -83.3126213,
          completed: false,
          timeOut: new Date("2026-12-22T02:00:15.000Z"),
        },
        {
          position: 2,
          stopType: "delivery",
          companyName: "Valley Dest",
          city: "Valley",
          stateCode: "NE",
          lat: 41.3210319,
          lng: -96.3301576,
          completed: false,
        },
      ],
      {
        loadStatus: "en_route_to_consignee",
        truckPosition: { lat: 41.237223, lng: -96.085951 },
      },
    );

    assert.equal(stops.length, 2);
    assert.equal(stops[0]?.stopType, "Origin");
    assert.equal(stops[0]?.lat, 41.237223);
    assert.equal(stops[1]?.stopType, "Destination");
    assert.equal(stops[1]?.lat, 41.3210319);
    assert.equal(stops.some((stop) => stop.lat === 39.9368428), false);
  });

  it("skips a trailer drop with no timeOut when the later hook is already done", () => {
    const stops = mapLoadDestinationsToTripStops(
      [
        {
          position: 1,
          stopType: "pick_up",
          city: "Rapid City",
          stateCode: "SD",
          lat: 44.0805,
          lng: -103.231,
          completed: false,
          timeOut: new Date("2026-12-15T22:20:20.000Z"),
        },
        {
          position: 2,
          stopType: "trailer_del",
          city: "Chamberlain",
          stateCode: "SD",
          lat: 43.8108,
          lng: -99.3306,
          completed: false,
        },
        {
          position: 3,
          stopType: "trailer_pu",
          city: "Chamberlain",
          stateCode: "SD",
          lat: 43.8108,
          lng: -99.3306,
          completed: false,
          timeOut: new Date("2026-12-21T18:30:20.000Z"),
        },
        {
          position: 4,
          stopType: "delivery",
          city: "Saginaw",
          stateCode: "MI",
          lat: 43.4195,
          lng: -83.9508,
          completed: false,
        },
      ],
      {
        loadStatus: "en_route_to_consignee",
        truckPosition: { lat: 36.336, lng: -89.385 },
      },
    );

    assert.equal(stops.length, 2);
    assert.equal(stops[0]?.lat, 36.336);
    assert.equal(stops[0]?.lon, -89.385);
    assert.equal(stops[1]?.lat, 43.4195);
    assert.equal(stops.some((stop) => stop.lat === 43.8108), false);
  });
});
