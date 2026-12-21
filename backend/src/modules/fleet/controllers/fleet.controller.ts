import type { NextFunction, Request, Response } from "express";
import multer from "multer";
import { getRequestUser } from "../../../middlewares/require-authenticated-user";
import { HttpError } from "../../../utils/http-error";
import { runManualJob } from "../../jobs/jobs.service";
import { getFleetVehicle, listFleetVehicles } from "../services/fleet-query.service";
import {
  importCopilotAssetsCsvAndSync,
  syncCopilotAssetsFromAccountManager,
} from "../services/copilot-assets-sync.service";

const copilotAssetsUpload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 4 * 1024 * 1024 },
});

function actorFromRequest(req: Request) {
  return getRequestUser(req) ?? null;
}

export async function syncFleetController(_req: Request, res: Response) {
  const result = await runManualJob("samsara.full");

  return res.status(200).json({
    success: true,
    message: "Fleet synced from Samsara",
    data: result,
  });
}

export async function syncFleetRegistryController(_req: Request, res: Response) {
  const result = await runManualJob("samsara.registry");

  return res.status(200).json({
    success: true,
    message: "Fleet registry synced from Samsara",
    data: result,
  });
}

export async function syncFleetTelemetryController(_req: Request, res: Response) {
  const result = await runManualJob("samsara.telemetry");

  return res.status(200).json({
    success: true,
    message: "Fleet telemetry synced from Samsara",
    data: result,
  });
}

export function uploadCopilotAssetsCsvFile(req: Request, res: Response, next: NextFunction) {
  copilotAssetsUpload.single("file")(req, res, (error: unknown) => {
    if (error) {
      next(new HttpError("Upload a CSV file up to 4 MB.", 400));
      return;
    }

    next();
  });
}

export async function uploadCopilotAssetsCsvController(req: Request, res: Response) {
  if (!req.file) {
    throw new HttpError("Choose a CoPilot Account Manager CSV file.", 400);
  }

  const fileName = req.file.originalname.toLowerCase();
  if (!fileName.endsWith(".csv")) {
    throw new HttpError("Upload a .csv file from Account Manager.", 400);
  }

  const csvText = req.file.buffer.toString("utf8");
  const data = await importCopilotAssetsCsvAndSync(csvText);

  return res.status(200).json({
    success: true,
    message:
      "CoPilot asset mapping updated on matching fleet vehicles. No trips were planned or dispatched.",
    data,
  });
}

export async function syncCopilotAssetsController(_req: Request, res: Response) {
  const data = await syncCopilotAssetsFromAccountManager();

  return res.status(200).json({
    success: true,
    message:
      "CoPilot asset mapping updated from Trimble Account Manager. No trips were planned or dispatched.",
    data,
  });
}

export async function listFleetVehiclesController(req: Request, res: Response) {
  const activeOnly = req.query.activeOnly === "true";
  const data = await listFleetVehicles({ activeOnly, actor: actorFromRequest(req) });

  return res.status(200).json({
    success: true,
    message: "Fleet vehicles fetched successfully",
    data,
  });
}

export async function getFleetVehicleController(req: Request, res: Response) {
  const identifier = String(req.params.identifier);
  const data = await getFleetVehicle(identifier, actorFromRequest(req));

  return res.status(200).json({
    success: true,
    message: "Fleet vehicle fetched successfully",
    data,
  });
}
