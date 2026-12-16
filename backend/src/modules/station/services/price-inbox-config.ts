import { env } from "../../../config/env";

export type PriceInboxConfig = {
  host: string;
  user: string;
  password: string;
  subjectPhrases: string[];
};

export function parsePriceInboxSubjectPhrases(raw?: string): string[] {
  if (!raw?.trim()) {
    return [];
  }

  return raw
    .split(/[,|;\n]+/)
    .map((phrase) => phrase.trim())
    .filter((phrase) => phrase.length > 2 && !phrase.includes("<phrase"));
}

export function getPriceInboxConfig(): PriceInboxConfig | null {
  const user = env.PRICE_INBOX_USER?.trim() ?? "";
  const password = env.PRICE_INBOX_PASSWORD ?? "";

  if (!user || !password) {
    return null;
  }

  return {
    host: env.PRICE_INBOX_HOST,
    user,
    password,
    subjectPhrases: parsePriceInboxSubjectPhrases(env.PRICE_INBOX_SUBJECT),
  };
}