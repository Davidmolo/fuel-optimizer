import { HttpError } from "../../utils/http-error";
import { getAccountManagerRuntimeConfig } from "./account-manager.config";
import type {
  AccountManagerAuthResponse,
  AccountManagerUser,
  AccountManagerUsersPage,
} from "./account-manager.types";

const PAGE_SIZE = 100;
const TOKEN_REFRESH_BUFFER_MS = 60_000;

let cachedToken: { token: string; expiresAt: number } | null = null;

export function shouldFetchAnotherUsersPage(fetched: number, pageLength: number, unfilteredSize?: number) {
  if (pageLength === 0) {
    return false;
  }

  if (unfilteredSize != null) {
    return fetched < unfilteredSize;
  }

  return pageLength >= PAGE_SIZE;
}

async function accountManagerFetch<T>(
  path: string,
  token: string,
  init?: RequestInit,
): Promise<T> {
  const { baseUrl } = getAccountManagerRuntimeConfig();
  const url = `${baseUrl}${path.startsWith("/") ? path : `/${path}`}`;

  const response = await fetch(url, {
    ...init,
    headers: {
      Accept: "application/json",
      Authorization: `Bearer ${token}`,
      ...(init?.headers ?? {}),
    },
  });

  const rawText = await response.text();
  let body: unknown = null;
  if (rawText) {
    try {
      body = JSON.parse(rawText);
    } catch {
      body = rawText;
    }
  }

  if (!response.ok) {
    let detail = `Trimble Account Manager HTTP ${response.status}`;
    if (typeof body === "object" && body) {
      const record = body as Record<string, unknown>;
      if (record.message != null) detail = String(record.message);
    } else if (typeof body === "string" && body.trim()) {
      detail = body.slice(0, 240);
    }
    throw new HttpError(detail, response.status >= 500 ? 502 : response.status);
  }

  return body as T;
}

async function authenticateFresh(): Promise<string> {
  const { apiKey, baseUrl } = getAccountManagerRuntimeConfig();

  const response = await fetch(`${baseUrl}/authenticate`, {
    method: "POST",
    headers: { Accept: "application/json", "Content-Type": "application/json" },
    body: JSON.stringify({ apiKey }),
  });

  const rawText = await response.text();
  let body: unknown = null;
  if (rawText) {
    try {
      body = JSON.parse(rawText);
    } catch {
      body = rawText;
    }
  }

  if (!response.ok) {
    let detail = `Trimble Account Manager authentication failed (HTTP ${response.status})`;
    if (typeof body === "object" && body && (body as AccountManagerAuthResponse & { message?: string }).message) {
      detail = String((body as { message?: string }).message);
    }
    throw new HttpError(detail, response.status >= 500 ? 502 : 503);
  }

  const auth = body as AccountManagerAuthResponse;
  if (!auth.token?.trim()) {
    throw new HttpError("Trimble Account Manager authentication returned no token", 502);
  }

  let expiresAt = Date.now() + 6 * 60 * 60 * 1000;
  if (auth.expires) {
    const parsed = Date.parse(auth.expires);
    if (!Number.isNaN(parsed)) {
      expiresAt = parsed;
    }
  }

  cachedToken = { token: auth.token.trim(), expiresAt };
  return cachedToken.token;
}

async function getBearerToken(): Promise<string> {
  if (cachedToken && cachedToken.expiresAt - TOKEN_REFRESH_BUFFER_MS > Date.now()) {
    return cachedToken.token;
  }

  return authenticateFresh();
}

function normalizeUser(record: AccountManagerUser): AccountManagerUser | null {
  const externalId = String(record.externalId ?? "").trim();
  if (!externalId) {
    return null;
  }

  return {
    ...record,
    externalId,
    externalName: record.externalName?.trim() ?? "",
    firstName: record.firstName?.trim() ?? "",
    lastName: record.lastName?.trim() ?? "",
  };
}

export async function listAllAccountManagerUsers(): Promise<{
  users: AccountManagerUser[];
  unfilteredSize: number;
}> {
  const token = await getBearerToken();
  const users: AccountManagerUser[] = [];
  let unfilteredSize: number | undefined;
  let offset = 0;

  for (let page = 0; page < 20; page += 1) {
    const pageBody = await accountManagerFetch<AccountManagerUsersPage>(
      `/users?limit=${PAGE_SIZE}&offset=${offset}`,
      token,
    );

    if (unfilteredSize == null && pageBody.unfilteredSize != null) {
      unfilteredSize = pageBody.unfilteredSize;
    }

    const chunk = (pageBody.data ?? [])
      .map((row) => normalizeUser(row))
      .filter((row): row is AccountManagerUser => row != null);

    users.push(...chunk);

    if (!shouldFetchAnotherUsersPage(users.length, chunk.length, unfilteredSize)) {
      break;
    }

    offset += PAGE_SIZE;
  }

  const expected = unfilteredSize ?? users.length;
  if (users.length === 0) {
    throw new HttpError("Trimble Account Manager returned no assets", 502);
  }

  if (unfilteredSize != null && users.length < unfilteredSize) {
    throw new HttpError(
      `Trimble Account Manager returned ${users.length} of ${unfilteredSize} assets`,
      502,
    );
  }

  return { users, unfilteredSize: expected };
}

/** Clears in-process JWT cache (for tests). */
export function resetAccountManagerTokenCache() {
  cachedToken = null;
}