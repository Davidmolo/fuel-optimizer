import type { Request, Response } from "express";
import { getRequestUser } from "../../../middlewares/require-authenticated-user";
import { runManualJob, runManualJobOutcome } from "../../jobs/jobs.service";
import {
  getActiveLoad,
  getTripContext,
  listActiveLoads,
  listAssignments,
  listTripContexts,
} from "../services/tms-query.service";
import { getTripDrivingRoute } from "../services/trip-route.service";
import {
  attachFuelStopToTrimbleTripForLoad,
  dispatchTrimbleTripForLoad,
  dispatchTrimbleTripWithFuelStopForLoad,
  getTrimbleTripForLoad,
  getTrimbleTripRoutePathForLoad,
  planTrimbleTripForLoad,
  sendToCopilotForLoad,
  updateFuelStopOnInProgressTripForLoad,
} from "../services/trimble-trip.service";
import {
  ignoreLoadFromIssues,
  restoreIgnoredLoad,
} from "../services/tms-load-issue-ignore.service";

function actorFromRequest(req: Request) {
  return getRequestUser(req) ?? null;
}

export async function syncTmsController(_req: Request, res: Response) {
  const tms = await runManualJob("openroad.full");
  const telemetry = await runManualJobOutcome("samsara.telemetry");
  const telemetryData = telemetry.status === "succeeded" ? telemetry.result : {};

  const message =
    telemetry.status === "succeeded"
      ? "Loads and live truck GPS/fuel synced"
      : telemetry.status === "skipped"
        ? "TMS data synced from Open Road"
        : "TMS data synced from Open Road, but live GPS/fuel did not refresh";

  return res.status(200).json({
    success: true,
    message,
    data: {
      ...tms,
      ...telemetryData,
      telemetryStatus: telemetry.status,
      telemetryError: telemetry.status === "failed" ? telemetry.error : undefined,
      telemetrySkipReason: telemetry.status === "skipped" ? telemetry.skipReason : undefined,
    },
  });
}

export async function syncTmsFleetController(_req: Request, res: Response) {
  const roster = await runManualJob("openroad.fleet");
  const assignments = await runManualJob("openroad.assignments");

  return res.status(200).json({
    success: true,
    message: "TMS fleet data synced from Open Road",
    data: {
      ...roster,
      ...assignments,
    },
  });
}

export async function syncTmsLoadsController(_req: Request, res: Response) {
  const result = await runManualJob("openroad.loads");

  return res.status(200).json({
    success: true,
    message: "Active loads synced from Open Road",
    data: result,
  });
}

export async function syncTrimbleTripStatusController(_req: Request, res: Response) {
  const result = await runManualJob("trimble.trip-status");

  return res.status(200).json({
    success: true,
    message: "Trimble fuel-stop arrival statuses refreshed",
    data: result,
  });
}

export async function listActiveLoadsController(req: Request, res: Response) {
  const truckUnit = typeof req.query.truckUnit === "string" ? req.query.truckUnit : undefined;
  const data = await listActiveLoads({ truckUnit, actor: actorFromRequest(req) });

  return res.status(200).json({
    success: true,
    message: "Active loads fetched successfully",
    data,
  });
}

export async function getActiveLoadController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const data = await getActiveLoad(loadId);

  return res.status(200).json({
    success: true,
    message: "Active load fetched successfully",
    data,
  });
}

export async function planTrimbleTripController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const force = req.body?.force === true || req.query.force === "true";
  const data = await planTrimbleTripForLoad(loadId, { force });

  return res.status(200).json({
    success: true,
    message: data.reusedExisting
      ? "Existing Fuel Optimizer Trimble trip reused (Planned, no tablet notified)"
      : "Trimble trip planned (Planned, no tablet notified)",
    data,
  });
}

export async function getTrimbleTripController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const data = await getTrimbleTripForLoad(loadId);

  return res.status(200).json({
    success: true,
    message: "Trimble trip fetched successfully",
    data,
  });
}

export async function dispatchTrimbleTripController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const tspDriverId = typeof req.body?.tspDriverId === "string" ? req.body.tspDriverId : undefined;
  const allowTestTablet = req.body?.allowTestTablet === true;
  const data = await dispatchTrimbleTripForLoad(loadId, {
    tspDriverId,
    allowTestTablet,
    actor: actorFromRequest(req),
  });

  return res.status(200).json({
    success: true,
    message: data.reusedExisting
      ? `Trip already dispatched to ${data.tspDriverId}`
      : `Trimble trip dispatched to tablet ${data.tspDriverId}`,
    data,
  });
}

export async function attachFuelStopController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const customerSlug = typeof req.body?.customerSlug === "string" ? req.body.customerSlug : undefined;
  const relayAccount = typeof req.body?.relayAccount === "string" ? req.body.relayAccount : undefined;
  const demo = req.body?.demo === true;
  const demoFuelPercent =
    typeof req.body?.demoFuelPercent === "number" ? req.body.demoFuelPercent : undefined;
  const data = await attachFuelStopToTrimbleTripForLoad(loadId, {
    customerSlug,
    relayAccount: relayAccount as "blue_stallion" | "azfs" | undefined,
    demo: demo || undefined,
    demoFuelPercent,
  });

  const fuelCount = data.fuelStops?.length ?? (data.fuelStop ? 1 : 0);
  return res.status(200).json({
    success: true,
    message:
      fuelCount > 1
        ? `${fuelCount} fuel stops attached to Planned Trimble trip`
        : fuelCount === 1
          ? "Fuel stop attached to Planned Trimble trip"
          : `Trip updated without a fuel stop (${data.recommendation.status})`,
    data,
  });
}

export async function dispatchWithFuelStopController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const tspDriverId = typeof req.body?.tspDriverId === "string" ? req.body.tspDriverId : undefined;
  const allowTestTablet = req.body?.allowTestTablet === true;
  const useReplanDispatch = req.body?.useReplanDispatch === true;
  const customerSlug = typeof req.body?.customerSlug === "string" ? req.body.customerSlug : undefined;
  const relayAccount = typeof req.body?.relayAccount === "string" ? req.body.relayAccount : undefined;
  const demo = req.body?.demo === true;
  const demoFuelPercent =
    typeof req.body?.demoFuelPercent === "number" ? req.body.demoFuelPercent : undefined;
  const data = await dispatchTrimbleTripWithFuelStopForLoad(loadId, {
    tspDriverId,
    allowTestTablet,
    useReplanDispatch,
    customerSlug,
    relayAccount: relayAccount as "blue_stallion" | "azfs" | undefined,
    demo: demo || undefined,
    demoFuelPercent,
    actor: actorFromRequest(req),
  });

  return res.status(200).json({
    success: true,
    message: data.reusedExisting
      ? `Trip already dispatched to ${data.tspDriverId}`
      : `Trimble trip with fuel stop dispatched to tablet ${data.tspDriverId}`,
    data,
  });
}

/** Phase 4 product action: plan (if needed) + fuel stop + dispatch. Never allows test tablet 999. */
export async function sendToCopilotController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const customerSlug = typeof req.body?.customerSlug === "string" ? req.body.customerSlug : undefined;
  const relayAccount = typeof req.body?.relayAccount === "string" ? req.body.relayAccount : undefined;
  const data = await sendToCopilotForLoad(loadId, {
    customerSlug,
    relayAccount: relayAccount as "blue_stallion" | "azfs" | undefined,
    actor: actorFromRequest(req),
  });

  const acceptLabel =
    data.tripStatus === "InProgress"
      ? "Driver has accepted"
      : data.tripStatus === "Declined"
        ? "Driver declined"
        : data.tripStatus === "Dispatched" || data.tripStatus === "ReceivedByClient"
          ? "Waiting for driver to accept"
          : `Trip status is ${data.tripStatus || "unknown"}`;

  const fuelCount = data.fuelStops?.length ?? (data.fuelStop ? 1 : 0);
  const message = data.updatedExistingTabletTrip
    ? fuelCount > 0
      ? `Updated the trip already on tablet ${data.tspDriverId} with ${fuelCount} fuel stop${fuelCount === 1 ? "" : "s"}.`
      : `Updated the trip already on tablet ${data.tspDriverId} without a new fuel stop.`
    : data.reusedExisting
      ? `Already on CoPilot for tablet ${data.tspDriverId}. ${acceptLabel}.`
      : `Sent to CoPilot tablet ${data.tspDriverId}. ${acceptLabel}.`;

  return res.status(200).json({
    success: true,
    message,
    data,
  });
}

export async function updateInProgressFuelStopController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const customerSlug = typeof req.body?.customerSlug === "string" ? req.body.customerSlug : undefined;
  const relayAccount = typeof req.body?.relayAccount === "string" ? req.body.relayAccount : undefined;
  const data = await updateFuelStopOnInProgressTripForLoad(loadId, {
    customerSlug,
    relayAccount: relayAccount as "blue_stallion" | "azfs" | undefined,
    actor: actorFromRequest(req),
  });

  const fuelCount = data.fuelStops?.length ?? (data.fuelStop ? 1 : 0);
  const tablet = data.tspDriverId ? ` on tablet ${data.tspDriverId}` : "";
  return res.status(200).json({
    success: true,
    message:
      fuelCount > 1
        ? `Updated the trip already in progress${tablet} with ${fuelCount} fuel stops.`
        : fuelCount === 1
          ? `Updated the trip already in progress${tablet} with a fuel stop.`
          : `Updated the trip already in progress${tablet} without a new fuel stop.`,
    data,
  });
}

export async function getTrimbleTripRoutePathController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const data = await getTrimbleTripRoutePathForLoad(loadId);

  return res.status(200).json({
    success: true,
    message: "Trimble trip route path fetched successfully",
    data,
  });
}

export async function listTripContextsController(req: Request, res: Response) {
  const data = await listTripContexts(actorFromRequest(req));

  return res.status(200).json({
    success: true,
    message: "Trip contexts fetched successfully",
    data,
  });
}

export async function getTripContextController(req: Request, res: Response) {
  const identifier = String(req.params.identifier);
  const data = await getTripContext(identifier);

  return res.status(200).json({
    success: true,
    message: "Trip context fetched successfully",
    data,
  });
}

export async function getTripRouteController(req: Request, res: Response) {
  const identifier = String(req.params.identifier);
  const data = await getTripDrivingRoute(identifier);

  return res.status(200).json({
    success: true,
    message: "Trip driving route fetched successfully",
    data,
  });
}

export async function listAssignmentsController(_req: Request, res: Response) {
  const data = await listAssignments();

  return res.status(200).json({
    success: true,
    message: "Truck assignments fetched successfully",
    data,
  });
}

export async function ignoreLoadController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const note = typeof req.body?.note === "string" ? req.body.note : "";

  const data = await ignoreLoadFromIssues(loadId, note, actorFromRequest(req));

  return res.status(200).json({
    success: true,
    message: "Load moved to Ignored. It is excluded from Issues until restored.",
    data,
  });
}

export async function restoreIgnoredLoadController(req: Request, res: Response) {
  const loadId = String(req.params.loadId);
  const note = typeof req.body?.note === "string" ? req.body.note : "";

  await restoreIgnoredLoad(loadId, note, actorFromRequest(req));

  return res.status(200).json({
    success: true,
    message: "Load restored to Issues.",
    data: { restored: true },
  });
}
