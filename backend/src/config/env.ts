import dotenv from "dotenv";
import path from "path";
import { z } from "zod";

const envFileName = process.env.APP_ENV === "prod" ? ".env.prod" : ".env.local";
dotenv.config({ path: path.resolve(process.cwd(), envFileName) });

const envSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(5000),
  MONGODB_URI: z.string().min(1, "MONGODB_URI is required"),
  OPENROAD_API_BASE_URL: z
    .string()
    .url()
    .default("https://app.openroadtms.com/api/v2"),
  OPENROAD_API_TOKEN: z.string().min(1).optional(),
  // Open Road External API v1 — loads, trucks, and assignments moved here
  // after the legacy V2 endpoints were removed. HTTP Basic auth.
  OPENROAD_EXT_API_BASE_URL: z
    .string()
    .url()
    .default("https://app.openroadtms.com/api/ext/v1"),
  OPENROAD_EXT_CLIENT_ID: z.string().min(1).optional(),
  OPENROAD_EXT_CLIENT_SECRET: z.string().min(1).optional(),
  RELAY_API_BASE_URL: z
    .string()
    .url()
    .default("https://app.relaypayments.com/api/integrations"),
  RELAY_API_KEY_BLUE_STALLION: z.string().min(1).optional(),
  RELAY_API_KEY_AZFS: z.string().min(1).optional(),
  SAMSARA_API_BASE_URL: z.string().url().default("https://api.samsara.com"),
  SAMSARA_API_TOKEN: z.string().min(1).optional(),
  SAMSARA_TELEMETRY_STALE_MINUTES: z.coerce.number().int().positive().default(30),
  SAMSARA_FUEL_HOLD_HOURS: z.coerce.number().int().positive().default(72),
  SAMSARA_GPS_HOLD_HOURS: z.coerce.number().int().positive().default(72),
  TRIMBLE_API_BASE_URL: z
    .string()
    .url()
    .default("https://pcmiler.alk.com/apis/rest/v1.0/Service.svc"),
  TRIMBLE_TRIP_MANAGEMENT_API_BASE_URL: z
    .string()
    .url()
    .default("https://tripmanagement.trimblemaps.com/api"),
  TRIMBLE_ACCOUNT_MANAGER_API_BASE_URL: z
    .string()
    .url()
    .default("https://accounts-api.trimblemaps.com/api/v1"),
  TRIMBLE_API_KEY: z.string().min(1).optional(),
  // Optional Trimble Trip Management identity fields. Trimble usually resolves
  // these from the API key, but they can be supplied explicitly when Trimble
  // support provides them (e.g. when dispatch to CoPilot does not flip status).
  TRIMBLE_TSP_ID: z.string().trim().min(1).optional(),
  TRIMBLE_TMS_CUSTOMER_ID: z.string().trim().min(1).optional(),
  TRIMBLE_TMS_ID: z
    .enum(["0", "1", "2"])
    .optional()
    .transform((value) => (value == null ? undefined : Number(value))),
  TRIMBLE_TMS_USER_ID: z.string().trim().min(1).optional(),
  // Company Vehicle Routing Profile name in Account Manager (CoPilot "Use Profile" prompt).
  // Default matches XXII Century's only/default profile.
  TRIMBLE_ROUTING_PROFILE_NAME: z.string().trim().min(1).default("XXII Century"),
  MAIL_SERVICE: z.string().trim().min(1).optional(),
  MAIL_HOST: z.string().trim().min(1).optional(),
  MAIL_USERNAME: z.string().trim().min(1).optional(),
  MAIL_PASSWORD: z.string().min(1).optional(),
  MAIL_FROM_NAME: z.string().trim().min(1).optional(),
  FRONTEND_BASE_URL: z.string().trim().url().optional(),
  API_AUTH_REQUIRED: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  GOOGLE_MAPS_API_KEY: z.string().min(1).optional(),
  RECOMMENDATION_DEMO_MODE: z
    .enum(["true", "false"])
    .default("false")
    .transform((value) => value === "true"),
  SYNC_SCHEDULER_ENABLED: z.enum(["true", "false"]).optional(),
  SYNC_SCHEDULER_MAX_CONCURRENCY: z.coerce.number().int().positive().default(1),
  SYNC_SCHEDULER_STARTUP_DELAY_MS: z.coerce.number().int().nonnegative().default(45_000),
  PRICE_INBOX_HOST: z.string().trim().min(1).default("imap.gmail.com"),
  PRICE_INBOX_USER: z.string().trim().min(1).optional(),
  PRICE_INBOX_PASSWORD: z.string().min(1).optional(),
  PRICE_INBOX_SUBJECT: z.string().trim().min(1).optional(),
  PRICE_INBOX_FORWARD_TO: z.string().trim().email().optional(),
});

const parsed = envSchema.safeParse(process.env);

if (!parsed.success) {
  console.error("Invalid environment variables", parsed.error.flatten().fieldErrors);
  throw new Error("Invalid environment configuration");
}

const { SYNC_SCHEDULER_ENABLED: schedulerEnabledFlag, ...parsedEnv } = parsed.data;

export const env = {
  ...parsedEnv,
  SYNC_SCHEDULER_ENABLED:
    schedulerEnabledFlag === "true"
      ? true
      : schedulerEnabledFlag === "false"
        ? false
        : parsedEnv.NODE_ENV !== "test",
};
