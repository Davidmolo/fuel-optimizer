import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { TRIP_SEARCH_MAX_TRIPS, tripSearchHasMore } from "./trip-management.client";

describe("tripSearchHasMore", () => {
  it("keeps reading a full page under the cap", () => {
    assert.equal(
      tripSearchHasMore({ pageLength: 50, pageSize: 50, fetched: 50, totalCount: 400, maxTrips: TRIP_SEARCH_MAX_TRIPS }),
      "more",
    );
  });

  it("stops on a short page and when every trip is fetched", () => {
    assert.equal(
      tripSearchHasMore({ pageLength: 12, pageSize: 50, fetched: 212, totalCount: 400, maxTrips: TRIP_SEARCH_MAX_TRIPS }),
      "done",
    );
    assert.equal(
      tripSearchHasMore({ pageLength: 50, pageSize: 50, fetched: 400, totalCount: 400, maxTrips: TRIP_SEARCH_MAX_TRIPS }),
      "done",
    );
  });

  it("reports an incomplete search at the cap instead of a missing trip", () => {
    assert.equal(
      tripSearchHasMore({
        pageLength: 50,
        pageSize: 50,
        fetched: TRIP_SEARCH_MAX_TRIPS,
        totalCount: TRIP_SEARCH_MAX_TRIPS + 50,
        maxTrips: TRIP_SEARCH_MAX_TRIPS,
      }),
      "incomplete",
    );
  });
});
