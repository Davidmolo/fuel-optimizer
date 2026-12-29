import assert from "node:assert/strict";
import { afterEach, beforeEach, describe, it, mock } from "node:test";
import { HttpError } from "../../utils/http-error";
import { computeDrivingRoute } from "./routing.provider";
import { fetchTrimbleWithRetry, TRIMBLE_MAX_ATTEMPTS, TRIMBLE_UNAVAILABLE_MESSAGE } from "./trimble-routes.client";

const url = new URL("https://routing.test/route/routePath");

function connectTimeout() {
  return new TypeError("fetch failed", { cause: { code: "UND_ERR_CONNECT_TIMEOUT" } });
}

function harness(outcomes: Array<number | Error>) {
  const delays: number[] = [];
  let calls = 0;
  const fetchImpl: typeof fetch = async () => {
    const outcome = outcomes[Math.min(calls, outcomes.length - 1)]!;
    calls += 1;
    if (outcome instanceof Error) {
      throw outcome;
    }
    return new Response("{}", { status: outcome });
  };
  const sleep = async (ms: number) => {
    delays.push(ms);
  };
  return { run: () => fetchTrimbleWithRetry(url, {}, { fetchImpl, sleep }), delays, calls: () => calls };
}

describe("fetchTrimbleWithRetry", () => {
  beforeEach(() => {
    mock.method(console, "warn", () => undefined);
    mock.method(console, "error", () => undefined);
  });
  afterEach(() => mock.restoreAll());

  it("recovers from a dropped connection and a server error", async () => {
    const request = harness([connectTimeout(), 502, 200]);
    const response = await request.run();

    assert.equal(response.status, 200);
    assert.equal(request.calls(), 3);
    assert.deepEqual(request.delays, [300, 600]);
  });

  it("reports a clear 503 once every attempt fails", async () => {
    const request = harness([connectTimeout()]);

    await assert.rejects(request.run(), (error: unknown) => {
      assert.ok(error instanceof HttpError);
      assert.equal(error.statusCode, 503);
      assert.equal(error.message, TRIMBLE_UNAVAILABLE_MESSAGE);
      return true;
    });
    assert.equal(request.calls(), TRIMBLE_MAX_ATTEMPTS);
  });

  it("does not retry a client error", async () => {
    const request = harness([400]);
    const response = await request.run();

    assert.equal(response.status, 400);
    assert.equal(request.calls(), 1);
  });
});

describe("computeDrivingRoute", () => {
  it("shares one request between concurrent callers for the same route", async () => {
    const waypoints = [
      { lat: 32.6, lng: -96.7 },
      { lat: 39.8, lng: -82.8 },
    ];
    const fetchMock = mock.method(globalThis, "fetch", async () => {
      const coordinates = [
        [-96.7, 32.6],
        [-82.8, 39.8],
      ];
      return Response.json({
        geometry: { coordinates: [coordinates] },
        TDistance: 1000,
        TMinutes: 900,
        code: "Ok",
        routes: [{ geometry: { coordinates }, distance: 1_600_000, duration: 54_000 }],
      });
    });

    try {
      const [first, second] = await Promise.all([computeDrivingRoute(waypoints), computeDrivingRoute(waypoints)]);
      assert.equal(first, second);
      assert.equal(fetchMock.mock.callCount(), 1);

      await computeDrivingRoute(waypoints);
      assert.equal(fetchMock.mock.callCount(), 2);
    } finally {
      fetchMock.mock.restore();
    }
  });
});
