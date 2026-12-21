import { env } from "../../config/env";
import { HttpError } from "../../utils/http-error";

export const DEFAULT_ACCOUNT_MANAGER_API_BASE_URL = "https://accounts-api.trimblemaps.com/api/v1";

/** AMS JWT access uses the same Trimble API key as Trip Management (separate host + scope). */
export function isAccountManagerConfigured() {
  return Boolean(env.TRIMBLE_API_KEY?.trim());
}

export function getAccountManagerRuntimeConfig() {
  const apiKey = env.TRIMBLE_API_KEY?.trim();

  if (!apiKey) {
    throw new HttpError(
      "Trimble API key is not configured. Set TRIMBLE_API_KEY in the environment.",
      503,
    );
  }

  const baseUrl =
    env.TRIMBLE_ACCOUNT_MANAGER_API_BASE_URL?.replace(/\/+$/, "") ||
    DEFAULT_ACCOUNT_MANAGER_API_BASE_URL;

  return { apiKey, baseUrl };
}