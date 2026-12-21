import type { JobDefinition } from "./jobs.types";

export const JOB_DEFINITIONS: JobDefinition[] = [
  {
    id: "samsara.telemetry",
    name: "Samsara GPS & fuel",
    description: "Live truck position and fuel percent.",
    cron: "*/5 * * * *",
    cadenceLabel: "Every 5 minutes",
    timeoutMs: 45_000,
    priority: 100,
    scheduled: true,
  },
  {
    id: "samsara.registry",
    name: "Samsara vehicle registry",
    description: "Vehicle list, VIN, and unit numbers. Changes rarely compared with live telemetry.",
    cron: "3 */6 * * *",
    cadenceLabel: "Every 6 hours",
    timeoutMs: 120_000,
    priority: 40,
    scheduled: true,
  },
  {
    id: "samsara.full",
    name: "Samsara full sync",
    description: "Registry plus telemetry. Used by the Fleet Sync button.",
    cron: null,
    cadenceLabel: "On demand",
    timeoutMs: 150_000,
    priority: 95,
    scheduled: false,
  },
  {
    id: "openroad.loads",
    name: "Open Road active loads",
    description:
      "Active loads and remaining stops that form the fuel-plan corridor. 2-minute trial — watch Data sync for OpenRoad rate-limit errors.",
    cron: "*/2 * * * *",
    cadenceLabel: "Every 2 minutes",
    timeoutMs: 120_000,
    priority: 90,
    scheduled: true,
  },
  {
    id: "openroad.assignments",
    name: "Open Road assignments",
    description: "Driver-to-truck assignments required to attach a load to a Samsara vehicle.",
    cron: "7,22,37,52 * * * *",
    cadenceLabel: "Every 15 minutes",
    timeoutMs: 120_000,
    priority: 80,
    scheduled: true,
  },
  {
    id: "openroad.fleet",
    name: "Open Road trucks & drivers",
    description: "Truck roster, drivers, and VIN linking to Samsara.",
    cron: "17 */2 * * *",
    cadenceLabel: "Every 2 hours",
    timeoutMs: 180_000,
    priority: 50,
    scheduled: true,
  },
  {
    id: "openroad.full",
    name: "Open Road full sync",
    description: "Fleet, assignments, and active loads. On demand for scripts and ops.",
    cron: null,
    cadenceLabel: "On demand",
    timeoutMs: 300_000,
    priority: 95,
    scheduled: false,
  },
  {
    id: "relay.transactions",
    name: "Relay fuel transactions",
    description: "Archives fuel-card transactions. Station diesel prices come from the Fuel prices upload.",
    cron: "33 */3 * * *",
    cadenceLabel: "Every 3 hours",
    timeoutMs: 300_000,
    priority: 30,
    scheduled: true,
  },
  {
    id: "relay.drivers",
    name: "Relay drivers",
    description: "Fuel-card driver roster. Not required for live recommendations.",
    cron: "47 */6 * * *",
    cadenceLabel: "Every 6 hours",
    timeoutMs: 180_000,
    priority: 20,
    scheduled: true,
  },
  {
    id: "relay.full",
    name: "Relay full sync",
    description: "Drivers plus 30-day station backfill. Used by the Stations Sync button.",
    cron: null,
    cadenceLabel: "On demand",
    timeoutMs: 420_000,
    priority: 70,
    scheduled: false,
  },
  {
    id: "copilot-lab.auto-send",
    name: "CoPilot lab tablet 999",
    description:
      "Backup for the tablet 999 switch. While that switch is on, the server already checks the named load every few seconds.",
    cron: null,
    cadenceLabel: "While the lab switch is on",
    timeoutMs: 180_000,
    priority: 60,
    scheduled: false,
  },
  {
    id: "trimble.trip-status",
    name: "Trimble fuel-stop arrival",
    description:
      "Refresh active CoPilot trips and persist FuelStop arrived/completed for compliance.",
    cron: "5,20,35,50 * * * *",
    cadenceLabel: "Every 15 minutes",
    timeoutMs: 180_000,
    priority: 75,
    scheduled: true,
  },
  {
    id: "trimble.copilot-assets",
    name: "Trimble CoPilot asset IDs",
    description:
      "Account Manager tablet list mapped to fleet unit numbers (trimbleAssetId / tspDriverId).",
    cron: "11 */6 * * *",
    cadenceLabel: "Every 6 hours",
    timeoutMs: 120_000,
    priority: 45,
    scheduled: true,
  },
  {
    id: "partner-prices.activate",
    name: "Arizona fuel prices",
    description: "Activate held partner price sheets when their effective date is today in Arizona.",
    cron: "*/15 * * * *",
    cadenceLabel: "Every 15 minutes",
    timeoutMs: 120_000,
    priority: 85,
    scheduled: true,
  },
];

const JOB_DEFINITION_BY_ID = new Map(JOB_DEFINITIONS.map((job) => [job.id, job]));

export function getJobDefinition(jobId: string) {
  return JOB_DEFINITION_BY_ID.get(jobId as JobDefinition["id"]);
}

export function getScheduledJobDefinitions() {
  return JOB_DEFINITIONS.filter((job) => job.scheduled && job.cron);
}
